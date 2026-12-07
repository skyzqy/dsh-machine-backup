/**
 * Validate the self-hosted index with DSH's own validator.
 *
 * The index is read by `dsh-plugin-market` through `dsh-plugin-market-index`,
 * so validating it with that exact package is the only check that matters:
 * a rule this validator enforces is a rule the host enforces.
 *
 * It also prints the install target each version resolves to, which is what
 * the update check compares against the copy already on a machine: a git
 * source must pin a lowercase 40-hex commit, or no update will ever show.
 *
 *   ELECTRON_RUN_AS_NODE=1 <node> scripts/check-index.mjs
 */
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const indexPath = join(root, 'market', 'index.json')

/**
 * Locate DSH's own validator.
 *
 * DSH_INSTALL_DIR names the `@deepseek-ai/dsh` package directory, so the
 * resolver anchor is the install root above `node_modules`. `require.resolve`
 * with an explicit `paths` list is what finds a package inside app.asar;
 * `import.meta.resolve` does not take one.
 */
function resolveValidator() {
  const install = process.env.DSH_INSTALL_DIR
  if (!install) return null
  const anchor = install.replace(/[\\/]@deepseek-ai[\\/]dsh$/, '')
  const anchorParent = dirname(anchor)
  const require = createRequire(join(root, 'package.json'))
  for (const base of [anchor, anchorParent]) {
    try {
      return pathToFileURL(require.resolve('@deepseek-ai/dsh-plugin-market-index', { paths: [base] })).href
    } catch {
      /* try the next anchor */
    }
  }
  return null
}

const validatorUrl = resolveValidator()
if (!validatorUrl) {
  console.error('Cannot resolve @deepseek-ai/dsh-plugin-market-index from DSH_INSTALL_DIR.')
  console.error('Run this inside a DSH shell, or set DSH_INSTALL_DIR to the dsh package directory.')
  process.exit(2)
}

const { parseMarketIndex, marketInstallTarget, MarketIndexError } = await import(validatorUrl)

const raw = await readFile(indexPath, 'utf8')
const value = JSON.parse(raw)
const indexUrl = 'https://example.invalid/market/index.json'

try {
  const index = parseMarketIndex(value, indexUrl)
  console.log(`index OK: ${index.plugins.length} plugin(s), title=${JSON.stringify(index.title)}`)
  for (const plugin of index.plugins) {
    console.log(`  ${plugin.name}: ${plugin.versions.length} version(s), icon=${plugin.icon ?? 'none'}`)
    for (const version of plugin.versions) {
      const target = marketInstallTarget(plugin.name, version)
      console.log(`    ${version.version} -> ${target.spec}${target.registry ? ` (registry ${target.registry})` : ''}`)
    }
  }
} catch (error) {
  if (error instanceof MarketIndexError) {
    console.error(`index INVALID at ${error.path}: ${error.reason}`)
    process.exit(1)
  }
  throw error
}
