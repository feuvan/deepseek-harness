# 使用终端界面

[English](terminal.md) | 中文

`dsh tui` 在你当前所在的终端中运行 agent（智能体）。它使用与 Web UI 相同的模型、工具、会话、权限与审批策略，并且在没有浏览器或服务器参与时也能工作。


默认情况下 transcript 写在终端普通 scrollback 中：终端自己的滚轮、滚动条与文本选择都可用，应用不捕获鼠标。在 TUI profile 中设置 `screen: fullscreen` 可切换到 alternate-screen 界面，获得应用自管滚动视图与 transcript 搜索。`/terminal` 显示当前渲染器。
## 启动

在你希望 agent 工作的目录中运行：

```sh
dsh tui
```

终端必须是交互式的：stdin 与 stdout 都必须是终端。管道或重定向启动会在屏幕改变前停止，并打印如何以非交互方式运行同一任务：

```sh
dsh --profile headless "run the tests"
```

首次启动会在你的 Harness home 下初始化 `tui` profile，与其他具名 profile 完全一致。

### 模型凭据

终端使用组合的 `dsh-base` 凭据链：启动环境，然后是你启动目录中的 `.env`，最后是 Harness home 下的 `.env`。从 Web UI 保存的密钥或登录信息存放在受管理凭据库中，base 组合同样会读取它，因此已配置好的模型通常无需改动即可使用。没有可用凭据的新终端会打开首次启动设置：通过浏览器登录 DeepSeek 账号、粘贴 API Key，或暂时跳过并在之后使用 `/login`。`/account` 会显示已登录账号资料、充值余额与赠送余额、用量与充值链接，并提供刷新、重新登录和带确认的退出登录。预构建的 Homebrew 与 GitHub 安装会在启动时检查新版本，并用 `/update` 显示 release notes 和升级命令。预构建 wrapper 也会把 `dsh-tui plugin ...` 转交给共享的 profile 插件 CLI，默认操作 `tui` profile；插件包操作使用 `$DSH_HOME/dsh-runtimes/dsh-primary-runtime` 下的共享 primary runtime（由 desktop、web 与 tui 三个 profile 共享），且修改插件时应先退出终端。若缺少该运行时，请安装 DeepSeek Harness 或将 `pnpm` 加入 `PATH`。

## 界面

横幅显示模型与会话。编辑器上方的 transcript（文本记录）显示你的提示、流式响应、工具卡、命令结果与通知。编辑器以 `dsh>` 开头。页脚显示工作目录、模型与推理强度、推理与工具卡可见性、token 总量、上下文使用、权限预设，以及 agent 处于空闲还是运行中。

### 按键

| 按键 | 操作 |
|---|---|
| Enter | 发送提示；轮次运行时排队到下一轮 |
| `!` / `!!` | 编辑器为空时激活 Bash 模式（`!` 把输出共享给 agent；再按 `!` 仅本地执行；`Backspace` 退回上一级） |
| Ctrl+Enter | 轮次运行时插话（busy Enter 设为插话时改为排队）；编辑器为空时插话全部排队消息 |
| Alt+Enter 或 Ctrl+J | 插入换行 |
| Ctrl+C | 关闭打开的面板、取消运行中的轮次，或空闲时退出 |
| Ctrl+O | 循环工具卡可见性（折叠 → 展开 → 隐藏） |
| Ctrl+R | 循环推理可见性（精简 → 标准 → 详细 → 完整） |
| Ctrl+L | 重绘屏幕 |
| Esc | 关闭或取消 `/btw`，或取消 Bash 模式 / 终止运行中的 `!` 命令；否则编辑器为空时中断运行中的轮次、有草稿时双击清空输入框、空闲且输入框为空时双击打开 `/rewind`，或在 `fullscreen` 模式滚动时回到底部 |
| Ctrl+V | 附加剪贴板中的图片文件或图片；其他复制的或拖入的文件和文件夹转为 `@路径` 引用 |
| Shift+Tab | 在当前会话内循环权限模式 |
| Ctrl+T | 推进当前模型的推理强度 |
| PgUp / PgDn | `inline` 模式滚动终端 scrollback；`fullscreen` 模式翻动应用自管历史 |
| 鼠标滚轮 / 拖拽 | `inline` 模式使用终端原生滚动与选择；`fullscreen` 模式为应用自管滚动 |
| Ctrl+Home / Ctrl+End | `fullscreen` 模式：载入完整应用历史 / 跳到最新输出 |
| Ctrl+Shift+F | `fullscreen` 模式：在已渲染的 transcript 中搜索 |

