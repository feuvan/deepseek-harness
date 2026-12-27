---
description: "终端配置界面：/config 命令与标签页设置 dock。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tui-config

[English](README.md) | 中文

## 概述

`dsh-tui-config` 通过 `ctx.terminalUi` 注册 `/config`，并呈现模型、权限、显示与 Agent Teams 设置的标签页 dock。它通过终端贡献 seam 上的控制点读取实时状态并应用修改，包括对 `terminal-ui` 配置行的 profile 写入。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## 使用本包

`/config` 打开 dock；Tab/←/→ 切换分区，↑/↓ 与 PageUp/PageDown 滚动（筛选时同样可用），Enter 激活行，`/` 搜索，Esc 关闭。该命令需要已绑定的根 Agent 与暴露终端控制点的组合。

<a id="understand-the-implementation"></a>
## 理解实现

`src/config-panel.ts` 负责行加载、渲染、搜索、编辑与激活。`src/controller.ts` 注册命令并把每个动作映射到终端 seam 控制点。缺失服务能力会显示为不可用行，而不是隐藏面板。

<a id="model-experience"></a>
## 模型体验

无，终端配置 dock 只驱动已有设置与表示控制点，不注册模型输入。

#### KV Cache 影响

无直接影响；终端表示界面不增加模型请求内容。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 渲染模式与 Session 身份在一次启动内固定，显示为只读行。
- 模型、推理强度与权限动作复用终端选择器 dock；配置 dock 不复制这些编辑器。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>面向维护者的工作上下文——点击展开</summary>

无。

</details>
