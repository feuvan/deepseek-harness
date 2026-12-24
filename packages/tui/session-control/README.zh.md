---
description: "终端会话控制插件：/new、/sessions、/resume 与 /rewind。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tui-session-control

[English](README.md) | 中文

## 概述

`dsh-tui-session-control` 通过 `ctx.terminalUi` 注册 `/new`、`/sessions`、`/resume` 与 `/rewind`。它校验可采纳 Session，呈现已存储 Session 与检查点选择器，驱动应用外壳的 Session 与 handoff 服务，并通过终端 seam 控制点恢复提示词或切换当前 Agent。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## 使用本包

`/new [prompt]` 原地启动新 Session；`/sessions` 或裸 `/resume` 选择已存储 Session；`/resume <id>` 恢复精确 Session；`/rewind [last|#<turn>]` 将历史回退到 `rewind` 子 Session。应用外壳必须提供对应的 Session new、rewind 与 handoff 服务；缺失能力时给出可操作提示。

<a id="understand-the-implementation"></a>
## 理解实现

`src/controller.ts` 注册四个命令、维护切换中的保护标志，并把 Agent 替换委托给 `ctx.terminalUi.presentAgent`，或把进程替换委托给 `ctx.terminalUi.handoff`。`src/rewind.ts` 提取用户轮次检查点并声明 rewind 服务契约；`src/new-session.ts` 声明新 Session 契约。

<a id="model-experience"></a>
## 模型体验

间接通过 Session 替换，使所选 Session 历史成为下一次模型请求前缀。

#### KV Cache 影响

回退或新建 Session 会改变对话前缀；插件本身不贡献提示词或工具。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- `/resume` 依赖 launcher 的 handoff 能力并替换进程；没有该能力的组合只能列出 Session。
- `/rewind` 只回退对话历史，从不恢复工作区文件。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>面向维护者的工作上下文——点击展开</summary>

无。

</details>
