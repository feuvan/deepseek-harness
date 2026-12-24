---
description: "终端前门：tui profile 如何呈现单个活动 Agent、组装其 transcript、应答人工交互并恢复终端。"
kind: "subsystem"
---

# 终端前门

[English](tui.md) | 中文

`dsh tui` 是终端产品界面。随附 `tui` profile 组装 [`dsh-base`](../../packages/bundle/base/README.zh.md) 与 [`dsh-tui-app`](../../packages/bundle/tui-app/README.zh.md)：后者拥有命令行与唯一的进程级 Agent，而 [`dsh-tui`](../../packages/tui/tui/README.zh.md) 只拥有呈现、输入以及两个人工交互应答者。终端不增加任何模型可见能力：Agent、工具、prompt、会话日志与每条交互记录都属于其他界面共用的共享服务。

## 配置

| 字段 | 默认值 | 含义 |
|---|---|---|
| `sessionId` | 必填 | 本终端呈现的活动根 Agent 的精确会话标识 |
| `color` | `true` | 输出 ANSI 样式；`false` 时每个字符串原样返回 |
| `animation` | `true` | 让运行中状态滚动换色并推进计时 |
| `previewLines` | `10` | 折叠工具卡展示的正文行数 |
| `windowBlocks` | `200` | 保留渲染的 transcript 块上限 |
| `transcriptView` | `standard` | 工作步骤展示模式，用于对 transcript 步骤分组与折叠：`compact`、`standard`、`detailed` 或 `verbose` |
| `collapseTiming` | `completion` | 已完成轮次收起工作步骤的时机：`completion` 或 `next-input` |
| `foldedReplies` | `all` | 轮次收起后保留可见的助手回复：`all` 或 `final` |
| `title` | `DeepSeek Harness` | 终端标题后缀 |
| `locale` | `auto` | 界面语言：`en`、`zh`，或 `auto` 依次跟随 `DSH_LOCALE`、`LC_ALL`、`LC_MESSAGES`、`LANG` |
| `programStatus` | `auto` | OSC 7501 程序状态上报：`auto` 在终端特性探测确认后发送，`always` 无条件发送，`off` 停用 OSC 7501 |
| `screen` | `inline` | 渲染模式：`inline` 历史进入终端 scrollback（不捕获鼠标）；`fullscreen` 使用 alternate screen 与应用自管滚动 |

除非 stdin 与 stdout 均为 TTY，终端拒绝激活。该失败是启动诊断，并指出 `dsh --profile headless "<task>"`；进程从不进入备用屏。

默认 `inline` 渲染器（`TuiMainScreen`）把界面与全部 transcript 历史打印到终端普通屏幕与 scrollback：首帧底部对齐，后续输出向下增长；由于应用不请求鼠标捕获，滚轮、scrollback 与文本选择都由终端负责。`screen: fullscreen` 选择 alternate-screen 渲染器（`TuiAltScreen`），提供应用自管 `ScrollView`、鼠标捕获、归档块翻页、回到底部提示与 transcript 搜索。两种模式共用 composer、dock、状态与 projection 机制；inline 模式关闭仅属于 fullscreen 的翻页与搜索路径。

## 生命周期

启动条目解析 `--resume <id>`，并为新启动生成 `session-<uuid>`，随后发布 `tuiStartup`。Agent 所有者等待完整应用就绪，并按该标识创建或恢复 Agent。终端条目等待匹配的活动根 Agent，在该 Agent 作用域上安装唯一的模型选择，回放历史，然后才启动渲染器。

历史在订阅 `session/event` 之后通过 `ctx.sessionQuery.observeSession()` 读取；回放前缀与实时尾部按序号拼接，因此没有事件被渲染两次或跳过。终端从不调用已废弃的同步会话读取方法。

退出时它取消活动轮次、等待空闲、flush 会话、恢复终端，为非 subagent 会话打印 `--resume` 恢复命令（`dsh tui --resume <id>`，预构建安装为 `dsh-tui --resume <id>`），并请求进程退出。每条 dispose 路径（正常退出、启动失败、信号驱动的关闭）都执行同一套幂等恢复，进程退出钩子覆盖跳过 dispose 的硬退出。

