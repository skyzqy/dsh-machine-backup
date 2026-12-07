/**
 * Reset and cleanup, against a throwaway harness tree.
 *
 * Both operations destroy data, so the test proves three things for each:
 * what it removes, what it keeps, and that a safety archive exists first.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { resetToInitial, listWorkspaceSessions, inspectWorkspaceSessions, deleteWorkspaceSessions, encodeGroupName, initialBundles } from '../lib/maintain.js'

async function writeTree(root, files) {
  for (const [relative, content] of Object.entries(files)) {
    const full = join(root, ...relative.split('/'))
    await fsp.mkdir(join(full, '..'), { recursive: true })
    await fsp.writeFile(full, content)
  }
}

const exists = (p) => fsp.stat(p).then(() => true, () => false)

/** A machine with sessions, plugins, settings and plugin data. */
async function machine(root) {
  const home = join(root, '.dsh')
  const profile = join(home, 'profiles', 'desktop')
  const projectPath = join(root, 'myproject')
  const groupName = encodeGroupName(projectPath)
  await writeTree(home, {
    'storages/workspace.json': JSON.stringify({
      global: {
        defaultWorkspaceId: 'w1',
        workspaceIds: ['w1'],
        archivedSessionIds: ['s1'],
        pinnedSessionIds: [],
      },
      tables: {
        workspaces: {
          w1: { path: projectPath, title: 'demo', sessionIds: ['s1', 's2'] },
        },
      },
    }),
    'storages/schedule.json': '{"tasks":[]}',
    'attachments/aa/bb': 'attachment',
    'sessions/keep-group/s1/session.v4.jsonl.zstd': 'session one',
    [`sessions/${groupName}/session-s1/session.v4.jsonl.zstd`]: 'session one',
    [`sessions/${groupName}/session-s2/session.v4.jsonl.zstd`]: 'session two',
  })
  await writeTree(profile, {
    'package.json': JSON.stringify({
      name: 'dsh-profile-desktop',
      dependencies: { 'third-party-plugin': '1.0.0' },
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', 'third-party-plugin'] } },
    }),
    'cordis.patch.yml': '- id: ui-theme\n  config:\n    fontSize: 40\n',
    'cordis.yml': '[]\n',
    'node_modules/third-party-plugin/index.js': 'export function apply() {}',
    '.plugin-manager/logs/x.log': 'log',
  })
  return { root, home, profile, projectPath }
}

function envFor(m) {
  return { DSH_HOME: m.home, DSH_PROFILE_DIR: m.profile, DSH_PROFILE: 'desktop' }
}

test('session groups encode like DSH writes them', () => {
  assert.equal(encodeGroupName('E:\\中国宏观经济分析框架'), '--E-~4E2D~56FD~5B8F~89C2~7ECF~6D4E~5206~6790~6846~67B6--')
  assert.equal(encodeGroupName('E:\\01宏观经济'), '--E-01~5B8F~89C2~7ECF~6D4E--')
  assert.equal(encodeGroupName('E:\\dsh同步插件'), '--E-dsh~540C~6B65~63D2~4EF6--')
})

