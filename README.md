# dsh-machine-backup · 备份与还原

把一台电脑上的 DeepSeek Harness **整体打成一个文件**，在另一台电脑上选这个文件还原，
两台机器的操作体验一致：插件、界面设置、会话记录、项目文件都回来。

> 包名是 `dsh-machine-backup`。早期的 `dsh-harness-backup` 已不再使用——npm 上那个
> 名字属于另一个作者的同类插件。旧版写出的 `harness-backup-*.zip` 备份**仍然可以还原**，
> 面板会把新旧两种文件一起列出。

## 做什么

- **备份**：手动点一次，把本机 Harness 的你勾选的内容写成一个 `.zip`。
- **还原**：在另一台电脑上选这个 `.zip`，写回同样的位置。
- **恢复到初始状态**：把本机还原成刚安装完成的样子（会先自动写一份完整备份）。
- **清理会话**：永久删除某个工作区的会话记录文件。
- **存哪**：本地文件夹，或阿里云盘客户端已经同步的文件夹。二选一，在面板里切换。

## 不做什么

不自动同步、不定时任务、不调云盘 API、不需要账号授权。

## 备份内容（可勾选）

面板里每个桶都能单独勾选，并显示各自的体积。

| 桶 | 内容 | 默认 |
|---|---|---|
| 设置与插件 | 环境配置、插件清单、已安装插件的代码 | **必选**（关掉就没有可还原的东西） |
| 会话记录 | 对话历史 | 勾选 |
| 附件 | 上传到对话的图片与文件 | 勾选 |
| 插件数据 | 工作区登记、自动化任务、各插件自己的状态 | 勾选 |
| 项目文件 | 工作区里登记的项目目录 | 不勾选（体积最大） |
| 凭据 | API 密钥与登录令牌 | 不勾选（加密绑定本机） |

「设置与插件」不能取消：没有它，还原出来的机器只是看着像，跑不起来。

## 各桶对应的位置

| 桶 | 本机位置 | 还原到 |
|---|---|---|
| 设置与插件 | `~/.dsh/profiles/<环境>/` 的 `package.json`、`cordis.patch.yml`、`cordis.yml`、锁文件，以及 `node_modules/` 里的插件代码 | 本机环境的同目录 |
| 会话记录 | `~/.dsh/sessions/` | 同路径 |
| 附件 | `~/.dsh/attachments/` | 同路径 |
| 插件数据 | `~/.dsh/storages/` 与 `~/.dsh` 下各插件的状态目录 | 同路径 |
| 项目文件 | 工作区里登记的项目目录 | 备份里记录的同一绝对路径 |
| 凭据 | `~/.dsh/.credentials.yaml` | 同路径 |

**任何情况下都不备份**：可重建的运行时（`dsh-runtimes`）、缓存、依赖目录、聊天同步的历史
快照目录、以及本插件自己的存储目录。

## 凭据为什么不备份

API 密钥和登录令牌在本机用 Windows 的 DPAPI 加密，绑定当前用户和这台机器。
把它带到另一台电脑通常**解不开**，只会让人误以为已经登录。所以默认排除；
面板里可以打开「包含凭据」，但一般建议在新机器上重新登录一次。

## 阿里云盘怎么用

插件只做一件事：把文件写进一个文件夹。上传由阿里云盘客户端完成。

1. 在阿里云盘客户端里设置一个同步文件夹（例如 `我的电脑/阿里云盘`，或客户端里
   手动添加的同步目录）。
2. 在插件面板的「阿里云盘」一栏选择那个文件夹，点「存到这里」。
3. 备份时文件直接写进该文件夹，客户端自动上传。
4. 另一台电脑装上同一个插件、用同一个账号的同步文件夹，选里面的备份文件还原。

这样不需要注册开放平台应用、不需要 client_id/secret、也没有会过期的 token。
「本地文件夹」和它完全同构——都只是「选一个目录」，区别只在于那个目录是否被云盘同步。

## 安装

发布后在界面里装：

- **Plugins 页 → Add plugin**，输入 `dsh-machine-backup`，点 **Install**，再点 **Enable now**。
- 或命令行：`dsh plugin --profile <环境> add dsh-machine-backup`

从本目录源码安装（开发用）：

```
dsh plugin --profile desktop add "<本目录绝对路径>"
```

装好后：**设置 → 备份与还原**。

## 配置

全部在面板里，不用改配置文件。

