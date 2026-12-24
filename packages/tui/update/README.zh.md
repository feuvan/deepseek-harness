---
description: "终端更新提示：后台预构建发布检查与 /update 详情。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tui-update

[English](README.md) | 中文

## 概述

`dsh-tui-update` 在终端就绪后检查 fork 的预构建发布源，将新版本作为转录提示上报，并通过 `ctx.terminalUi` 提供 `/update` 详情。它不会阻塞启动，并对源码或未知安装保持静默。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## 使用本包

随终端界面挂载本插件。`/update` 显示最新发布说明或当前无更新原因。发布源与安装渠道属于 fork 分发配置。

<a id="understand-the-implementation"></a>
## 理解实现

`src/update-check.ts` 识别安装渠道、比较发布版本并格式化升级命令。`src/controller.ts` 在就绪回调中运行启动检查，并通过 `showText` 渲染详情。销毁后的迟到结果会被丢弃。

<a id="model-experience"></a>
## 模型体验

无，终端更新插件只报告发布元数据，不注册模型输入。

#### KV Cache 影响

无直接影响；终端表示界面不增加模型请求内容。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 只识别 fork 预构建发布源；源码启动与未知安装器不会收到更新提示。
- 启动检查为尽力而为，离线时静默失败。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>面向维护者的工作上下文——点击展开</summary>

无。

</details>
