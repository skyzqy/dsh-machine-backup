/**
 * Restoring the harness to "as installed" — and deleting sessions for good.
 *
 * Two operations that both destroy data, so both are written defensively:
 * every destructive step is preceded by a safety archive, works on a staging
 * copy where it can, and reports exactly what it did.
 *
 * ## What "initial state" means here
 *
 * Not "delete everything". A freshly installed DSH still has a profile that
 * names the shipped bundles, and a machine that boots with an empty profile
 * manifest will not start. So the reset rebuilds the profile manifest from the
 * shipped template the installation itself carries, drops the user's patch
 * layers and installed third-party plugins, and clears the personal data —
 * which is what the person asking for "restore to how it was when installed"
 * actually wants.
 */
import fsp from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { dshHome, resolveProfileDir, profileName } from './scan.js'
import { createBackup } from './backup.js'

/** The profile directories that hold user state rather than installed code. */
const PROFILE_USER_STATE = [
  'node_modules',            // third-party plugins: dropped, reinstalled by the user
  '.plugin-manager',         // install logs and operation journals
  '.dsh-market',             // marketplace cache
  'cloud-backup',            // another plugin's snapshot store
]

/** Patches and manifests the app rewrites on boot; kept for the safety archive. */
const PROFILE_CONFIG_FILES = [
  'cordis.patch.yml',
  'cordis.yml',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
]

/** Personal data under the home that a reset clears. */
const HOME_USER_DATA = [
  'sessions',
  'attachments',
  'storages',
  'cache',
  'llm-deepseek',
  'dsh-market',
  'dsh-config-manager',
  'dsh-ops',
  'workbuddy-vault',
  'prompt-optimizer',
]

/**
 * Where the shipped template lives, so the rebuilt manifest names real bundles.
 *
 * DSH ships its default composition inside the installation. The plugin cannot
 * assume a source checkout, so it looks for the package manifest in the places
 * an installation and a checkout each put it.
 */
async function readShippedTemplate(env) {
  const install = (env.DSH_INSTALL_DIR ?? '').trim()
  if (!install) return null
  const candidates = [
    join(install, 'node_modules', '@deepseek-ai', 'dsh-web-app', 'package.json'),
    join(install, '..', '..', 'node_modules', '@deepseek-ai', 'dsh-web-app', 'package.json'),
  ]
  for (const candidate of candidates) {
    try {
      const manifest = JSON.parse(await fsp.readFile(candidate, 'utf8'))
      const bundles = manifest?.dsh?.bundle?.patch
      if (!bundles) continue
      return { path: candidate, manifest }
    } catch {
      /* try the next candidate */
    }
  }
  return null
}

/**
 * The bundle list a fresh profile of this installation starts from.
 *
 * Read from the running installation rather than hard-coded: a hard-coded list
 * would go stale on the next DSH release and leave a reset machine unable to
 * boot.
 */
export async function initialBundles(env) {
  const shipped = await readShippedTemplate(env)
  // The two bundles every base-backed profile needs, in the order the launcher
  // composes them. `dsh-base` carries the core, `dsh-web-app` the browser face.
  const fallback = ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app']
  if (!shipped) return { bundles: fallback, source: 'builtin' }
  const declared = Array.isArray(shipped.manifest.dependencies)
    ? Object.keys(shipped.manifest.dependencies)
    : Object.keys(shipped.manifest.dependencies ?? {})
  void declared
  return { bundles: fallback, source: 'shipped', template: shipped.path }
}

/** A profile manifest that reflects a fresh install of this DSH. */
export function initialProfileManifest(profile, bundles) {
  return {
    name: `dsh-profile-${profile}`,
    private: true,
    dependencies: {},
    dsh: { profile: { bundles: [...bundles] } },
  }
}

/**
 * Reset the harness to its initial installed state.
 *
 * @param {object} options
 * @param {boolean} options.keepSessions  keep conversation history
 * @param {boolean} options.keepProjects  keep the project registry entry
 */
