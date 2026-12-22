---
description: "全屏终端前门：一个 Cordis 插件，在当前终端中渲染持久会话日志、流式输出、工具呈现，并应答人工交互。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tui

[English](README.md) | 中文

## 概述

`dsh-tui` 在当前终端中呈现一个活动根 Agent。它回放 transcript、跟随实时助手帧、通过每个工具自己的 `presentCall`/`presentResult` 渲染该工具、高亮代码围栏、补全 `/` 命令与 `@` 提及、附加 `@` 图片提及或剪贴板图片，并应答 `ask_user_question` 与审批。它支持 Esc 中断、把输入排队到下一轮、显示待处理输入与终端活动状态，并在中英文文案间切换。它只拥有终端输入与呈现：不创建 Agent、不增加模型可见能力，也不自行写入会话事件。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发者注记](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

在已经创建根 Agent 的 profile 中挂载本插件。随附的 [`@deepseek-ai/dsh-tui-app`](../../bundle/tui-app/README.zh.md) 组合包同时完成两件事；自行组装配置树的部署需提供相同的两个条目。

```yaml
- name: '@deepseek-ai/dsh-tui'
  config:
    sessionId: '<exact Session identity of the presented Agent>'
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `sessionId` | 必填 | 本终端呈现的活动根 Agent 的精确会话标识 |
| `color` | `true` | 输出 ANSI 样式；`false` 时渲染无样式文本 |
| `animation` | `true` | 让运行中状态滚动换色并推进计时 |
| `previewLines` | `10` | 折叠工具卡展示的正文行数 |
| `windowBlocks` | `200` | 保留渲染的 transcript 块上限 |
| `transcriptView` | `standard` | 工作步骤展示模式，用于对 transcript 步骤分组与折叠：`compact`、`standard`、`detailed` 或 `verbose` |
| `collapseTiming` | `completion` | 已完成轮次收起工作步骤的时机：`completion` 或 `next-input` |
| `foldedReplies` | `all` | 轮次收起后保留可见的助手回复：`all` 或 `final` |
| `title` | `DeepSeek Harness` | 终端标题后缀；会话标题显示在其前面 |
| `locale` | `auto` | 界面语言：`en`、`zh`，或 `auto` 依次跟随 `DSH_LOCALE`、`LC_ALL`、`LC_MESSAGES`、`LANG` |
| `busyEnter` | `queue` | Agent 运行时普通 Enter 的行为：`queue` 排到下一轮，`steer` 插话到当前轮次；Ctrl+Enter 使用相反方式 |
| `programStatus` | `auto` | OSC 7501 程序状态上报：`auto` 在终端特性探测确认后发送，`always` 无条件发送，`off` 停用 OSC 7501 |
| `screen` | `inline` | 渲染模式：`inline` 让历史进入终端 scrollback 且不捕获鼠标；`fullscreen` 使用 alternate screen 与应用自管滚动 |

生成的[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-tui)是全部可接受字段及其 JSDoc 的权威来源。

只有当 stdin 与 stdout 均为 TTY 时才会占用终端。管道启动会在进入屏幕前失败，并指出一次性替代方式 `dsh --profile headless "<task>"`。占用屏幕期间，直接写入 stderr 的内容（例如提供方的模型列表失败）会转为暗淡的 transcript 通知，而不会覆盖输入行；每次成功刷新的模型列表例行日志会被丢弃。

### 屏幕模式

默认 `screen: inline` 把界面渲染到终端普通屏幕与 scrollback：首帧底部对齐，后续 transcript 向下增长；由于应用不捕获鼠标，滚轮、scrollback 与文本选择都由终端负责。`screen: fullscreen` 使用 alternate screen，提供应用自管滚动视图、鼠标捕获、更早历史翻页、回到底部提示与 transcript 搜索。在 profile 的 `cordis.yml`/patch 中设置 `config.screen`；HMR 会重新挂载终端表面，`/terminal` 会显示当前模式。

### 首次启动设置

当 profile 既没有可用的 API Key 凭据，也没有已保存的账号模型路由时，终端会在正常界面之上打开全屏设置流程，提供 **使用 DeepSeek 账号登录**、**使用 API Key** 与 **暂时跳过**。账号登录复用 Desktop/Web 的账号 provider，只在登录尝试期间启动仅绑定 loopback 的 OAuth 回调服务，并把授权结果写入共享凭据库。API Key 输入会掩码显示，通过 `credentials.set` 保存而不是写入 profile patch，随后列出已发现的模型路由，选中的模型会同时成为当前 Session 选择和后续 Session 的默认值。已有可用模型路由，或组合中没有 credentials/account seam 时不会显示设置流程；之后可用 `/login` 重新打开。

### 更新提示

预构建的 Homebrew 或 GitHub 安装会在启动时后台检查最新 GitHub Release。发现新版本时，transcript 会显示对应渠道的升级命令，并提示用 `/update` 查看 release notes：Homebrew 使用 `brew upgrade dsh-tui`，GitHub 安装使用一键安装脚本。源码、手动解压和无法识别版本的安装会跳过检查。设置 `DSH_TUI_UPDATE_CHECK=0` 可关闭检查。

### 插件管理

`/plugin` 打开插件 dock。**本会话** tab 列出当前会话挂载的插件组件，Enter 通过 profile 插件管理器切换；**全局** tab 列出已安装的 profile 组合包（包括随附的可选组合包），Enter 启用或停用。Tab 切换 tab，`r` 重新加载，Esc 关闭。`/plugin add <spec>`、`/plugin remove <name>`、`/plugin enable|disable <name>` 可从命令行管理 profile；需要重启的变更会明确提示。

预构建的 `dsh-tui` wrapper 会把首个参数为 `plugin` 的调用转交给与 `dsh plugin` 相同的 profile 插件 CLI。默认操作 `tui` profile；传 `--profile <name>` 可管理其他 profile。`plugin` 之后的参数会原样转发给 pnpm：

```sh
dsh-tui plugin --help
dsh-tui plugin add <package>
dsh-tui plugin remove <package>
dsh-tui plugin why <package>
```

预构建 `dsh-tui` 的插件命令与 `/plugin` 使用 `$DSH_HOME/dsh-runtimes/dsh-primary-runtime` 下的共享 primary runtime，该环境由 desktop、web 与 tui 三个 profile 共享。若尚未安装该运行时，请安装 DeepSeek Harness 或将 `pnpm` 加入 `PATH`。安装或移除插件前请先退出正在运行的终端，避免在活跃进程下修改 profile；重启终端后加载新组合。

### 账号与额度

`/account` 打开 DeepSeek 账号交互 dock：登录状态、账号资料、充值余额与赠送余额、用量/充值链接、刷新、重新登录和带确认的退出登录。资料与钱包查询有 15 秒终端超时；任一区块失败时另一区块仍可见，并可在同一 dock 中重试。退出登录会清除共享凭据，不会修改 Desktop 的 `desktop` profile。

### 交互界面

Agent Teams 随终端组合提供：base 层提供 Team 服务与任务工具，[`@deepseek-ai/dsh-tui-agent-team`](../agent-team/README.zh.md) 插件通过 seam 添加终端视图。Team 模式开启后，一旦会话拥有 teammate 或共享任务，编辑器上方就会出现一行 Team 状态；`/team` 在 dock 中打开只读的 Members / Shared tasks 面板（Tab/←/→ 切换，↑/↓ 与 PgUp/PgDn 移动，Esc 关闭）。该面板读取根会话的 `agentTeam` projection，并与 native 智能体团队面板展示同一套事实：teammate 运行/未运行状态、模型，以及任务状态、可开始/阻塞、owner、依赖、写入范围与警告。Enter 打开选中 teammate 的 transcript，或展开选中任务的完整描述；任务与消息变更仍由 Team 工具和会话完成。`/config` 的模型与推理强度分区提供**使用智能体团队**开关，按根会话保存且默认关闭；subagent 会话与没有 Team 服务的组合不显示该开关，会话运行后再关闭会先请求确认。没有 Team 服务的组合既没有状态行也没有开关，`/team` 会说明 Agent Teams 不可用。Enter 发送空闲提示，Agent 运行时排队到下一轮；Ctrl+Enter 使用相反投递方式，编辑器为空时插话全部排队消息。`/queue <text>` 显式排队，`/queue` 打开队列面板（↑/↓、Enter 插话、`e` 移回编辑器、`x` 删除、Esc 关闭），`/steer <text>` 直接插话。编辑器为空时输入 `!` 进入 `!>` Bash 模式（通过 `ctx.shell` 以完整宿主权限执行，并把 `<user-bash-command>` 结果注入 Agent 上下文），再次输入 `!` 进入 `!!>` 本地 Bash 模式（不加入上下文），空缓冲区按 Backspace 退回上一级，按 Esc 或 Ctrl+C 取消 Bash 编辑或终止正在运行的 Bash 子进程而不打断运行中的 Agent 轮次。编辑器为空时 Esc 中断运行中的轮次；有草稿内容时，500 毫秒内连续按两次 Esc 清空编辑器文字和暂存的剪贴板图片且不中断轮次。Ctrl+C 关闭活动面板、取消运行中的轮次，或空闲时退出。Ctrl+O 在按当前工作步骤设置折叠与展开全部过程分组及已完成轮次之间切换（隐藏工具卡仍可通过 `/cards hidden` 设置），Ctrl+R 在四种工作步骤展示模式（`compact`、`standard`、`detailed`、`verbose`，与 Desktop 一致）之间循环，两者都会原地重绘会话并更新页脚与 `/config` 而不追加通知；Ctrl+L 重绘；Ctrl+V 从宿主剪贴板附加图片；Shift+Tab 在权限模式与计划模式之间循环切换；Ctrl+T 推进当前模型的推理强度。PgUp/PgDn 滚动，鼠标滚轮滚动，拖拽选择通过 OSC 52 复制，Ctrl+Shift+F 打开 transcript 搜索。编辑器上方的一条暗色提示行显示 Agent 尚未消费的 steering 与排队消息，终端通过 OSC 9;4 与 OSC 7501 报告活动状态（`idle`、带工具或压缩说明及 `todos` 百分比的 `working`、区分 `permission`/`question`/`auth` 类别与多问题进度的 `blocked`、轮次结束时在用户输入或焦点进入后复位的 `done`/`error`，以及插件贡献的子记录）。

已注册命令（`/compact`、`/goal`、`/plan`、`/permission`、`/skill:...`）通过 `ctx.commands` 派发并渲染其记录结果（处于计划模式时裸 `/plan` 直接切换退出，`/plan on` 与 `/plan off` 显式开关）；终端专属控制（`/help`、`/status`、`/model`、`/preset`、`/new`、`/sessions`、`/resume`、`/rewind`、`/team`、`/effort`、`/permission`、`/queue`、`/steer`、`/btw`、`/config`、`/clear`、`/reasoning`、`/cards`、`/redraw`、`/exit`、`/quit`）由终端自身处理。`/new [prompt]` 刷写并保存当前会话，在同一工作区、模型选择与 Agent preset 下原地开启全新顶层会话，重置对话与临时界面状态，并在传入可选参数时立即发送首条提问。`/rewind [last|#<turn>]`（或空闲空白输入框下双击 `Esc`）在不改动工作区文件的前提下通过 `rewind` 子会话回退对话历史到所选用户轮次之前，并把原提问填回输入框。`/btw <question>` 在编辑器上方的卡片中执行临时只读旁路提问，不打断运行中的轮次也不写入会话日志（裸 `/btw` 重新打开最近回答；`Tab` 展开/折叠；展开后 `↑/↓` 与 `PgUp/PgDn` 滚动；编辑器为空时 `←/→` 切换历史、`Enter` 关闭；`Esc` 取消或关闭），正常退出时还会在恢复后的终端屏幕输出 `dsh tui --resume <id>`（预构建安装为 `dsh-tui --resume <id>`）。

`/sessions` 在底部 dock 中打开已存会话选择器，按创建时间从新到旧列出所有工作区的顶层会话；有 projection 或其持久缓存时显示记录的标题，并列出会话 id、工作区与 agent preset。Enter 恢复选中的会话；`/resume <id>` 恢复精确标识，裸 `/resume` 打开同一选择器。无法接管的行会显示原因：当前正在展示的会话、另一个活动会话、subagent 或分叉会话、需要格式迁移的会话、缺少工作目录或 agent preset 的会话，以及不可访问的工作区。切换会先刷写并复查当前会话，运行中拒绝切换，然后停止终端并把进程交给应用外壳；外壳在工作区重新执行同一条 `dsh tui` 命令。启动器没有提供交接能力时，终端仍可列出会话，但会说明可从命令行恢复。

输入 `/` 或 `@` 会在编辑器下方打开补全 dock，显示每条命令的描述或文件类型；↑/↓ 移动，Tab 插入，Enter 运行已接受的命令（或在提及/参数补全时插入），Esc 关闭。普通文字与裸路径不会打开补全——输入空格不会列出工作区，本地文件需要显式用 `@` 引用；编辑器原有的内联下拉已移除。命令参数同样可补全：`/effort ` 提供当前模型声明的强度，`/permission ` 提供组合的权限预设及其描述。不带参数的 `/effort` 会打开同组强度的带标题选择器；`/effort <level>` 直接应用，所选（或适配器默认）强度会立即显示在页脚中模型名之后。不带参数的 `/permission` 在编辑器下方打开选择 dock，逐项列出组合的权限预设及说明并标记当前值；选中后交给已注册命令执行，`/permission <preset>` 直接派发，两者都会把已配置预设持久化到 `permission.defaultPreset` 供后续新建会话使用，而 `auto` 等仅限当前会话的预设只作用于当前会话。不带参数的 `/effort` 使用同一 dock。接受的 `@` 提及通常保留为字面提示文本；当它指向受支持的图片文件时，终端会从工作区读取该图片、经附件存储准入后附到发出的用户消息。任何准入失败都会变成 transcript 通知，同时文本仍照常发送。Ctrl+T 在当前模型适配器声明的强度之间循环，并通过与选择器相同的模型选择把选择记入会话日志；页脚始终显示实际生效的强度，包括用户未显式选择的默认值。Shift+Tab 只在当前会话内循环组合的权限预设与计划模式，不修改已保存的 profile 默认值；计划模式激活时提示符切换为蓝色 `plan>` 边框并在页脚显示 `计划模式` 标识，`exit_plan_mode` 提交的计划在会话流中始终渲染完整 Markdown（不受折叠/隐藏工具卡限制）。带 `plan-review` 标记的问题渲染为限高三段式评审面板：固定标题、可滚动 Markdown 视口（`PgUp/PgDn`、`Ctrl+U/Ctrl+D`、`g`/`G`、滚轮）、外部 `$VISUAL`/`$EDITOR` 查看（`e`），以及带编号的“批准并切换为 auto 执行 / 批准 / 输入修改意见（`r`）/ 返回对话讨论（`Esc` / `ASK_CANCELLED`）”操作栏，同时在底部浮层激活期间收起顶部输入框光标。

`/terminal` 打开诊断面板，显示终端、TERM、复用器/SSH、渲染模式、键盘协议、焦点、OSC 7501 程序状态协商结果与活动记录计数、transcript 统计与收到的滚轮事件，用于区分终端侧滚动与应用侧捕获。inline 模式下滚轮应当留在终端 scrollback，面板会显示 0 个捕获事件。

插件扩展 seam（`ctx.terminalUi`，`src/contribution.ts`）允许插件在不引用应用内部的情况下添加状态行、命令、OSC 7501 子状态记录（`registerProgramStatus`）与一个 dock 组件；每次注册都是 effect，disposer 随插件卸载。所有面板都在编辑器下方的 dock 中渲染——帮助/状态、模型选择器、问题、审批、各选择列表、`/config` 与 `/plugin`；不存在浮动 overlay，长页面可滚动，Esc 关闭面板。`/config` 在编辑器下方打开结构化配置面板：标题与“修改会自动保存”副标题、readiness 行（`就绪`、`降级` 或 `只读` 及动作/只读计数）、每个分类一个 tab（模型与推理强度、权限、终端显示），以及 label/value/description 三列行；Tab/←/→ 切换 tab，↑/↓ 与 PageUp/PageDown 移动，Enter 激活（只读行会解释原因），`/` 搜索，Esc 关闭。footer 只列出当前行可用的动作，选中行整行高亮。面板读取实时服务：模型与推理强度、按会话保存的智能体团队开关（读取 `agentTeam` projection；subagent 会话与没有 Team 服务的组合不显示；会话运行后再关闭会先请求确认）、权限预设（切换当前会话并把已配置预设保存为 profile 默认值）以及通过 settings 服务实时编辑 profile volatile `terminal-ui` 字段的终端显示值（布尔项切换，`locale`、`busyEnter` 与 `programStatus` 循环，行数预算与标题使用行内输入；`screen` 因会重新挂载终端表面而保持只读）。界面文案提供中英文。`locale` 可显式选择；`auto` 跟随启动环境。页脚、面板、通知、帮助与诊断都读取当前字典。

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部细节——点击展开</summary>

插件等待完整应用就绪（`ctx.get('loader')?.await()`），按配置的标识解析活动 Agent，在该 Agent 作用域上安装唯一的模型选择，然后才启动渲染器。历史在订阅 `session/event` 之后通过 `ctx.sessionQuery.observeSession()` 读取，因此实时尾部与回放前缀按序号拼接。终端从不调用已废弃的同步会话读取方法。

持久事件折叠为有序块：用户消息、分离的推理与回复块、工具卡、命令结果、压缩标记与轮次结束通知。实时 `agent/assistant-stream` 帧为每次尝试更新待定推理与回复块；同一步骤的持久定稿替换它们，因此已提交消息只渲染一次。已观测轮次会把相邻推理与工具块分组，按工具类别生成分组标题，并依据 `transcriptView`、`collapseTiming` 与 `foldedReplies` 把已完成工作折叠到时长/状态控件之后；除 `foldedReplies` 为 `final` 外，回复保持可见。工具卡用解析后的调用参数、记录的结果内容与 `meta` 调用 `ctx.tools.get(name, agent)?.presentCall/presentResult`；呈现方法缺失或抛错时回退到通用卡片与原始内容。折叠的工具卡和用户 Bash 卡在隐藏行提示中附带省略行数与 `Ctrl+O 展开`。

问题与审批是其 Agent 作用域 waterfall 上的应答者。所有面板通过串行队列呈现在唯一的底部 dock 中，因此没有浮动 overlay，同一时刻只有一个 surface 拥有输入；带定时等待的问题通过 `ctx.userQuestions.attachWait` 声明占用并显示剩余时间。取消会结算对应的 waterfall，而不是让工具继续等待。

调色板是一张标准 16 色 SGR 对的表；`color: false` 使每个字符串原样返回。`displayText()` 在模型输出、工具内容、问题文本、诊断或终端标题到达渲染器之前，转义除换行以外的所有 C0 与 C1 控制字符。

### 源码映射

| 文件 | 角色 |
|---|---|
| [`src/index.ts`](src/index.ts) | 插件入口：配置、TTY 校验、应用生命周期 |
| [`src/lifecycle.ts`](src/lifecycle.ts) | Agent 等待、模型选择、历史回放、首次启动设置、布局、输入、退出 |
| [`src/account-login.ts`](src/account-login.ts) | 带临时 loopback 回调服务的浏览器账号登录 |
| [`src/components/onboarding.ts`](src/components/onboarding.ts) | 全屏账号/API Key/模型设置面板 |
| [`src/components/account.ts`](src/components/account.ts) | `/account` 账号资料、钱包、重新登录与退出登录 dock |
| [`src/update-check.ts`](src/update-check.ts) | 后台 Release 检查、安装渠道识别、版本排序与 `/update` notes |
| [`src/transcript.ts`](src/transcript.ts) | 持久事件折叠、实时助手帧、过程分组与轮次折叠 |
| [`src/presentation.ts`](src/presentation.ts) | 工作步骤展示模式、收起时机、折叠回复与过程摘要 |
| [`src/components/`](src/components) | 横幅、页脚、编辑器、transcript 块、对话框 |
| [`src/interactions.ts`](src/interactions.ts) | 在底部 dock 中呈现的问题与审批应答者 |
| [`src/external-editor.ts`](src/external-editor.ts) | 在 `$VISUAL` / `$EDITOR` 中查看待评审计划 Markdown |
| [`src/commands.ts`](src/commands.ts) | 编辑器提交、终端本地命令、命令目录 |
| [`src/bash-mode.ts`](src/bash-mode.ts) | `!` 与 `!!` Bash 模式执行、流式输出与 `<user-bash-command>` 上下文封装 |
| [`src/btw.ts`](src/btw.ts) | 临时 `/btw` 旁路提问循环、只读工具过滤与会话内回答历史 |
| [`src/components/btw-card.ts`](src/components/btw-card.ts) | 编辑器上方的带框 `/btw` 卡片：实时工具行、展开/折叠、滚动与历史切换 |
| [`src/handoff.ts`](src/handoff.ts) | `/resume` 与 `/sessions` 使用的应用外壳会话交接契约 |
| [`src/new-session.ts`](src/new-session.ts) | `/new` 使用的应用外壳 `terminalSessionNew` 契约 |
| [`src/rewind.ts`](src/rewind.ts) | `/rewind` 的用户轮次检查点提取与应用外壳 `terminalSessionRewind` 契约 |
| [`src/model-selector.ts`](src/model-selector.ts) | 建议性模型目录与选择器 |
| [`src/status.ts`](src/status.ts) | 来自会话投影的页脚数值 |
| [`src/autocomplete.ts`](src/autocomplete.ts) | `/` 命令与 `@` 提及补全 |
| [`src/mentions.ts`](src/mentions.ts) | 图片提及展开与附件准入 |
| [`src/highlight.ts`](src/highlight.ts) | 基于标准调色板的代码围栏高亮 |
| [`src/clipboard.ts`](src/clipboard.ts) | 剪贴板文件与图片读取及媒体类型识别 |
| [`src/pasted-files.ts`](src/pasted-files.ts) | 粘贴与拖入路径解析、图片附加与 `@路径` 引用格式化 |
| [`src/locale.ts`](src/locale.ts) | 界面语言解析 |
| [`src/program-status.ts`](src/program-status.ts) | OSC 7501 rev 0.4 编解码、能力应答解析、去重与多记录 LRU 协调器 |
| [`src/components/pending.ts`](src/components/pending.ts) | 待处理 steering/排队输入提示行 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [终端前门子系统](../../../docs/subsystems/tui.zh.md)——配置、生命周期、transcript 与交互契约。
- [会话投影](../../session/session-projection/README.zh.md)——页脚读取的投影值。
- [用户问题](../../interaction/user-questions/README.zh.md)与[审批](../../interaction/user-approval/README.zh.md)——面板应答的 seam。

-----

<a id="model-experience"></a>
## 模型体验

无，因为该插件呈现既有会话，且不注册 prompt、工具、schema 或会话事件；随附组合包会挂载 file-reference provider，其 `@` 指引小节由该包负责。

#### KV Cache effect

无直接影响；组合的模型路由与 prompt 所有者决定每个请求前缀。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **Agent Teams 视图是终端本地视图。** teammate transcript 只读（不能驱动对话），任务板没有变更控件；创建、更新任务与发消息仍由 Team 工具和会话完成，`/config` 开关只保存根会话的模式。把 teammate 作为主会话打开仍属于 Web/Desktop 流程。
- **preset 由组合包提供。** 终端本身只读取并切换已组装的 preset 注册表；随附的 `@deepseek-ai/dsh-tui-app` 组合包声明五个内置 preset，默认 `standard`。
- **没有内联图片渲染。** 剪贴板中的图片、平台剪贴板助手报告的已复制图片文件以及以终端路径粘贴的图片文件都会经附件存储附加，其他文件与目录转为 `@路径` 引用；图片也可以通过 `@` 提及命名后附加。已附加或收到的图片块渲染为带标签的占位符，而不是像素。随附组合包不选择 PTC 模式。
- **恢复需要启动器交接。** `/sessions` 与 `/resume` 通过应用外壳的 `terminalSessionHandoff` 替换进程；没有该能力的组合仍可列出会话，但不能切换，并会提示使用命令行。选择器显示记录的标题、工作区与 preset，不显示逐轮结果，也不提供全文搜索。
- **贡献 seam，单一 dock。** 插件可通过 `ctx.terminalUi` 注册紧凑状态行、slash 命令，并打开一个底部 dock 组件；布局、输入路由与单一 dock 所有权仍由终端持有（问题、审批、`/config` 等内建界面共用该槽位）。
- **默认使用 inline 渲染。** 历史位于终端 scrollback，滚轮滚动与文本选择由终端负责；应用侧的翻页键、回到底部提示与 transcript 搜索仅适用于 `fullscreen` 模式。
- **Fullscreen 的 transcript 历史按需载入。** `windowBlocks` 限制挂载到滚动视图的块数；在顶部继续 PgUp、滚轮或 Ctrl+Home 会把归档块重新插入当前视口上方，而不是丢弃。
- **工作步骤展示对齐 Desktop，但没有指针逐组展开。** `compact`、`standard`、`detailed`、`verbose` 像 Desktop 一样分组并折叠轮次，也支持 `collapseTiming` 与 `foldedReplies`；终端没有逐组点击目标，`Ctrl+O` 在折叠展示与展开全部过程组及轮次之间切换，`verbose` 则平铺展示过程行。
- **提供两种界面语言。** 终端随附英文与中文；其他语言回退到英文，直到补充相应字典。
- **Windows 未由随附验收通道验证。** 渲染器使用 pi-tui 的进程终端，但 PTY 验收运行在 POSIX 主机上。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作背景——点击展开</summary>

历史上的 `@deepseek-ai/dsh-tui` 包随隐式裸 `dsh` 入口于 2026 年 8 月删除。本实现从当前宿主契约出发：组装的 profile 提供 Agent，共享服务拥有交互状态，终端只拥有呈现与输入。重新引入的决策及其验证记录在[终端前门 Agent Note](../../../.agents/notes/implemented/architecture/2026-10-23-terminal-tui-front-door.zh.md)。

</details>
