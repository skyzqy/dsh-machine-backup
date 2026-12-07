/**
 * dsh-machine-backup — Client half.
 *
 * Four things to do, in the order a person does them: pick what to carry,
 * back it up, put it back on another machine, and tidy up when something has
 * gone wrong. The visual language follows the sync panel that ships in this
 * ecosystem: hairline cards, a section heading per task, and plain checkboxes
 * with a one-line explanation under each label.
 *
 * Destructive actions (restore-to-initial, deleting sessions) never run from a
 * stray click: each sits behind its own confirmation, states what will be
 * lost, and reports what it did afterwards.
 *
 * The scope list arrives from the Host with the size breakdown, so this file
 * never keeps a second copy that could drift from what the Host will pack.
 */
window.__ModuleLoader__.load({
  id: 'dsh-machine-backup',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback, useRef, useMemo } = React

    const NS = 'dsh-machine-backup'
    const API = '/dsh-machine-backup'

    const ZH = {
      'nav.title': '备份与还原',
      'tab.backup': '备份与还原',
      'tab.cleanup': '清理',
      'page.title': '备份与还原',
      'page.intro': '把本机 Harness 的整体状态存成一个文件，换电脑后一键还原；也可以把它恢复到刚安装的样子，或清理某个工作区的会话记录。',

      'scope.title': '备份内容',
      'scope.help': '勾选要带走的内容。设置与插件是必须的——没有它们，还原出来的机器只是看着像。',

      'target.title': '保存位置',
      'target.local': '本地文件夹',
      'target.aliyun': '阿里云盘',
      'target.use': '存到这里',
      'target.inUse': '当前',
      'target.choose': '选择…',
      'target.open': '打开',
      'target.unset': '还没有选择文件夹',
      'target.creatable': '还没有这个文件夹，备份时会自动创建',
      'target.aliyunHint': '选阿里云盘客户端在本机同步的文件夹。插件只写文件，上传交给客户端。',
      'target.localHint': '任意本地文件夹，也可以是网盘、NAS 或移动硬盘上的目录。',
      'target.backups': '{n} 个备份',

      'action.title': '备份与还原',
      'action.backup': '立即备份',
      'action.backingUp': '正在备份…',
      'action.estimate': '共 {files} 个文件，约 {size}',
      'action.estimating': '正在统计…',
      'action.done': '备份完成：{name}（{size}），保存在 {dir}',
      'action.skipped': '跳过 {n} 个文件',
      'action.restoreTitle': '从备份还原',
      'action.restoreHint': '选一个备份文件还原到这台电脑。还原会覆盖本机同名数据。',
      'action.restore': '还原选中备份',
      'action.restoring': '正在还原…',
      'action.restorePick': '先在列表里选一个备份，或填写文件路径',
      'action.empty': '这个位置还没有备份',
      'action.manual': '或填写备份文件路径',
      'action.projects': '同时还原项目文件夹',
      'action.projectsHint': '取消则只还原 Harness 自身数据，不动项目目录。',
      'action.confirm': '我明白：还原会覆盖本机数据',
      'action.restart': '已还原。请重启 DeepSeek Harness，插件与界面设置才会生效。',
      'action.restarted': '数据目录 {home} 个文件，项目 {projects} 个文件。',
      'action.safety': '还原前的安全备份：{path}',

      'reset.title': '恢复到初始状态',
      'reset.intro': '把本机 Harness 恢复成刚安装完成的样子：清空插件与个性化配置、清除会话与插件数据。执行前会自动写一份完整备份。',
      'reset.warn': '这会删除本机的插件、界面设置、会话记录与项目登记。',
      'reset.keepSessions': '保留会话记录',
      'reset.keepSessionsHint': '勾选则只重置配置与插件，对话历史保留。',
      'reset.confirm': '我明白：这会清除本机配置与数据',
      'reset.run': '恢复到初始状态',
      'reset.running': '正在恢复…',
      'reset.done': '已恢复初始状态。请重启 DeepSeek Harness。',
      'reset.kept': '保留了：{list}',

      'clean.title': '清理会话',
      'clean.intro': '永久删除某个工作区的会话记录文件。删除后无法恢复，也不受备份影响。',
      'clean.pick': '选择工作区',
      'clean.none': '没有可清理的工作区',
      'clean.size': '{count} 个会话 · {size}',
      'clean.preview': '查看将删除的内容',
      'clean.previewTitle': '将删除 {count} 个会话文件（{size}）',
      'clean.missing': '有 {n} 个会话在本机找不到文件',
      'clean.deleteWorkspace': '同时移除这个工作区',
      'clean.deleteWorkspaceHint': '不勾选则只删会话文件，工作区分组保留。',
      'clean.confirm': '我明白：删除后无法恢复',
      'clean.run': '永久删除',
      'clean.running': '正在删除…',
      'clean.done': '已删除 {count} 个会话（{size}），共 {files} 个文件。',
      'clean.needPick': '先选一个工作区',
      'clean.needConfirm': '请先勾选确认',

      'common.refresh': '刷新',
      'common.loading': '正在读取…',
      'common.error': '出错了',
      'common.cancel': '取消',
      'common.save': '保存',
      'common.noPicker': '当前环境不支持选择文件夹，请手动填写路径',
      'phase.write': '正在写入',
      'phase.extract': '正在解压',
      'phase.projects': '正在还原项目',
      'phase.installs': '正在还原插件',
      'phase.profile': '正在还原配置',
      'phase.home': '正在还原数据目录',
      'phase.start': '准备中',
      'phase.safety': '正在备份',
      'phase.plugins': '正在清理插件',
      'phase.data': '正在清理数据',
      'phase.delete': '正在删除',
      'progress': '{phase} {done}/{total}',
    }

    const EN = {
      'nav.title': 'Backup & restore',
      'tab.backup': 'Backup & restore',
      'tab.cleanup': 'Cleanup',
      'page.title': 'Backup & restore',
      'page.intro': 'Save this machine’s whole Harness into one file and bring it back on another computer; or reset it to a fresh install, or delete one workspace’s conversations.',

      'scope.title': 'What to carry',
      'scope.help': 'Tick what should travel. Settings and plugins are required — without them a restore only looks like the old machine.',

      'target.title': 'Save location',
      'target.local': 'Local folder',
      'target.aliyun': 'Aliyun Drive',
      'target.use': 'Save here',
      'target.inUse': 'Current',
      'target.choose': 'Choose…',
      'target.open': 'Open',
      'target.unset': 'No folder chosen yet',
      'target.creatable': 'This folder is created when you back up',
      'target.aliyunHint': 'Pick the folder the Aliyun Drive client syncs here. The plugin writes the file; the client uploads it.',
      'target.localHint': 'Any local folder, including a mounted drive, NAS or external disk.',
      'target.backups': '{n} backup(s)',

      'action.title': 'Back up and restore',
      'action.backup': 'Back up now',
      'action.backingUp': 'Backing up…',
      'action.estimate': '{files} files, about {size}',
      'action.estimating': 'Measuring…',
      'action.done': 'Backup finished: {name} ({size}), saved in {dir}',
      'action.skipped': '{n} file(s) skipped',
      'action.restoreTitle': 'Restore from a backup',
      'action.restoreHint': 'Pick a backup to restore onto this computer. A restore overwrites local data of the same kind.',
      'action.restore': 'Restore selected',
      'action.restoring': 'Restoring…',
      'action.restorePick': 'Select a backup, or type its path',
      'action.empty': 'No backups here yet',
      'action.manual': 'Or type the path of a backup file',
      'action.projects': 'Restore project folders too',
      'action.projectsHint': 'Clear to restore only the harness itself.',
      'action.confirm': 'I understand: a restore overwrites local data',
      'action.restart': 'Restored. Restart DeepSeek Harness so plugins and interface settings take effect.',
      'action.restarted': '{home} files in the data directory, {projects} project files.',
      'action.safety': 'Safety backup: {path}',

      'reset.title': 'Restore to initial state',
      'reset.intro': 'Bring this Harness back to how it looked right after installation: no third-party plugins, no personal settings, no conversations or plugin data. A full backup is written first.',
      'reset.warn': 'This deletes this machine’s plugins, interface settings, sessions and workspace registry.',
      'reset.keepSessions': 'Keep conversations',
      'reset.keepSessionsHint': 'Reset only configuration and plugins; conversation history stays.',
      'reset.confirm': 'I understand: this clears local configuration and data',
      'reset.run': 'Restore to initial state',
      'reset.running': 'Resetting…',
      'reset.done': 'Restored to the initial state. Restart DeepSeek Harness.',
      'reset.kept': 'Kept: {list}',

      'clean.title': 'Delete conversations',
      'clean.intro': 'Permanently delete one workspace’s session files. This cannot be undone and is not covered by any backup.',
      'clean.pick': 'Workspace',
      'clean.none': 'No workspace to clean',
      'clean.size': '{count} session(s) · {size}',
      'clean.preview': 'See what will be deleted',
      'clean.previewTitle': 'Deletes {count} session file(s) ({size})',
      'clean.missing': '{n} session(s) have no file on this machine',
      'clean.deleteWorkspace': 'Also remove this workspace',
      'clean.deleteWorkspaceHint': 'Leave clear to delete only the session files and keep the grouping.',
      'clean.confirm': 'I understand: deletion cannot be undone',
      'clean.run': 'Delete permanently',
      'clean.running': 'Deleting…',
      'clean.done': 'Deleted {count} session(s) ({size}), {files} files total.',
      'clean.needPick': 'Select a workspace first',
      'clean.needConfirm': 'Please tick the confirmation first',

      'common.refresh': 'Refresh',
      'common.loading': 'Loading…',
      'common.error': 'Something went wrong',
      'common.cancel': 'Cancel',
      'common.save': 'Save',
      'common.noPicker': 'This environment cannot open a folder chooser; type the path instead',
      'phase.write': 'Writing',
      'phase.extract': 'Extracting',
      'phase.projects': 'Restoring projects',
      'phase.installs': 'Restoring plugins',
      'phase.profile': 'Restoring settings',
      'phase.home': 'Restoring data',
      'phase.start': 'Starting',
      'phase.safety': 'Backing up',
      'phase.plugins': 'Clearing plugins',
      'phase.data': 'Clearing data',
      'phase.delete': 'Deleting',
      'progress': '{phase} {done}/{total}',
    }

    function translate(lang, key, vars) {
      const dict = lang === 'en' ? EN : ZH
      let text = dict[key] ?? ZH[key] ?? key
      if (vars) {
        text = text.replace(/\{(\w+)\}/g, (_m, name) => (vars[name] === undefined ? '' : String(vars[name])))
      }
      return text
    }

    const CSS = `
.mbk-wrap{display:flex;flex-direction:column;gap:0;width:100%;max-width:820px;font-size:14px;line-height:22px;color:var(--dsw-alias-label-primary)}
.mbk-wrap fieldset{min-width:0;border:0;margin:0;padding:0}
.mbk-wrap fieldset:disabled{opacity:.65}

.mbk-head{display:flex;flex-direction:column;gap:6px;padding-bottom:18px}
.mbk-title{margin:0;font-size:16px;line-height:24px;font-weight:500}
.mbk-intro{margin:0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary)}

.mbk-tabs{display:flex;gap:4px;border-bottom:1px solid var(--dsw-alias-border-l2);margin-bottom:4px}
.mbk-tab{appearance:none;border:0;background:none;padding:10px 14px;margin-bottom:-1px;border-bottom:2px solid transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;cursor:pointer}
.mbk-tab[aria-selected="true"]{color:var(--dsw-alias-label-primary);border-bottom-color:var(--dsw-alias-brand-primary);font-weight:500}
.mbk-tab:hover{color:var(--dsw-alias-label-primary)}

.mbk-sec{display:flex;flex-direction:column;gap:14px;padding:24px 0;border-top:1px solid var(--dsw-alias-border-l2)}
.mbk-sec:first-of-type{border-top:0}
.mbk-sec-title{margin:0;font-size:15px;line-height:22px;font-weight:600}
.mbk-desc{margin:0;font-size:13px;line-height:1.65;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.mbk-desc[data-tone="warn"]{color:var(--dsw-alias-state-warn-primary)}

/* Cards: the same hairline surface the sync panel uses for one setting. */
.mbk-card{display:flex;flex-direction:column;gap:12px;padding:18px 20px;border:1px solid var(--dsw-alias-border-l2);border-radius:12px}
.mbk-card[data-active="true"]{border-color:var(--dsw-alias-brand-primary)}
.mbk-card-hd{display:flex;align-items:center;gap:10px}
.mbk-card-name{font-size:14px;font-weight:600}
.mbk-badge{font-size:11px;line-height:16px;padding:1px 7px;border-radius:5px;color:var(--dsw-alias-brand-primary);border:1px solid var(--dsw-alias-brand-primary)}

/* Checkbox rows: label on top, one explanatory line beneath. */
.mbk-scopes{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,250px),1fr));gap:10px}
.mbk-check{display:flex;align-items:flex-start;gap:10px;margin:0;padding:12px 14px;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;line-height:20px;cursor:pointer}
.mbk-check:hover{background:var(--dsw-alias-bg-layer-2)}
.mbk-check input{flex:none;width:16px;height:16px;margin:2px 0 0;accent-color:var(--dsw-alias-brand-primary);cursor:pointer}
.mbk-check input:disabled{cursor:default}
.mbk-choice{display:flex;flex-direction:column;gap:2px;min-width:0}
.mbk-choice-name{font-size:13px;font-weight:500}
.mbk-choice small{font-size:12px;line-height:1.55;color:var(--dsw-alias-label-secondary)}

.mbk-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.mbk-path{flex:1 1 240px;font-size:12px;line-height:18px;word-break:break-all;color:var(--dsw-alias-label-primary)}
.mbk-path[data-state="unset"]{color:var(--dsw-alias-label-secondary)}

.mbk-btn{box-sizing:border-box;appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:34px;padding:6px 14px;border:1px solid var(--dsw-alias-border-l2);border-radius:9px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:20px;cursor:pointer;white-space:nowrap}
.mbk-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}
.mbk-btn:disabled{opacity:.5;cursor:default}
.mbk-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.mbk-btn[data-kind="primary"]{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);color:#fff;font-weight:600}
.mbk-btn[data-kind="primary"]:hover:not(:disabled){filter:brightness(1.06);background:var(--dsw-alias-brand-primary)}
.mbk-btn[data-kind="danger"]{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}
.mbk-btn[data-kind="danger"]:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}

.mbk-input{box-sizing:border-box;flex:1 1 260px;min-height:34px;padding:6px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:9px;background:var(--dsw-alias-bg-layer-2);color:inherit;font:inherit;font-size:13px}
.mbk-input:focus{outline:none;border-color:var(--dsw-alias-brand-primary)}

.mbk-list{display:flex;flex-direction:column;max-height:220px;overflow:auto;border:1px solid var(--dsw-alias-border-l2);border-radius:10px}
.mbk-item{display:flex;align-items:center;gap:10px;padding:10px 12px;border:0;background:none;text-align:left;font:inherit;font-size:13px;color:inherit;cursor:pointer;border-top:1px solid var(--dsw-alias-border-l2)}
.mbk-item:first-child{border-top:0}
.mbk-item:hover{background:var(--dsw-alias-bg-layer-2)}
.mbk-item[aria-selected="true"]{background:var(--dsw-alias-bg-layer-2);box-shadow:inset 3px 0 0 var(--dsw-alias-brand-primary)}
.mbk-item:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}
.mbk-item-name{flex:1 1 auto;word-break:break-all}
.mbk-item-meta{flex:none;font-size:12px;color:var(--dsw-alias-label-secondary)}

.mbk-status{margin:0;padding:10px 12px;border-radius:9px;border:1px solid var(--dsw-alias-border-l2);font-size:13px;line-height:1.6;overflow-wrap:anywhere}
.mbk-status[data-kind="ok"]{color:var(--dsw-alias-state-success-primary);border-color:var(--dsw-alias-state-success-primary)}
.mbk-status[data-kind="err"]{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}
.mbk-status[data-kind="warn"]{color:var(--dsw-alias-state-warn-primary);border-color:var(--dsw-alias-state-warn-primary)}

.mbk-bar{height:4px;border-radius:2px;background:var(--dsw-alias-bg-layer-2);overflow:hidden}
.mbk-bar>i{display:block;height:100%;background:var(--dsw-alias-brand-primary);transition:width .25s ease}

.mbk-restart{display:flex;flex-direction:column;gap:4px;padding:12px 14px;border-radius:10px;border:1px solid var(--dsw-alias-state-warn-primary);margin-bottom:18px}
.mbk-restart b{color:var(--dsw-alias-state-warn-primary);font-size:13px}

.mbk-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.mbk-meta{font-size:12px;color:var(--dsw-alias-label-secondary)}
.mbk-progress{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--dsw-alias-label-secondary)}
`

    // ---------------------------------------------------------------------
    // helpers
    // ---------------------------------------------------------------------

    function formatSize(bytes) {
      if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
      if (bytes < 1024) return `${bytes} B`
      if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
      if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1048576).toFixed(1)} MB`
      return `${(bytes / 1073741824).toFixed(2)} GB`
    }

    async function request(path, options) {
      const response = await fetch(`${API}${path}`, options)
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`)
      if (data.ok === false) throw new Error(data.error || '未知错误')
      return data
    }

    const post = (path, body) => request(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    })

    function errorText(error) {
      return String(error && error.message ? error.message : error)
    }

    function Status(props) {
      if (!props.notice) return null
      return h('p', { className: 'mbk-status', 'data-kind': props.notice.kind, role: 'status' }, props.notice.text)
    }

    /** A checkbox row: the label, then one line explaining the consequence. */
    function Check(props) {
      return h('label', { className: 'mbk-check' },
        h('input', {
          type: 'checkbox',
          checked: props.checked === true,
          disabled: props.disabled === true,
          onChange: (event) => props.onChange(event.target.checked),
        }),
        h('span', { className: 'mbk-choice' },
          h('span', { className: 'mbk-choice-name' }, props.label),
          props.hint ? h('small', null, props.hint) : null,
        ),
      )
    }

    // ---------------------------------------------------------------------
    // 备份内容
    // ---------------------------------------------------------------------

    function ScopePicker(props) {
      const t = props.t
      const scopes = props.scopes ?? []
      return h('fieldset', { className: 'mbk-sec', disabled: props.disabled },
        h('h3', { className: 'mbk-sec-title' }, t('scope.title')),
        h('p', { className: 'mbk-desc' }, t('scope.help')),
        h('div', { className: 'mbk-scopes' },
          scopes.map((meta) => {
            const size = props.sizes?.[meta.key]
            const hint = meta.hint[props.lang] ?? meta.hint.zh
            const detail = size ? `${hint} · ${formatSize(size.bytes)}` : hint
            return h(Check, {
              key: meta.key,
              checked: props.scope[meta.key] === true,
              disabled: meta.required === true || props.disabled === true,
              label: meta.title[props.lang] ?? meta.title.zh,
              hint: detail,
              onChange: (value) => props.onChange(meta.key, value),
            })
          }),
        ),
      )
    }

    // ---------------------------------------------------------------------
    // 保存位置
    // ---------------------------------------------------------------------

    function LocationCard(props) {
      const t = props.t
      return h('div', { className: 'mbk-card', 'data-active': props.active ? 'true' : 'false' },
        h('div', { className: 'mbk-card-hd' },
          h('input', {
            type: 'radio',
            name: 'mbk-target',
            checked: props.active === true,
            disabled: props.disabled === true,
            onChange: props.onUse,
            'aria-label': props.name,
            style: { accentColor: 'var(--dsw-alias-brand-primary)', width: 15, height: 15, margin: 0, cursor: 'pointer' },
          }),
          h('span', { className: 'mbk-card-name' }, props.name),
          props.active ? h('span', { className: 'mbk-badge' }, t('target.inUse')) : null,
        ),
        h('div', { className: 'mbk-row' },
          h('span', { className: 'mbk-path', 'data-state': props.path ? 'set' : 'unset' },
            props.path || t('target.unset'),
            props.path && !props.exists
              ? h('div', { className: 'mbk-meta' }, t('target.creatable'))
              : props.backups
                ? h('div', { className: 'mbk-meta' }, t('target.backups', { n: props.backups }))
                : null,
          ),
        ),
        h('div', { className: 'mbk-actions' },
          h('button', { type: 'button', className: 'mbk-btn', onClick: props.onChoose, disabled: props.disabled }, t('target.choose')),
          props.path
            ? h('button', { type: 'button', className: 'mbk-btn', onClick: props.onOpen, disabled: props.disabled }, t('target.open'))
            : null,
        ),
        h('p', { className: 'mbk-desc' }, props.hint),
      )
    }

    // ---------------------------------------------------------------------
    // 备份 / 还原
    // ---------------------------------------------------------------------

    function BackupView(props) {
      const { t, status, busy, progress, notice, setNotice, refresh } = props
      const [scope, setScope] = useState(props.settings.scope)
      const [scopes, setScopes] = useState([])
      const [sizes, setSizes] = useState(null)
      const [estimate, setEstimate] = useState(null)
      const [editing, setEditing] = useState(null)
      const [editText, setEditText] = useState('')
      const [selected, setSelected] = useState('')
      const [manualPath, setManualPath] = useState('')
      const [restoreProjects, setRestoreProjects] = useState(true)
      const [confirmRestore, setConfirmRestore] = useState(false)
      const [restart, setRestart] = useState(null)
      const uiWorkspace = props.ctx && typeof props.ctx.get === 'function' ? props.ctx.get('uiWorkspace') : undefined

      // Keep the local copy in step when the host reports a changed scope.
      useEffect(() => { setScope(props.settings.scope) }, [props.settings.scope])

      /**
       * One request gives both the checkbox metadata and every bucket's size,
       * so the panel never shows a checkbox it cannot explain.
       */
      const loadSizes = useCallback(async () => {
        try {
          const data = await request('/estimate?scope=breakdown')
          setScopes(data.scopes ?? [])
          const map = {}
          for (const row of data.rows ?? []) map[row.key] = row
          setSizes(map)
          return map
        } catch {
          setSizes(null)
          return null
        }
      }, [])

      useEffect(() => { void loadSizes() }, [loadSizes])

      // Total for the currently ticked buckets, recomputed locally from the
      // per-scope sizes: no second request per checkbox.
      useEffect(() => {
        if (!sizes) { setEstimate(null); return }
        let files = 0
        let bytes = 0
        for (const [key, row] of Object.entries(sizes)) {
          if (scope[key] !== true) continue
          files += row.files ?? 0
          bytes += row.bytes ?? 0
        }
        setEstimate({ files, bytes })
      }, [sizes, scope])

      const saveScope = useCallback(async (nextScope) => {
        setScope(nextScope)
        try {
          await post('/settings', { scope: nextScope })
          await refresh()
        } catch (error) {
          setNotice({ kind: 'err', text: errorText(error) })
        }
      }, [refresh, setNotice])

      const toggleScope = (key, value) => {
        void saveScope({ ...scope, [key]: value })
      }

      async function chooseFolder(which) {
        if (!uiWorkspace || typeof uiWorkspace.pickDirectory !== 'function') {
          setNotice({ kind: 'warn', text: t('common.noPicker') })
          setEditText(which === 'aliyun' ? (props.settings.aliyunDir ?? '') : (props.settings.localDir ?? ''))
          setEditing(which)
          return
        }
        try {
          const picked = await uiWorkspace.pickDirectory()
          if (!picked) return
          await post('/settings', which === 'aliyun' ? { aliyunDir: picked } : { localDir: picked })
          await refresh()
        } catch (error) {
          setNotice({ kind: 'err', text: errorText(error) })
        }
      }

      async function saveEditing() {
        const which = editing
        const value = editText.trim()
        setEditing(null)
        if (!which) return
        try {
          await post('/settings', which === 'aliyun' ? { aliyunDir: value } : { localDir: value })
          await refresh()
        } catch (error) {
          setNotice({ kind: 'err', text: errorText(error) })
        }
      }

      async function openFolder(which) {
        try {
          await post('/folder', { target: which, reveal: true })
        } catch (error) {
          setNotice({ kind: 'err', text: errorText(error) })
        }
      }

      const folders = status.folders
      const backups = status.restoreCandidates ?? status.backups ?? []
      const phaseLabel = progress && progress.phase ? t(`phase.${progress.phase}`) : ''

      return h('div', null,
        restart === null ? null : h('div', { className: 'mbk-restart', role: 'status' },
          h('b', null, t('action.restart')),
          h('div', { className: 'mbk-meta' }, t('action.restarted', { home: restart.home, projects: restart.projects })),
          restart.safety ? h('div', { className: 'mbk-meta' }, t('action.safety', { path: restart.safety })) : null,
        ),

        h(ScopePicker, {
          t,
          lang: props.lang,
          scope,
          scopes,
          sizes,
          disabled: busy,
          onChange: toggleScope,
        }),

        h('fieldset', { className: 'mbk-sec', disabled: busy },
          h('h3', { className: 'mbk-sec-title' }, t('target.title')),
          h(LocationCard, {
            t,
            name: t('target.local'),
            path: folders.local.path || props.settings.localDir,
            exists: folders.local.ok,
            backups: folders.local.backups ?? 0,
            active: status.target === 'local',
            disabled: busy,
            hint: t('target.localHint'),
            onUse: () => { void post('/settings', { target: 'local' }).then(refresh) },
            onChoose: () => { void chooseFolder('local') },
            onOpen: () => { void openFolder('local') },
          }),
          h(LocationCard, {
            t,
            name: t('target.aliyun'),
            path: folders.aliyun.path || props.settings.aliyunDir,
            exists: folders.aliyun.ok,
            backups: folders.aliyun.backups ?? 0,
            active: status.target === 'aliyun',
            disabled: busy,
            hint: t('target.aliyunHint'),
            onUse: () => { void post('/settings', { target: 'aliyun' }).then(refresh) },
            onChoose: () => { void chooseFolder('aliyun') },
            onOpen: () => { void openFolder('aliyun') },
          }),
          editing === null ? null : h('div', { className: 'mbk-row' },
            h('input', {
              className: 'mbk-input',
              type: 'text',
              autoFocus: true,
              placeholder: editing === 'aliyun' ? 'C:\\Users\\你\\阿里云盘' : 'D:\\DSH-Backups',
              value: editText,
              onChange: (event) => setEditText(event.target.value),
              onKeyDown: (event) => {
                if (event.key === 'Enter') { void saveEditing() }
                if (event.key === 'Escape') setEditing(null)
              },
            }),
            h('button', { type: 'button', className: 'mbk-btn', onClick: () => { void saveEditing() } }, t('common.save')),
            h('button', { type: 'button', className: 'mbk-btn', onClick: () => setEditing(null) }, t('common.cancel')),
          ),
        ),

        h('fieldset', { className: 'mbk-sec', disabled: busy },
          h('h3', { className: 'mbk-sec-title' }, t('action.title')),
          h('p', { className: 'mbk-desc' },
            estimate === null || estimate.pending
              ? t('action.estimating')
              : t('action.estimate', { files: estimate.files ?? 0, size: formatSize(estimate.bytes ?? 0) })),
          h('div', { className: 'mbk-actions' },
            h('button', {
              type: 'button',
              className: 'mbk-btn',
              'data-kind': 'primary',
              disabled: busy,
              onClick: () => { void props.runBackup(scope) },
            }, busy ? t('action.backingUp') : t('action.backup')),
            progress && phaseLabel
              ? h('span', { className: 'mbk-progress' }, t('progress', { phase: phaseLabel, done: progress.done ?? 0, total: progress.total ?? 0 }))
              : null,
          ),
          progress && progress.total
            ? h('div', { className: 'mbk-bar' },
                h('i', { style: { width: `${Math.min(100, Math.round(((progress.done ?? 0) / Math.max(1, progress.total)) * 100))}%` } }))
            : null,
          h(Status, { notice }),
        ),

        h('fieldset', { className: 'mbk-sec', disabled: busy },
          h('h3', { className: 'mbk-sec-title' }, t('action.restoreTitle')),
          h('p', { className: 'mbk-desc' }, t('action.restoreHint')),
          backups.length === 0
            ? h('p', { className: 'mbk-desc' }, t('action.empty'))
            : h('div', { className: 'mbk-list', role: 'listbox', 'aria-label': t('action.restoreTitle') },
                backups.map((item) => {
                  const isSelected = !manualPath.trim() && selected === item.path
                  return h('button', {
                    key: item.path,
                    type: 'button',
                    className: 'mbk-item',
                    role: 'option',
                    'aria-selected': isSelected ? 'true' : 'false',
                    onClick: () => { setSelected(item.path); setManualPath('') },
                  },
                    h('span', { className: 'mbk-item-name' }, item.name),
                    item.locationLabel ? h('span', { className: 'mbk-item-meta' }, item.locationLabel) : null,
                    h('span', { className: 'mbk-item-meta' }, formatSize(item.bytes)),
                  )
                }),
              ),
          h('div', { className: 'mbk-row' },
            h('input', {
              className: 'mbk-input',
              type: 'text',
              placeholder: t('action.manual'),
              value: manualPath,
              onChange: (event) => { setManualPath(event.target.value); if (event.target.value) setSelected('') },
            }),
          ),
          h(Check, {
            checked: restoreProjects,
            label: t('action.projects'),
            hint: t('action.projectsHint'),
            onChange: setRestoreProjects,
          }),
          h(Check, {
            checked: confirmRestore,
            label: t('action.confirm'),
            onChange: setConfirmRestore,
          }),
          h('div', { className: 'mbk-actions' },
            h('button', {
              type: 'button',
              className: 'mbk-btn',
              'data-kind': 'danger',
              disabled: busy,
              onClick: () => { void props.runRestore({
                path: manualPath.trim() || selected,
                confirm: confirmRestore,
                includeProjects: restoreProjects,
                onDone: (counts) => setRestart({ home: counts.home, projects: counts.projects, safety: counts.safety?.path ?? '' }),
              }) },
            }, busy ? t('action.restoring') : t('action.restore')),
          ),
        ),
      )
    }

    // ---------------------------------------------------------------------
    // 清理
    // ---------------------------------------------------------------------

    function CleanupView(props) {
      const { t, busy, progress, notice, setNotice } = props
      const [list, setList] = useState(null)
      const [selectedId, setSelectedId] = useState('')
      const [preview, setPreview] = useState(null)
      const [previewing, setPreviewing] = useState(false)
      const [deleteWorkspace, setDeleteWorkspace] = useState(false)
      const [confirm, setConfirm] = useState(false)
      const [done, setDone] = useState(null)

      const load = useCallback(async () => {
        try {
          const data = await request('/sessions')
          setList(data.workspaces ?? [])
        } catch (error) {
          setNotice({ kind: 'err', text: errorText(error) })
        }
      }, [setNotice])

      useEffect(() => { void load() }, [load])

      const selected = useMemo(
        () => (list ?? []).find((entry) => entry.id === selectedId),
        [list, selectedId],
      )

      async function showPreview() {
        if (!selectedId) { setNotice({ kind: 'warn', text: t('clean.needPick') }); return }
        setPreviewing(true)
        setPreview(null)
        try {
          const data = await post('/sessions/preview', { workspaceId: selectedId })
          setPreview(data.preview)
        } catch (error) {
          setNotice({ kind: 'err', text: errorText(error) })
        } finally {
          setPreviewing(false)
        }
      }

      async function runDelete() {
        if (!selectedId) { setNotice({ kind: 'warn', text: t('clean.needPick') }); return }
        if (!confirm) { setNotice({ kind: 'warn', text: t('clean.needConfirm') }); return }
        setNotice(null)
        setDone(null)
        try {
          const data = await post('/sessions/delete', {
            workspaceId: selectedId,
            deleteWorkspace,
            confirm: true,
          })
          setDone(data.result)
          setPreview(null)
          setSelectedId('')
          setConfirm(false)
          await load()
        } catch (error) {
          setNotice({ kind: 'err', text: errorText(error) })
        }
      }

      const phaseLabel = progress && progress.phase ? t(`phase.${progress.phase}`) : ''

      return h('div', null,
        h('fieldset', { className: 'mbk-sec', disabled: busy },
          h('h3', { className: 'mbk-sec-title' }, t('clean.title')),
          h('p', { className: 'mbk-desc' }, t('clean.intro')),
          list === null
            ? h('p', { className: 'mbk-desc' }, t('common.loading'))
            : (list.length === 0
                ? h('p', { className: 'mbk-desc' }, t('clean.none'))
                : h('div', { className: 'mbk-list', role: 'listbox', 'aria-label': t('clean.pick') },
                    list.map((entry) => h('button', {
                      key: entry.id,
                      type: 'button',
                      className: 'mbk-item',
                      role: 'option',
                      'aria-selected': entry.id === selectedId ? 'true' : 'false',
                      onClick: () => { setSelectedId(entry.id); setPreview(null); setDone(null) },
                    },
                      h('span', { className: 'mbk-item-name' }, entry.title || entry.path || entry.id),
                      h('span', { className: 'mbk-item-meta' },
                        t('clean.size', { count: entry.sessions.length, size: '' }).replace(' · ', '')),
                    )),
                  )),

          selected ? h('div', { className: 'mbk-actions' },
            h('button', { type: 'button', className: 'mbk-btn', onClick: () => { void showPreview() }, disabled: previewing || busy },
              previewing ? t('common.loading') : t('clean.preview')),
          ) : null,

          preview ? h('div', { className: 'mbk-card' },
            h('div', { className: 'mbk-desc' }, t('clean.previewTitle', { count: preview.sessions.length, size: formatSize(preview.bytes) })),
            preview.missing.length
              ? h('div', { className: 'mbk-desc', 'data-tone': 'warn' }, t('clean.missing', { n: preview.missing.length }))
              : null,
            h(Check, {
              checked: deleteWorkspace,
              label: t('clean.deleteWorkspace'),
              hint: t('clean.deleteWorkspaceHint'),
              onChange: setDeleteWorkspace,
            }),
            h(Check, {
              checked: confirm,
              label: t('clean.confirm'),
              onChange: setConfirm,
            }),
            h('div', { className: 'mbk-actions' },
              h('button', {
                type: 'button',
                className: 'mbk-btn',
                'data-kind': 'danger',
                disabled: busy || !confirm,
                onClick: () => { void runDelete() },
              }, busy ? t('clean.running') : t('clean.run')),
              progress && phaseLabel
                ? h('span', { className: 'mbk-progress' }, t('progress', { phase: phaseLabel, done: progress.done ?? 0, total: progress.total ?? 0 }))
                : null,
            ),
          ) : null,

          done ? h('p', { className: 'mbk-status', 'data-kind': 'ok' },
            t('clean.done', {
              count: done.sessions,
              size: formatSize(done.removedBytes),
              files: done.removedFiles,
            })) : null,
          h(Status, { notice }),
        ),
      )
    }

    // ---------------------------------------------------------------------
    // 恢复初始状态
    // ---------------------------------------------------------------------

    function ResetView(props) {
      const { t, busy, progress, notice, setNotice } = props
      const [keepSessions, setKeepSessions] = useState(false)
      const [confirm, setConfirm] = useState(false)
      const [done, setDone] = useState(null)
      const phaseLabel = progress && progress.phase ? t(`phase.${progress.phase}`) : ''

      async function runReset() {
        if (!confirm) { setNotice({ kind: 'warn', text: t('reset.confirm') }); return }
        setNotice(null)
        setDone(null)
        try {
          const data = await post('/reset', { confirm: true, keepSessions })
          setDone(data.result)
          setConfirm(false)
        } catch (error) {
          setNotice({ kind: 'err', text: errorText(error) })
        }
      }

      return h('fieldset', { className: 'mbk-sec', disabled: busy },
        h('h3', { className: 'mbk-sec-title' }, t('reset.title')),
        h('p', { className: 'mbk-desc' }, t('reset.intro')),
        h('p', { className: 'mbk-desc', 'data-tone': 'warn' }, t('reset.warn')),

        h(Check, {
          checked: keepSessions,
          label: t('reset.keepSessions'),
          hint: t('reset.keepSessionsHint'),
          onChange: setKeepSessions,
        }),
        h(Check, {
          checked: confirm,
          label: t('reset.confirm'),
          onChange: setConfirm,
        }),
        h('div', { className: 'mbk-actions' },
          h('button', {
            type: 'button',
            className: 'mbk-btn',
            'data-kind': 'danger',
            disabled: busy,
            onClick: () => { void runReset() },
          }, busy ? t('reset.running') : t('reset.run')),
          progress && phaseLabel
            ? h('span', { className: 'mbk-progress' }, t('progress', { phase: phaseLabel, done: progress.done ?? 0, total: progress.total ?? 0 }))
            : null,
        ),
        done
          ? h('p', { className: 'mbk-status', 'data-kind': 'ok' },
              t('reset.done'),
              done.kept && done.kept.length
                ? ' ' + t('reset.kept', { list: done.kept.join('、') })
                : '')
          : null,
        h(Status, { notice }),
      )
    }

    // ---------------------------------------------------------------------
    // page
    // ---------------------------------------------------------------------

    function BackupPage(props) {
      const t = props.t
      const [status, setStatus] = useState(null)
      const [error, setError] = useState(null)
      const [busy, setBusy] = useState(false)
      const [notice, setNotice] = useState(null)
      const [progress, setProgress] = useState(null)
      const [tab, setTab] = useState('backup')
      const pollRef = useRef(undefined)

      const refresh = useCallback(async () => {
        try {
          const data = await request('/status')
          setStatus(data)
          setError(null)
          return data
        } catch (err) {
          setError(errorText(err))
          return null
        }
      }, [])

      useEffect(() => {
        void refresh()
        return () => {
          if (pollRef.current !== undefined) clearInterval(pollRef.current)
        }
      }, [refresh])

      const startPolling = useCallback(() => {
        if (pollRef.current !== undefined) return
        pollRef.current = setInterval(async () => {
          try {
            const data = await request('/status')
            if (data.busy) {
              setProgress(data.progress)
              return
            }
            setProgress(null)
            setBusy(false)
            clearInterval(pollRef.current)
            pollRef.current = undefined
            setStatus(data)
          } catch {
            /* a poll failure must not end the job display */
          }
        }, 700)
      }, [])

      const stopPolling = useCallback(() => {
        if (pollRef.current !== undefined) { clearInterval(pollRef.current); pollRef.current = undefined }
        setProgress(null)
      }, [])

      /** Run one job, keeping the panel's busy state and progress in step. */
      const runJob = useCallback(async (fn) => {
        setBusy(true)
        setNotice(null)
        startPolling()
        try {
          return await fn()
        } finally {
          setBusy(false)
          stopPolling()
        }
      }, [startPolling, stopPolling])

      const runBackup = useCallback(async (scope) => {
        await runJob(async () => {
          try {
            const data = await post('/backup', { scope })
            const result = data.result
            setNotice({
              kind: 'ok',
              text: t('action.done', {
                name: result.name,
                size: formatSize(result.archiveBytes),
                dir: result.dir,
              }) + (result.skipped && result.skipped.length
                ? ' · ' + t('action.skipped', { n: result.skipped.length })
                : ''),
            })
            await refresh()
          } catch (err) {
            setNotice({ kind: 'err', text: errorText(err) })
          }
        })
      }, [runJob, refresh, t])

      const runRestore = useCallback(async ({ path, confirm, includeProjects, onDone }) => {
        if (!path) { setNotice({ kind: 'warn', text: t('action.restorePick') }); return }
        if (!confirm) { setNotice({ kind: 'warn', text: t('action.confirm') }); return }
        await runJob(async () => {
          try {
            const data = await post('/restore', { path, confirm: true, includeProjects })
            onDone?.(data.result.counts)
            setStatus(null)
            await refresh()
          } catch (err) {
            setNotice({ kind: 'err', text: errorText(err) })
          }
        })
      }, [runJob, refresh, t])

      if (status === null) {
        return h('div', { className: 'mbk-wrap' },
          h('style', null, CSS),
          h('p', { className: 'mbk-status', 'data-kind': error ? 'err' : 'warn' },
            error ? `${t('common.error')}：${error}` : t('common.loading')),
          error ? h('button', { type: 'button', className: 'mbk-btn', onClick: () => { void refresh() } }, t('common.refresh')) : null)
      }

      return h('div', { className: 'mbk-wrap' },
        h('style', null, CSS),

        h('div', { className: 'mbk-head' },
          h('h2', { className: 'mbk-title' }, t('page.title')),
          h('p', { className: 'mbk-intro' }, t('page.intro')),
        ),

        h('div', { className: 'mbk-tabs', role: 'tablist' },
          h('button', {
            type: 'button', role: 'tab', className: 'mbk-tab',
            'aria-selected': tab === 'backup' ? 'true' : 'false',
            onClick: () => setTab('backup'),
          }, t('tab.backup')),
          h('button', {
            type: 'button', role: 'tab', className: 'mbk-tab',
            'aria-selected': tab === 'cleanup' ? 'true' : 'false',
            onClick: () => setTab('cleanup'),
          }, t('tab.cleanup')),
        ),

        tab === 'backup'
          ? h(BackupView, {
              t,
              lang: props.lang,
              ctx: props.ctx,
              status,
              settings: status.settings,
              busy,
              progress,
              notice,
              setNotice,
              refresh,
              runBackup,
              runRestore,
            })
          : h('div', null,
              h(CleanupView, { t, busy, progress, notice, setNotice }),
              h(ResetView, { t, busy, progress, notice, setNotice }),
            ),

        error ? h('p', { className: 'mbk-status', 'data-kind': 'err' }, `${t('common.error')}：${error}`) : null,
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        let t = (key, vars) => translate('zh', key, vars)
        let lang = 'zh'
        try {
          if (ctx.locale && typeof ctx.locale.register === 'function') {
            ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), 'dsh-machine-backup: dictionaries')
          }
          if (ctx.locale && typeof ctx.locale.bind === 'function') {
            const bound = ctx.locale.bind(NS)
            t = (key, vars) => {
              const text = bound(key, vars)
              return text === key ? translate('zh', key, vars) : text
            }
            const snapshot = typeof ctx.locale.getSnapshot === 'function' ? ctx.locale.getSnapshot() : null
            lang = String(snapshot?.active ?? 'zh').toLowerCase().startsWith('en') ? 'en' : 'zh'
          }
        } catch {
          /* dictionaries are optional: the components fall back to Chinese */
        }

        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'dsh-machine-backup',
          order: 410,
          label: () => t('nav.title'),
          locale: NS,
        }, (props) => h(BackupPage, { t, lang, ctx })))
      },
    }
  },
})