| 项 | 说明 |
|---|---|
| 备份内容 | 六个可勾选的桶，各自显示体积；「设置与插件」必选 |
| 本地文件夹 | 备份文件的保存目录，默认 `~/DSH-Backups`（不存在则首次备份时自动创建） |
| 阿里云盘 | 客户端已同步的目录；留空表示不用 |
| 当前保存位置 | 左边单选选一个，另一个只是备用 |
| 打开 | 直接打开该目录；新建机器上不必手动找路径 |
| 同时还原项目文件夹 | 还原时是否覆盖项目目录（默认开） |
| 还原前先写一份本机安全备份 | 默认开 |
| 单个文件上限 | 超过就跳过，避免一个巨型文件拖垮整次备份，默认 512 MB（改 `maxFileMB`） |

设置保存在 `~/.dsh/machine-backup/settings.json`，不会改写用户的
`cordis.patch.yml`。旧版设置（`~/.dsh/harness-backup/settings.json`）会自动沿用。

还原列表会同时列出两个位置里的备份（标记「本地」或「阿里云盘」），
所以从哪台机器带过来的文件都能直接看到。

## 用起来

**备份**：设置 → 备份与还原 → 勾选内容 →「立即备份」。文件形如
`machine-backup-20261207-113640.zip`，成功后提示里包含文件名、大小和**保存目录**。

**还原**：把那个 `.zip` 放到新机器的同一个文件夹（或直接填路径），
点选它 → 勾选「我明白」→「还原选中备份」→ 页面顶部出现**重启提示** → 重启 DeepSeek Harness。

重启提示会一直留在页面顶部，不容易错过：插件清单、界面设置是启动时读取的，
不重启就还是还原前的行为。

## 恢复到初始状态

切到「清理」标签页，最下面是**恢复到初始状态**。它把本机还原成刚安装完的样子：

- 重建环境清单（只保留 DSH 自带的基础组合，移除所有第三方插件）
- 删除用户级 `cordis.patch.yml` / `cordis.yml` 与已安装插件
- 清除会话、附件、插件数据、工作区登记
- 可以勾选「保留会话记录」，只重置配置与插件

**执行前一定先写一份完整备份**；写不出来就中止，不动任何东西。完成后需要重启。

## 清理会话

「清理」标签页的上半部分。选择工作区 → 查看将删除的内容 → 勾选确认 → 永久删除。

- 只删该工作区登记的会话文件，其它工作区不受影响
- 会同步从工作区登记里移除这些会话，避免侧栏留下打不开的空条目
- 可勾选「同时移除这个工作区」，否则只删会话、保留分组
- 删除不可撤销，也不在任何备份的自动保护范围内

## 还原时会发生什么

1. 写一份当前机器的安全备份（默认开启），失败不阻塞还原，只在结果里报告。
2. 解压到数据目录旁边的临时目录，逐条校验 CRC 和长度。
3. 项目文件 → 备份里记录的绝对路径。
4. 插件代码 → 本机环境的 `node_modules/`。
5. 环境配置 → 本机环境目录。
6. `~/.dsh` **覆盖写**（不是先删后写）。

“覆盖写”是刻意的：正在运行的 Harness 打开着会话文件，整目录替换会失败；
覆盖写同时保留本机在备份之后新产生的、备份里没有的数据，不会把没带回来的工作删掉。
需要“完全等于备份机”的效果时，请在还原后重启一次。

面板上的「同时还原项目文件夹」默认勾选；取消勾选就只还原 Harness 自身数据，
不动项目目录——适合先验证备份，或者项目文件已经在另一台机器上。

## 文件长什么样

就是一个标准 ZIP，任何解压工具都能打开。

```
machine-backup.json         清单：来源机器、时间、每个分区、跳过的文件
home/…                      数据目录内容
profile/…                   环境配置
installs/…                  插件代码
projects/001/… projects/002/…  项目文件夹（序号与清单里的 path 对应）
```

旧版备份里这份清单叫 `harness-backup.json`；两种名字都能还原。
因为是普通 ZIP，出问题时可以直接用资源管理器看里面有什么。

## 已知限制

- **环境名不同**：备份里的环境名（`desktop`）会写进本机当前环境目录。
  两台机器环境名一致时最省事；不一致也能用，面板会显示备份来自哪个环境。
- **绝对路径**：项目按备份里记录的绝对路径还原。另一台机器没有该盘符时，
  项目那一步会失败并逐条报告，Harness 自身数据不受影响。
- **版本差异**：两台机器的 DSH 版本差得远时，插件可能报版本要求不满足。
  这种情况建议先升级到同一版本再还原。
- **链接安装的插件**：以 `link:` 安装的本地插件在备份里是**真实文件**，
  还原后是普通目录。这是可移植的形式；如果还需要链接回源目录，
  在那台机器上重新执行一次 `dsh plugin add`。
- **部分文件被占用**：还原时若某个文件被系统锁住，会跳过后继续，
  结果里的跳过列表会写明。
