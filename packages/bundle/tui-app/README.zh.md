---
description: "dsh 的 TUI 组合包：基于 dsh-base 的终端界面，包含命令行启动与终端所呈现的唯一进程级 Agent。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-tui-app

[English](README.md) | 中文

## 概述

`dsh-tui-app` 是让 `dsh tui` 成为产品界面的 patch 层。它叠放在 [`dsh-base`](../base/README.zh.md) 之上，解析应用自己的 `--resume` 与 `--help`，创建或恢复唯一的进程级根 Agent，并挂载只负责呈现的终端插件。它不打开端口、不运行浏览器或 Host 层；配置 HMR 来自 `dsh-base`，因此 profile patch 与插件开关会应用到运行中的终端。`dsh tui` 在构造上就是单会话的。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

在交互式终端中运行随附 profile：

```sh
dsh tui
dsh tui --preset ptc
dsh tui --resume session-<id>
```

首次启动会像其他具名 profile 一样，从随附模板在 `$DSH_HOME/profiles/tui` 下初始化 `tui` profile。新会话运行在 agent preset 下：随附五个为 `standard`（默认）、`chat`、`ptc`、`minimal`、`cordis`，与 Desktop、Web 一致；`--preset <id>` 可在第一轮开始前选择其他 preset。`/preset` 列出它们并切换当前会话，直到第一轮开始。`--resume` 接受精确的会话标识；运行会拒绝未知标识、subagent 或 fork 的会话、没有记录 agent preset 的会话（更早的无 preset 终端启动）、`--preset` 与已记录 preset 冲突的会话，以及记录在另一个工作目录中的会话。

`dsh tui --help` 打印应用自己的帮助并在占用终端前退出。非交互启动会在进入屏幕前失败，并指出 `dsh --profile headless "<task>"`。

在终端内，`/sessions` 列出已存的顶层会话（含 `origin: 'rewind'` 子会话），`/resume <id>` 恢复精确标识；两者与 `--resume` 使用同一启动路径。`tui-session` 同时发布 `terminalSessionNew` 与 `terminalSessionRewind`，使 `/new [prompt]` 开启全新顶层会话、`/rewind`（或双击 `Esc`）分叉 `rewind` 子会话，两者都无需重启进程即可原地替换当前 Agent。启动器提供 `ctx.appRelaunch` 时，`tui-startup` 发布 `terminalSessionHandoff`；交接保留启动器的 profile、patch 覆盖层与环境，去掉先前的 `--resume`/`--preset` 参数，并在目标会话记录的工作区重新执行同一调用。启动器不支持原地重启时不提供交接，终端会说明该会话仍可从命令行恢复。

该 profile 继承 `dsh-base` 的 host 平面，并用与 Web profile 相同的五个 preset 声明替换其 agent 平面，因此在任一界面创建的 preset 会话都能在另一界面恢复。与 base 的差别只有部署 persona 与终端相关条目。

[Agent Teams 界面](../../tui/agent-team/README.zh.md)随本 bundle 加载。Team 模式是按根会话保存的开关，默认关闭；根会话 `/config` 的模型与推理强度分区中的**使用智能体团队**开关无需修改 profile 即可为该会话树开启协作。Team 模式开启后，`/team` 打开只读的 Members 与 Shared tasks dock，会话拥有 teammate 或任务后，编辑器上方的状态行随之出现。

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部细节——点击展开</summary>

patch 按顺序插入五个界面条目。`tui-startup`（`./startup` 入口）解析应用参数，发布 `tuiStartup`（其中带有新启动生成的会话标识或待恢复的标识），并在启动器能替换进程时发布 `/sessions` 交接。`tui-session`（包入口）等待完整应用就绪，从组合的默认模型服务解析 provider、model 与 reasoning effort，并创建或恢复 Agent；它随应用一起 dispose 该 Agent，并在创建失败时向 stderr 报告并以失败退出。`terminal-ui` 用同一会话标识挂载终端插件。`tui-agent-team` 通过 `ctx.terminalUi` 挂载终端 Agent Teams 界面；Team 服务与任务工具由 base 层提供。`file-reference-local` 提供编辑器 `@` 补全背后的工作区文件索引以及对应的模型指引。`standard`、`ptc`、`cordis` 三个 preset 声明会挂载 `ask_user_question`，因为 base 刻意把模型可见的问题工具留给注册了应答者的组合。

### 源码映射

| 文件 | 角色 |
|---|---|
| [`src/startup.ts`](src/startup.ts) | `tui-startup`：`--resume`、`--help`、`tuiStartup` provider 与会话交接 |
| [`src/index.ts`](src/index.ts) | `tui-session`：创建、恢复、新开（`/new`）或回退所呈现的 Agent |
| [`cordis.patch.yml`](cordis.patch.yml) | 叠放在 `dsh-base` 上的终端 patch |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [终端前门子系统](../../../docs/subsystems/tui.zh.md)——呈现契约与生命周期。
- [dsh 应用](../../../apps/cli/README.zh.md)——profile 选择与 launcher 标志。
- [Profile 组合包](../README.zh.md)——组合包层如何叠放。

-----

<a id="model-experience"></a>
## 模型体验

### File-reference 指引

#### 模型看到什么

挂载的 [`@deepseek-ai/dsh-file-reference-local`](../../context/file-reference-local/README.zh.md) 条目会在 `read` 工具存在时为每个呈现的 Agent 安装 `FILE_REFERENCE_PROMPT` system-prompt 小节。它说明 `@` 前缀的 token 是用户显式引用的路径，模型应使用其文件工具解析，与终端的 `@` 补全一致。

#### Token 影响

每个请求一个固定的短小节。

#### KV Cache effect

同一组合内该小节跨请求稳定，不会使前缀失效。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **Schedule 工具需要 Web host。** preset 声明逐字复制自 Web，而 Web 的 `schedule` host 条目依赖 API session controller；终端不组装该 controller，因此 preset 的 `tool-schedule` 条目在这里不会注册工具。
- **preset 组装是副本。** `presets/` 下的五个声明是 Web bundle 文件的逐字节副本；一旦漂移，parity 测试会失败。
- **终端配置可热更新。** Profile patch 与插件开关通过 HMR 生效；volatile 终端设置（`color`、`animation`、`previewLines`、`windowBlocks`、`title`、`programStatus`、`locale`、`busyEnter`）可在 `/config` 中编辑并更新运行中的终端；`screen` 保持只读，在 profile 中修改时会重新挂载终端表面。
- **恢复会替换进程。** `/sessions` 与 `/resume` 依赖启动器的 `ctx.appRelaunch`；没有该能力时终端仍列出会话，但会提示使用命令行。每次切换都会重跑同一 profile 调用，因此仅运行时状态（打开的面板、进行中的诊断）会重启，而已记录的会话状态会回放。
- **Windows 未由随附验收通道验证。** PTY profile 验收运行在 POSIX 主机上。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作背景——点击展开</summary>

该组合包正是被删除的 TUI 所缺少的具名产品入口：`dsh tui` 显式选择 profile，且 Agent 所有者与呈现包分离，未来终端宿主可复用该插件。[终端前门 Agent Note](../../../.agents/notes/implemented/architecture/2026-10-23-terminal-tui-front-door.zh.md)记录了该决策及其备选方案。

</details>
