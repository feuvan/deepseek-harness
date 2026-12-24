---
description: "终端交互式 Bash 模式：! 与 !! 编辑器模式、宿主 shell 执行与上下文注入。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tui-bash

[English](README.md) | 中文

## 概述

`dsh-tui-bash` 通过 `ctx.terminalUi` 增加终端 `!` 与 `!!` 编辑器模式。它通过宿主 shell 执行器以完整宿主访问权限运行用户命令，将输出流式写入核心转录 Bash 块，为 `!` 注入有界的 `<user-bash-command>` 信封，并让 `!!` 仅保留在终端内。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## 使用本包

在空编辑器中输入 `!` 进入上下文 Bash，或输入 `!!` 进入仅本地命令；Backspace 后退，Enter 运行，Esc 或 Ctrl+C 取消。普通提交也可以直接以 `!` 或 `!!` 开头。

<a id="understand-the-implementation"></a>
## 理解实现

`src/bash-mode.ts` 解析 Session 工作目录，通过 `ctx.shell` 以 `danger-full-access` 与 `onExpiry: none` 执行命令，并复用 `dsh-tui/bash-context` 的持久信封格式。`src/controller.ts` 注册输入、提交、打断、外观与活动钩子，并通过终端 seam 写入实时块。

<a id="model-experience"></a>
## 模型体验

间接通过 `!` 命令输出注入为有界 `<user-bash-command>` 用户消息进入下一次 Agent 请求。

#### KV Cache 影响

只改变下一条用户消息；该消息之前的请求前缀不变。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 命令按设计以完整宿主权限运行并忽略 Agent 沙箱策略。
- `!!` 输出对模型不可见；超过捕获预算的输出仅引用溢写路径，而不是完整注入。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>面向维护者的工作上下文——点击展开</summary>

无。

</details>
