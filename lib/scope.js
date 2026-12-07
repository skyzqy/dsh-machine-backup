/**
 * What a backup may contain, as the checkboxes in the panel present it.
 *
 * The split follows what a person actually thinks about on a new machine:
 * "my conversations", "my uploaded files", "my plugins and settings", "my
 * plugin data", "my project folders", "my keys". Each key names one such
 * bucket, and every bucket is independently optional.
 *
 * `settings` is the one bucket that is always carried: without the profile
 * manifest and plugin code, a restore produces a machine that looks like the
 * old one but runs none of it.
 */
import { join } from 'node:path'

/**
 * @typedef {'settings'|'sessions'|'attachments'|'data'|'projects'|'credentials'} ScopeKey
 */

export const SCOPES = [
  {
    key: 'settings',
    title: { zh: '设置与插件', en: 'Settings & plugins' },
    hint: {
      zh: '环境配置、插件清单、已安装插件的代码',
      en: 'Profile configuration, the plugin list, and installed plugin code',
    },
    /** Cannot be turned off: a restore without it is not the same machine. */
    required: true,
    fallback: true,
  },
  {
    key: 'sessions',
    title: { zh: '会话记录', en: 'Sessions' },
    hint: {
      zh: '对话历史与它们所属的项目分组',
      en: 'Conversation history and the workspace grouping it belongs to',
    },
    required: false,
    fallback: true,
  },
  {
    key: 'attachments',
    title: { zh: '附件', en: 'Attachments' },
    hint: {
      zh: '上传到对话的图片与文件',
      en: 'Images and files uploaded into conversations',
    },
    required: false,
    fallback: true,
  },
  {
    key: 'data',
    title: { zh: '插件数据', en: 'Plugin data' },
    hint: {
      zh: '工作区登记、自动化任务、各插件自己保存的状态',
      en: 'Workspace registry, scheduled tasks, and state other plugins keep',
    },
    required: false,
    fallback: true,
  },
  {
    key: 'projects',
    title: { zh: '项目文件', en: 'Project folders' },
    hint: {
      zh: '工作区里登记的项目目录。体积最大，默认不勾选',
      en: 'The project directories registered as workspaces. Largest; off by default',
    },
    required: false,
    fallback: false,
  },
  {
    key: 'credentials',
    title: { zh: '凭据', en: 'Credentials' },
    hint: {
      zh: 'API 密钥与登录令牌。加密绑定本机，换机通常解不开',
      en: 'API keys and sign-in tokens. Sealed to this machine; usually unreadable elsewhere',
    },
    required: false,
    fallback: false,
  },
]

export const SCOPE_KEYS = SCOPES.map((scope) => scope.key)

export function scopeTitle(key, lang = 'zh') {
  const scope = SCOPES.find((entry) => entry.key === key)
  return scope ? (scope.title[lang] ?? scope.title.zh) : key
}

/**
 * The scope a backup uses when the caller names none.
 *
 * Matches the historical behaviour of this plugin: everything except project
 * folders and credentials.
 */
export function defaultScope() {
  const out = {}
  for (const scope of SCOPES) out[scope.key] = scope.fallback === true
  return out
}

/**
 * Normalize a caller-supplied scope.
 *
 * Unknown keys are ignored and `settings` is forced on. A key the caller did
 * not mention keeps the default, which is what makes an old caller or a
 * corrupt settings file produce a sensible backup rather than an empty one.
 */
export function normalizeScope(raw) {
  const out = defaultScope()
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const key of SCOPE_KEYS) {
      if (typeof raw[key] === 'boolean') out[key] = raw[key]
    }
  }
  out.settings = true
  return out
}

/**
 * A scope that carries exactly what it names.
 *
 * Used when measuring one bucket's cost: the defaults would silently turn every
 * other bucket back on, which reported the same total for every checkbox.
 */
export function exactScope(raw) {
  const out = {}
  for (const key of SCOPE_KEYS) out[key] = raw?.[key] === true
  out.settings = true
  return out
}

/** True when the scope carries anything beyond the always-required bucket. */
export function scopeIsMinimal(scope) {
  const normalized = normalizeScope(scope)
  return SCOPE_KEYS.every((key) => key === 'settings' || normalized[key] === false)
}

/**
 * Which bucket a path under the DSH home belongs to.
 *
 * Called for both files and directories, so a single segment such as
 * `sessions` must resolve the same way its children do — otherwise the bucket
 * that decides whether to descend never agrees with the one that decides
 * whether to include the file.
 *
 * `settings` covers the loose configuration an installation keeps directly
 * under the home (sync config, per-plugin JSON, small state files) plus the
 * profile directory. `data` is the app's own store: the workspace registry,
 * scheduled tasks, and everything a plugin keeps in its own folder.
 */
export function scopeOfHomePath(relative) {
  const segments = String(relative).split(/[\\/]+/).filter(Boolean)
  const top = (segments[0] ?? '').toLowerCase()
  if (segments.length === 1 && top === '.credentials.yaml') return 'credentials'
  if (top === 'sessions') return 'sessions'
  if (top === 'attachments') return 'attachments'
  if (top === 'storages') return 'data'
  if (top === 'profiles') return 'settings'
  // A directory directly under the home is a plugin or app state folder: that
  // is the "plugin data" bucket, not configuration.
  if (segments.length === 1 && top.startsWith('.')) return 'settings'
  // Loose files directly under the home are configuration.
  if (segments.length === 1) return 'settings'
  // Everything else under a state folder belongs to that folder's bucket.
  return 'data'
}

/**
 * Directories under the home that are pure rebuildable or machine-local state.
 *
 * These never travel whatever the scope says, so they are filtered before the
 * bucket rules and never counted against any checkbox.
 */
export const HOME_NEVER = [
  /^dsh-runtimes(?:[\\/]|$)/i,
  /^cache(?:[\\/]|$)/i,
  /^\.chatsync-local(?:[\\/]|$)/i,
  /^workspace-repos(?:[\\/]|$)/i,
  /^node_modules(?:[\\/]|$)/i,
  /(?:^|[\\/])node_modules(?:[\\/]|$)/i,
]

/** Plugin-local state that belongs to the backup tool itself. */
export const HOME_SELF = [
  /^machine-backup(?:[\\/]|$)/i,
  /^harness-backup(?:[\\/]|$)/i,
]

/** Where a scope lives, for the panel's size hint. */
export function scopePaths(home, profileDir) {
  return {
    settings: [profileDir ?? join(home, 'profiles', 'desktop')],
    sessions: [join(home, 'sessions')],
    attachments: [join(home, 'attachments')],
    data: [join(home, 'storages')],
    projects: [],
    credentials: [join(home, '.credentials.yaml')],
  }
}
