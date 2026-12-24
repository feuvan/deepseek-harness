---
description: "共享 Host 侧 Session 生命周期：preset 组合、Agent 创建与恢复、目录同一性与可采纳性检查。"
kind: "package-reference"
---

# @deepseek-ai/dsh-session-lifecycle

[English](README.md) | 中文

## 概述

`dsh-session-lifecycle` 是根 Agent 拥有者（如 API Session Controller 与 TUI 应用组合包）共享的 Host 辅助库。它解析 preset 组合、创建与恢复 Agent、应用目录规范化与可采纳性规则，并从 observation 或日志读取已记录的 preset。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## 使用本包

在携带 Agent、默认模型、Session、持久化以及可选 preset/fs 服务的 Host 插件中构造 `new SessionLifecycle(ctx)`。调用 `composeAgent`、`createAgent`、`createAgentFromData` 或 `resumeAgent`；使用 `presetForSession`、`presetForObservation`、`recordPresetFromLog` 与 `isUnadoptableSessionHeader` 做可采纳检查。

<a id="understand-the-implementation"></a>
## 理解实现

`src/index.ts` 用 preset 解析、模型选择安装、目录规范化与可选 preset generation 保留来包装 Agent registry 的创建与恢复。该类不携带进程级状态；每个拥有者基于自己的 Context 构造实例。

<a id="model-experience"></a>
## 模型体验

间接通过 Agent 创建与恢复，其 preset 组合挂载进入模型请求的提示词段与工具。

#### KV Cache 影响

无直接影响；组合的 preset 决定请求前缀与工具目录。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 该类是 Host 库而非 Cordis Service 行；调用方拥有其生命周期，并提供它从 Context 读取的服务。
- preset generation 保留选项供扩展界面使用；组合的注册表没有 `acquireScope` 时会跳过。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>面向维护者的工作上下文——点击展开</summary>

无。

</details>
