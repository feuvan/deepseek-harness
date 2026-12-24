---
description: "终端 /btw 侧问插件：临时只读问答卡片与活动状态。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tui-btw

[English](README.md) | 中文

## 概述

`dsh-tui-btw` 通过 `ctx.terminalUi` 注册 `/btw`，并在编辑器上方渲染临时侧问卡片。它快照 Session 消息面，通过 `ctx.llm` 与 `ctx.tools` 流式生成只读回答，拒绝修改类工具与审批询问，回答只保留在终端内，且从不写入 Session 日志。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## 使用本包

`/btw <question>` 在运行中的主回合旁提问；单独 `/btw` 重新打开最近回答。Tab 展开或折叠，方向键与 PgUp/PgDn 滚动，左右切换历史，Esc 先取消或关闭卡片，不会立即打断主回合。

<a id="understand-the-implementation"></a>
## 理解实现

`src/btw.ts` 负责消息快照、只读工具过滤、流式输出与回答历史。`src/components/btw-card.ts` 渲染卡片与键盘处理。`src/controller.ts` 注册命令、编辑器卡片、输入处理、活动源与 Session 切换重置。

<a id="model-experience"></a>
## 模型体验

间接通过临时 `/btw` 请求把派生消息快照与只读工具发送给模型。

#### KV Cache 影响

不持久修改 Session；每次侧问构造独立请求，不改变后续主回合前缀。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 回答是临时的，进程退出即丢失；仅当前终端会话在内存中保留。
- 只暴露固定的只读检查工具集；修改类工具与交互审批目标都会被拒绝。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>面向维护者的工作上下文——点击展开</summary>

无。

</details>
