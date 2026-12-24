---
description: "终端账号界面：首次凭证设置、DeepSeek 账号登录与 /account dock。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tui-account

[English](README.md) | 中文

## 概述

`dsh-tui-account` 是终端账号插件。它通过 `ctx.terminalUi` 注册 `/login` 与 `/account`，呈现首次运行的账号或 API Key 设置浮层，读取账号资料与钱包余额，并通过终端贡献 seam 报告登录活动。终端表示核心不依赖凭证、账号或 loopback 回调服务；这些交互由本插件负责。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## 使用本包

通过 `tui` profile 或提供 `ctx.terminalUi` 的其他组合挂载本插件。它注入 `terminalUi`，没有该 seam 时保持静默。账号登录复用共享 `deepseekAccount` 服务，并仅在单次尝试期间挂载临时 loopback 回调载体。

<a id="understand-the-implementation"></a>
## 理解实现

`src/index.ts` 挂载 `src/controller.ts` 中的 `AccountTuiController`，由它注册两个命令、活动状态源与首次运行就绪回调。`src/account-login.ts` 执行浏览器授权并轮询账号尝试。`src/components/account.ts` 渲染账号 dock，`src/components/onboarding.ts` 渲染设置浮层。所有注册及浮层/捕获生命周期都随插件 effect 释放。

<a id="model-experience"></a>
## 模型体验

无，终端账号插件只呈现凭证、账号信息与登录进度，不注册模型输入。

#### KV Cache 影响

无直接影响；终端表示界面不增加模型请求内容。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 浏览器登录依赖宿主浏览器打开方式与临时 loopback 回调服务器；无头终端无法完成登录。
- dock 为只读；账号删除及其他提供方侧管理不在终端内操作。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>面向维护者的工作上下文——点击展开</summary>

无。

</details>
