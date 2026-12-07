# dsh-machine-backup · 备份与还原

把一台电脑上的 DeepSeek Harness **整体打成一个文件**，在另一台电脑上选这个文件还原，
两台机器的操作体验一致：插件、界面设置、会话记录、项目文件都回来。

> 包名是 `dsh-machine-backup`，安装来源是 GitHub 仓库
> `skyzqy/dsh-machine-backup`（**不发布到 npm**）。早期的 `dsh-harness-backup`
> 已不再使用——npm 上那个名字属于另一个作者的同类插件。旧版写出的
> `harness-backup-*.zip` 备份**仍然可以还原**，面板会把新旧两种文件一起列出。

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

**从 GitHub 安装，不经过 npm。** 仓库公开，不需要发布到 npm 或任何插件市场。

前置条件只有一个：DSH `>=0.2.2-rc.1`（当前 Desktop 版是 `0.2.2-rc.5`，满足）。
不需要 Node.js、不需要 pnpm、不需要 git —— DSH 自带 pnpm，`github:` 形式的安装
走 codeload 下载 tar.gz，全程不调用 git。没有依赖、没有构建步骤、不执行任何安装脚本。

### 方式一：从仓库安装（推荐）

命令行：

```
dsh plugin --profile desktop add "git+https://github.com/skyzqy/dsh-machine-backup.git#dc8598ace0f422a118c6e4fafcbd9afd75380c27"
```

界面等价做法：

1. 打开 **Plugins** 页
2. 点 **Add plugin**
3. 在「包名或地址」里填下面这一行
   ```
   git+https://github.com/skyzqy/dsh-machine-backup.git#dc8598ace0f422a118c6e4fafcbd9afd75380c27
   ```
4. 点 **Install**
5. 装完 bundle 会自动启用，不需要再点 Enable

`#` 后面那串 40 位是提交 SHA，**必须写满 40 位**。

实测短 SHA 会直接失败（不是警告），因为 pnpm 无法把短哈希解析成提交：

```
[ERROR] Could not resolve ec8aeff to a commit of https://github.com/skyzqy/dsh-machine-backup.git.
```

省略 `#commit` 只写仓库地址也能装上，但 DSH 无法认定来源，Discover 里不会出现
「更新」按钮。

### 方式二：从 Release 附件安装（离线场景）

打开 <https://github.com/skyzqy/dsh-machine-backup/releases/tag/v1.1.0>，
下载 `dsh-machine-backup-1.1.0.tgz`，放在一个**不会被挪走**的固定目录，然后：

```
dsh plugin --profile desktop add "<存放目录的绝对路径>\dsh-machine-backup-1.1.0.tgz"
```

先核对这个附件的 SHA-256（Windows）：

```
Get-FileHash "<存放目录的绝对路径>\dsh-machine-backup-1.1.0.tgz" -Algorithm SHA256
```

期望值以**发布页上写的那个为准**：
<https://github.com/skyzqy/dsh-machine-backup/releases/tag/v1.1.0>

> 这里不抄一份校验和到仓库里：附件重建一次，仓库里的副本就过期，
> 照文档核对的人会以为文件被篡改。发布页的说明跟着附件走，不会脱节。

> **这个方式有个代价，装之前要知道**：pnpm 会把依赖记成
> `file:<tarball 路径>`，**那个 tgz 文件必须一直留着**。一旦删掉，以后这个 profile
> 里任何一次依赖重算（比如再装别的插件、执行 `pnpm install --force`）都会报
> `ENOENT: no such file or directory` 并失败。所以要么把 tgz 放到固定位置长期保留，
> 要么用方式一。

### 方式三：从本地源码安装（仅开发用）

```
dsh plugin --profile desktop add "<本目录绝对路径>"
```

这样装是符号链接，改动源码立即生效，但**不能删除源码目录**，也不适合作为长期安装方式。

装好后打开 **设置 → 备份与还原**。

### 公开仓库还是私有仓库

| | 公开仓库 | 私有仓库 |
|---|---|---|
| 安装 | 直接装 | 能装，但本机必须先存好 git 凭据 |
| 换新电脑 | 直接装 | 要先在新机器上配凭据并登录 |
| 更新检测 | 正常 | 正常 |

