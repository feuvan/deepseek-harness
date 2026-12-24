---
description: "共享智能体 preset realm 组合包：agent 平面切换、preset 名单与 preset 读取的宿主行。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-agent-realm

[English](README.md) | 中文

## 概述

`dsh-agent-realm` 是在 agent preset 下运行 Agent 的各界面共享组合层。它禁用基础 agent 平面行，插入 preset 读取的进程级宿主行，启用默认 `standard` 的 preset 注册表，并为 Web 与 TUI profile 声明五个随附 preset（`standard`、`chat`、`ptc`、`minimal`、`cordis`）。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## 使用本包

随附 Web 与 TUI profile 模板把本组合包放在 `dsh-base` 与界面组合包之间；已有 profile 在加载时会自动补到界面组合包之前。Schedule 服务与 subagent 模型选择设置在此挂载，使所有 preset 驱动的界面共享同一宿主平面。

<a id="understand-the-implementation"></a>
## 理解实现

`cordis.patch.yml` 拥有共享 agent 平面切换与宿主行。`presets/*.patch.yml` 为每个随附 preset 声明一行 `@deepseek-ai/dsh-agent-preset`。SDK preset 组合包从这些声明生成副本，运行时闭包检查也从本包读取它们。

<a id="model-experience"></a>
## 模型体验

间接通过 preset 声明，挂载的 preset 行定义每个 Agent 请求的工具、提示词段与委派后端。

#### KV Cache 影响

无直接影响；每个 Session 的 preset 组合决定其请求前缀与工具目录。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 覆盖 preset 行的 profile patch 必须按此处声明的行 id 定位，而不是某个界面组合包的副本。
- preset 声明在包构建时静态确定；自定义 preset 需要用户 profile patch 或单独组合包。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>面向维护者的工作上下文——点击展开</summary>

无。

</details>
