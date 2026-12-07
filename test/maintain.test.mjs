/**
 * Restore-to-initial, against a throwaway harness tree.
 *
 * The operation destroys data, so the test proves four things: what it removes,
 * what it keeps, that a safety archive exists first, and that it refuses to run
 * when that archive cannot be written.
 *
 * Session *deletion* is deliberately not part of this surface: the panel offers
 * restoring the machine, not deleting conversations.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { resetToInitial, initialBundles } from '../lib/maintain.js'
import { encodeGroupName } from '../lib/scan.js'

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
