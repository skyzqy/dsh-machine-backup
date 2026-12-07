/**
 * What goes into a backup, and where each part lands on the other machine.
 *
 * The split that makes a restore behave like the source machine:
 *
 *   home      ~/.dsh (minus rebuildable/secret parts)  → ~/.dsh
 *   profile   app-data/profiles/<name>                 → ~/.dsh/profiles/<name>
 *   installs  <appData>/…/node_modules/<pkg>           → ~/.dsh/profiles/<name>/node_modules/<pkg>
 *   projects  the workspace folders registered in DSH  → same absolute path
 *
 * Plugin code is copied as it is installed: on a Windows machine that means the
 * profile's `node_modules` holds real directories, not links, so the copy works
 * on a different drive or username, and re-installing from the registry — which
 * needs network access and can resolve newer versions — never happens during a
 * restore.
 *
 * Kept out on purpose: toolchain runtimes (Rebuildable by DSH on demand),
 * regenerable caches, lock files, logs, and — by default — the credential store,
 * because a DPAPI-sealed secret does not open on another machine anyway.
 */
import { join, resolve, sep, isAbsolute, dirname, basename } from 'node:path'
import { homedir } from 'node:os'
import fsp from 'node:fs/promises'
import { normalizeScope, exactScope, scopeOfHomePath, HOME_NEVER, HOME_SELF } from './scope.js'

export const MANIFEST_NAME = 'harness-backup.json'
export const FORMAT = 1

/** Directories anywhere in the tree that never belong in a portable backup. */
const SKIP_DIRS = new Set([
  '.git', '__pycache__', '.mypy_cache', '.pytest_cache', '.ruff_cache', '.tox',
  '.next', '.nuxt', '.svelte-kit', '.parcel-cache', '.turbo', '.cache',
  'node_modules', '.venv', 'venv', '__snapshots__', '.gradle', '.terraform',
  'dsh-runtimes', '.pnpm', '.plugin-manager', '.dsh-market', 'dist-info', '.eggs',
])
const SKIP_DIR_RE = /^(?:\.git-|(?:build|dist|out|target|bin|obj)(?:$|-))/
const SKIP_FILE_RE = /(?:\.log|\.lock|\.tmp|\.swp|\.pyc|\.pyo|\.class|\.o|\.obj|\.pdb)$/i
const SKIP_FILE_NAMES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini', '.gitignore.tmp', 'CACHEDIR.TAG'])
const SKIP_DIR_SUFFIX = /(?:^\.|)(?:cache|Caches)$/

/** Never copied out of the DSH home, for any backup. */
const HOME_EXCLUDED = [
  /^dsh-runtimes(?:[\\/]|$)/i,
  /^cache(?:[\\/]|$)/i,
  /^\.chatsync-local(?:[\\/]|$)/i,
  /^dsh-ops(?:[\\/]|.*[\\/])?shells(?:[\\/]|$)/i,
  /^profiles[\\/][^\\/]+[\\/]node_modules(?:[\\/]|$)/i,
  /^profiles[\\/][^\\/]+[\\/]cloud-backup(?:[\\/]|$)/i,
  /^profiles[\\/][^\\/]+[\\/]\.plugin-manager(?:[\\/]|$)/i,
  /^profiles[\\/][^\\/]+[\\/]\.dsh-market(?:[\\/]|$)/i,
  /^\.credentials\.yaml$/i,
]

/**
 * pnpm's own bookkeeping, never carried across machines.
 *
 * `node_modules/.modules.yaml` records absolute paths — the package store and
 * the virtual store — as they were on the machine that installed. Copying it to
 * another machine leaves pnpm believing its store lives at a path that does not
 * exist there, so every later `pnpm install` (which is how Plugins installs a
 * plugin) refuses with "the linked store is not the same as the one pnpm now
 * resolves". The packages themselves travel fine; the manifest is rebuilt by
 * the next install. `.pnpm/lock.yaml` is derived from the lockfile the same way.
 */
const PNPM_STATE = [
  /^profiles[\\/][^\\/]+[\\/]node_modules[\\/]\.modules\.yaml$/i,
  /^profiles[\\/][^\\/]+[\\/]node_modules[\\/]\.pnpm[\\/]lock\.yaml$/i,
  /^profiles[\\/][^\\/]+[\\/]node_modules[\\/]\.pnpm[\\/]node_modules-yaml$/i,
]

/** Never copied out of a project folder. */
const PROJECT_EXCLUDED = [/^\.acl-recovery(?:[\\/]|$)/i, /^\.dsh-backup(?:[\\/]|$)/i]