`/sessions` 在底部 dock 中打开已存会话选择器，按创建时间从新到旧列出所有工作区的顶层会话；活动 projection 或持久 projection 缓存持有标题时显示该标题，并列出会话 id、工作区与 agent preset。`/resume <id>` 恢复精确标识，裸 `/resume` 打开选择器。终端无法接管的行会说明原因，包括当前正在展示的会话、另一个活动会话、subagent 或分叉会话、待执行的格式迁移、缺少工作区或 agent preset，以及不可访问的工作区。切换在轮次运行中拒绝执行，先 flush 并复查当前会话，然后停止终端并调用应用外壳的 `terminalSessionHandoff`。启动器提供 `ctx.appRelaunch` 时，随附的 `tui-startup` 提供该交接；它在目标工作区重写应用参数并重新执行同一 profile 调用，因此已记录的会话状态会回放，而仅运行时状态会重启。没有交接能力的组合仍列出会话，并说明可从命令行恢复。

## Transcript（文本记录）

持久事件折叠为有序块：用户消息、已定稿助手内容、工具卡、命令结果、压缩标记与轮次结束通知。只有 append-origin 的 `user/message` 事件进入人类 transcript；模型选择通知以暗淡样式渲染，注入上下文保持模型可见但不进入对话。除 `completed` 之外任何原因结束的轮次都会追加一条指明原因的通知。

实时 `agent/assistant-stream` 帧为每次尝试创建或更新待定推理与回复块。同一轮次与步骤的已提交 `assistant/message` 在其结束帧到达前替换这些块，因此响应只渲染一次；被放弃的结束帧移除待定块。

已观测轮次会把相邻推理与工具条目分组，按工具类别生成分组标题，并使用 Desktop 的工作步骤展示模式与偏好把已完成工作折叠到时长或状态控件之后：`standard` 在回答结束后折叠已完成轮次并保留回复可见，`detailed` 让运行中的轮次保持平铺，`verbose` 平铺展示过程行且不折叠，`next-input` 让最近一次交互保持展开直到新的用户输入或空闲提交，`foldedReplies: 'final'` 只保留最终回答可见。出现交错用户输入、失败或停止的轮次保持展开。

工具卡调用 `ctx.tools.get(name, agent)?.presentCall(presentedArguments)` 与 `presentResult(presentedArguments, { content, isError, meta })`。参数按执行器的解析方式解析（空串为 `{}`，非法 JSON 保留原文）。呈现方法缺失、抛错，或返回终端不渲染的结果视图时，回退到通用卡片与模型可见结果内容。卡片正文在收缩模式遵守 `previewLines`，展开模式完整显示，隐藏模式消失；折叠的工具卡和用户 Bash 卡在隐藏行提示中附带省略行数与 `Ctrl+O 展开`。

## 编辑器

编辑器会补全 `/` 命令与 `@` 工作区路径。命令补全列出终端本地控制以及每条已注册命令及其描述与输入提示；`@` 补全向组合的 [`ctx.fileReferences`](session-reference.zh.md) provider 查询，因此终端给出的候选与排除规则与 Web 编辑器一致。组合包挂载该 provider 条目，它同时安装说明 `@` token 是用户引用路径的模型指引。

提交的提示默认是文本；当 `@` 提及指向受支持的图片文件（`.png`、`.jpg`、`.jpeg`、`.gif`、`.webp`）时，终端从工作区读取该图片、经 `ctx.attachments` 准入后作为图片块附加。产品会先检查当前模型声明的输入模态；不支持的提及、文件缺失、图片过大、超出单条消息限制或准入失败都会变成 transcript 通知，同时提示仍以文本发送。

助手 Markdown 与 plan review 中的代码围栏通过把 `highlight.js` 的 scope 映射到标准调色板来高亮；未知语言与未标注语言的围栏按纯代码渲染。高亮只输出标准前景色 SGR，因此与其他组件遵守同一套样式策略。

