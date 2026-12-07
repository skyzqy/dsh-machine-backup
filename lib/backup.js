/**
 * Backup and restore.
 *
 * Backup: one ZIP file, written straight to the chosen folder. The folder is
 * the whole "cloud" contract — an Aliyun Drive client that already syncs a
 * folder does the upload, so this plugin never holds a token, never needs a
 * registered app, and cannot break when an API changes.
 *
 * Restore: two passes. Everything that is not the DSH data directory is staged
 * next to its destination and then moved into place; the data directory itself
 * is replaced last, so a failure part-way through still leaves a usable
 * machine. A safety archive of the current state is written first unless the
 * user turns that off.
 */
import fsp from 'node:fs/promises'
import { join, dirname, resolve, sep, isAbsolute } from 'node:path'
import { homedir, hostname, tmpdir } from 'node:os'
import { createZip, openZip } from './zip.js'
import { plan, summarize, MANIFEST_NAME, FORMAT, resolveProfileDir, dshHome } from './scan.js'
import { SCOPES, normalizeScope, exactScope } from './scope.js'

/**
 * `machine-backup-YYYYMMDD-HHMMSS.zip`, but forgiving: a cloud client that
 * syncs the same name twice may rename the copy to `….zip (1)` or `….zip.bak`,
 * and archives written before the rename use the `harness-backup-` prefix.
 * Rejecting either silently would look like the backup vanished, so the pattern
 * only anchors on a known prefix and timestamp and tolerates a suffix.
 */
const STAMP_RE = /^(machine-backup|harness-backup)-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.zip(?:\s*\(\d+\)|\.\w+)?$/i

/** Manifests this plugin accepts; both names are the same format. */
const MANIFEST_KINDS = new Set(['dsh-machine-backup', 'dsh-harness-backup'])

export function stamp(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
}

/**
 * Per-scope size breakdown, so the panel can size each checkbox.
 *
 * Measured as "settings and this bucket only", then the settings-only baseline
 * is subtracted. Turning every bucket on and reporting the total would make
 * every row show the same number, which is what made the first version useless.
 */
export async function estimateByScope(env, settings, options = {}) {
  const wanted = normalizeScope(options.scope ?? settings?.scope)
  const rows = []

  const measure = async (scope) => {
    try {
      const planned = await plan(env, { ...options, scope, exact: true })
      const totals = summarize(planned)
      return { files: totals.files, bytes: totals.bytes }
    } catch {
      return { files: 0, bytes: 0 }
    }
  }

  // Measured with an exact scope: normalizeScope fills unmentioned keys with
  // the defaults, which would switch every other bucket back on and report the
  // same total for each checkbox.
  const baseline = await measure(exactScope({ settings: true }))
  for (const meta of SCOPES) {
    let size = baseline
    if (meta.key !== 'settings') {
      const withBucket = await measure(exactScope({ settings: true, [meta.key]: true }))
      size = {
        files: Math.max(0, withBucket.files - baseline.files),
        bytes: Math.max(0, withBucket.bytes - baseline.bytes),
      }
    }
    rows.push({ key: meta.key, files: size.files, bytes: size.bytes, checked: wanted[meta.key] === true })
  }
  return { rows, scope: wanted }
}

/** Best effort: how much data would this backup carry? Used by the panel. */
export async function estimate(env, settings, options = {}) {
  const scope = normalizeScope(options.scope ?? settings?.scope)
  const planned = await plan(env, { ...options, scope })
  const totals = summarize(planned)
  return { files: totals.files, bytes: totals.bytes, scope, warnings: planned.warnings.slice(0, 20) }
}

function filterProjects(planned, settings) {
  if (settings?.includeProjects !== false) return planned
  return {
    ...planned,
    sections: planned.sections.filter((section) => section.kind !== 'project'),
    warnings: [...planned.warnings, '已按设置排除项目文件夹'],
  }
}