export function dshHome(env = process.env) {
  const explicit = (env.DSH_HOME ?? '').trim()
  return explicit ? resolve(explicit) : join(homedir(), '.dsh')
}

export function profileName(env = process.env) {
  return (env.DSH_PROFILE ?? '').trim() || 'desktop'
}

/**
 * Where this profile actually lives.
 *
 * Desktop keeps profiles under its app-data folder, but a profile launched
 * with `--profile` keeps them under the data directory (`<home>/profiles/<name>`),
 * and the two layouts exist side by side. Rather than assume one, take the
 * directory DSH itself reports, then fall back through the layouts that exist
 * on disk. A wrong guess here would back up an empty profile and restore into
 * the wrong place, so every candidate is checked before it is used.
 */
export async function resolveProfileDir(env = process.env) {
  const fromEnv = (env.DSH_PROFILE_DIR ?? '').trim()
  if (fromEnv) {
    const dir = resolve(fromEnv)
    if (await isDirectory(dir)) return dir
  }
  const name = profileName(env)
  const home = dshHome(env)
  const candidates = [join(home, 'profiles', name)]
  const roaming = (env.APPDATA ?? '').trim()
  if (roaming) candidates.push(join(roaming, 'DeepSeek Harness', 'profiles', name))
  const local = (env.LOCALAPPDATA ?? '').trim()
  if (local) candidates.push(join(local, 'DeepSeek Harness', 'profiles', name))
  candidates.push(join(homedir(), '.config', 'DeepSeek Harness', 'profiles', name))
  for (const candidate of candidates) {
    if (await isDirectory(candidate)) return candidate
  }
  // Nothing exists yet: report the first candidate so callers can create it.
  return candidates[0]
}

async function isDirectory(path) {
  return fsp.stat(path).then((stat) => stat.isDirectory(), () => false)
}

/** Normalize to forward slashes so archive paths are host-independent. */
export function toArchivePath(absolute, root) {
  const relative = abs(absolute).slice(abs(root).length).replace(/^[\\/]+/, '')
  return relative.split(/[\\/]+/).filter(Boolean).join('/')
}

function abs(path) {
  return resolve(path)
}

function isInside(parent, child) {
  const p = abs(parent).toLowerCase()
  const c = abs(child).toLowerCase()
  return c === p || c.startsWith(p.endsWith(sep) ? p : p + sep)
}

/** Node's own operating-system files, on Windows and POSIX alike. */
function isSystemNoise(name) {
  return SKIP_FILE_NAMES.has(name)
}

function shouldSkipDir(name) {
  if (SKIP_DIRS.has(name)) return true
  if (SKIP_DIR_RE.test(name)) return true
  return false
}

function shouldSkipFile(name, size, maxBytes) {
  if (isSystemNoise(name)) return true
  if (size > maxBytes) return true
  return SKIP_FILE_RE.test(name) && !/\.(md|json|txt|yaml|yml)$/i.test(name)
}

/**
 * Walk one tree and report the files to archive.
 *
 * Links need one distinction. A linked dependency *tree* (a `node_modules`
 * junction whose target is a package store) must never be followed, or the
 * archive swallows the whole store and the target machine re-links to a path it
 * does not have. But a package installed with `link:` — how DSH installs a
 * local plugin directory — is itself a junction, and its files are exactly what
 * carries the plugin to the other machine. `linkRoots` names the entries whose
 * contents are real sources to copy; every other link is skipped.
 */
