---
description: "终端标准错误提示插件：终端占屏期间把直接 stderr 行转为转录提示。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tui-stderr

[English](README.md) | 中文

## 概述

`dsh-tui-stderr` 在终端占屏期间捕获直接的 `process.stderr.write` 输出，并通过 `ctx.terminalUi` 把完整行转为转录提示。它在就绪回调中安装，在销毁时恢复原始流，并过滤重复的常规模型列表成功诊断。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## 使用本包

随终端界面挂载本插件，避免插件或宿主的直接诊断画花编辑器。它是可选表示插件；移除后 stderr 写入保持原样。

<a id="understand-the-implementation"></a>
## 理解实现

`src/stderr-capture.ts` 缓冲分块、切分完整行、限制超长行并恢复原始流方法。`src/controller.ts` 将捕获绑定到终端就绪与销毁回调，并把行转发为转录提示。

<a id="model-experience"></a>
## 模型体验

无，捕获的 stderr 行只在终端转录中显示，从不进入模型请求。

#### KV Cache 影响

无直接影响；终端表示界面不增加模型请求内容。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 捕获在活动期间会替换进程级 `process.stderr.write`；同进程叠加的终端无法互相隔离。
- 常规模型列表成功消息按文本模式过滤，而不是结构化日志。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>面向维护者的工作上下文——点击展开</summary>

无。

</details>