- **备份文件识别**：识别规则是 `machine-backup-<时间戳>.zip`，旧版的
  `harness-backup-<时间戳>.zip` 同样识别。网盘客户端在重名时追加的 `(1)` 之类后缀
  仍能识别；完全改名后列表里就看不到它，但手动填路径仍可还原。

## pnpm 与本机路径

还原会把插件代码搬到新机器，但 pnpm 有两份**记账文件**记录的是安装时的绝对路径：
`node_modules/.modules.yaml`（包存储与虚拟存储位置）和 `node_modules/.pnpm/lock.yaml`。
把它们带到另一台电脑，pnpm 会认为自己的 store 在别处，之后每一次 `pnpm install`
——也就是**插件市场里装任何插件**——都会被拒绝，报类似
「profile 的 node_modules 链接到的 pnpm store，和 pnpm 现在解析出的不是同一个」。

所以：

- **备份时**不打包这两份文件（包本身照常打包）。
- **还原时**主动删掉它们，让 pnpm 下次安装时按新机器重建。

已经用旧版本还原过的机器，可以手工执行一次修复（在当前 profile 目录里）：

```powershell
$p = "$env:DSH_HOME\profiles\$env:DSH_PROFILE"
Remove-Item "$p\node_modules\.modules.yaml" -ErrorAction SilentlyContinue
Remove-Item "$p\node_modules\.pnpm\lock.yaml" -ErrorAction SilentlyContinue
# 然后在该目录跑一次安装，让 pnpm 重建记账
```

判定标准：`pnpm store path` 输出的路径，要与 `.modules.yaml` 里 `storeDir`
的值相同。不同就是这个问题。

## 验证状态

- **24 项自动化测试全绿**（`test/` 下四个文件），覆盖 ZIP 读写与 CRC、排除规则、
  两台机器往返还原、`link:` 安装的插件、只还原 Harness 不动项目目录、
  拒绝非备份文件、未确认时拒绝还原、面板调用的全部 HTTP 路由，
  以及新增的三块：**备份内容分桶独立生效**、**恢复到初始状态**、**清理会话**。
- 真实数据实测：
  - 全量：本机 4933 个文件 / 215.7 MB → 备份文件 134.4 MB，条目零损坏。
  - 按范围：只勾「设置 + 会话 + 插件数据」→ 2733 个文件 / 124.1 MB，
    用 Python `zipfile` 逐项核对：sessions 有、attachments 无、projects 无、
    credentials 无——**勾选确实决定内容**，不是装饰。
- 真实工作区实测：4 个工作区 / 26 个会话全部正确映射到磁盘上的会话目录
  （DSH 会把 `E:\中国宏观经济分析框架` 编码成 `--E-~4E2D~…~67B6--`，
  编码规则按实际目录反推并用测试锁定）。
- 过程里修掉的真实缺陷：`link:` 插件被当链接跳过；无法只还原 Harness；
  保存位置未配置时变成死状态；**还原后插件市场装不上任何插件**（pnpm 记账
  文件带走了源机器绝对路径，现在备份不带、还原主动清理）；
  以及本轮新增功能中自己引入的三个——分桶测量把默认值当成了勾选、
  `.credentials.yaml` 被全局规则抢先排除、会话 id 与目录名大小写/前缀不一致
  导致匹配到 0 条。
- 面板本身（设置页渲染、明暗主题）未做浏览器截图验证；所有界面判断来自
  源码与宿主 CSS 定义。

## 发布

推荐路线：**npm 当唯一真相源，自建索引只做入口**。

| 路线 | 用户怎么装 | 每次发版要做什么 | 适合 |
|---|---|---|---|
| 自建索引 `market/index.json` | Discover 里加索引 URL，搜索安装 | 改 `versions` 与 `publishTimestamp`，重传两个文件 | 内测、只有自己用 |
| npm 包 | 直接输入 `dsh-machine-backup` | `npm publish` 一次 | 长期维护、要版本更新 |
| 社区目录 | 插件市场里搜到 | 提一次 PR 改 YAML | 让别人发现 |

三条不互斥。索引里已经是 `source: { "type": "npm" }`，所以顺序是
**npm 发版 → 索引改一行版本号 → 社区目录只提一次 PR**。
装过的用户靠 npm 的 `dist-tags` 自己发现新版本，不需要再碰索引。

## 首次发布（一次性）

1. 建仓库并推源码。社区目录要求地址是 `https://github.com/skyzqy/dsh-machine-backup`：

   ```
   git init
   git add .
   git commit -m "dsh-machine-backup 1.1.0"
   gh repo create skyzqy/dsh-machine-backup --public --source . --push
   ```

2. 确认这个名字在 npm 上还是空的，再发布：

   ```
   npm view dsh-machine-backup version     # 期望 404
   npm whoami                              # 期望 skyzqy
   npm pack --dry-run                      # 先看清单，测试不出门
   npm publish --access public
   ```