async function walk(root, { excluded = [], maxBytes = Infinity, ignore = () => false, skipPaths = [], followLinks = [], onNote = () => {} } = {}) {
  const files = []
  const skippedRoots = new Set(skipPaths.filter(Boolean).map((p) => abs(p).toLowerCase()))
  const followSet = new Set(followLinks.filter(Boolean).map((p) => abs(p).toLowerCase()))
  let skipped = 0
  let bytes = 0
  const stack = [abs(root)]
  while (stack.length > 0) {
    const dir = stack.pop()
    if (skippedRoots.has(abs(dir).toLowerCase())) { skipped += 1; continue }
    let entries
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true })
    } catch (error) {
      onNote(`跳过无法读取的目录 ${dir}：${error.code ?? error.message}`)
      skipped += 1
      continue
    }
    for (const entry of entries) {
      const full = join(dir, entry.name)
      const relative = toArchivePath(full, root)
      if (ignore(relative, entry)) { skipped += 1; continue }
      if (skippedRoots.has(abs(full).toLowerCase())) { skipped += 1; continue }
      if (entry.isSymbolicLink()) {
        if (!followSet.has(abs(full).toLowerCase())) { skipped += 1; continue }
        // A followed link is read as a directory or a file by its target.
        const targetStat = await fsp.stat(full).catch(() => null)
        if (!targetStat) { skipped += 1; continue }
        if (targetStat.isDirectory()) {
          if (shouldSkipDir(entry.name)) { skipped += 1; continue }
          stack.push(full)
          continue
        }
        if (!targetStat.isFile()) continue
        if (excluded.some((re) => re.test(relative))) { skipped += 1; continue }
        if (shouldSkipFile(entry.name, targetStat.size, maxBytes)) { skipped += 1; continue }
        files.push({ absolute: full, relative, size: targetStat.size, mtimeMs: targetStat.mtimeMs })
        bytes += targetStat.size
        continue
      }
      if (entry.isDirectory()) {
        if (shouldSkipDir(entry.name)) { skipped += 1; continue }
        if (excluded.some((re) => re.test(relative))) { skipped += 1; continue }
        stack.push(full)
        continue
      }
      if (!entry.isFile()) continue
      if (excluded.some((re) => re.test(relative))) { skipped += 1; continue }
      let stat
      try {
        stat = await fsp.stat(full)
      } catch {
        skipped += 1
        continue
      }
      if (shouldSkipFile(entry.name, stat.size, maxBytes)) { skipped += 1; continue }
      files.push({ absolute: full, relative, size: stat.size, mtimeMs: stat.mtimeMs })
      bytes += stat.size
    }
  }
  files.sort((a, b) => (a.relative < b.relative ? -1 : 1))
  return { root: abs(root), files, skipped, bytes }
}

/**
 * Direct child links of `dir` whose target is a package.
 *
 * A `link:` install points straight at a package directory, so the target has
 * a `package.json`. A dependency store or a workspace mount does not, and
 * following one of those would archive an entire package store.
 */
async function linkedPackages(dir) {
  let entries
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true })
  } catch {
    return []
  }
  const out = []
  for (const entry of entries) {
    if (!entry.isSymbolicLink()) continue
    const path = join(dir, entry.name)
    const isPackage = await fsp.stat(join(path, 'package.json')).then((s) => s.isFile(), () => false)
    if (isPackage) out.push(path)
  }
  return out
}

/** Names of the `@scope` directories under node_modules. */
async function linkedScopes(dir) {
  let entries
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true })
  } catch {
    return []
  }
  return entries.filter((e) => e.isDirectory() && e.name.startsWith('@')).map((e) => join(dir, e.name))
}

/** Archive-relative name → link target, recorded so a restore can report it. */
async function readLinkMap(modules, links) {
  const map = {}
  for (const link of links) {
    const target = await fsp.readlink(link).catch(() => null)
    if (!target) continue
    map[toArchivePath(link, modules)] = target
  }
  return map
}

/** Read the workspace registry to find the project folders to carry. */
export async function readWorkspaces(home) {
  const file = join(home, 'storages', 'workspace.json')
  try {
    const doc = JSON.parse(await fsp.readFile(file, 'utf8'))
    const table = doc?.tables?.workspaces
    if (!table || typeof table !== 'object') return []
    const out = []
    for (const record of Object.values(table)) {
      if (!record || typeof record.path !== 'string' || !record.path.trim()) continue
      if (!isAbsolute(record.path)) continue
      out.push({ path: resolve(record.path), title: typeof record.title === 'string' ? record.title : '' })
    }
    return out
  } catch {
    return []
  }
}

/**
 * Build the list of archive sections for this machine.
 *
 * @returns {Promise<{ home: string, profile: string, sections: object[], warnings: string[] }>}
 */
