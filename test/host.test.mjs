/**
 * Host-half smoke test: mount the plugin on a stub context, then drive the
 * HTTP routes the panel uses. Catches wiring mistakes that a syntax check
 * cannot: wrong route names, a config the loader would reject, a handler that
 * throws before it can answer.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { apply } from '../index.js'

function fakeContext(routes) {
  const effects = []
  const ctx = {
    webServer: {
      register(route) {
        routes.push(route)
        return () => {}
      },
    },
    effect(fn) {
      const disposer = fn()
      effects.push(disposer)
      return disposer
    },
    get(name) {
      return name === 'webServer' ? ctx.webServer : undefined
    },
    logger: { info() {}, warn() {} },
    fiber: { entry: { config: {} } },
  }
  return ctx
}

/** Drive a route handler with a fake request and read the JSON answer. */
async function call(route, path, { method = 'GET', body } = {}) {
  const req = (async function* () {
    if (body !== undefined) yield Buffer.from(JSON.stringify(body))
  })()
  req.method = method
  req.url = path
  let status = 0
  let payload = null
  const res = {
    writeHead(code) { status = code },
    end(text) { payload = JSON.parse(text) },
  }
  await route.handler(req, res)
  return { status, payload }
}

function snapshotEnv() {
  return { ...process.env }
}

function restoreEnv(previous) {
  for (const key of Object.keys(process.env)) {
    if (!(key in previous)) delete process.env[key]
  }
  for (const [key, value] of Object.entries(previous)) process.env[key] = value
}

test('host route table answers status, settings and lists', async () => {
  const root = await fsp.mkdtemp(join(tmpdir(), 'dshhost-'))
  const previous = snapshotEnv()
  try {
    const home = join(root, '.dsh')
    const profile = join(home, 'profiles', 'desktop')
    const out = join(root, 'out')
    await fsp.mkdir(join(home, 'storages'), { recursive: true })
    await fsp.writeFile(join(home, 'storages', 'workspace.json'), '{"tables":{"workspaces":{}}}')
    await fsp.mkdir(profile, { recursive: true })
    process.env.DSH_HOME = home
    process.env.DSH_PROFILE_DIR = profile
    process.env.DSH_PROFILE = 'desktop'

    const routes = []
    apply(fakeContext(routes), {})
    assert.equal(routes.length, 1)
    assert.equal(routes[0].kind, 'prefix')
    assert.equal(routes[0].path, '/dsh-machine-backup')
    const route = routes[0]

    const status = await call(route, '/dsh-machine-backup/status')
    assert.equal(status.status, 200)
    assert.equal(status.payload.ok, true)
    assert.equal(typeof status.payload.settings.localDir, 'string')
    assert.equal(status.payload.machine.profile, 'desktop')
    assert.equal(status.payload.machine.profileDir, profile)

    const patched = await call(route, '/dsh-machine-backup/settings', {
      method: 'POST',
      body: { localDir: out, target: 'local', scope: { projects: false, sessions: false } },
    })
    assert.equal(patched.payload.ok, true)
    assert.equal(patched.payload.settings.localDir, out)
    assert.equal(patched.payload.settings.scope.projects, false)
    assert.equal(patched.payload.settings.scope.sessions, false)
    // Settings are always carried, whatever the caller sends.
    assert.equal(patched.payload.settings.scope.settings, true)

    const list = await call(route, '/dsh-machine-backup/list')
    assert.equal(list.payload.ok, true)
    assert.deepEqual(list.payload.backups, [])

    const estimate = await call(route, '/dsh-machine-backup/estimate')
    assert.equal(estimate.payload.ok, true)
    assert.equal(typeof estimate.payload.files, 'number')

    const missing = await call(route, '/dsh-machine-backup/inspect', { method: 'POST', body: {} })
    assert.equal(missing.payload.ok, false)
    assert.equal(typeof missing.payload.error, 'string')

    const unknown = await call(route, '/dsh-machine-backup/nope')
    assert.equal(unknown.status, 404)

    const unconfirmed = await call(route, '/dsh-machine-backup/restore', {
      method: 'POST',
      body: { path: join(out, 'x.zip') },
    })
    assert.equal(unconfirmed.payload.ok, false)
    assert.equal(typeof unconfirmed.payload.error, 'string')
  } finally {
    restoreEnv(previous)
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('a backup written through the route lands in the chosen folder', async () => {
  const root = await fsp.mkdtemp(join(tmpdir(), 'dshhost-'))
  const previous = snapshotEnv()
  try {
    const home = join(root, '.dsh')
    const profile = join(home, 'profiles', 'desktop')
    const out = join(root, 'aliyun')
    await fsp.mkdir(join(home, 'storages'), { recursive: true })
    await fsp.writeFile(join(home, 'storages', 'workspace.json'), '{"tables":{"workspaces":{}}}')
    await fsp.mkdir(profile, { recursive: true })
    await fsp.writeFile(join(profile, 'cordis.patch.yml'), '- id: a\n')
    process.env.DSH_HOME = home
    process.env.DSH_PROFILE_DIR = profile
    process.env.DSH_PROFILE = 'desktop'

    const routes = []
    apply(fakeContext(routes), {})
    const route = routes[0]

    await call(route, '/dsh-machine-backup/settings', {
      method: 'POST',
      body: { aliyunDir: out, target: 'aliyun', includeProjects: false },
    })
    const backup = await call(route, '/dsh-machine-backup/backup', { method: 'POST', body: {} })
    assert.equal(backup.payload.ok, true, backup.payload.error)
    assert.equal(backup.payload.result.target, 'aliyun')
    assert.equal(backup.payload.result.dir, out)
    assert.ok(backup.payload.result.files > 0)
    assert.ok(await fsp.stat(backup.payload.result.path).then(() => true, () => false))

    const list = await call(route, '/dsh-machine-backup/list?target=aliyun')
    assert.equal(list.payload.backups.length, 1)

    const inspected = await call(route, '/dsh-machine-backup/inspect', {
      method: 'POST',
      body: { path: backup.payload.result.path },
    })
    assert.equal(inspected.payload.ok, true)
    assert.equal(inspected.payload.info.manifest.kind, 'dsh-machine-backup')
  } finally {
    restoreEnv(previous)
    await fsp.rm(root, { recursive: true, force: true })
  }
})