补全只在有意义的位置出现：普通文字与裸路径不会触发补全（输入空格不会列出工作区）。输入 `/` 会列出命令及其描述；输入 `@` 会补全工作区中的文件与目录，含空格的路径通过带引号的 `@"..."` 形式补全。`Tab` 接受高亮条目。

### Bash 模式

在空白 `dsh>` 提示符下按 `!` 切换到 `!>`：命令直接在当前会话的工作目录中以完整宿主权限执行，实时流式输出到 `$ <command>` 卡片，并把输出排队注入下一轮的 agent 上下文而不会立即唤醒模型。在空白 `!>` 提示符下再按一次 `!` 切换到 `!!>`（`仅本地`），同样执行并展示结果，但不加入 agent 上下文。提示符为空时按 `Backspace` 逐级退回（`!!>` → `!>` → `dsh>`），按 `Esc` 取消 Bash 模式（或终止正在运行的 `!` / `!!` 命令）并回到 `dsh>`。

### 插话与队列

忙碌时的 Enter 与 Desktop 默认一致：普通 Enter 把提示排队到下一轮，而不是打断当前轮次；`/queue <text>` 显式做同样的事。`Ctrl+Enter` 使用相反的投递方式：把提示插话到运行中的轮次；编辑器为空时插话全部排队消息。`terminal-ui` 行的 `busyEnter` 字段可翻转普通 Enter 的两种行为（`queue` 或 `steer`）；`/config` 显示解析后的值。

不带参数的 `/queue` 在编辑器下方打开队列。↑/↓ 移动，Enter 插话选中的消息，`e` 把文本移回编辑器继续修改，`x` 删除，Esc 关闭。`/steer <text>` 把一条提示插话到运行中的轮次；Agent 空闲时则排队到下一轮。编辑器上方的状态条继续显示插话与排队数量。

### 提及、图片与高亮

接受的 `@` 提及就是普通提示文本：模型使用其工具读取所引用的文件。当提及指向图片（`.png`、`.jpg`、`.jpeg`、`.gif`、`.webp`）时，终端还会把该图片附加到消息；前提是所选模型接受图片输入，否则显示通知并只发送文本。读取或准入失败会变成通知，提示不会丢失。

响应与 plan review 中的代码围栏会用终端颜色高亮。很长的计划文档在评审面板中会被截断，以保证选项仍可操作。

带 plan review 标记的问题使用专用面板：计划文档带边框，批准选项带勾选标记，拒绝选项带叉号标记，且没有自由文本答案行。

### 推理强度

`Ctrl+T` 在当前模型声明的强度之间循环，并在 transcript 中报告新强度。也可以在 `/model` 中选择模型时做同样选择；两者都会把选择记入会话日志。`Shift+Tab` 则仅在当前会话内循环组合的权限预设，并报告选中的模式。

### 命令

终端专属控制：`/help`、`/status`、`/model`、`/preset`、`/sessions`、`/resume`、`/rewind`、`/effort`、`/permission`、`/queue`、`/btw`、`/config`、`/plugin`、`/terminal`、`/clear`、`/reasoning`、`/cards`、`/redraw`、`/exit`、`/quit`。`/terminal` 显示渲染器、终端环境、焦点、OSC 7501 程序状态支持情况与活动记录、transcript 规模与收到的滚轮事件。`/rewind [last|#<turn>]`（或空闲空白输入框下双击 `Esc`）在不修改工作区文件的前提下把对话历史回退到所选用户轮次之前，并将被撤回的提问填回输入框以便修改后重发。`/btw <question>` 在编辑器上方的临时卡片中提问旁路问题，不打断运行中的主轮次，也不写入会话历史；模型可调用只读检查工具（`read`、`grep`、`glob`、`web_search`、`web_fetch`）而不修改工作区或弹出审批，裸 `/btw` 重新打开当前会话最近的回答，`Tab` 展开或折叠长回答（展开后 `↑/↓` 与 `PgUp/PgDn` 滚动），编辑器为空时 `←/→` 切换本会话 `/btw` 历史，`Esc`（或编辑器为空时按 `Enter`）取消或关闭卡片，下方编辑器始终可继续输入。

已注册的 agent 命令也可从编辑器使用，包括 `/compact`、`/goal`、`/plan`、`/permission` 以及 skill 调用。它们记录的结果会像其他命令一样出现在 transcript 中。