`Ctrl+R`（或 `/reasoning [level]`）在四种工作步骤展示模式（`compact`、`standard`、`detailed`、`verbose`）之间循环，`Ctrl+O` 在按当前工作步骤设置折叠与展开全部过程分组及已完成轮次之间切换，而 `/cards [mode]`（`collapsed`、`expanded` 或显式 `hidden`）直接设置工具卡可见性；两个快捷键都会重新锚定 inline 表面并触发完整重绘而不追加 transcript 通知，页脚、`/status` 与 `/config` 显示行都会展示当前值，`/config` 还会通过 settings 服务持久化 `collapseTiming` 与 `foldedReplies`。`Ctrl+T` 在当前模型适配器声明的强度循环中前进，并通过选择器写入的同一模型选择记录该选择，从而作用于下一次请求。`/effort` 打开同组强度的带标题选择器，`/effort <level>` 直接应用；当适配器没有声明默认值时，两者都接受 provider 默认哨兵值。命令参数通过同一补全面板补全：`/effort ` 列出模型强度，`/permission ` 列出组合的权限预设及其描述。不带参数的 `/permission` 会打开同组预设的带标题选择器，标记当前生效值，并把所选预设交给已注册的 `/permission` 命令派发，从而由该所有者包保留持久事件与投影更新；两种 `/permission` 形式都会通过 `ctx.settings` 把列在 `catalog().defaultOptions` 中的预设持久化到 `permission.defaultPreset`，而 `Shift+Tab` 仅在当前会话内循环预设。页脚始终在模型名之后显示实际生效的强度，选择中未携带时使用适配器默认值，状态面板与之保持一致。

## 编辑器输入与中断

轮次运行时，普通 Enter 遵循配置的 `busyEnter`（默认 `queue`，与 Desktop 一致）：提示排队到下一轮；Ctrl+Enter 使用相反投递方式，编辑器为空时插话全部排队消息。`/queue <text>` 显式排队，`/queue` 在 `agent.inbox.nextTurn` 上打开队列 dock（插话/编辑/删除），`/steer <text>` 直接插话。两个显式命令都会像普通提示一样展开 `@` 提及。队列修改与 API session controller 一致：编辑替换待处理消息内容，删除移除它，插话在 Agent 运行中移除并重新发送到 `next-step`。编辑器上方的待处理提示行读取 `inbox` 投影，在 Agent 消费之前显示 steering 与排队计数，运行中时还会显示 Esc 提示。编辑器有草稿内容时，500 毫秒内连续按两次 Esc 会清空编辑器文字和暂存的剪贴板图片，不中断运行中的轮次；编辑器的撤销键可恢复文字。编辑器为空时 Esc 取消运行中的轮次，空闲且编辑器为空时 500 毫秒内连续按两次 Esc 打开 `/rewind`；面板、菜单、对话框或 Bash 模式打开时，Esc 仍由它们用于关闭或取消。`/rewind [last|#<turn>]` 列出人类用户轮次检查点（默认预选最新一轮），并委托 `ctx.terminalSessionRewind` 在不改动工作区文件的前提下按该轮次之前的已完成前缀分叉 `origin: 'rewind'` 子会话（第 1 轮之前则创建空白 `rewind` 子会话），原地切换当前 Agent、重绘会话并把被撤回的提问填回编辑器。`/new [prompt]` 委托 `ctx.terminalSessionNew` 刷写当前会话，在同一工作区、模型选择与 Agent preset 下原地创建全新顶层会话，清空临时界面状态并提交可选首条提问。Ctrl+V 先读取宿主剪贴板助手报告的已复制文件：图片文件校验当前模型的输入模态并经附件存储准入后暂存到下一条提示，其他文件与目录在输入框中插入为 `@路径` 引用；剪贴板没有复制的文件时回退为一张剪贴板图片，并与 `@` 图片提及一起暂存。通过括号化终端粘贴或原始路径输入块粘贴、拖入文件路径遵循同样的附件与引用规则；解析不到文件的类路径输入按普通文本插入，Bash 模式输入不受影响。编辑器为空时输入 `!` 切换到 `!>` Bash 模式，再按 `!` 切换到 `!!>` 仅本地模式；提交后通过 `ctx.get('shell')` 在会话工作目录下以 `danger-full-access` 与 `onExpiry: 'none'` 执行命令并流式渲染到 `UserBashBlock`，`!` 模式会注入按 `MessageId` 去重的 `<user-bash-command>` 用户消息（`--resume` 回放时还原为 `UserBashBlock`），而 Esc 或 Ctrl+C 会优先取消 Bash 模式或终止该用户子进程，不会误伤运行中的 Agent 轮次。`/btw <question>` 对 `agent.session.deriveMessages()` 取快照（仅为尚在运行中的主轮次工具调用合成局部占位结果），在不携带 `log` 元数据的情况下通过 `ctx.llm` 与只读 `ctx.tools` 条目流式运行临时旁路提问循环，并把所有非只读或 `ask` 的 pre-execute 决定转为 `deny`，在编辑器上方的 `BtwCard` 中展示回答（裸 `/btw` 重新打开最近条目；`Tab` 展开/折叠；展开后 `↑/↓` 与 `PgUp/PgDn` 滚动；编辑器为空时 `←/→` 切换历史、`Enter` 关闭；`Esc` 或运行中的 `Ctrl+C` 优先取消/关闭 `/btw` 而不中断运行中的主轮次）。

