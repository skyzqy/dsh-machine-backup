/**
 * A backup carries what the workspace list shows, and nothing it hides.
 *
 * Two distinct hiding mechanisms are exercised here because they live in
 * different places and fail differently:
 *
 *   - a *conversation* is archived by id, in `global.archivedSessionIds`;
 *   - a *workspace* is hidden by dropping it from `global.workspaceIds` while its
 *     `tables.workspaces` record stays behind.
 *
 * Missing the first leaves archived chats in the archive; missing the second
 * resurrects a project the person removed from the sidebar. Both are silent, so
 * each has an assertion of its own.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { createBackup } from '../lib/backup.js'
import { openZip } from '../lib/zip.js'
import { encodeGroupName, readWorkspaces } from '../lib/scan.js'

async function writeTree(root, files) {
  for (const [relative, content] of Object.entries(files)) {
    const full = join(root, ...relative.split('/'))
    await fsp.mkdir(join(full, '..'), { recursive: true })
    await fsp.writeFile(full, content)
  }
}

const SCOPE = { settings: true, sessions: true, attachments: false, data: true, projects: true, credentials: false }

/**
 * One visible workspace and one that was removed from the list. The visible one
 * holds a live conversation and an archived one; the hidden one holds a single
 * conversation that must not travel.
 */
async function machine(root) {
  const home = join(root, '.dsh')
  const profile = join(home, 'profiles', 'desktop')
  const shown = join(root, 'shown')
  const hidden = join(root, 'hidden')
  const shownGroup = encodeGroupName(shown)
  const hiddenGroup = encodeGroupName(hidden)

  await writeTree(home, {
    'storages/workspace.json': JSON.stringify({
      global: {
        workspaceIds: ['w-shown'],
        archivedSessionIds: ['session-archived-one'],
        pinnedSessionIds: [],
      },
      tables: {
        workspaces: {
          'w-shown': { path: shown, title: 'shown', sessionIds: ['live', 'archived-one'] },
          'w-hidden': { path: hidden, title: 'hidden', sessionIds: ['ghost'] },
        },
      },
    }),
    [`sessions/${shownGroup}/session-live/session.v4.jsonl.zstd`]: 'live',
    [`sessions/${shownGroup}/session-archived-one/session.v4.jsonl.zstd`]: 'archived',
    [`sessions/${hiddenGroup}/session-ghost/session.v4.jsonl.zstd`]: 'ghost',
  })
  await writeTree(profile, {
    'package.json': JSON.stringify({ name: 'dsh-profile-desktop', dsh: { profile: { bundles: [] } } }),
  })
  await writeTree(shown, { 'doc.md': '# shown' })
  await writeTree(hidden, { 'secret.md': '# hidden' })
  return { home, profile, shown, hidden }
}

const envFor = (m) => ({ DSH_HOME: m.home, DSH_PROFILE_DIR: m.profile, DSH_PROFILE: 'desktop' })

async function namesOf(path) {
  const zip = await openZip(path)
  try {
    return zip.entries.map((entry) => entry.name)
  } finally {
    await zip.close()
  }
}

test('a workspace missing from the visible list is not a project to carry', async () => {
  const root = await fsp.mkdtemp(join(tmpdir(), 'dshvis-'))
  try {
    const m = await machine(root)
    const workspaces = await readWorkspaces(m.home)
    assert.equal(workspaces.length, 1)
    assert.equal(workspaces[0].path, m.shown)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('a backup carries the shown workspace and leaves the hidden one out', async () => {
  const root = await fsp.mkdtemp(join(tmpdir(), 'dshvis-'))
  try {
    const m = await machine(root)
    const result = await createBackup({
      env: envFor(m),
      settings: { maxFileMB: 64 },
      destDir: join(root, 'out'),
      target: 'local',
      scope: SCOPE,
    })
    const names = await namesOf(result.path)

    assert.ok(names.some((n) => n.includes('session-live')), 'the live conversation travels')
    assert.ok(names.some((n) => n.includes('projects/001/doc.md')), 'the shown project travels')
    assert.ok(!names.some((n) => n.includes('session-archived-one')), 'the archived one does not')
    assert.ok(!names.some((n) => n.includes('session-ghost')), 'the hidden workspace conversation does not')
    assert.ok(!names.some((n) => n.includes('secret.md')), 'the hidden project folder does not')

    // Both exclusions are reported rather than applied silently.
    assert.ok(result.warnings.some((line) => line.includes('归档')), 'archived note present')
    assert.ok(result.warnings.some((line) => line.includes('移除')), 'hidden-workspace note present')
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('opting in restores archived conversations and hidden workspaces together', async () => {
  const root = await fsp.mkdtemp(join(tmpdir(), 'dshvis-'))
  try {
    const m = await machine(root)
    const result = await createBackup({
      env: envFor(m),
      settings: { maxFileMB: 64 },
      destDir: join(root, 'out'),
      target: 'local',
      scope: SCOPE,
      includeArchived: true,
    })
    const names = await namesOf(result.path)
    assert.ok(names.some((n) => n.includes('session-archived-one')), 'archived travels when asked')
    assert.ok(names.some((n) => n.includes('session-ghost')), 'hidden workspace travels when asked')
    // Projects still follow the visible list: an explicit archive request is
    // about conversations, not about resurrecting a removed project folder.
    assert.ok(!names.some((n) => n.includes('secret.md')), 'the hidden project folder stays out')
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('a registry with no visible list is trusted rather than emptied', async () => {
  const root = await fsp.mkdtemp(join(tmpdir(), 'dshvis-'))
  try {
    const home = join(root, '.dsh')
    const profile = join(home, 'profiles', 'desktop')
    const project = join(root, 'p')
    await writeTree(home, {
      // No `global.workspaceIds`: an older registry, or one written by a version
      // that did not keep the list. Treating every record as hidden would drop
      // the whole bucket without saying so.
      'storages/workspace.json': JSON.stringify({
        tables: { workspaces: { only: { path: project, title: 'only', sessionIds: ['one'] } } },
      }),
      'sessions/g/session-one/session.v4.jsonl.zstd': 'one',
    })
    await writeTree(profile, {
      'package.json': JSON.stringify({ name: 'dsh-profile-desktop', dsh: { profile: { bundles: [] } } }),
    })
    await writeTree(project, { 'a.md': '# a' })

    const workspaces = await readWorkspaces(home)
    assert.equal(workspaces.length, 1, 'the record is treated as visible')

    const result = await createBackup({
      env: envFor({ home, profile }),
      settings: { maxFileMB: 64 },
      destDir: join(root, 'out'),
      target: 'local',
      scope: SCOPE,
    })
    const names = await namesOf(result.path)
    assert.ok(names.some((n) => n.includes('session-one')), 'its conversation still travels')
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})
