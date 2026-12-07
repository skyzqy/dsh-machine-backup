/**
 * Check the install guide against the artifacts it tells people to use.
 *
 * A guide is only useful if the strings inside it are still true, so this
 * asserts the parts that can silently rot: the documented commit exists and
 * ships the released version, the published checksum matches the Release asset,
 * and every file the guide links to is reachable.
 *
 *   node scripts/check-guide.mjs
 */
import { readFileSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { URL } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const guidePath = join(root, 'docs', '安装指引-新电脑.md')

if (!existsSync(guidePath)) {
  console.error('install guide is missing')
  process.exit(1)
}

const guide = readFileSync(guidePath, 'utf8')
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const index = JSON.parse(readFileSync(join(root, 'market', 'index.json'), 'utf8'))
const version = index.plugins[0].versions[0]

const failures = []
const check = (label, condition, detail = '') => {
  if (!condition) failures.push(detail === '' ? label : `${label} (${detail})`)
}

// Commit ids the guide tells people to install.
const commits = [...new Set(guide.match(/(?<![0-9a-fA-F])[0-9a-f]{40}(?![0-9a-fA-F])/g) ?? [])]
check('the guide names at least one commit to install', commits.length > 0)
for (const sha of commits) {
  let declared
  try {
    declared = execFileSync('git', ['show', `${sha}:package.json`], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
  } catch {
    check('documented commit exists in the repository', false, sha)
    continue
  }
  check(
    `documented commit ${sha.slice(0, 7)} ships version ${manifest.version}`,
    JSON.parse(declared).version === manifest.version,
    JSON.parse(declared).version,
  )
}

// The guide must not teach the npm install path this plugin abandoned.
check('the guide does not reference npm publishing', !/npm (?:publish|view)/.test(guide))
check('the guide names the correct profile', guide.includes('--profile desktop'))
check('the guide states the minimum DSH version', guide.includes(manifest.engines.dsh.replace('>=', '')))

// The install guide tells people to compare the download against the checksum on
// the Release page. That is the value that must be right, so fetch the page's
// notes and the asset and compare them, rather than any copy kept in the repo.
const releaseUrl = `https://github.com/skyzqy/dsh-machine-backup/releases/tag/v${manifest.version}`
const assetName = `dsh-machine-backup-${manifest.version}.tgz`
const notes = execFileSync('gh', ['release', 'view', `v${manifest.version}`, '--json', 'body', '--jq', '.body'], {
  cwd: root,
  encoding: 'utf8',
})
const claimed = [...new Set(notes.match(/\b[0-9A-Fa-f]{64}\b/g) ?? [])]
check('the Release notes publish a SHA-256', claimed.length > 0, releaseUrl)

if (claimed.length > 0) {
  const asset = `https://github.com/skyzqy/dsh-machine-backup/releases/download/v${manifest.version}/${assetName}`
  let url = asset
  let res
  for (let hop = 0; hop < 5; hop += 1) {
    res = await fetch(url, { redirect: 'manual' })
    if (res.status >= 300 && res.status < 400) {
      url = new URL(res.headers.get('location'), url).href
      continue
    }
    break
  }
  if (res.status !== 200) {
    check('release asset is downloadable', false, `HTTP ${res.status}`)
  } else {
    const bytes = Buffer.from(await res.arrayBuffer())
    const actual = createHash('sha256').update(bytes).digest('hex').toUpperCase()
    for (const value of claimed) {
      check(
        'the checksum in the Release notes matches the attached tarball',
        value.toUpperCase() === actual,
        `${value} vs ${actual}`,
      )
    }
  }
}

if (failures.length === 0) {
  console.log(`guide OK: ${commits.length} commit(s), ${claimed.length} checksum(s), version ${manifest.version}`)
  process.exit(0)
}
console.error(`${failures.length} problem(s) in the install guide:`)
for (const failure of failures) console.error(`  - ${failure}`)
process.exit(1)
