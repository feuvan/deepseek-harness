---
description: "终端前门包组：在当前终端中呈现一个活动 Agent 的全屏 Cordis 插件。"
kind: "package-group"
---

# tui/ — 终端前门

[English](README.md) | 中文

## 概述

本组拥有 DeepSeek Harness 的终端界面。`dsh tui` 启动随附的 `tui` profile，其组合包创建唯一的进程级 Agent，并在 `dsh-base` 之上挂载终端插件。该插件渲染持久会话日志、流式呈现助手输出、通过各工具自己的呈现方法展示工具结果，并注册问题与审批的应答者。它不增加任何模型可见能力，也不写入会话事件；Web 与 Desktop 界面保有各自的客户端与传输层。

## 目录

- [包](#packages)
- [相关文档](#related-documentation)
- [开发者注记](#dev-note)

-----

<a id="packages"></a>
## 包

| 包 | 角色 | ctx 键 |
|---|---|---|
| [`tui`](tui/README.zh.md) | 基于共享 Agent、会话、工具、命令与交互服务的全屏终端呈现插件 | 无（仅消费） |
| [`agent-team`](agent-team/README.zh.md) | 只读的 Agent Teams 界面：编辑器上方的紧凑状态行、`/team` dock 与 teammate transcript，经由终端贡献 seam 提供 | 无（仅消费） |
| [`account`](account/README.zh.md) | 首次运行凭证设置、DeepSeek 账号登录与 `/account` dock | 无（仅消费） |
| [`plugin-manager`](plugin-manager/README.zh.md) | `/plugin` 命令与会话/全局插件 dock | 无（仅消费） |
| [`update`](update/README.zh.md) | 后台预构建发布检查与 `/update` 详情 | 无（仅消费） |
| [`config`](config/README.zh.md) | 基于终端控制点的 `/config` 标签页设置 dock | 无（仅消费） |
| [`bash`](bash/README.zh.md) | 交互式 `!` / `!!` Bash 模式、宿主 shell 执行与上下文注入 | 无（仅消费） |
| [`btw`](btw/README.zh.md) | 临时 `/btw` 侧问卡片与只读问答循环 | 无（仅消费） |
| [`session-control`](session-control/README.zh.md) | 基于应用外壳 Session 服务的 `/new`、`/sessions`、`/resume` 与 `/rewind` | 无（仅消费） |
| [`stderr`](stderr/README.zh.md) | 终端占屏期间把直接 stderr 行转为转录提示 | 无（仅消费） |

随附组装为 [`@deepseek-ai/dsh-tui-app`](../bundle/tui-app/README.zh.md)；其测试使用的无头终端、屏幕投影与 PTY 驱动器位于 [`terminal-snapshot`](../test-support/terminal-snapshot/README.zh.md)。

<a id="related-documentation"></a>
## 相关文档

- [终端前门子系统](../../docs/subsystems/tui.zh.md)——配置、生命周期、转录组装与交互契约。
- [dsh 应用](../../apps/cli/README.zh.md)——启动 `tui` profile 的 launcher。
- [Profile 组合包](../bundle/README.zh.md)——`tui` 组合包如何叠放在 `dsh-base` 之上。
- [测试策略](../../docs/testing.zh.md)——终端输出的组装级验收通道。

<a id="dev-note"></a>
## 开发备注

<details>
<summary>维护者工作背景——点击展开</summary>

该包组存在的原因是：终端界面是一个产品前门，而不是一个可复用的渲染库；它的契约是随附 `tui` profile 的生命周期、transcript（文本记录）输出与终端恢复行为。未来若另一个宿主需要在别的部署下复用同一套渲染，可组装本包并提供相同的服务。

</details>