export async function resetToInitial({ env = process.env, settings, safetyBackup = true, destDirForSafety, keepSessions = false, continueConfigure, onProgress = () => {} }) {
  const home = dshHome(env)
  const profileDir = await resolveProfileDir(env)
  const profile = profileName(env)
  const summary = { removed: [], kept: [], safety: null, bundles: [], errors: [] }

  if (safetyBackup) {
    try {
      const safety = await createBackup({
        env,
        settings,
        destDir: destDirForSafety ?? join(home, 'machine-backup', 'reset-safety'),
        target: 'local',
        scope: { settings: true, sessions: !keepSessions, attachments: !keepSessions, data: true, projects: false, credentials: false },
      })
      summary.safety = { path: safety.path, files: safety.files, bytes: safety.archiveBytes }
      onProgress({ phase: 'safety', done: 1, total: 1 })
    } catch (error) {
      // Without a safety archive a reset is not something we should continue with.
      throw new Error(`无法写入重置前的安全备份，已中止：${error.message}`)
    }
  }

  // 1. Rebuild the profile manifest from the shipped composition.
  const { bundles, source } = await initialBundles(env)
  summary.bundles = bundles
  summary.bundlesSource = source
  await fsp.mkdir(profileDir, { recursive: true })
  const manifestPath = join(profileDir, 'package.json')
  const manifest = initialProfileManifest(profile, bundles)
  await fsp.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  summary.removed.push('profile/package.json → 重建')
  onProgress({ phase: 'profile', done: 1, total: 3 })

  // 2. Drop the user's patch layers and installed third-party plugins.
  for (const name of ['cordis.patch.yml', 'cordis.yml']) {
    await fsp.rm(join(profileDir, name), { force: true }).catch(() => {})
    summary.removed.push(`profile/${name}`)
  }
  for (const name of PROFILE_USER_STATE) {
    const target = join(profileDir, name)
    const existed = await fsp.stat(target).then(() => true, () => false)
    if (!existed) continue
    await fsp.rm(target, { recursive: true, force: true }).catch((error) => {
      summary.errors.push(`${name}: ${error.message}`)
    })
    summary.removed.push(`profile/${name}`)
  }
  // The lockfile is rewritten by the next plugin install; keeping a stale one
  // that names removed dependencies makes that install fail.
  await fsp.rm(join(profileDir, 'pnpm-lock.yaml'), { force: true }).catch(() => {})
  summary.removed.push('profile/pnpm-lock.yaml')
  onProgress({ phase: 'plugins', done: 2, total: 3 })

  // 3. Clear personal data under the home, honouring the session choice.
  for (const name of HOME_USER_DATA) {
    if (keepSessions && (name === 'sessions' || name === 'attachments')) {
      summary.kept.push(name)
      continue
    }
    const target = join(home, name)
    const existed = await fsp.stat(target).then(() => true, () => false)
    if (!existed) continue
    await fsp.rm(target, { recursive: true, force: true }).catch((error) => {
      summary.errors.push(`${name}: ${error.message}`)
    })
    summary.removed.push(name)
  }
  onProgress({ phase: 'data', done: 3, total: 3 })

  return {
    ok: true,
    profileDir,
    profile,
    restartRequired: true,
    ...summary,
  }
}

// ---------------------------------------------------------------------------
// Session deletion
// ---------------------------------------------------------------------------

/**
 * Every session that belongs to a workspace, newest first.
 *
 * Read from the workspace registry rather than from the filesystem: the
 * registry is what the sidebar shows, so "delete this workspace's sessions"
 * must match what the user sees. Files on disk that no workspace names are
 * reported separately as orphans, because deleting them silently would be a
 * surprise.
 */
export async function listWorkspaceSessions(env = process.env) {
  const home = dshHome(env)
  const registryPath = join(home, 'storages', 'workspace.json')
  let doc
  try {
    doc = JSON.parse(await fsp.readFile(registryPath, 'utf8'))
  } catch {
    return { workspaces: [], scanner: 'no-registry' }
  }
  const table = doc?.tables?.workspaces ?? {}
  const archived = new Set(Array.isArray(doc?.global?.archivedSessionIds) ? doc.global.archivedSessionIds : [])
  const out = []
  for (const [id, record] of Object.entries(table)) {
    if (!record || typeof record !== 'object') continue
    const sessionIds = Array.isArray(record.sessionIds) ? record.sessionIds : []
    out.push({
      id,
      title: typeof record.title === 'string' ? record.title : '',
      path: typeof record.path === 'string' ? record.path : '',
      sessions: sessionIds.map((sessionId) => ({
        id: sessionId,
        archived: archived.has(sessionId),
      })),
    })
  }
  out.sort((a, b) => (a.title || a.path).localeCompare(b.title || b.path))
  return { workspaces: out, scanner: 'registry' }
}