共享的 `@deepseek-ai/dsh-agent-realm` 组合包组装与 Web profile 相同的 agent preset realm：禁用 base 的 agent 平面条目，在其 `presets/` 下随附五个 `@deepseek-ai/dsh-agent-preset` 声明，并让 `agent-preset-registry` 默认 `standard`。Agent 所有者在创建前解析 preset（新会话用 `--preset` 或注册表默认值；恢复会话用已记录的 `agent-preset/selected`），在 Agent setup 中挂载它；终端的 `/preset` 选择器只在第一轮开始前调用注册表的 `select`。base 层挂载 `@deepseek-ai/dsh-agent-team` 与 `@deepseek-ai/dsh-tool-agent-team`，`tui-app` 组合包则挂载 `tui-agent-team` 条目，对应 `@deepseek-ai/dsh-tui-agent-team`；它通过 `ctx.terminalUi` 安装 Team 界面：编辑器上方的紧凑状态行、与 native 智能体团队面板一致的只读 `/team` dock（Members / Shared tasks 区块、teammate transcript、任务详情），以及在各 preset 下映射实时 subagent 执行状态的 OSC 7501 子状态记录（`id=subagent/...`）。Team 模式是按根会话保存的开关，在 `/config` 的模型与推理强度 tab 中切换：任务工具与 Team 指引跟随该选择，而 preset 的 subagent 控件保持不变，因为 Team 增加的是任务协调而不是替换委派。终端核心不包含 Team 代码，也不依赖 Agent Teams；该插件读取 `agentTeam` projection 与 `sessionQuery` 历史，并在没有贡献 seam 的界面（Web）中保持惰性。插件通过 `ctx.terminalUi` 扩展界面：`registerStrip` 在编辑器上方添加组件，`registerCommand` 添加 slash 命令，`registerProgramStatus` 声明一条 OSC 7501 子状态记录，`openDock`/`closeDock` 呈现一个 dock 组件并在关闭时释放槽位；布局、输入路由与 teardown 仍由终端持有，随附的账号、插件管理、更新、配置、Bash、`/btw`、会话控制、stderr 与 Agent Teams 界面都是贡献插件。编辑器与页脚之间有一个底部 dock。同一时刻只有一个 surface 占用它：`/` 与 `@` 补全窗口（带描述、↑/↓、Tab 插入、Enter 运行或插入、Esc、最多 8 行并显示滚动指示），`/permission` 与不带参数的 `/effort` 使用的带说明选择列表，按 tab 组织的配置面板，以及帮助/状态、模型选择器、问题与审批面板。不存在浮动 overlay；长页面在 dock 内滚动（↑/↓ 或 PgUp/PgDn，并显示剩余行数）。编辑器内置下拉已停用，因此所有补全、选择与面板都在编辑器下方渲染，而不是遮住 transcript。

终端层输入钩子在渲染器之前把每个按键交给当前 dock surface：面板占用 dock 时，翻页键滚动面板而不是 transcript，下方编辑器也不会被编辑。只有补全窗口打开时未处理的字符才会落回编辑器，用于继续输入过滤。

`/config` 在这个 dock 中打开按 tab 组织的配置面板，数据来自实时服务而不是静态配置文件：每个分类一个 tab，Tab/←/→ 切换，↑/↓ 与 PageUp/PageDown 滚动当前 tab，Enter 激活，Esc 关闭。模型与强度行激活已有的选择器与选择面板；权限行通过已注册的 `/permission` 命令写入本会话预设，并通过 settings 服务把可作为默认值的预设持久化到 `permission.defaultPreset`；实验性行读取 `ctx.pluginManager.listBundles()`，只切换随附的可选组合包，并通过 profile HMR 应用；显示行通过 settings 服务编辑 profile 的 volatile 终端字段，包括工作步骤展示、收起时机与折叠回复偏好；切换、循环与行内输入产生的已提交 volatile 更新无需重启终端即可生效，`screen` 渲染模式保持只读。写入从不绕过归属服务，失败会直接显示而不是盲目重试。