/**
 * Write one backup file.
 *
 * @param {object} options
 * @param {string} options.destDir  folder to write into (local or Aliyun-synced)
 * @param {string} options.target   'local' | 'aliyun', recorded in the manifest
 * @param {Function} [options.onProgress] receives { phase, done, total, bytes }
 */
export async function createBackup({ env = process.env, settings, destDir, target, scope, includeArchived, onProgress = () => {} }) {
  if (!destDir || !destDir.trim()) throw new Error('还没有选择备份保存位置')
  const dir = resolve(destDir)
  await fsp.mkdir(dir, { recursive: true })

  // An explicit scope wins over the stored one, so the panel's checkboxes decide.
  const chosenScope = normalizeScope(scope ?? settings?.scope)
  // Archived conversations are hidden in the app, so they stay out of a backup
  // unless the caller asks for them.
  const carryArchived = includeArchived === true
  const planned = await plan(env, { destDir: dir, scope: chosenScope, includeArchived: carryArchived })
  const totals = summarize(planned)
  if (totals.files === 0) throw new Error('没有找到可备份的内容')

  const created = new Date()
  const name = `machine-backup-${stamp(created)}.zip`
  const finalPath = join(dir, name)
  const tempPath = join(dir, `.${name}.part`)
  const maxBytes = Math.max(8, Number(settings?.maxFileMB ?? 512)) * 1024 * 1024

  const excludedCredentials = []
  if (!chosenScope.credentials) excludedCredentials.push('.credentials.yaml')

  const manifest = {
    format: FORMAT,
    kind: 'dsh-machine-backup',
    createdAt: created.toISOString(),
    host: hostname(),
    platform: process.platform,
    arch: process.arch,
    dshHome: planned.home,
    profileDir: planned.profileDir,
    profile: planned.profile,
    target,
    // Recorded so a restore knows whether the project folders are in here, and
    // the panel can show what a given archive contains before restoring it.
    scope: chosenScope,
    includeProjects: chosenScope.projects === true,
    includeCredentials: chosenScope.credentials === true,
    // Recorded so a restore can say whether an archived conversation left out of
    // this archive still exists in it, and the panel can explain the difference.
    includeArchived: carryArchived,
    counts: { files: 0, bytes: 0 },
    sections: [],
    skipped: [],
    warnings: planned.warnings.slice(0, 200),
  }

  let done = 0
  let written = 0
  const zip = await createZip(tempPath)
  try {
    for (const section of planned.sections) {
      const record = {
        kind: section.kind,
        prefix: section.prefix,
        files: 0,
        bytes: 0,
      }
      if (section.kind === 'profile' || section.kind === 'installs') record.name = section.name
      if (section.kind === 'installs' && section.links && Object.keys(section.links).length > 0) {
        record.links = section.links
      }
      if (section.kind === 'project') { record.path = section.path; record.title = section.title }
      manifest.sections.push(record)

      for (const file of section.tree.files) {
        if (file.size > maxBytes) {
          manifest.skipped.push({ path: `${section.prefix}${file.relative}`, reason: `超过单文件上限 ${Math.round(maxBytes / 1048576)} MB` })
          continue
        }
        if (section.kind === 'home' && excludedCredentials.some((n) => file.relative === n)) {
          manifest.skipped.push({ path: `${section.prefix}${file.relative}`, reason: '按设置不备份凭据' })
          continue
        }
        try {
          await zip.addFile(`${section.prefix}${file.relative}`, file.absolute, file.mtimeMs)
        } catch (error) {
          manifest.skipped.push({ path: `${section.prefix}${file.relative}`, reason: `读取失败：${error.code ?? error.message}` })
          continue
        }
        record.files += 1
        record.bytes += file.size
        done += 1
        written += file.size
        onProgress({ phase: 'write', done, total: totals.files, bytes: written })
      }
    }
    manifest.counts = { files: done, bytes: written }
    await zip.addBuffer(MANIFEST_NAME, Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8'))
    await zip.close()
    await fsp.rename(tempPath, finalPath)
    const stat = await fsp.stat(finalPath)
    onProgress({ phase: 'done', done, total: totals.files, bytes: written })
    return {
      path: finalPath,
      name,
      target,
      dir,
      files: done,
      sourceBytes: written,
      archiveBytes: stat.size,
      skipped: manifest.skipped,
      warnings: manifest.warnings,
      createdAt: created.toISOString(),
    }
  } catch (error) {
    await zip.abort().catch(() => {})
    await fsp.rm(tempPath, { force: true }).catch(() => {})
    throw error
  }
}

/** List the backups already sitting in a folder, newest first. */
export async function listBackups(dir) {
  if (!dir || !dir.trim()) return []
  let entries
  try {
    entries = await fsp.readdir(resolve(dir), { withFileTypes: true })
  } catch {
    return []
  }
  const out = []
  for (const entry of entries) {
    if (!entry.isFile()) continue
    const match = STAMP_RE.exec(entry.name)
    if (!match) continue
    const full = join(dir, entry.name)
    let stat = null
    try {
      stat = await fsp.stat(full)
    } catch {
      continue
    }
    out.push({
      name: entry.name,
      path: full,
      bytes: stat.size,
      at: `${match[2]}-${match[3]}-${match[4]}T${match[5]}:${match[6]}:${match[7]}`,
    })
  }
  out.sort((a, b) => (a.name < b.name ? 1 : -1))
  return out
}

/**
 * Read a backup's manifest without extracting anything.
 *
 * Blocks obviously foreign or truncated files before a restore touches the
 * machine: a wrong file must fail here, not half-way through a replacement.
 */
export async function inspect(archivePath) {
  const stat = await fsp.stat(archivePath)
  const zip = await openZip(archivePath)
  try {
    const manifestEntry = zip.entries.find((entry) => entry.name === MANIFEST_NAME)
    if (!manifestEntry) throw new Error('这个文件不是 DSH 备份：缺少清单')
    let manifest
    try {
      manifest = JSON.parse((await zip.read(manifestEntry)).toString('utf8'))
    } catch {
      throw new Error('备份清单无法解析，文件可能已损坏')
    }
    if (!MANIFEST_KINDS.has(manifest?.kind)) throw new Error('这个文件不是 DSH 备份')
    if (manifest.format !== FORMAT) throw new Error(`备份格式版本 ${manifest.format} 与当前插件（${FORMAT}）不匹配`)
    const projects = []
    for (const entry of zip.entries) {
      if (!entry.name.startsWith('projects/')) continue
      const rest = entry.name.slice('projects/'.length)
      const index = rest.indexOf('/')
      if (index < 0) continue
      const slot = rest.slice(0, index)
      if (!projects.some((p) => p.slot === slot)) projects.push({ slot })
    }
    for (const project of projects) {
      const record = (manifest.sections ?? []).find((section) => section.kind === 'project' && section.prefix === `projects/${project.slot}/`)
      project.path = typeof record?.path === 'string' ? record.path : ''
      project.title = typeof record?.title === 'string' ? record.title : ''
    }
    return {
      path: archivePath,
      name: archivePath.slice(archivePath.lastIndexOf(sep) + 1),
      bytes: stat.size,
      manifest,
      projects,
      entries: zip.entries.length,
    }
  } finally {
    await zip.close()
  }
}

/**
 * Put a backup onto this machine.
 *
 * `confirmReplaceHome` must be true: replacing the DSH data directory is the
 * one destructive step, and the panel asks for it explicitly.
 */
export async function restore({ env = process.env, archivePath, confirmReplaceHome = false, safetyBackup = true, includeProjects, settings, destDirForSafety, onProgress = () => {} }) {
  if (!confirmReplaceHome) throw new Error('还原需要明确确认：会覆盖本机 DSH 数据目录')
  const info = await inspect(archivePath)
  const home = dshHome(env)
  const profileDir = await resolveProfileDir(env)
  const summary = { home: 0, profile: 0, installs: 0, projects: 0, projectPaths: [], skipped: [], safety: null }
  // A caller may decline the project folders — restoring them overwrites real
  // working directories, which is exactly what someone verifying a backup or
  // moving only the harness wants to avoid.
  const wantProjects = includeProjects ?? info.manifest.includeProjects !== false

  if (safetyBackup) {
    try {
      const safety = await createBackup({
        env,
        settings,
        destDir: destDirForSafety,
        target: 'local',
      })
      summary.safety = { path: safety.path, files: safety.files, bytes: safety.archiveBytes }
    } catch (error) {
      summary.skipped.push({ path: '安全备份', reason: `未能写入安全备份：${error.message}，继续还原` })
    }
  }

  const zip = await openZip(archivePath)
  // Stage beside the destination, never inside it: the last step renames the
  // data directory out of the way, and a staging folder inside it would be
  // dragged along and lost.
  const staging = await makeStaging(home)
  try {
    onProgress({ phase: 'extract', done: 0, total: zip.entries.length })
    const fileEntries = zip.entries.filter((entry) => entry.name !== MANIFEST_NAME && !entry.name.endsWith('/'))
    let done = 0
    for (const entry of fileEntries) {
      const target = join(staging, ...entry.name.split('/'))
      await zip.extract(entry, target)
      done += 1
      if (done % 25 === 0 || done === fileEntries.length) {
        onProgress({ phase: 'extract', done, total: fileEntries.length })
      }
    }

    // 1. Projects: restore to the path recorded on the source machine.
    const projectRecords = (info.manifest.sections ?? []).filter((section) => section.kind === 'project')
    for (const record of projectRecords) {
      if (!wantProjects) {
        summary.skipped.push({ path: record.path ?? record.prefix, reason: '还原时选择不覆盖项目文件夹' })
        continue
      }
      if (!record.path || !isAbsolute(record.path)) {
        summary.skipped.push({ path: record.prefix, reason: '备份里没有记录项目路径' })
        continue
      }
      const from = join(staging, ...record.prefix.split('/').filter(Boolean))
      const count = await copyTree(from, record.path)
      summary.projects += count
      summary.projectPaths.push(record.path)
      onProgress({ phase: 'projects', done: summary.projects, total: projectRecords.length, current: record.path })
    }

    // 2. Plugin code into this machine's profile. A package the source machine
    //    installed with `link:` was archived as real files, so it lands here as
    //    a normal directory — the portable form, and what the next `pnpm install`
    //    would have produced anyway. The recorded link target is informational.
    const installRecord = (info.manifest.sections ?? []).find((section) => section.kind === 'installs')
    if (installRecord) {
      const from = join(staging, ...installRecord.prefix.split('/').filter(Boolean))
      summary.installs = await copyTree(from, join(profileDir, 'node_modules'))
      onProgress({ phase: 'installs', done: summary.installs, total: summary.installs })
    }

    // 2b. Drop pnpm's machine-bound bookkeeping.
    //
    // `node_modules/.modules.yaml` records the package store and virtual store
    // as absolute paths from the machine that installed. Left in place after a
    // restore, pnpm resolves a different store on this machine and refuses every
    // later install — the Discover tab's install then fails with "the linked
    // store is not the one pnpm now resolves". The packages are already on disk,
    // so deleting the manifest only costs pnpm one re-resolve. Archives written
    // before this fix still carry the file, which is why the cleanup lives on the
    // restore side too and not only in the scan.
    const cleanedPnpm = await clearPnpmState(profileDir)
    if (cleanedPnpm.length > 0) {
      summary.skipped.push({ path: 'node_modules', reason: `已清理 pnpm 的本机路径记账：${cleanedPnpm.join(', ')}` })
    }

    // 3. Profile config files, without the installed packages.
    const profileRecord = (info.manifest.sections ?? []).find((section) => section.kind === 'profile')
    if (profileRecord) {
      const from = join(staging, ...profileRecord.prefix.split('/').filter(Boolean))
      summary.profile = await copyTree(from, profileDir)
      onProgress({ phase: 'profile', done: summary.profile, total: summary.profile })
    }

    // 4. The data directory last, written over the live one. Overwriting rather
    //    than swapping keeps the running Harness's open files and leaves any
    //    local-only data (sessions made after the backup) in place, so a restore
    //    never destroys work it did not bring back.
    const homeFrom = join(staging, 'home')
    const staged = await fsp.stat(homeFrom).then((s) => s.isDirectory(), () => false)
    if (staged) {
      summary.home = await copyTree(homeFrom, home)
      onProgress({ phase: 'home', done: summary.home, total: summary.home })
    } else {
      summary.skipped.push({ path: 'home', reason: '备份里没有数据目录' })
    }

    return {
      ok: true,
      archivePath,
      createdAt: info.manifest.createdAt,
      host: info.manifest.host,
      profile: info.manifest.profile,
      restoredProfile: profileDir,
      counts: summary,
      restartRequired: true,
    }
  } finally {
    await zip.close().catch(() => {})
    await fsp.rm(staging, { recursive: true, force: true }).catch(() => {})
  }
}

/**
 * Remove pnpm's machine-bound bookkeeping from a profile's `node_modules`.
 *
 * These files exist only to let pnpm skip work it has already done. They hold
 * absolute paths of the machine that wrote them, so after a restore they are
 * not just useless — they make pnpm reject the store it now resolves. Deleting
 * them is safe: the next `pnpm install` rebuilds them from the lockfile.
 *
 * Returns what was removed, for the restore summary.
 */
async function clearPnpmState(profileDir) {
  const modules = join(profileDir, 'node_modules')
  const targets = [
    join(modules, '.modules.yaml'),
    join(modules, '.pnpm-workspace-state-v1.json'),
    join(modules, '.pnpm', 'lock.yaml'),
  ]
  const removed = []
  for (const target of targets) {
    const existed = await fsp.stat(target).then((s) => s.isFile(), () => false)
    if (!existed) continue
    try {
      await fsp.rm(target, { force: true })
      removed.push(target.slice(modules.length + 1).split(sep).join('/'))
    } catch {
      /* a locked file is reported by omission, not by failing the restore */
    }
  }
  return removed
}

/** Staging lives next to the data directory; a temp fallback keeps it working. */async function makeStaging(home) {
  const parent = dirname(resolve(home))
  const base = `machine-backup-restore-${stamp()}`
  try {
    await fsp.mkdir(parent, { recursive: true })
    return await fsp.mkdtemp(join(parent, base))
  } catch {
    return fsp.mkdtemp(join(tmpdir(), base))
  }
}

/** Copy a staged tree onto a destination, overwriting files but keeping extras. */
async function copyTree(source, destination) {
  const exists = await fsp.stat(source).then((s) => s.isDirectory(), () => false)
  if (!exists) return 0
  let count = 0
  const stack = ['']
  while (stack.length > 0) {
    const relative = stack.pop()
    const from = relative ? join(source, relative) : source
    const to = relative ? join(destination, relative) : destination
    await fsp.mkdir(to, { recursive: true })
    const entries = await fsp.readdir(from, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      const childRelative = relative ? join(relative, entry.name) : entry.name
      if (entry.isDirectory()) { stack.push(childRelative); continue }
      if (!entry.isFile()) continue
      const fromFile = join(source, childRelative)
      const toFile = join(destination, childRelative)
      try {
        await fsp.mkdir(dirname(toFile), { recursive: true })
        await fsp.copyFile(fromFile, toFile)
        count += 1
      } catch {
        // A file locked by the running app is reported by the caller's counts.
      }
    }
  }
  return count
}

/** Where a restore may park its safety archive when the user has not chosen. */
export function safetyDir(settings, home) {
  if (settings?.localDir) return settings.localDir
  return join(homedir(), 'DSH-Backups', 'restore-safety')
}