export async function plan(env = process.env, options = {}) {
  const home = dshHome(env)
  const profile = profileName(env)
  const profileDir = await resolveProfileDir(env)
  const warnings = []
  const sections = []
  // `exactScope` when the caller is measuring one bucket; otherwise the stored
  // scope, which fills in the documented defaults.
  const scope = options.exact ? exactScope(options.scope) : normalizeScope(options.scope)
  // The archive being written, or a folder already full of archives, must never
  // land inside a project folder that is being packed.
  const skipPaths = (options.destDir ? [resolve(options.destDir)] : []).concat(
    (options.extraSkipPaths ?? []).map((p) => resolve(p)),
  )

  // Buckets a person ticks individually. `settings` is forced on by
  // normalizeScope, so an unset key never silently drops the profile.
  const wanted = (key) => scope[key] === true

  const homeTree = await walk(home, {
    // The credentials file is decided by the scope below, not by the blanket
    // rule, so ticking "credentials" actually carries it.
    excluded: HOME_EXCLUDED.filter((re) => !re.test('.credentials.yaml')),
    ignore: (relative) => {
      const segments = relative.split('/').filter(Boolean)
      const top = (segments[0] ?? '').toLowerCase()
      // `profiles` is carried by its own section, never by this walk.
      if (top === 'profiles') return true
      // Never-travel and this plugin's own state, whatever the scope says.
      if (HOME_NEVER.some((re) => re.test(relative))) return true
      if (HOME_SELF.some((re) => re.test(relative))) return true
      if (relative.toLowerCase() === '.credentials.yaml') return !wanted('credentials')
      // A bucket is carried only when it was ticked. This runs for the
      // directory itself as well as for each file inside it, so an unticked
      // bucket is never descended into.
      return !wanted(scopeOfHomePath(relative))
    },
    onNote: (message) => warnings.push(message),
  })
  sections.push({ kind: 'home', prefix: 'home/', tree: homeTree })

  const profileExists = await isDirectory(profileDir)
  if (!profileExists) {
    warnings.push(`找不到 profile 目录 ${profileDir}，插件配置不会被备份`)
  } else {
    const profileTree = await walk(profileDir, {
      ignore: (relative) => relative.startsWith('node_modules') || relative.startsWith('cloud-backup'),
      onNote: (message) => warnings.push(message),
    })
    sections.push({ kind: 'profile', prefix: 'profile/', tree: profileTree, name: profile })

    const modules = join(profileDir, 'node_modules')
    const modulesExist = await isDirectory(modules)
    if (modulesExist && wanted('settings')) {
      // Packages DSH installed with `link:` point at a local directory: those
      // are the user's own plugins and must travel as real files. Everything
      // else under node_modules is a normal install and is copied as usual.
      const linked = await linkedPackages(modules)
      const scoped = []
      for (const scope of await linkedScopes(modules)) {
        scoped.push(...await linkedPackages(scope))
      }
      const installTree = await walk(modules, {
        followLinks: [...linked, ...scoped],
        ignore: (relative, entry) => {
          const first = relative.split('/')[0]
          if (!first) return true
          // Directories pnpm derives itself.
          if (entry?.isDirectory?.() && (first === '.pnpm' || first === '.ignored')) return true
          // pnpm's machine-bound bookkeeping. These record ABSOLUTE store paths;
          // carried to another machine they make every later `pnpm install`
          // refuse ("the linked store is not the one pnpm resolves"), which is
          // exactly what breaks installing a plugin from the Discover tab.
          // The packages themselves travel fine — the next install rewrites it.
          if (PNPM_STATE.some((re) => re.test(`profiles/x/node_modules/${relative}`))) return true
          if (relative === '.modules.yaml' || relative === '.pnpm-workspace-state-v1.json') return true
          return false
        },
        onNote: (message) => warnings.push(message),
      })
      if (installTree.files.length > 0) {
        const links = await readLinkMap(modules, [...linked, ...scoped])
        sections.push({ kind: 'installs', prefix: 'installs/', tree: installTree, name: profile, links })
      }
    }
  }

  const workspaces = wanted('projects') ? await readWorkspaces(home) : []
  const seen = new Set()
  let index = 0
  for (const workspace of workspaces) {
    const key = abs(workspace.path).toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    if (isInside(home, workspace.path)) {
      warnings.push(`项目 ${workspace.path} 位于 DSH 数据目录内，已随数据目录备份，跳过重复打包`)
      continue
    }
    const exists = await isDirectory(workspace.path)
    if (!exists) {
      warnings.push(`项目目录不存在，已跳过：${workspace.path}`)
      continue
    }
    const tree = await walk(workspace.path, {
      excluded: PROJECT_EXCLUDED,
      skipPaths,
      onNote: (message) => warnings.push(message),
    })
    index += 1
    sections.push({ kind: 'project', prefix: `projects/${String(index).padStart(3, '0')}/`, tree, path: abs(workspace.path), title: workspace.title })
  }

  return { home, profile, profileDir, scope, sections, warnings }
}

/** Total file count and byte count of a plan, for reporting before writing. */
export function summarize(planResult) {
  let files = 0
  let bytes = 0
  for (const section of planResult.sections) {
    files += section.tree.files.length
    bytes += section.tree.bytes
  }
  return { files, bytes, sections: planResult.sections.length }
}
