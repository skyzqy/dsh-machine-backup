/**
 * Plugin settings, kept in the plugin's own file.
 *
 * The profile's `cordis.patch.yml` belongs to the user: it holds other bundles'
 * rows, comments and expressions, and a bundle-inserted row cannot be edited
 * through the config editor. So the two folders and the few switches the user
 * changes in the panel live here, merged over the row config.
 */
import fsp from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { defaultScope, normalizeScope } from './scope.js'

export const DEFAULTS = {
  /** Where "local" backups are written. */
  localDir: '',
  /** Folder the Aliyun Drive client already syncs. Empty = not configured. */
  aliyunDir: '',
  /** Which of the two the panel saves to: 'local' | 'aliyun'. */
  target: 'local',
  /** Which content buckets the next backup carries; the panel owns these. */
  scope: defaultScope(),
  /**
   * Whether archived conversations travel too.
   *
   * Archived conversations are hidden from every grouping surface, so a backup
   * of "what this machine shows" leaves them out. Someone who archives to tidy
   * the sidebar and later restores expects to find only what they could see.
   */
  includeArchived: false,
  /** Write a full safety archive before a restore overwrites anything. */
  safetyBackup: true,
  /** Largest single file to carry, in megabytes. */
  maxFileMB: 512,
}

export function settingsPath(home) {
  return join(home, 'machine-backup', 'settings.json')
}

/** The folder used before the rename, read once so upgrades keep the user's choice. */
function legacySettingsPath(home) {
  return join(home, 'harness-backup', 'settings.json')
}

export function defaultLocalDir(home) {
  return join(homedir(), 'DSH-Backups') || join(home, 'machine-backup', 'store')
}

/**
 * A folder is usable when it exists, or when it is simply not created yet —
 * the panel creates it on the first backup, so "does not exist" is an ordinary
 * first-run state, not a fault to paint red.
 */
export function folderState(path) {
  return path && path.trim() ? 'set' : 'unset'
}

function clean(raw, home) {
  const out = {}
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    if (typeof raw.localDir === 'string') out.localDir = raw.localDir.trim()
    if (typeof raw.aliyunDir === 'string') out.aliyunDir = raw.aliyunDir.trim()
    if (raw.target === 'local' || raw.target === 'aliyun') out.target = raw.target
    if (typeof raw.safetyBackup === 'boolean') out.safetyBackup = raw.safetyBackup
    if (typeof raw.includeArchived === 'boolean') out.includeArchived = raw.includeArchived
    if (typeof raw.maxFileMB === 'number' && Number.isFinite(raw.maxFileMB)) {
      out.maxFileMB = Math.min(4096, Math.max(8, Math.round(raw.maxFileMB)))
    }
    // `scope` is the current shape. An older settings file still holds
    // `includeProjects`/`includeCredentials`; translate them so an upgrade keeps
    // the user's intent instead of silently switching to the defaults.
    if (raw.scope && typeof raw.scope === 'object') {
      out.scope = normalizeScope(raw.scope)
    } else {
      const migrated = defaultScope()
      if (typeof raw.includeProjects === 'boolean') migrated.projects = raw.includeProjects
      if (typeof raw.includeCredentials === 'boolean') migrated.credentials = raw.includeCredentials
      out.scope = normalizeScope(migrated)
    }
  }
  if (!out.scope) out.scope = defaultScope()
  if (!out.localDir) out.localDir = defaultLocalDir(home)
  // A chosen target with no folder behind it is a dead end: nothing to write to
  // and a panel that cannot say why. Fall back to the location that exists.
  if (out.target === 'aliyun' && !out.aliyunDir) out.target = 'local'
  if (out.target === 'local' && !out.localDir) out.target = out.aliyunDir ? 'aliyun' : 'local'
  return out
}

/**
 * Read the stored settings, falling back to the pre-rename file once.
 *
 * The rename from `dsh-harness-backup` must not silently forget the folders a
 * user already picked, so an existing installation upgrades in place.
 */
async function readStored(home) {
  for (const path of [settingsPath(home), legacySettingsPath(home)]) {
    try {
      const doc = JSON.parse(await fsp.readFile(path, 'utf8'))
      if (doc && typeof doc === 'object' && !Array.isArray(doc)) return doc
    } catch {
      /* try the next location */
    }
  }
  return {}
}

/** Precedence: defaults → stored file → row config fields that are actually set. */
export async function load(home, rowConfig = {}) {
  const merged = { ...DEFAULTS, ...clean(await readStored(home), home) }
  for (const [key, value] of Object.entries(rowConfig ?? {})) {
    if (value === undefined || value === null || value === '') continue
    merged[key] = value
  }
  return clean(merged, home)
}

export async function save(home, patch) {
  const current = clean(await readStored(home), home)
  const next = { ...current, ...stripEmpty(patch) }
  const dir = join(home, 'machine-backup')
  await fsp.mkdir(dir, { recursive: true })
  await fsp.writeFile(settingsPath(home), `${JSON.stringify(next, null, 2)}\n`, 'utf8')
  return clean(next, home)
}

function stripEmpty(patch) {
  const out = {}
  for (const [key, value] of Object.entries(patch ?? {})) {
    if (value !== undefined && value !== null) out[key] = value
  }
  return out
}

/** The folder a target name currently points at, or '' when unset. */
export function dirFor(settings, target) {
  return target === 'aliyun' ? settings.aliyunDir : settings.localDir
}