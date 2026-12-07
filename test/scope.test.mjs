/**
 * The content scope actually decides what is packed.
 *
 * A checkbox that changes nothing is worse than no checkbox, so each bucket is
 * proven to include and exclude its own files.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { createBackup } from '../lib/backup.js'
import { openZip } from '../lib/zip.js'
import { defaultScope, normalizeScope } from '../lib/scope.js'

async function writeTree(root, files) {
  for (const [relative, content] of Object.entries(files)) {
    const full = join(root, ...relative.split('/'))
    await fsp.mkdir(join(full, '..'), { recursive: true })
    await fsp.writeFile(full, content)
  }
}

async function machine(root) {
  const home = join(root, '.dsh')
  const profile = join(home, 'profiles', 'desktop')
  const project = join(root, 'proj')
  await writeTree(home, {
    'storages/workspace.json': JSON.stringify({ tables: { workspaces: { w: { path: project, title: 'p' } } } }),
    'storages/schedule.json': '{"tasks":[]}',
    'sessions/g/s1/session.v4.jsonl.zstd': 'session-bytes',
    'attachments/aa/bb': 'attachment-bytes',
    '.credentials.yaml': 'version: 1\nrefs:\n  K: v\n',
  })
  await writeTree(profile, {
    'package.json': JSON.stringify({ name: 'dsh-profile-desktop', dsh: { profile: { bundles: [] } } }),
    'cordis.patch.yml': '- id: a\n',
    'node_modules/plugin/index.js': 'export function apply() {}',
  })
  await writeTree(project, { 'doc.md': '# doc' })
  return { root, home, profile, project }
}

function envFor(m) {
  return { DSH_HOME: m.home, DSH_PROFILE_DIR: m.profile, DSH_PROFILE: 'desktop' }
}

async function namesOf(path) {
  const reader = await openZip(path)
  const names = reader.entries.map((e) => e.name)
  await reader.close()
  return names
}

test('defaults carry everything except projects and credentials', () => {
  const scope = defaultScope()
  assert.equal(scope.settings, true)
  assert.equal(scope.sessions, true)
  assert.equal(scope.attachments, true)
  assert.equal(scope.data, true)
  assert.equal(scope.projects, false)
  assert.equal(scope.credentials, false)
})

test('settings can never be turned off', () => {
  const scope = normalizeScope({ settings: false, sessions: false })
  assert.equal(scope.settings, true, 'forced on')
  assert.equal(scope.sessions, false)
})

test('each bucket decides independently what is packed', async () => {
  const root = await fsp.mkdtemp(join(tmpdir(), 'dshscope-'))
  try {
    const m = await machine(root)

    // 1. Everything on.
    const full = await createBackup({
      env: envFor(m),
      settings: { maxFileMB: 64 },
      destDir: join(root, 'out'),
      target: 'local',
      scope: { settings: true, sessions: true, attachments: true, data: true, projects: true, credentials: true },
    })
    const fullNames = await namesOf(full.path)
    assert.ok(fullNames.includes('home/sessions/g/s1/session.v4.jsonl.zstd'))
    assert.ok(fullNames.includes('home/attachments/aa/bb'))
    assert.ok(fullNames.includes('home/storages/schedule.json'))
    assert.ok(fullNames.includes('profile/package.json'))
    assert.ok(fullNames.includes('installs/plugin/index.js'))
    assert.ok(fullNames.some((n) => n.startsWith('projects/')))
    assert.ok(fullNames.includes('home/.credentials.yaml'))

    // 2. Sessions off: only that bucket disappears.
    const noSessions = await createBackup({
      env: envFor(m),
      settings: { maxFileMB: 64 },
      destDir: join(root, 'out2'),
      target: 'local',
      scope: { settings: true, sessions: false, attachments: true, data: true, projects: false, credentials: false },
    })
    const noSessionNames = await namesOf(noSessions.path)
    assert.ok(!noSessionNames.some((n) => n.startsWith('home/sessions/')), 'sessions excluded')
    assert.ok(noSessionNames.includes('home/attachments/aa/bb'), 'attachments still there')
    assert.ok(noSessionNames.includes('home/storages/schedule.json'), 'data still there')
    assert.ok(noSessionNames.includes('profile/package.json'), 'settings still there')

    // 3. Settings-only: the profile still travels, nothing personal does.
    const settingsOnly = await createBackup({
      env: envFor(m),
      settings: { maxFileMB: 64 },
      destDir: join(root, 'out3'),
      target: 'local',
      scope: { settings: true, sessions: false, attachments: false, data: false, projects: false, credentials: false },
    })
    const minimal = await namesOf(settingsOnly.path)
    assert.ok(minimal.includes('profile/package.json'))
    assert.ok(minimal.includes('installs/plugin/index.js'))
    assert.ok(!minimal.some((n) => n.startsWith('home/sessions/')))
    assert.ok(!minimal.some((n) => n.startsWith('home/attachments/')))
    assert.ok(!minimal.some((n) => n.startsWith('home/storages/')))
    assert.ok(!minimal.includes('home/.credentials.yaml'))
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('the manifest records the scope so a restore knows what is inside', async () => {
  const root = await fsp.mkdtemp(join(tmpdir(), 'dshscope-'))
  try {
    const m = await machine(root)
    const result = await createBackup({
      env: envFor(m),
      settings: { maxFileMB: 64 },
      destDir: join(root, 'out'),
      target: 'local',
      scope: { settings: true, projects: true },
    })
    const { inspect } = await import('../lib/backup.js')
    const info = await inspect(result.path)
    assert.equal(info.manifest.scope.projects, true)
    assert.equal(info.manifest.includeProjects, true)
    assert.equal(info.manifest.includeCredentials, false)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('the per-scope breakdown measures each bucket on its own', async () => {
  const root = await fsp.mkdtemp(join(tmpdir(), 'dshscope-'))
  try {
    const m = await machine(root)
    const { estimateByScope } = await import('../lib/backup.js')
    const data = await estimateByScope(envFor(m), { maxFileMB: 64 }, { destDir: join(root, 'out') })
    const byKey = Object.fromEntries(data.rows.map((row) => [row.key, row]))

    // Settings alone must be non-zero: the profile config and plugin code.
    assert.ok(byKey.settings.files > 0, 'settings has files')
    // Each bucket reports only its own files, so they are not all the same.
    assert.ok(byKey.sessions.files > 0, 'sessions counted separately')
    assert.ok(byKey.attachments.files > 0, 'attachments counted separately')
    assert.ok(byKey.projects.files > 0, 'projects counted separately')
    const totals = new Set(data.rows.map((row) => row.files))
    assert.ok(totals.size > 1, 'buckets do not all report the running total')
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('a bucket that is off contributes nothing, whatever the others say', async () => {
  const root = await fsp.mkdtemp(join(tmpdir(), 'dshscope-'))
  try {
    const m = await machine(root)
    const { plan } = await import('../lib/scan.js')
    const { exactScope } = await import('../lib/scope.js')

    const onlySettings = await plan(envFor(m), { scope: exactScope({ settings: true }), exact: true })
    const homeFiles = onlySettings.sections.find((s) => s.kind === 'home').tree.files.map((f) => f.relative)
    assert.ok(!homeFiles.some((n) => n.startsWith('sessions/')), 'no sessions')
    assert.ok(!homeFiles.some((n) => n.startsWith('attachments/')), 'no attachments')
    assert.ok(!homeFiles.some((n) => n.includes('.credentials.yaml')), 'no credentials')
    assert.ok(onlySettings.sections.every((s) => s.kind !== 'project'), 'no project sections')

    const withSessions = await plan(envFor(m), { scope: exactScope({ settings: true, sessions: true }), exact: true })
    const withNames = withSessions.sections.find((s) => s.kind === 'home').tree.files.map((f) => f.relative)
    assert.ok(withNames.some((n) => n.startsWith('sessions/')), 'sessions appear when ticked')
    assert.ok(!withNames.some((n) => n.startsWith('attachments/')), 'attachments stay out')
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})