`/model` 打开模型列表。输入以过滤；`Ctrl+T` 循环高亮模型的推理强度；Enter 仅为当前会话选择它。该切换会记入会话日志，供后续读者查看。在编辑器中直接按 `Ctrl+T` 可不开列表切换强度；`Shift+Tab` 切换权限模式。

`/effort` 在编辑器下方打开当前模型强度选择列表，`/effort high`（或任意已声明强度）直接应用。不带参数的 `/permission` 打开同类列表，逐项显示可用权限预设及说明并标记当前值；`/permission <preset>` 直接切换。两者都会通过已注册命令切换当前会话，并像 `/config` → 权限一样把已配置预设（如 `read-only`、`workspace-write`、`danger-full-access`）保存到 profile 作为后续新建会话的默认值；恢复的已有会话保留其自身记录的权限，`auto` 等仅限当前会话的预设不会保存为默认值。页脚始终在模型名之后显示实际生效的强度，包括你未显式选择的适配器默认值。

### 命令参数

所有面板都在编辑器下方的 dock 中打开：`/help`、`/status`、`/model`、`/config`、`/plugin`、问题、审批与各选择列表。`/help` 等长页面可用 ↑/↓ 或 PgUp/PgDn 滚动，Esc 关闭面板。面板占用 dock 时按键只作用于面板：既不会滚动 transcript，也不会编辑下方编辑器。

命令参数可补全：输入 `/effort ` 后按 Tab 从模型强度中选择，或输入 `/permission ` 后按 Tab 从组合的权限预设中选择，每项都带描述。权限切换在命令完成后反映到页脚。

### 待处理输入与中断

轮次运行时，Enter 会在下一个步骤边界 steer 它。编辑器上方的暗色提示行显示 Agent 已接受但尚未消费的 steering 与排队消息数量。`/queue <text>` 把消息排到下一轮而不是 steer；它会像普通提示一样展开 `@` 提及。编辑器为空时 Esc 取消运行中的轮次；有草稿内容时，500 毫秒内连续按两次 Esc 清空输入框且不中断轮次；面板打开时 Esc 关闭面板。

### 剪贴板图片与文件

Ctrl+V 优先读取系统剪贴板报告的已复制文件：图片文件在所选模型接受图片输入时附加到下一条提示，其他文件与文件夹则以 `@路径` 引用插入；无法附加的图片同样回退为 `@路径` 引用。剪贴板中没有复制的文件时，Ctrl+V 回退为附加剪贴板中的图片。使用终端原生粘贴或拖入文件路径时，图片文件同样会直接附加而不是插入路径，其他存在的文件或文件夹转为 `@路径` 引用；看起来像路径但并未指向任何文件的粘贴内容仍按普通文本处理。剪贴板图片与 `@` 图片提及可以出现在同一条提示里；有草稿内容时双击 Esc 会连同暂存的剪贴板图片一起清空，提示发送后暂存的附件也会被清空。内联图片渲染仍未实现，因此附加的图片在 transcript 中显示为带标签的占位符。

### 推理显示

推理块按四级可见性渲染，与 Desktop 的工作细节模式对应：`compact`（单行预览）、`standard`（短预览）、`detailed`（较长预览）、`verbose`（完整块）。Ctrl+R 循环切换，`/reasoning <level>` 直接设置（也接受中文级别名）；每次切换都会原地重绘已渲染的会话而不追加通知，并同步更新页脚、`/status` 与 `/config` 中的当前级别。

### 工具卡

工具卡正文有三种可见模式，与推理可见性彼此独立：`collapsed`（按 `previewLines` 限制的预览）、`expanded`（完整正文）、`hidden`（不显示工具卡）。Ctrl+O 或 `/cards` 循环切换，`/cards <mode>` 直接设置（也接受中文模式名），Tab 可补全模式参数。每次切换都会原地重绘已渲染的会话而不追加通知，当前模式同时显示在页脚、`/status` 以及 `/config` 的终端显示 tab 中。

### 配置

`/plugin` 打开插件 dock，分为**本会话**组件与**全局** profile 组合包；Tab 切换视图，Enter 切换选中项，`r` 重新加载；`/plugin add|remove|enable|disable` 可从命令行管理 profile。

