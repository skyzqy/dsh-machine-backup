/**
 * Archived conversations are left out of a backup by default.
 *
 * The rule spans two places that must agree: the registry says which Sessions
 * are archived, and the file names on disk say which directory that is. A
 * mismatch (the registry's `session-` prefix, or case) silently matches nothing
 * and the backup quietly carries everything — which is what this test is here
 * to catch.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { createBackup } from '../lib/backup.js'
import { openZip } from '../lib/zip.js'
import { encodeGroupName, readArchivedSessionIds } from '../lib/scan.js'

async function writeTree(root, files) {
  for (const [relative, content] of Object.entries(files)) {
    const full = join(root, ...relative.split('/'))
    await fsp.mkdir(join(full, '..'), { recursive: true })
    await fsp.writeFile(full, content)
  }
}

/**
 * One workspace holding three Sessions: two live, one archived. The archived id
 * is written with the `session-` prefix the registry uses, while the bare form
 * is used elsewhere, so both spellings are exercised.
 */
async function machine(root) {
  const home = join(root, '.dsh')
  const profile = join(home, 'profiles', 'desktop')
  const project = join(root, 'projects', 'demo')
  const group = encodeGroupName(project)
  await writeTree(home, {
    'storages/workspace.json': JSON.stringify({
      global: {
        defaultWorkspaceId: 'a',
        workspaceIds: ['a'],
        archivedSessionIds: ['session-archived-one'],
        pinnedSessionIds: [],
      },
      tables: {
        workspaces: {
          a: { path: project, title: 'demo', sessionIds: ['live-one', 'live-two', 'archived-one'] },
        },
      },
    }),
    [`sessions/${group}/session-live-one/session.v4.jsonl.zstd`]: 'live one',
    [`sessions/${group}/session-live-two/session.v4.jsonl.zstd`]: 'live two',
    [`sessions/${group}/session-archived-one/session.v4.jsonl.zstd`]: 'archived payload',
  })
  await writeTree(profile, {
    'package.json': JSON.stringify({ name: 'dsh-profile-desktop', dsh: { profile: { bundles: [] } } }),
  })
  return { home, profile, project, group }
}

function envFor(m) {
  return { DSH_HOME: m.home, DSH_PROFILE_DIR: m.profile, DSH_PROFILE: 'desktop' }
}

/** Every entry name in an archive. */
async function entriesOf(path) {
  const zip = await openZip(path)
  try {
    return zip.entries.map((entry) => entry.name)
  } finally {
    await zip.close()
  }
}

test('the registry archive set is read with both id spellings', async () => {
  const root = await fsp.mkdtemp(join(tmpdir(), 'dsharch-'))
  try {
    const m = await machine(root)
    const archived = await readArchivedSessionIds(m.home)
    assert.equal(archived.has('archived-one'), true, 'the session- prefix is stripped')
    assert.equal(archived.has('live-one'), false)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('archived conversations are left out of a backup', async () => {
  const root = await fsp.mkdtemp(join(tmpdir(), 'dsharch-'))
  try {
    const m = await machine(root)
    const dest = join(root, 'out')
    const result = await createBackup({
      env: envFor(m),
      settings: { maxFileMB: 64 },
      destDir: dest,
      target: 'local',
      scope: { settings: true, sessions: true, attachments: false, data: true, projects: false, credentials: false },
    })
    const names = await entriesOf(result.path)
    assert.ok(names.some((name) => name.includes('session-live-one')), 'a live session travels')
    assert.ok(names.some((name) => name.includes('session-live-two')), 'the other live session travels')
    assert.ok(!names.some((name) => name.includes('session-archived-one')), 'the archived session does not')

    // The run says so, rather than dropping it silently.
    assert.ok(
      result.warnings.some((line) => line.includes('归档')),
      `expected an archived-session note, got ${JSON.stringify(result.warnings)}`,
    )
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('the archived-session rule can be opted out of', async () => {
  const root = await fsp.mkdtemp(join(tmpdir(), 'dsharch-'))
  try {
    const m = await machine(root)
    const dest = join(root, 'out')
    const result = await createBackup({
      env: envFor(m),
      settings: { maxFileMB: 64 },
      destDir: dest,
      target: 'local',
      scope: { settings: true, sessions: true, attachments: false, data: true, projects: false, credentials: false },
      includeArchived: true,
    })
    const names = await entriesOf(result.path)
    assert.ok(names.some((name) => name.includes('session-archived-one')), 'archived travels when asked for')
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('the archive records whether archived conversations were carried', async () => {
  const root = await fsp.mkdtemp(join(tmpdir(), 'dsharch-'))
  try {
    const m = await machine(root)
    const scope = { settings: true, sessions: true, attachments: false, data: true, projects: false, credentials: false }

    const excluded = await createBackup({ env: envFor(m), settings: { maxFileMB: 64 }, destDir: join(root, 'a'), target: 'local', scope })
    const included = await createBackup({ env: envFor(m), settings: { maxFileMB: 64 }, destDir: join(root, 'b'), target: 'local', scope, includeArchived: true })

    const readManifest = async (path) => {
      const zip = await openZip(path)
      try {
        const entry = zip.entries.find((item) => item.name === 'harness-backup.json')
        return JSON.parse((await zip.read(entry)).toString('utf8'))
      } finally {
        await zip.close()
      }
    }
    assert.equal((await readManifest(excluded.path)).includeArchived, false)
    assert.equal((await readManifest(included.path)).includeArchived, true)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})
