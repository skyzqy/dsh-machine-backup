/**
 * dsh-machine-backup — Host half.
 *
 * Two operations, one panel:
 *   - 备份：collect this machine's harness data and write ONE zip file into the
 *     folder the user picked (a local folder, or the folder the Aliyun Drive
 *     client already syncs).
 *   - 还原：read that one file on another machine and put everything back.
 *
 * Nothing else: no automatic sync, no scheduler, no cloud API, no account. The
 * cloud drive is reached by writing to a folder it already mirrors, which is
 * the most reliable path available and needs no token that can expire.
 */
import fsp from 'node:fs/promises'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir, hostname } from 'node:os'
import { load as loadSettings, save as saveSettings, dirFor } from './lib/settings.js'
import { createBackup, restore, listBackups, inspect, estimate, estimateByScope, safetyDir } from './lib/backup.js'
import { dshHome, resolveProfileDir, profileName } from './lib/scan.js'
import { SCOPES, normalizeScope } from './lib/scope.js'
import { resetToInitial, listWorkspaceSessions, inspectWorkspaceSessions, deleteWorkspaceSessions } from './lib/maintain.js'

export const name = 'dsh-machine-backup'
export const inject = ['webServer']

const PREFIX = '/dsh-machine-backup'

/**
 * The running version, read from this file's own manifest.
 *
 * A plugin that is `link:`-installed keeps its code on disk, so "which version
 * am I actually running" cannot be answered by the manifest alone — an older
 * module generation can still be live in memory. Reporting the value that the
 * loaded module computed makes that difference observable.
 */
const PLUGIN_VERSION = await (async () => {
  try {
    const manifestPath = join(dirname(fileURLToPath(import.meta.url)), 'package.json')
    return JSON.parse(await fsp.readFile(manifestPath, 'utf8')).version ?? 'unknown'
  } catch {
    return 'unknown'
  }
})()

/** One job at a time: a backup and a restore must never interleave. */
const state = {
  busy: null,
  lastBackup: null,
  lastRestore: null,
  lastError: '',
  progress: null,
}

function json(res, code, body) {
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(JSON.stringify(body))
}

async function readJson(req) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > 1024 * 1024) throw new Error('请求内容过大')
    chunks.push(chunk)
  }
  if (chunks.length === 0) return {}
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (!text) return {}
  try {
    const parsed = JSON.parse(text)
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    throw new Error('请求内容不是合法 JSON')
  }
}

function requireDir(settings, target) {
  const dir = dirFor(settings, target)
  if (!dir || !dir.trim()) {
    throw new Error(target === 'aliyun'
      ? '还没有选择阿里云盘文件夹：先填写阿里云盘客户端已同步的目录'
      : '还没有选择本地备份文件夹')
  }
  return dir
}

function withJob(kind, run) {
  if (state.busy) throw new Error(`正在${state.busy}，请等它结束`)
  state.busy = kind
  state.progress = { kind, phase: 'start', done: 0, total: 0, at: Date.now() }
  state.lastError = ''
  const finish = (error) => {
    state.busy = null
    state.progress = null
    if (error) state.lastError = String(error?.message ?? error)
  }
  return run((progress) => { state.progress = { kind, at: Date.now(), ...progress } })
    .then((value) => { finish(null); return value }, (error) => { finish(error); throw error })
}

/** Folder validation shared by both targets, so a typo is caught before writing. */
async function describeFolder(dir) {
  const resolved = dir.trim()
  if (!resolved) return { path: '', ok: false, reason: '未设置' }
  try {
    const stat = await fsp.stat(resolved)
    if (!stat.isDirectory()) return { path: resolved, ok: false, reason: '不是文件夹' }
    const items = await fsp.readdir(resolved).catch(() => [])
    const backups = await listBackups(resolved)
    return { path: resolved, ok: true, entries: items.length, backups: backups.length, latest: backups[0] ?? null }
  } catch (error) {
    if (error.code === 'ENOENT') return { path: resolved, ok: false, reason: '文件夹不存在（保存时会自动创建）' }
    return { path: resolved, ok: false, reason: error.code ?? String(error.message ?? error) }
  }
}

/**
 * One restore list from both locations, newest first.
 *
 * A folder that is not configured or does not exist simply contributes nothing,
 * so the panel never has to explain which of the two it is showing.
 */
function mergeCandidates(groups) {
  const out = []
  for (const group of groups) {
    for (const item of group.items) {
      out.push({ ...item, location: group.location, locationLabel: group.label })
    }
  }
  out.sort((a, b) => (a.name < b.name ? 1 : -1))
  return out
}