私有仓库能装，是因为 DSH 装前的连通性预检故意不读凭据、失败分类是 `unknown`，
而只有 `network`/`timeout` 才会中止安装，于是交给 pnpm 处理，pnpm 会读凭据助手。
但这个失败在界面上只显示成一句不好懂的 git 报错。**换电脑场景建议保持公开**：
公开只是「谁都能 clone」，不等于上架商店。

## 新电脑上怎么装

这一节是按顺序照做就能装好的完整步骤，适用 **Windows**（macOS/Linux 原理相同，
路径换成对应的即可）。

同样的内容另有一份独立文件，适合直接发给别人：
[docs/安装指引-新电脑.md](https://github.com/skyzqy/dsh-machine-backup/blob/main/docs/安装指引-新电脑.md)

### 第 1 步：装 DeepSeek Harness

从官方渠道安装桌面版。装完先启动一次，确认能看到主界面。
版本必须 **`>=0.2.2-rc.1`**，否则插件会被判定为不兼容而拒绝安装。

查看当前版本：

```
dsh --version
```

### 第 2 步：找到 dsh 命令

桌面版自带一个 `dsh.cmd`，但在安装目录里，默认不在 PATH 上。两个选择。

**直接用它**（不改环境，推荐先这样试）：

```
"<DSH 安装目录>\resources\runtime\cli\bin\dsh.cmd" --version
```

**或者把它加进 PATH**（之后可以直接敲 `dsh`），在 PowerShell 里执行：

```
[Environment]::SetEnvironmentVariable("Path", $env:Path + ";<DSH 安装目录>\resources\runtime\cli\bin", "User")
```

加完要**重开一个终端**才生效。

### 第 3 步：安装插件

```
dsh plugin --profile desktop add "git+https://github.com/skyzqy/dsh-machine-backup.git#dc8598ace0f422a118c6e4fafcbd9afd75380c27"
```

看到 `+ dsh-machine-backup 1.1.0` 和 `Done in ...` 就是装好了。
`profile desktop` 是桌面版用的环境名，不要改。

### 第 4 步：重启 DeepSeek Harness

插件清单是启动时读取的，**必须完全退出再重新打开**：

1. 从托盘图标右键退出（不是只关窗口）
2. 重新启动

### 第 5 步：确认装上了

重新打开后进入 **设置 → 备份与还原**，能看到「备份与还原 / 清理」两个标签页即成功。

也可以用命令确认：

```
dsh plugin --profile desktop why dsh-machine-backup
```

### 第 6 步：把备份文件放进来

把上一台机器产生的那份 `.zip` 拷到这台电脑的 **`DSH-Backups`** 目录
（默认在用户主目录下，例如 `C:\Users\<你的用户名>\DSH-Backups`；目录不存在就自己建一个）。

然后在 **设置 → 备份与还原** 里：

1. 点选那个备份文件
2. 勾选「我明白」
3. 点「还原选中备份」
4. 页面顶部会出现重启提示，再次重启 Harness

### 常见问题

**`dsh` 不是内部或外部命令**

CLI 没在 PATH 上。直接用完整路径调用 `<DSH 安装目录>\resources\runtime\cli\bin\dsh.cmd`，
或者按第 2 步把它加进 PATH 再重开终端。

**装的时候报 `incompatible` / 版本不满足**

当前 DSH 低于 `0.2.2-rc.1`。先升级 DSH。这个插件要求这个下限，是因为更低的版本
缺少它用到的 `webServer` 服务。

**装完设置页里看不到「备份与还原」**

没有重启。插件清单在启动时读取，必须从托盘完全退出再打开。

**换电脑后面板显示的还是旧界面**

Electron 有磁盘缓存。完全退出 Harness 后，删掉
`%APPDATA%\@deepseek-ai\dsh-desktop` 下的 `Cache`、`Code Cache`、`GPUCache`、
`Session Storage` 四个目录，再启动。

**还原时提示某些文件被占用**

正在运行的 Harness 开着会话文件。还原会跳过被锁住的文件并在结果里逐条列出。
建议先在旧机器备份、关掉新机器的 Harness 再还原，或者直接看结果里的跳过列表。

**还原后插件市场装不上任何插件**

这是旧版本插件的已知缺陷（pnpm 记账文件带走了源机器的绝对路径）。
1.1.0 已经修好：备份时不打包那两份记账文件，还原时主动清理。
如果是从更早的版本还原的，手动删掉这两行文件即可：

```
Remove-Item "$env:DSH_HOME\profiles\$env:DSH_PROFILE\node_modules\.modules.yaml" -ErrorAction SilentlyContinue
Remove-Item "$env:DSH_HOME\profiles\$env:DSH_PROFILE\node_modules\.pnpm\lock.yaml" -ErrorAction SilentlyContinue
```

**项目文件夹还原失败**

项目按备份里记录的**绝对路径**还原。另一台机器没有该盘符时会失败并逐条报告，
Harness 自身数据不受影响。还原时取消勾选「同时还原项目文件夹」即可跳过。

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

**这个插件不上架商店，也不需要发布到 npm。** 分发方式就是公开的 GitHub 仓库，
配合一份自建索引提供更新提示。

| 路线 | 用途 | 说明 |
|---|---|---|
| GitHub 仓库（公开） | **唯一的安装来源** | 填仓库地址装，`files` 白名单照常生效 |
| 自建索引 `market/index.json` | **只提供「有新版」的提示** | `source.type` 是 `git`，指向同一个仓库 |
| npm 包 | 不需要 | 这条路已经放弃 |
| 社区目录 | 不需要 | 想让别人发现才提 PR |

索引里的 `source` 是 git 形式，所以它和你从 GitHub 装的副本是**同一个来源**，
Discover 才能比对出「有更新」。生效条件：

```json
"source": {
  "type": "git",
  "url": "https://github.com/skyzqy/dsh-machine-backup",
  "commit": "<发布提交的 40 位 SHA>"
}
```

- `commit` **必须是小写 40 位完整 SHA**。短 sha（`2a0f82d`）和大写都会被校验器拒绝；
- `url` 不带 `.git` 也行，安装目标会自动补上；
- 换仓库地址会让已经装过的副本匹配不上，更新按钮就不再出现。

这里刻意不写死一个具体 SHA：文档如果硬编码某个提交，那个提交就成了「不可能包含
本文档」的循环，而且每次发版都会过期。实际值看 `market/index.json`，
用 `node -e "console.log(require('./market/index.json').plugins[0].versions[0].source.commit)"` 查。

### 索引本身怎么托管

直接用仓库的 raw 地址，不需要另找静态托管：

```
索引:  https://raw.githubusercontent.com/skyzqy/dsh-machine-backup/main/market/index.json
icon:  "../assets/icon-180.png"
→ 解析成 .../main/assets/icon-180.png
```

图标是相对路径，**相对索引文件自身的位置**解析。写成 `icon-180.png` 会指向
`market/icon-180.png`——那个文件不存在，校验器仍然放行，装出来卡片却没有图。

## 以后每次发版

按顺序做，每条命令单独执行。

**第 1 步：改版本号**

编辑 `package.json`，把 `version` 改成新版本，例如 `1.2.0`。

**第 2 步：改你正在用的那份文档里的安装命令**

README 里的安装命令带有具体 commit，发新版后要换成新 commit。这一步可以放到第 5 步
拿到新 commit 之后再回来改，或者直接把 README 里的 commit 删掉只留仓库地址
（能装，但不会出现「更新」按钮）。

**第 3 步：跑测试**

```
node --test test/*.test.mjs
```

**第 4 步：提交并打 tag**

```
git add -A
```

```
git commit -m "dsh-machine-backup 1.2.0"
```

```
git tag -a v1.2.0 -m "dsh-machine-backup 1.2.0"
```

```
git push --follow-tags
```

**第 5 步：拿到这次发布的 commit**

```
git rev-parse HEAD
```

输出那串 40 位就是下一步要填的值。

**第 6 步：改索引**

编辑 `market/index.json`，`plugins[0].versions[0]` 里改三处：

- `version` → `1.2.0`
- `source.commit` → 第 5 步拿到的 40 位
- `publishTimestamp` → 当前 Unix 时间（秒），用这条命令取：

```
node -e "console.log(Math.floor(Date.now()/1000))"
```

**第 7 步：校验索引和文档的一致性**

```
$env:DSH_INSTALL_DIR='<DSH 安装目录>\resources\app.asar\dsh'
```

```
$env:ELECTRON_RUN_AS_NODE='1'
```

```
& '<DSH 安装目录>\DeepSeek Harness.exe' scripts/check-index.mjs
```

```
node scripts/check-docs.mjs
```

第一条必须打印 `index OK`，第二条必须打印 `docs OK`。

**第 8 步：提交索引**

```
git add market/index.json README.md
```

```
git commit -m "index: 1.2.0"
```

```
git push
```

**第 9 步：发一个 Release（可选，但建议）**

```
npm pack
```

```
gh release create v1.2.0 dsh-machine-backup-1.2.0.tgz --title "dsh-machine-backup 1.2.0" --notes "见 README"
```

**第 10 步：在自己的机器上升级**

```
dsh plugin --profile desktop add "git+https://github.com/skyzqy/dsh-machine-backup.git#<新 commit>"
```

然后从托盘完全退出 Harness 再打开。

### 这一步最容易错的地方

**漏改 `source.commit`。** 只把 `version` 改成 1.2.0、commit 还指着旧的，
索引会对外宣称有新版本，但用户点更新装回来的还是旧代码。校验器不会报错——
它只检查 commit 是不是 40 位小写十六进制，**不检查那个 commit 是否真的存在，
也不检查它是否对应这个版本**。`scripts/check-docs.mjs` 补上了「README 里的
commit 必须真实存在且该 commit 的 `package.json` 版本与当前一致」这一环，
但它看不到索引里的 commit 是否等于最新提交，那一条只能靠你自己核对。

**装过的人怎么得知有新版。** 前提是他在 Discover 里加了索引 URL，且当初是从
**完整 commit** 或本索引装的。此时 Discover 那一项会出现「更新」。如果他当初装的是
不带 commit 的仓库地址，DSH 认不出来源，就不会提示——这种情况需要卸载重装。

## 校验

```
# 用 DSH 自己的校验器（必须走 Electron 的 node，才能读 app.asar）
$env:DSH_INSTALL_DIR='<DSH 安装目录>\resources\app.asar\dsh'
$env:ELECTRON_RUN_AS_NODE='1'
& '<DSH 安装目录>\DeepSeek Harness.exe' scripts/check-index.mjs

# 文档与清单的一致性（版本、engines、commit、files 白名单、图标）
node scripts/check-docs.mjs

# 安装指引里写的 commit 和校验和是否仍然真实
node scripts/check-guide.mjs

# 重新生成商店卡片用的 180px 位图图标
python scripts/render-icon.py
```

校验器会说 `index OK`，但这**不保证图标地址真的能打开**。下面这段额外确认一次
（把索引里解析出的图标 URL 真的抓下来）：

```
node -e "const u='https://raw.githubusercontent.com/skyzqy/dsh-machine-backup/main/assets/icon-180.png';fetch(u).then(r=>console.log(r.status,r.headers.get('content-type')))"
```

期望输出 `200 image/png`。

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

## GitHub 安装时发生什么

用 `files` 白名单决定下载哪些文件，所以安装出来只有 10 项：

```
assets/  client.js  cordis.patch.yml  icon.svg  index.js
lib/  LICENSE  locale/  package.json  README.md
```

`test/`、`scripts/`、`market/`、`.git` 都不会到用户机器上。

三个已验证的行为：

- **装完即启用**：`dsh.profile.bundles` 里会自动加入这个包，不需要额外点 Enable。
- **不跑构建脚本**：`package.json` 里没有 `scripts`，所以从 git 安装不会触发
  `prepare`/`postinstall`，不会卡在 `allowBuilds` 审批上。带构建的仓库从 git 装
  常因 `ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED` 失败，这里天然没有这个问题。
- **不依赖 npm 源**：安装目标里没有 `registry`，全程不向 npm 发请求。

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
market/index.json    自建索引：只用来告诉 Discover「有新版本」
assets/icon-180.png  商店卡片位图图标
scripts/check-index.mjs  用 DSH 自己的校验器校验索引
scripts/check-docs.mjs   校验文档与清单一致（版本、engines、commit、图标）
scripts/check-guide.mjs  校验安装指引里的 commit 与校验和仍然真实
scripts/render-icon.py   重新生成 180px 商店卡片图标
docs/安装指引-新电脑.md   给新机器用的线性步骤说明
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