终端也会在 transcript 之外报告自身状态：工作运行期间通过 OSC 9;4 报告进度（`ProcessTerminal` 确认支持 OSC 7501 后抑制冗余保活定时器），并通过 OSC 7501 rev 0.4 报告程序状态（根记录 `app=dsh`：带工具或压缩说明及 `todos` 百分比的 `working`；区分 `permission`、带批量进度的 `question` 与 `auth` 的 `blocked`；实时轮次结束时持续到键鼠输入或焦点进入 `CSI I` 确认、并在焦点离开 `CSI O` 期间保留的 `done`/`error`；其他情况为 `idle`；外加最多保留 63 条 LRU 子记录的插件贡献状态）。正常退出发送 `state=clear`，致命错误退出则保留根记录 `state=error`。界面文案提供中英文；`locale` 显式选择字典，`auto` 跟随启动环境，页脚、面板、通知、帮助与诊断会一起切换。`/terminal` 报告终端模拟器、TERM、复用器/SSH 状态、渲染模式、键盘协议、焦点、OSC 7501 能力协商与活动记录计数、transcript 保留规模与收到的滚轮事件。fullscreen 模式启用鼠标上报，滚轮可滚动应用自管视口，拖拽选择通过 OSC 52 复制，滚动视图显示跳到末尾指示，且 `Ctrl+Shift+F` 打开 transcript 搜索；inline 模式则将滚轮与文本选择留给终端。

## 人工交互

问题与审批是 Agent 作用域 `user-questions/request` 与 `approval/request` waterfall 上的应答者。它们与帮助/状态、模型选择器、选择列表和 `/config` 一样呈现在同一个底部 dock 中；串行队列保证同一时刻只有一个 surface 拥有输入，且不存在浮动 overlay。键盘输入只进入当前 dock surface，不会再传给下方的编辑器。被取消的面板会结算其 waterfall；它绝不会让工具继续等待。定时问题通过 `ctx.userQuestions.attachWait` 声明占用，并显示 Host 计算的剩余时间。

问题面板渲染选项列表、多选状态、自由文本答案与批量进度。带 `plan-review` 意图的问题会获得专用评审：计划文档以带边框、带行数预算的形式渲染在面板内；标签与意图 `approve` 相同的选项带成功标记，其他选项带拒绝标记；由于协议答案必须是已提供的标签之一，自由文本行被省略；提示行显示评审按键。审批面板返回 `allowed-once`、`rejected` 或 `cancelled`，并遵循请求 signal。

## 终端策略

在模型输出、工具内容、问题文本、诊断或终端标题到达渲染器之前，`displayText()` 转义除换行以外的所有 C0 与 C1 控制字符。调色板是一张标准 16 色 SGR 对的表；正文与背景保持终端默认值，选择使用反显，`color: false` 移除全部样式。终端不定义主题，因此宿主终端的浅色或深色调色板生效。

页脚读取会话投影：`tokenUsage`、`contextPressure`、`permissions`、`title` 与 `workingDirectory`。它从不通过重新折叠日志来推导这些值。 轮次运行时，页脚状态词会按动画步长在标准调色板的颜色周期中滚动，让活动状态可见地流动，同时不离开主题无关的 16 色调色板；`animation: false` 时改为静态警告色。

## 验证

包测试覆盖渲染层、transcript 折叠、交互应答者、命令与提及补全、已存会话选择器与交接预检、图片准入、高亮、plan-review 呈现、强度循环，以及针对无头终端的生命周期。组装验收通过 `dsh` launcher 在 PTY 下启动随附 `tui` profile，使用回放的模型输出，并比较语义终端状态与进程退出。[测试策略](../testing.zh.md)拥有通道归属。

## 相关文档

- [TUI 包](../../packages/tui/README.zh.md)——呈现包及其源码映射。
- [TUI 应用组合包](../../packages/bundle/tui-app/README.zh.md)——profile、patch 条目与启动契约。
- [终端快照 harness](../../packages/test-support/terminal-snapshot/README.zh.md)——无头终端、投影与 PTY 驱动器。
- [用户问题](user-questions.zh.md)与[审批](approval.zh.md)——面板应答的 seam。
- [会话投影](session-projection.zh.md)——页脚读取的值。