/** Folders worth suggesting in the panel, so the user does not type paths. */
async function suggestedFolders() {
  const home = homedir()
  const candidates = [
    { id: 'aliyun-desktop', dir: join(home, '阿里云盘'), label: '阿里云盘（桌面同步目录）' },
    { id: 'aliyun-desktop-en', dir: join(home, 'AliyunDrive'), label: 'AliyunDrive' },
    { id: 'aliyun-documents', dir: join(home, 'Documents', '阿里云盘'), label: '文档/阿里云盘' },
    { id: 'onedrive', dir: join(home, 'OneDrive'), label: 'OneDrive' },
    { id: 'documents', dir: join(home, 'Documents'), label: '文档' },
  ]
  const out = []
  for (const candidate of candidates) {
    const exists = await fsp.stat(candidate.dir).then((s) => s.isDirectory(), () => false)
    if (candidate.id === 'onedrive' || candidate.id === 'documents') {
      out.push({ ...candidate, exists })
      continue
    }
    if (!exists) continue
    out.push({ ...candidate, exists: true })
  }
  return out
}

export function apply(ctx, rowConfig = {}) {
  const home = dshHome()
  const env = process.env

  const settings = async () => loadSettings(home, rowConfig)

  async function status() {
    const current = await settings()
    const [local, aliyun] = await Promise.all([
      describeFolder(current.localDir),
      current.aliyunDir ? describeFolder(current.aliyunDir) : Promise.resolve({ path: '', ok: false, reason: '未设置' }),
    ])
    const activeTarget = current.target === 'aliyun' ? 'aliyun' : 'local'
    const active = activeTarget === 'aliyun' ? aliyun : local
    // Both locations are listed for restore: the backup being brought in often
    // sits in the other one from where the next backup will be written.
    const [activeBackups, localBackups, aliyunBackups] = await Promise.all([
      active.ok ? listBackups(active.path) : Promise.resolve([]),
      local.ok ? listBackups(local.path) : Promise.resolve([]),
      aliyun.ok ? listBackups(aliyun.path) : Promise.resolve([]),
    ])
    return {
      ok: true,
      settings: current,
      target: activeTarget,
      folders: { local, aliyun },
      active,
      backups: activeBackups,
      restoreCandidates: mergeCandidates([
        { location: 'aliyun', label: '阿里云盘', items: aliyunBackups },
        { location: 'local', label: '本地', items: localBackups },
      ]),
      busy: state.busy,
      progress: state.progress,
      lastBackup: state.lastBackup,
      lastRestore: state.lastRestore,
      lastError: state.lastError,
      machine: {
        host: hostname(),
        platform: process.platform,
        arch: process.arch,
        home,
        profileDir: await resolveProfileDir(env),
        profile: profileName(env),
        // Reported so an installed build can be told apart from an older one
        // still in memory, without guessing from behaviour alone.
        version: PLUGIN_VERSION,
      },
      suggestions: await suggestedFolders(),
    }
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: PREFIX,
    handler: async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const route = url.pathname.slice(PREFIX.length) || '/'
      const method = req.method ?? 'GET'
      try {
        if (route === '/status' && method === 'GET') return json(res, 200, await status())

        if (route === '/estimate' && method === 'GET') {
          const current = await settings()
          const wantScope = url.searchParams.get('scope') === 'breakdown'
          const dir = dirFor(current, current.target)
          if (wantScope) {
            const breakdown = await estimateByScope(env, current, { destDir: dir })
            return json(res, 200, { ok: true, ...breakdown, scopes: SCOPES })
          }
          const summary = await estimate(env, current, { destDir: dir })
          return json(res, 200, { ok: true, ...summary })
        }

        // Session inventory for the cleanup tab: one row per workspace.
        if (route === '/sessions' && method === 'GET') {
          const data = await listWorkspaceSessions(env)
          return json(res, 200, { ok: true, ...data })
        }

        if (route === '/sessions/preview' && method === 'POST') {
          const body = await readJson(req)
          if (typeof body.workspaceId !== 'string' || !body.workspaceId) throw new Error('请先选择工作区')
          const preview = await inspectWorkspaceSessions(env, body.workspaceId)
          return json(res, 200, { ok: true, preview })
        }

        if (route === '/sessions/delete' && method === 'POST') {
          const body = await readJson(req)
          if (typeof body.workspaceId !== 'string' || !body.workspaceId) throw new Error('请先选择工作区')
          if (body.confirm !== true) throw new Error('删除会话不可撤销，需要勾选确认')
          const result = await withJob('清理', (onProgress) => deleteWorkspaceSessions({
            env,
            workspaceId: body.workspaceId,
            deleteWorkspace: body.deleteWorkspace === true,
            onProgress,
          }))
          ctx.logger?.info?.('dsh-machine-backup: 已删除工作区会话 %s（%d 个）', body.workspaceId, result.sessions)
          return json(res, 200, { ok: true, result })
        }

        // Restore-to-initial: rebuilds the profile from the shipped composition
        // and clears personal data, after writing a safety archive.
        if (route === '/reset' && method === 'POST') {
          const body = await readJson(req)
          if (body.confirm !== true) throw new Error('恢复初始状态会清除本机配置与数据，需要勾选确认')
          const current = await settings()
          const result = await withJob('恢复初始状态', (onProgress) => resetToInitial({
            env,
            settings: current,
            safetyBackup: current.safetyBackup !== false,
            destDirForSafety: safetyDir(current, home),
            keepSessions: body.keepSessions === true,
            onProgress,
          }))
          ctx.logger?.info?.('dsh-machine-backup: 已恢复到初始状态')
          return json(res, 200, { ok: true, result })
        }

        if (route === '/list' && method === 'GET') {
          const current = await settings()
          const target = url.searchParams.get('target') === 'aliyun' ? 'aliyun' : 'local'
          const dir = dirFor(current, target)
          return json(res, 200, { ok: true, target, dir, backups: await listBackups(dir) })
        }

        if (route === '/folders' && method === 'GET') {
          return json(res, 200, { ok: true, folders: await suggestedFolders() })
        }

        // Create and reveal the backup folder, so the panel never asks the user
        // to type or navigate somewhere by hand.
        if (route === '/folder' && method === 'POST') {
          const body = await readJson(req)
          const current = await settings()
          const target = body.target === 'aliyun' ? 'aliyun' : 'local'
          const dir = dirFor(current, target)
          if (!dir || !dir.trim()) throw new Error('还没有选择文件夹')
          if (body.reveal === true) {
            const op = process.platform === 'win32' ? 'explorer' : process.platform === 'darwin' ? 'open' : 'xdg-open'
            const { spawn } = await import('node:child_process')
            spawn(op, [resolve(dir)], { detached: true, stdio: 'ignore', windowsHide: false }).unref()
            return json(res, 200, { ok: true, dir, revealed: true })
          }
          await fsp.mkdir(resolve(dir), { recursive: true })
          return json(res, 200, { ok: true, dir, created: true })
        }

        if (route === '/settings' && method === 'POST') {
          const body = await readJson(req)
          const next = await saveSettings(home, {
            localDir: typeof body.localDir === 'string' ? body.localDir.trim() : undefined,
            aliyunDir: typeof body.aliyunDir === 'string' ? body.aliyunDir.trim() : undefined,
            target: body.target === 'aliyun' || body.target === 'local' ? body.target : undefined,
            scope: body.scope && typeof body.scope === 'object' ? normalizeScope(body.scope) : undefined,
            safetyBackup: typeof body.safetyBackup === 'boolean' ? body.safetyBackup : undefined,
            maxFileMB: typeof body.maxFileMB === 'number' ? body.maxFileMB : undefined,
          })
          return json(res, 200, { ok: true, settings: next })
        }

        if (route === '/backup' && method === 'POST') {
          const body = await readJson(req)
          const current = await settings()
          const target = body.target === 'aliyun' || body.target === 'local' ? body.target : current.target
          const dir = requireDir(current, target)
          // The panel sends the checkboxes it is showing; falling back to the
          // stored scope keeps an older caller working.
          const scope = normalizeScope(body.scope ?? current.scope)
          const result = await withJob('备份', (onProgress) => createBackup({
            env,
            settings: current,
            destDir: dir,
            target,
            scope,
            onProgress,
          }))
          state.lastBackup = result
          ctx.logger?.info?.('dsh-machine-backup: 备份完成 %s（%d 个文件）', result.path, result.files)
          return json(res, 200, { ok: true, result })
        }

        if (route === '/inspect' && method === 'POST') {
          const body = await readJson(req)
          if (typeof body.path !== 'string' || !body.path.trim()) throw new Error('请先选择备份文件')
          const info = await inspect(body.path.trim())
          return json(res, 200, { ok: true, info })
        }

        if (route === '/restore' && method === 'POST') {
          const body = await readJson(req)
          if (typeof body.path !== 'string' || !body.path.trim()) throw new Error('请先选择备份文件')
          if (body.confirm !== true) throw new Error('还原会覆盖本机 DSH 数据目录，需要勾选确认')
          const current = await settings()
          const result = await withJob('还原', (onProgress) => restore({
            env,
            archivePath: body.path.trim(),
            confirmReplaceHome: true,
            safetyBackup: current.safetyBackup !== false,
            includeProjects: body.includeProjects,
            settings: current,
            destDirForSafety: safetyDir(current, home),
            onProgress,
          }))
          state.lastRestore = result
          ctx.logger?.info?.('dsh-machine-backup: 还原完成 %s', body.path)
          return json(res, 200, { ok: true, result })
        }

        return json(res, 404, { ok: false, error: `未知操作 ${route}` })
      } catch (error) {
        ctx.logger?.warn?.('dsh-machine-backup: %s 失败：%s', route, error?.message ?? error)
        return json(res, 200, { ok: false, error: String(error?.message ?? error) })
      }
    },
  }), 'dsh-machine-backup: HTTP routes')

  ctx.logger?.info?.('dsh-machine-backup: 已加载（数据目录 %s）', home)
}