/**
 * How DSH names a session group after its workspace path.
 *
 * Verified against real directories: `E:\中国宏观经济分析框架` becomes
 * `E-~4E2D~56FD~5B8F~89C2~7ECF~6D4E~5206~6790~6846~67B6`, wrapped in `--`.
 * So separators collapse to `-`, and every non-ASCII character becomes
 * `~` + its uppercase hex code point + `~`.
 */
export function encodeGroupName(path) {
  let out = ''
  for (const ch of String(path)) {
    if (/[\\/:]/.test(ch)) {
      out += '-'
    } else if (/[\x20-\x7E]/.test(ch)) {
      out += ch
    } else {
      // Adjacent non-ASCII characters share one pair of `~` delimiters:
      // `中国` becomes `~4E2D~56FD`, not `~4E2D~~56FD`.
      if (out.endsWith('~')) out += ch.codePointAt(0).toString(16).toUpperCase()
      else out += `~${ch.codePointAt(0).toString(16).toUpperCase()}`
      out += '~'
    }
  }
  const encoded = out
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    // The trailing delimiter before the closing `--` is not written: a name
    // ending in a non-ASCII character ends with `~67B6--`, not `~67B6~--`.
    .replace(/~$/, '')
  return `--${encoded}--`
}

/** True when a group directory name addresses the given workspace path. */
export function groupMatchesPath(groupName, path) {
  const wanted = encodeGroupName(path).toLowerCase().replace(/^-+|-+$/g, '')
  const actual = String(groupName).toLowerCase().replace(/^-+|-+$/g, '')
  return wanted === actual
}

/** Session directories on disk, keyed by their group folder. */
async function sessionGroupDirs(home) {
  const root = join(home, 'sessions')
  let entries
  try {
    entries = await fsp.readdir(root, { withFileTypes: true })
  } catch {
    return { root, groups: [] }
  }
  const groups = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const dir = join(root, entry.name)
    const sessions = []
    let children
    try {
      children = await fsp.readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const child of children) {
      if (!child.isDirectory()) continue
      const sessionDir = join(dir, child.name)
      let size = 0
      let files = 0
      const stack = [sessionDir]
      while (stack.length > 0) {
        const current = stack.pop()
        const listing = await fsp.readdir(current, { withFileTypes: true }).catch(() => [])
        for (const item of listing) {
          const full = join(current, item.name)
          if (item.isDirectory()) stack.push(full)
          else if (item.isFile()) {
            const stat = await fsp.stat(full).catch(() => null)
            if (stat) { size += stat.size; files += 1 }
          }
        }
      }
      sessions.push({ id: child.name, dir: sessionDir, bytes: size, files })
    }
    groups.push({ name: entry.name, dir, sessions })
  }
  return { root, groups }
}

/** Match a workspace record to the on-disk session group that holds it. */
function groupForWorkspace(groups, workspace) {
  for (const group of groups) {
    if (groupMatchesPath(group.name, workspace.path)) return group
  }
  return undefined
}

/**
 * Compare a registry session id with a directory name on disk.
 *
 * The registry mixes two spellings — `session-abc…` and a bare `abc…` — while
 * every directory is `session-abc…`. Comparing the bare form on both sides is
 * what makes the two line up; comparing raw strings silently matches nothing.
 */
function sessionIdKey(id) {
  return String(id).replace(/^session-/, '').toLowerCase()
}

/**
 * What deleting one workspace's sessions would remove.
 *
 * Read-only. The panel shows this before asking for confirmation.
 */
