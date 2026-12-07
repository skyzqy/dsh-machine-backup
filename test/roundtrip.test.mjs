/**
 * Local round-trip test for the backup engine.
 *
 * Creates a fake harness tree, backs it up, restores it into a second fake
 * machine, and compares the files. Run with the harness Node:
 *   ELECTRON_RUN_AS_NODE=1 <node> --test test/roundtrip.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { createBackup, restore, inspect, listBackups } from '../lib/backup.js'
import { createZip, openZip } from '../lib/zip.js'

async function writeTree(root, files) {
  for (const [relative, content] of Object.entries(files)) {
    const full = join(root, ...relative.split('/'))
    await fsp.mkdir(join(full, '..'), { recursive: true })
    await fsp.writeFile(full, content)
  }
}

async function machine(root, projectRoot) {
  const home = join(root, '.dsh')
  const profile = join(home, 'profiles', 'desktop')
  const project = projectRoot ?? join(root, 'projects', 'demo')
  await writeTree(home, {
    'storages/workspace.json': JSON.stringify({
      tables: { workspaces: { a: { path: project, title: 'demo' } } },
    }),
    'storages/schedule.json': '{"tasks":[]}',
    'sessions/x/session.v4.jsonl.zstd': Buffer.from([0x28, 0xb5, 0x2f, 0xfd]),
    'attachments/aa/bb': 'attachment-bytes',
    '.credentials.yaml': 'version: 1\nrefs:\n  KEY: secret\n',
    'dsh-runtimes/runtime/big.bin': 'X'.repeat(2048),
    'cache/tmp.bin': 'cached',
  })
  await writeTree(profile, {
    'package.json': JSON.stringify({ name: 'dsh-profile-desktop', dsh: { profile: { bundles: [] } } }),
    'cordis.patch.yml': '- id: ui-theme\n  config:\n    fontSize: 18\n',
    'node_modules/my-plugin/package.json': JSON.stringify({ name: 'my-plugin', version: '1.2.3' }),
    'node_modules/my-plugin/index.js': 'export function apply() {}',
    'node_modules/.bin/tool': 'launcher',
    'node_modules/.modules.yaml': JSON.stringify({
      storeDir: 'C:\\Users\\someone-else\\AppData\\Local\\pnpm\\store\\v11',
      virtualStoreDir: 'C:\\Users\\someone-else\\.dsh\\profiles\\desktop\\node_modules\\.pnpm',
      nodeLinker: 'hoisted',
    }),
    'node_modules/.pnpm/lock.yaml': 'lockfileVersion: 9.0\n',
    'cloud-backup/state.json': '{"skip":true}',
  })
  await writeTree(project, {
    'docs/readme.md': '# demo',
    'scripts/run.py': 'print(1)',
    'node_modules/dep/index.js': 'should be skipped',
    '.git/config': 'should be skipped',
    '.venv/lib/python.py': 'should be skipped',
  })
  return { root, home, profile, project }
}

function envFor(m) {
  return {
    DSH_HOME: m.home,
    DSH_PROFILE_DIR: m.profile,
    DSH_PROFILE: 'desktop',
  }
}

const exists = (p) => fsp.stat(p).then(() => true, () => false)
const read = (p) => fsp.readFile(p, 'utf8')

test('zip writer and reader agree on sizes, crc and content', async () => {
  const dir = await fsp.mkdtemp(join(tmpdir(), 'dshzip-'))
  try {
    const file = join(dir, 'a.zip')
    const zip = await createZip(file)
    await zip.addBuffer('one.txt', Buffer.from('hello world'))
    await zip.addBuffer('dir/two.bin', Buffer.alloc(100000, 7))
    await fsp.writeFile(join(dir, 'big.dat'), Buffer.alloc(300000, 3))
    await zip.addFile('three.dat', join(dir, 'big.dat'))
    await zip.close()

    const reader = await openZip(file)
    const names = reader.entries.map((e) => e.name).sort()
    assert.deepEqual(names, ['dir/two.bin', 'one.txt', 'three.dat'])
    const one = await reader.read(reader.entries.find((e) => e.name === 'one.txt'))
    assert.equal(one.toString(), 'hello world')
    const two = await reader.read(reader.entries.find((e) => e.name === 'dir/two.bin'))
    assert.equal(two.length, 100000)
    await reader.extract(reader.entries.find((e) => e.name === 'three.dat'), join(dir, 'out.dat'))
    assert.equal((await fsp.readFile(join(dir, 'out.dat'))).length, 300000)
    await reader.close()
  } finally {
    await fsp.rm(dir, { recursive: true, force: true })
  }
})

test('backup excludes secrets, caches, runtimes and dependency trees', async () => {
  const root = await fsp.mkdtemp(join(tmpdir(), 'dshtest-'))
  try {
    const source = await machine(join(root, 'a'))
    const out = join(root, 'out')
    const result = await createBackup({
      env: envFor(source),
      settings: { scope: { projects: true, credentials: false }, maxFileMB: 64 },
      destDir: out,
      target: 'local',
    })
    assert.ok(await exists(result.path))
    const info = await inspect(result.path)
    const reader = await openZip(result.path)
    const names = reader.entries.map((e) => e.name)
    await reader.close()

    assert.ok(names.includes('home/storages/workspace.json'))
    assert.ok(names.includes('home/sessions/x/session.v4.jsonl.zstd'))
    assert.ok(names.includes('profile/package.json'))
    assert.ok(names.includes('profile/cordis.patch.yml'))
    assert.ok(names.includes('installs/my-plugin/index.js'))
    assert.ok(names.includes('projects/001/docs/readme.md'))

    assert.ok(!names.includes('home/.credentials.yaml'), 'credentials stay out by default')
    assert.ok(!names.some((n) => n.includes('dsh-runtimes')), 'runtimes stay out')
    assert.ok(!names.some((n) => n.includes('home/cache/')), 'cache stays out')
    assert.ok(!names.some((n) => n.includes('cloud-backup')), 'backup store stays out')
    assert.ok(!names.some((n) => n.includes('node_modules/dep')), 'project deps stay out')
    assert.ok(!names.some((n) => n.includes('.venv')), 'virtualenv stays out')
    assert.ok(!names.some((n) => n.includes('.git/')), 'git history stays out')
    assert.equal(info.manifest.includeCredentials, false)
    assert.equal(info.projects.length, 1)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('restore on a second machine reproduces the first one', async () => {
  const root = await fsp.mkdtemp(join(tmpdir(), 'dshtest-'))
  try {
    const first = await machine(join(root, 'a'))
    const second = await machine(join(root, 'b'))
    // Make the second machine clearly different before restoring.
    await fsp.writeFile(join(second.home, 'storages', 'schedule.json'), '{"tasks":["old"]}')
    await fsp.rm(join(second.profile, 'node_modules', 'my-plugin'), { recursive: true, force: true })

    const out = join(root, 'out')
    const result = await createBackup({
      env: envFor(first),
      settings: { scope: { projects: true, credentials: false }, maxFileMB: 64 },
      destDir: out,
      target: 'aliyun',
    })
    assert.equal(result.target, 'aliyun')

    // The source machine's project folder is wiped after the backup: the restore
    // must bring it back, because that exact path is what the registry holds.
    await fsp.rm(first.project, { recursive: true, force: true })

    const restored = await restore({
      env: envFor(second),
      archivePath: result.path,
      confirmReplaceHome: true,
      safetyBackup: false,
      settings: { scope: { projects: true } },
      destDirForSafety: join(root, 'safety'),
    })
    assert.equal(restored.ok, true)

    assert.equal(await read(join(second.home, 'storages', 'schedule.json')), '{"tasks":[]}')
    assert.equal(await exists(join(second.home, 'sessions', 'x', 'session.v4.jsonl.zstd')), true)
    assert.equal(await read(join(second.home, 'attachments', 'aa', 'bb')), 'attachment-bytes')
    assert.equal(await read(join(second.profile, 'node_modules', 'my-plugin', 'index.js')),
      'export function apply() {}')
    assert.equal(await read(join(second.profile, 'cordis.patch.yml')),
      '- id: ui-theme\n  config:\n    fontSize: 18\n')
    assert.equal(await read(join(first.project, 'docs', 'readme.md')), '# demo')
    assert.equal(await exists(join(first.project, 'scripts', 'run.py')), true)
    assert.equal((await listBackups(out)).length, 1)

    // pnpm's machine-bound bookkeeping must not survive a restore: a foreign
    // store path there makes every later `pnpm install` (how the Discover tab
    // installs a plugin) refuse to run.
    assert.equal(await exists(join(second.profile, 'node_modules', '.modules.yaml')), false,
      'stale .modules.yaml removed on restore')
    assert.equal(await exists(join(second.profile, 'node_modules', '.pnpm', 'lock.yaml')), false,
      'stale .pnpm/lock.yaml removed on restore')
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('backup never carries pnpm state that names the source machine', async () => {
  const root = await fsp.mkdtemp(join(tmpdir(), 'dshtest-'))
  try {
    const source = await machine(join(root, 'a'))
    const out = join(root, 'out')
    const result = await createBackup({
      env: envFor(source),
      settings: { scope: { projects: false, credentials: false }, maxFileMB: 64 },
      destDir: out,
      target: 'local',
    })
    const reader = await openZip(result.path)
    const names = reader.entries.map((e) => e.name)
    await reader.close()

    assert.ok(!names.some((n) => n.endsWith('/.modules.yaml')), '.modules.yaml stays out of the archive')
    assert.ok(!names.some((n) => n.includes('.pnpm/')), '.pnpm bookkeeping stays out of the archive')
    // The packages themselves still travel.
    assert.ok(names.includes('installs/my-plugin/index.js'))
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('a package installed with link: travels as real files', async () => {
  const root = await fsp.mkdtemp(join(tmpdir(), 'dshtest-'))
  try {
    const source = await machine(join(root, 'a'))
    const second = await machine(join(root, 'b'))
    // DSH installs a local plugin directory as a link; the linked sources are
    // what carry the plugin, so they must be archived, not skipped.
    const linkedSource = join(root, 'linked-plugin')
    await writeTree(linkedSource, {
      'package.json': JSON.stringify({ name: 'linked-plugin', version: '9.9.9' }),
      'index.js': 'export function apply() { return 42 }',
      'cordis.patch.yml': '- insert: []\n',
    })
    const linkPath = join(source.profile, 'node_modules', 'linked-plugin')
    await fsp.rm(linkPath, { recursive: true, force: true })
    const canLink = await fsp.symlink(linkedSource, linkPath, 'junction').then(() => true, () => false)
    if (!canLink) return // a host without junction rights: covered on Windows/macOS

    const out = join(root, 'out')
    const result = await createBackup({
      env: envFor(source),
      settings: { scope: { projects: false, credentials: false }, maxFileMB: 64 },
      destDir: out,
      target: 'local',
    })
    const reader = await openZip(result.path)
    const names = reader.entries.map((e) => e.name)
    await reader.close()
    assert.ok(names.includes('installs/linked-plugin/index.js'), 'linked plugin files are archived')

    // A linked dependency store (a node_modules junction) must NOT be followed.
    const storeSource = join(root, 'store')
    await writeTree(storeSource, { 'dep/index.js': 'huge tree that must not travel' })
    const storeLink = join(source.profile, 'node_modules', 'dep-store')
    const linkedStore = await fsp.symlink(storeSource, storeLink, 'junction').then(() => true, () => false)
    if (linkedStore) {
      const again = await createBackup({
        env: envFor(source),
        settings: { scope: { projects: false, credentials: false }, maxFileMB: 64 },
        destDir: join(root, 'out2'),
        target: 'local',
      })
      const reader2 = await openZip(again.path)
      const names2 = reader2.entries.map((e) => e.name)
      await reader2.close()
      assert.ok(!names2.some((n) => n.includes('dep-store')), 'plain junctions are not followed')
    }

    await restore({
      env: envFor(second),
      archivePath: result.path,
      confirmReplaceHome: true,
      safetyBackup: false,
      includeProjects: false,
    })
    assert.equal(
      await read(join(second.profile, 'node_modules', 'linked-plugin', 'index.js')),
      'export function apply() { return 42 }',
    )
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('restore can leave project folders untouched', async () => {
  const root = await fsp.mkdtemp(join(tmpdir(), 'dshtest-'))
  try {
    const first = await machine(join(root, 'a'))
    const second = await machine(join(root, 'b'))
    const out = join(root, 'out')
    const result = await createBackup({
      env: envFor(first),
      settings: { scope: { projects: true, credentials: false }, maxFileMB: 64 },
      destDir: out,
      target: 'local',
    })
    await fsp.writeFile(join(first.project, 'docs', 'readme.md'), 'changed after backup')

    const restored = await restore({
      env: envFor(second),
      archivePath: result.path,
      confirmReplaceHome: true,
      safetyBackup: false,
      includeProjects: false,
    })
    assert.equal(restored.counts.projects, 0)
    assert.ok(restored.counts.skipped.some((s) => /项目/.test(s.reason)))
    // The data directory still came back.
    assert.ok(restored.counts.home > 0)
    // The project folder was not written to.
    assert.equal(await read(join(first.project, 'docs', 'readme.md')), 'changed after backup')
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('restore refuses a file that is not a backup', async () => {
  const root = await fsp.mkdtemp(join(tmpdir(), 'dshtest-'))
  try {
    const fake = join(root, 'nope.zip')
    const zip = await createZip(fake)
    await zip.addBuffer('readme.txt', Buffer.from('hello'))
    await zip.close()
    await assert.rejects(() => inspect(fake), /not a|DSH/)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('restore needs an explicit confirmation', async () => {
  const root = await fsp.mkdtemp(join(tmpdir(), 'dshtest-'))
  try {
    const first = await machine(join(root, 'a'))
    const out = join(root, 'out')
    const result = await createBackup({
      env: envFor(first),
      settings: { scope: { projects: false, credentials: false }, maxFileMB: 64 },
      destDir: out,
      target: 'local',
    })
    assert.equal(result.files > 0, true)
    await assert.rejects(() => restore({ env: envFor(first), archivePath: result.path }), /confirm|确认/)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})
