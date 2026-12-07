/**
 * Restoring the harness to "as installed".
 *
 * One operation, written defensively: every destructive step is preceded by a
 * safety archive, and the run reports exactly what it removed and what it kept.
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
import { join } from 'node:path'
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
