/**
 * Check that the documentation and the distributed manifests agree.
 *
 * Drift between these is silent and expensive: an index that points at a commit
 * whose README teaches the wrong install command still passes the market
 * validator, and the person following it gets a 404 from npm.
 *
 *   node scripts/check-docs.mjs
 *
 * Exits non-zero on the first disagreement, listing every one it found.
 */
import { readFileSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const read = (name) => readFileSync(join(root, name), 'utf8')

const manifest = JSON.parse(read('package.json'))
const index = JSON.parse(read('market/index.json'))
const readme = read('README.md')

const plugin = index.plugins[0]
const version = plugin.versions[0]

const failures = []
const check = (label, condition, detail = '') => {
  if (!condition) failures.push(detail === '' ? label : `${label} (${detail})`)
}

// The two manifests describe one package, so they must not disagree.
check('package.json version matches the index', manifest.version === version.version, `${manifest.version} vs ${version.version}`)
check('engines.dsh matches between manifests', manifest.engines.dsh === version.engines.dsh, `${manifest.engines.dsh} vs ${version.engines.dsh}`)

// The index distributes from Git, so it must pin a real, lowercase commit.
check('index source is git', version.source.type === 'git', version.source.type)
check('index commit is a lowercase 40-hex SHA', /^[0-9a-f]{40}$/.test(version.source.commit), version.source.commit)
const repoUrl = manifest.repository.url.replace(/^git\+/, '').replace(/\.git$/, '')
check('index url matches the repository', version.source.url === repoUrl, `${version.source.url} vs ${repoUrl}`)

// Every full SHA quoted in the README must be a commit that exists and ships
// this same version. It need not equal the index commit: a commit cannot contain
// its own hash, so the documented command and the index necessarily name
// different commits once the documentation itself changes. Update detection does
// not care, because it compares repository origins, not commit ids.
//
// Both edges are asserted so a 40-character window inside a longer hash (the
// release tarball's SHA-256, for instance) is not mistaken for a commit id.
const quoted = [...new Set(readme.match(/(?<![0-9a-fA-F])[0-9a-f]{40}(?![0-9a-fA-F])/g) ?? [])]
for (const sha of quoted) {
  let declared
  try {
    declared = execFileSync('git', ['show', `${sha}:package.json`], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
  } catch {
    check('README SHA exists in the repository', false, sha)
    continue
  }
  check(
    `README SHA ${sha.slice(0, 7)} ships version ${manifest.version}`,
    JSON.parse(declared).version === manifest.version,
    JSON.parse(declared).version,
  )
}

// The plugin is distributed through Git only.
check('README documents no npm publishing step', !/npm publish/.test(readme))

// Files the runtime and the store card need must ship.
for (const required of ['index.js', 'client.js', 'cordis.patch.yml', 'icon.svg', 'assets/icon-180.png', 'README.md', 'LICENSE', 'lib', 'locale/*.json']) {
  check(`files whitelist includes ${required}`, manifest.files.includes(required))
}

// The manifest icon is read through an exported package.json.
check('exports includes ./package.json', Object.keys(manifest.exports ?? {}).includes('./package.json'))
const iconPath = String(manifest.icon ?? '').replace(/^\.\//, '')
check('manifest icon is a relative path', iconPath !== '' && !/^(?:[A-Za-z]:|[/\\])/.test(iconPath) && !iconPath.includes('://'), iconPath)
check('manifest icon exists', existsSync(join(root, iconPath)), iconPath)

// The entry point must not import a module that was left out of the package.
const entry = read('index.js')
for (const [, relative] of entry.matchAll(/from '\.\/(lib\/[a-z]+\.js)'/g)) {
  check(`imported module ships: ${relative}`, existsSync(join(root, relative)))
}

// A relative Markdown link only works in the repository. The README also ships
// inside the package, where anything outside the files whitelist is absent, so a
// relative link there is broken for every reader of the installed copy.
const links = [...readme.matchAll(/\]\((?!https?:|#|mailto:)([^)]+)\)/g)].map((m) => m[1])
for (const link of links) {
  const target = link.split('#')[0]
  check(`relative README link points at a shipped file: ${target}`, existsSync(join(root, target)))
  const shipped = manifest.files.some((pattern) => {
    const prefix = pattern.replace(/\/\*.*$/, '')
    return target === prefix || target.startsWith(`${prefix}/`) || target.startsWith(pattern.replace(/\*/g, ''))
  })
  check(`relative README link stays inside the package: ${target}`, shipped)
}

if (failures.length === 0) {
  console.log(`docs OK: ${quoted.length} quoted SHA(s), version ${manifest.version}, engines ${manifest.engines.dsh}`)
  process.exit(0)
}
console.error(`${failures.length} disagreement(s):`)
for (const failure of failures) console.error(`  - ${failure}`)
process.exit(1)