3. 立刻验证真的传上去了（首次发布可能延迟，或落到 `0.0.0-stage`）：

   ```
   npm view dsh-machine-backup version        # 期望 1.1.0
   npm view dsh-machine-backup dist.tarball   # 期望一个能打开的 tgz
   ```

   顺手让国内镜像同步一次：
   `curl -X PUT https://registry.npmmirror.com/dsh-machine-backup/sync`

4. 索引和图标可以直接用仓库的 raw 地址，不用另找静态托管。
   索引里的图标是相对路径，**相对索引文件自身的位置**解析：

   ```
   索引:  https://raw.githubusercontent.com/skyzqy/dsh-machine-backup/main/market/index.json
   icon:  "../assets/icon-180.png"
   → 解析成 .../main/assets/icon-180.png
   ```

   注意图标要放在 `assets/` 并写 `../assets/icon-180.png`：写成 `icon-180.png`
   会指向 `market/icon-180.png`，那个文件不存在，商店卡片就没有图。

   加索引 URL 后装一次，确认卡片有标题、有图标、点安装能装成。

## 以后每次发版

```
# 1. 改版本
npm version patch          # 或 minor / major

# 2. 同步索引这一处
#    market/index.json -> plugins[0].versions[0].version
#                      -> plugins[0].versions[0].publishTimestamp
node -e "console.log(Math.floor(Date.now()/1000))"

# 3. 发布
git push --follow-tags
npm publish

# 4. 只在版本号变了时才需要重传索引文件
```

顺序不能反：先让 npm 上有这个版本，索引才指得过去；否则用户点安装会 404。

## 校验

```
# 用 DSH 自己的校验器（必须走 Electron 的 node，才能读 app.asar）
$env:DSH_INSTALL_DIR='<DSH 安装目录>\resources\app.asar\dsh'
$env:ELECTRON_RUN_AS_NODE='1'
& '<DSH 安装目录>\DeepSeek Harness.exe' scripts/check-index.mjs

# 重新生成商店卡片用的 180px 位图图标
python scripts/render-icon.py
```

## `engines` 的预发布陷阱

`0.2.2-rc.5` 这类预发布版本，只有范围里写了预发布号才算满足：
`>=0.2.1` 判为**不满足**，`>=0.2.2-rc.1` 才满足，且同时覆盖之后的正式版。
`package.json` 与 `market/index.json` 两处必须是同一个范围，漏一处就会出现
「本机自己装的却提示不兼容」。

## 商店卡片的信息从哪来

DSH 启动时不执行插件代码，只解析路径：

| 卡片字段 | 来源 |
|---|---|
| 标题、描述 | `locale/<语言>.json` 的 `meta.title` / `meta.description`；缺的字段用 `package.json` 的 `name` / `description` |
| 图标 | `package.json` 的 `icon`（相对路径，必须在包内），否则 `exports` 里的 `./icon` |

两条硬性要求：

- `exports` 必须导出 `./package.json`，否则 `icon` 字段读不到（DSH 自带的 336 个包
  全部导出了它，只有 20 个用 `icon` 字段，其余走 `./icon` 导出）。
- 语言文件名只能是语言 id（`en`、`zh`、`zh-CN` 这种形式），且必须和
  `en.json` 在同一个目录。

## 文件说明

```
index.js             Host：HTTP 路由
client.js            设置页与「清理」标签页
lib/scan.js          备份范围与路径解析
lib/scope.js         六个可勾选的备份内容桶
lib/zip.js           无依赖的 ZIP 读写（流式写、CRC 校验）
lib/backup.js        备份与还原流程
lib/maintain.js      恢复到初始状态、清理会话
lib/settings.js      插件自己的设置文件
market/index.json    可发布的市场索引（格式 1）
assets/icon-180.png  商店卡片位图图标
scripts/             索引校验与图标渲染
test/                自动化测试（24 项）
```

## HTTP 接口

| 方法 | 路径 | 作用 |
|---|---|---|
| GET | `/status` | 设置、两个保存位置、备份列表、机器信息 |
| GET | `/estimate` | 总量；加 `?scope=breakdown` 返回六个桶各自的大小 |
| POST | `/settings` | 保存文件夹、当前保存位置、勾选内容 |
| POST | `/backup` | 按传入的 `scope` 生成一个备份文件 |
| POST | `/restore` | 还原指定备份（需 `confirm: true`） |
| GET | `/sessions` | 各工作区及其会话数 |
| POST | `/sessions/preview` | 将要删除的会话清单（只读） |
| POST | `/sessions/delete` | 永久删除（需 `confirm: true`） |
| POST | `/reset` | 恢复到初始状态（需 `confirm: true`，先写安全备份） |
| POST | `/folder` | 创建或打开备份目录 |
