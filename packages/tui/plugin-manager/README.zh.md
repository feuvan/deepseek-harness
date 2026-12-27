---
description: "终端插件管理界面：/plugin 命令与会话/全局插件 dock。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tui-plugin-manager

[English](README.md) | 中文

## 概述

`dsh-tui-plugin-manager` 通过 `ctx.terminalUi` 注册 `/plugin`，并在底部 dock 呈现当前会话挂载的插件与 profile 组合包。它通过 `ctx.pluginManager` 读取并修改插件管理状态，将已应用或需重启的结果作为转录提示上报，在没有终端 seam 时保持静默。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## 使用本包

`/plugin` 打开插件 dock；↑/↓ 与 PageUp/PageDown 移动选择，Enter 切换行，Tab 切换标签页。`/plugin global` 查看组合包；`/plugin add|remove|enable|disable <target>` 执行单次管理操作。该命令需要组合提供 `ctx.pluginManager`。

<a id="understand-the-implementation"></a>
## 理解实现

`src/controller.ts` 注册命令、拥有 dock 生命周期并把操作委托给 Plugin Manager 服务。`src/components/plugins.ts` 渲染标签页、行、选择与提示。所有注册与 dock 都通过 Cordis effect disposer 关闭。

<a id="model-experience"></a>
## 模型体验

无，终端插件 dock 只呈现和编辑已安装插件，不注册模型输入。

#### KV Cache 影响

无直接影响；终端表示界面不增加模型请求内容。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 插件的安装与移除委托给插件管理器，在没有 HMR 时可能需要重启。
- dock 只展示清单提供的插件元数据，不编辑插件配置。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>面向维护者的工作上下文——点击展开</summary>

无。

</details>