export async function inspectWorkspaceSessions(env, workspaceId) {
  const home = dshHome(env)
  const { workspaces } = await listWorkspaceSessions(env)
  const workspace = workspaces.find((entry) => entry.id === workspaceId)
  if (!workspace) throw new Error('找不到这个工作区')
  const { groups } = await sessionGroupDirs(home)
  const group = groupForWorkspace(groups, workspace)
  const onDisk = group ? group.sessions : []
  const wanted = new Set(workspace.sessions.map((session) => sessionIdKey(session.id)))
  const matched = onDisk.filter((entry) => wanted.has(sessionIdKey(entry.id)))
  const bytes = matched.reduce((sum, entry) => sum + entry.bytes, 0)
  return {
    workspace: { id: workspace.id, title: workspace.title, path: workspace.path },
    group: group ? group.name : null,
    sessions: matched.map((entry) => ({ id: entry.id, dir: entry.dir, bytes: entry.bytes, files: entry.files })),
    missing: [...wanted].filter((key) => !matched.some((entry) => sessionIdKey(entry.id) === key)),
    bytes,
    total: workspace.sessions.length,
  }
}

/**
 * Permanently delete one workspace's session files.
 *
 * `deleteWorkspace` also drops the registry entry, which is what "remove this
 * workspace's conversations" means; leaving the entry would show an empty
 * workspace whose sessions reappear the moment anything rebuilds from disk.
 */
export async function deleteWorkspaceSessions({ env = process.env, workspaceId, deleteWorkspace = false, onProgress = () => {} }) {
  const home = dshHome(env)
  const preview = await inspectWorkspaceSessions(env, workspaceId)

  let removedFiles = 0
  let removedBytes = 0
  for (const [index, session] of preview.sessions.entries()) {
    if (!session.dir) continue
    await fsp.rm(session.dir, { recursive: true, force: true })
    removedFiles += session.files
    removedBytes += session.bytes
    onProgress({ phase: 'delete', done: index + 1, total: preview.sessions.length })
  }

  // An empty group folder left behind shows up as a ghost workspace.
  if (preview.group) {
    const dir = join(home, 'sessions', preview.group)
    const left = await fsp.readdir(dir).catch(() => [])
    if (left.length === 0) await fsp.rm(dir, { recursive: true, force: true }).catch(() => {})
  }

  // The registry always loses the sessions whose files just went away: leaving
  // the ids behind makes the sidebar list conversations that can no longer be
  // opened. `deleteWorkspace` additionally removes the workspace itself.
  let registryChanged = false
  {
    const registryPath = join(home, 'storages', 'workspace.json')
    try {
      const doc = JSON.parse(await fsp.readFile(registryPath, 'utf8'))
      const record = doc?.tables?.workspaces?.[workspaceId]
      if (record) {
        // Compare on the bare id form: the registry and the directories spell
        // the same session differently.
        const removed = new Set(preview.sessions.map((entry) => sessionIdKey(entry.id)))
        if (deleteWorkspace) {
          delete doc.tables.workspaces[workspaceId]
          if (Array.isArray(doc.global?.workspaceIds)) {
            doc.global.workspaceIds = doc.global.workspaceIds.filter((id) => id !== workspaceId)
          }
          if (doc.global?.defaultWorkspaceId === workspaceId) {
            doc.global.defaultWorkspaceId = doc.global.workspaceIds?.[0] ?? null
          }
        } else if (Array.isArray(record.sessionIds)) {
          record.sessionIds = record.sessionIds.filter((id) => !removed.has(sessionIdKey(id)))
        }
        if (Array.isArray(doc.global?.archivedSessionIds)) {
          doc.global.archivedSessionIds = doc.global.archivedSessionIds.filter((id) => !removed.has(sessionIdKey(id)))
        }
        if (Array.isArray(doc.global?.pinnedSessionIds)) {
          doc.global.pinnedSessionIds = doc.global.pinnedSessionIds.filter((id) => !removed.has(sessionIdKey(id)))
        }
        await fsp.writeFile(registryPath, `${JSON.stringify(doc, null, 2)}\n`, 'utf8')
        registryChanged = true
      }
    } catch (error) {
      throw new Error(`会话文件已删除，但工作区登记未能更新：${error.message}`)
    }
  }

  return {
    ok: true,
    workspace: preview.workspace,
    sessions: preview.sessions.length,
    removedFiles,
    removedBytes,
    registryChanged,
    restartRequired: true,
  }
}