`/config` 在编辑器下方打开结构化配置 dock：标题/副标题、readiness 行（`就绪`、`降级` 或 `只读`）、每个分类一个 tab，以及 label/value/description 三列行；Tab 或 ←/→ 切换 tab，↑/↓ 与 PgUp/PgDn 移动，Enter 打开或切换（只读行会解释原因），`/` 开始筛选（Esc 清除），Esc 关闭。footer 只列出当前行可用的动作。面板按归属层分组显示设置。模型与推理强度会打开与 `/model`、`/effort` 相同的选择器；权限区切换当前会话的预设。终端显示值可编辑：样式与动画切换，语言、busy-Enter 与 OSC 7501 程序状态（`auto`、`always`、`off`）循环，卡片行数、transcript 窗口与标题使用行内输入。写入会持久化到 profile 的 volatile `terminal-ui` 字段并应用到运行中的终端；`screen` 保持只读，因为切换渲染模式会重新挂载终端表面。

### 界面语言

终端随附中英文文案。把 `terminal-ui` 行的 `locale` 设为 `en` 或 `zh`，或保持 `auto` 依次跟随 `DSH_LOCALE`、`LC_ALL`、`LC_MESSAGES`、`LANG`。面板、通知、帮助行与状态标签都会跟随所选语言；其他语言回退到英文。

## Agent preset

终端组装与 Desktop、Web 相同的五个内置 agent preset：`standard`（默认）、`chat`、`ptc`、`minimal`、`cordis`。新启动默认运行 `standard`；加 `--preset <id>` 可改用其他 preset：

```sh
dsh tui --preset ptc
```

`/preset` 列出五项及一行说明并标记当前项。第一轮开始前选择会重新组装该会话并记录 `agent-preset/selected`；第一轮开始后组合固定，`/preset` 会提示已锁定。`/status` 显示当前 preset。在 Desktop 或 Web 下用这些 preset 创建的会话可以在这里恢复，反之亦然。

## Agent Teams

Agent Teams 随终端组合提供，默认关闭。在根会话的 `/config` → 模型与推理强度分区打开**使用智能体团队**，即可为该会话树开启协作；该选择会保存并在重启后保留。关闭后任务与 teammate 保留，但后续步骤不再提供 Team 工具与协作指引；会话运行过后关闭会先请求确认。

Team 模式开启后，一旦会话拥有 teammate 或共享任务，编辑器上方的一行状态就会显示 teammate、运行中的成员与共享任务计数；Team projection 报告失败时，即使 Team 模式关闭也会以警告样式显示该状态行。`/team` 打开与 native 面板一致的只读智能体团队视图：Members 区块列出根会话 subagent 树中的成员及其运行状态与说明，Shared tasks 区块显示任务状态、可开始/阻塞、owner、依赖、写入范围与警告。Tab 或 ←/→ 切换区块，↑/↓ 与 PgUp/PgDn 移动，Esc 关闭。在成员上按 Enter 打开只读 transcript；在任务上按 Enter 展开完整描述与元数据，Esc 返回。面板没有修改控件；任务与消息通过 Team 工具和会话创建/更新。面板打开期间各行会刷新。

Members 中 Enter 打开选中 teammate 的只读 transcript（↑/↓ 滚动，Esc 返回）。Tasks 中 Enter 打开只读任务详情，显示完整描述、状态、owner、依赖、写作用域与警告；↑/↓ 滚动，Esc 返回。面板不会 spawn、发送消息、认领、完成或编辑任何内容。

teammate transcript 只是查看器，不驱动对话。Team 模式关闭时，除 Team projection 报告失败外不显示状态行，`/team` 会说明该会话的 Team 模式已关闭，并指出可在 `/config` → 模型与推理强度中开启；没有 Team 服务的组合会说明 Agent Teams 不可用。

## 继续会话

使用 `--resume` 恢复精确的会话标识：

```sh
dsh tui --resume session-<id>
```

终端在接受输入前回放已存 transcript。它会拒绝未知标识、subagent 会话、记录在不同工作目录中的会话、没有记录 agent preset 的会话（更早的无 preset 终端启动），以及 `--preset` 与已记录 preset 冲突的会话。

## 退出

空闲时 `/exit`、`/quit` 或 Ctrl+C 会关闭终端、恢复你的提示符，并输出恢复该会话的命令行（`dsh tui --resume <session-id>`，预构建安装为 `dsh-tui --resume <session-id>`）。运行中的轮次会被取消，排队输入被丢弃，会话在进程退出前 flush。

## 相关文档

- [终端前门子系统](../../subsystems/tui.zh.md)——实现契约。
- [配置模型](./providers.zh.md)——与 Web UI 共用的 provider 与自定义端点。
- [使用 Web UI](./index.zh.md)——浏览器界面。