test('a workspace lists only the sessions its registry names', async () => {
  const root = await fsp.mkdtemp(join(tmpdir(), 'dshclean-'))
  try {
    const m = await machine(root)
    const list = await listWorkspaceSessions(envFor(m))
    assert.equal(list.workspaces.length, 1)
    assert.equal(list.workspaces[0].sessions.length, 2)

    const preview = await inspectWorkspaceSessions(envFor(m), 'w1')
    assert.equal(preview.sessions.length, 2, 'both session dirs found')
    assert.ok(preview.bytes > 0)
    assert.equal(preview.missing.length, 0)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('deleting a workspace removes its sessions and drops the registry entry', async () => {
  const root = await fsp.mkdtemp(join(tmpdir(), 'dshclean-'))
  try {
    const m = await machine(root)
    const groupName = encodeGroupName(m.projectPath)

    const result = await deleteWorkspaceSessions({
      env: envFor(m),
      workspaceId: 'w1',
      deleteWorkspace: true,
    })
    assert.equal(result.sessions, 2)
    assert.ok(result.removedFiles > 0)
    assert.equal(result.registryChanged, true)

    assert.equal(await exists(join(m.home, 'sessions', groupName)), false, 'session group removed')
    // An unrelated workspace's sessions are untouched.
    assert.equal(await exists(join(m.home, 'sessions', 'keep-group', 's1')), true)

    const registry = JSON.parse(await fsp.readFile(join(m.home, 'storages', 'workspace.json'), 'utf8'))
    assert.equal(registry.tables.workspaces.w1, undefined)
    assert.deepEqual(registry.global.workspaceIds, [])
    assert.deepEqual(registry.global.archivedSessionIds, [], 'archived ids for removed sessions dropped')
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('deleting only the sessions keeps the workspace entry', async () => {
  const root = await fsp.mkdtemp(join(tmpdir(), 'dshclean-'))
  try {
    const m = await machine(root)
    const result = await deleteWorkspaceSessions({ env: envFor(m), workspaceId: 'w1', deleteWorkspace: false })
    assert.equal(result.registryChanged, true)

    const registry = JSON.parse(await fsp.readFile(join(m.home, 'storages', 'workspace.json'), 'utf8'))
    assert.ok(registry.tables.workspaces.w1, 'workspace stays registered')
    // Its session ids are also cleared so the sidebar does not show ghosts.
    assert.deepEqual(registry.tables.workspaces.w1.sessionIds, [])
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('restore-to-initial rebuilds the profile and clears personal data', async () => {
  const root = await fsp.mkdtemp(join(tmpdir(), 'dshreset-'))
  try {
    const m = await machine(root)
    const safetyDir = join(root, 'safety')

    const result = await resetToInitial({
      env: envFor(m),
      settings: { maxFileMB: 64 },
      safetyBackup: true,
      destDirForSafety: safetyDir,
      keepSessions: false,
    })
    assert.equal(result.ok, true)
    assert.ok(result.safety?.path, 'a safety archive was written first')
    assert.ok(await exists(result.safety.path))

    // The manifest is rebuilt from the shipped composition: no third-party rows.
    const manifest = JSON.parse(await fsp.readFile(join(m.profile, 'package.json'), 'utf8'))
    assert.deepEqual(manifest.dependencies, {})
    assert.ok(!manifest.dsh.profile.bundles.includes('third-party-plugin'))
    assert.ok(manifest.dsh.profile.bundles.includes('@deepseek-ai/dsh-base'))

    // The user's patch layers and installed plugins are gone.
    assert.equal(await exists(join(m.profile, 'cordis.patch.yml')), false)
    assert.equal(await exists(join(m.profile, 'cordis.yml')), false)
    assert.equal(await exists(join(m.profile, 'node_modules')), false)

    // Personal data is cleared.
    assert.equal(await exists(join(m.home, 'sessions')), false)
    assert.equal(await exists(join(m.home, 'attachments')), false)
    assert.equal(await exists(join(m.home, 'storages')), false)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('restore-to-initial can keep conversations', async () => {
  const root = await fsp.mkdtemp(join(tmpdir(), 'dshreset-'))
  try {
    const m = await machine(root)
    const result = await resetToInitial({
      env: envFor(m),
      settings: { maxFileMB: 64 },
      safetyBackup: false,
      keepSessions: true,
    })
    assert.deepEqual(result.kept.sort(), ['attachments', 'sessions'])
    assert.equal(await exists(join(m.home, 'sessions')), true, 'sessions survive')
    assert.equal(await exists(join(m.home, 'attachments')), true, 'attachments survive')
    // Configuration is still reset.
    const manifest = JSON.parse(await fsp.readFile(join(m.profile, 'package.json'), 'utf8'))
    assert.deepEqual(manifest.dependencies, {})
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('a reset refuses to run when the safety archive cannot be written', async () => {
  const root = await fsp.mkdtemp(join(tmpdir(), 'dshreset-'))
  try {
    const m = await machine(root)
    // A path that cannot be created: a file where a directory must go.
    const blocked = join(root, 'blocked')
    await fsp.writeFile(blocked, 'not a directory')
    await assert.rejects(
      () => resetToInitial({
        env: envFor(m),
        settings: { maxFileMB: 64 },
        safetyBackup: true,
        destDirForSafety: join(blocked, 'nested'),
      }),
      /安全备份/,
    )
    // Nothing was destroyed.
    assert.equal(await exists(join(m.profile, 'cordis.patch.yml')), true)
    assert.equal(await exists(join(m.home, 'sessions')), true)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('initial bundles always name the two every profile needs', async () => {
  const { bundles } = await initialBundles({ DSH_INSTALL_DIR: '' })
  assert.ok(bundles.includes('@deepseek-ai/dsh-base'))
  assert.ok(bundles.includes('@deepseek-ai/dsh-web-app'))
})
