---
description: "Terminal interactive Bash mode: ! and !! composer modes, host shell execution, and context injection."
kind: "package-reference"
---

# @deepseek-ai/dsh-tui-bash

English | [中文](README.zh.md)

## Summary

`dsh-tui-bash` adds the terminal `!` and `!!` composer modes through `ctx.terminalUi`. It runs user commands through the host shell executor under full host access, streams output into the core transcript Bash block, injects a bounded `<user-bash-command>` envelope for `!` runs, and keeps `!!` runs terminal-local.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

Type `!` on an empty composer for context Bash or `!!` for a local-only command; Backspace steps back, Enter runs, and Esc or Ctrl+C cancels. A leading `!` or `!!` prefix also works on an ordinary submission.

<a id="understand-the-implementation"></a>
## Understand the implementation

`src/bash-mode.ts` resolves the Session working directory, executes commands through `ctx.shell` with `danger-full-access` and `onExpiry: none`, and formats the durable envelope shared from `dsh-tui/bash-context`. `src/controller.ts` registers the input, submission, interrupt, appearance, and activity hooks and writes live blocks through the terminal seam.

<a id="model-experience"></a>
## Model Experience

Indirectly, through `!` command output injected as a bounded `<user-bash-command>` user message into the next Agent request.

#### KV Cache effect

Changes only the next user message; the request prefix before that message is unchanged.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Commands run with full host access and ignore the Agent sandbox policy by design.
- `!!` output is never visible to the model, and output beyond the capture budget is referenced by spill path instead of injected in full.

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
