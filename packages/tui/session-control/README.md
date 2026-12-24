---
description: "Terminal Session control plugin: /new, /sessions, /resume, and /rewind."
kind: "package-reference"
---

# @deepseek-ai/dsh-tui-session-control

English | [中文](README.zh.md)

## Summary

`dsh-tui-session-control` registers `/new`, `/sessions`, `/resume`, and `/rewind` through `ctx.terminalUi`. It validates adoptable Sessions, presents the stored-Session and checkpoint choosers, drives the app-shell Session and handoff services, and restores prompts or switches the presented Agent through terminal seam controls.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

`/new [prompt]` starts a fresh Session in place; `/sessions` or bare `/resume` chooses a stored Session; `/resume <id>` resumes one exact Session; `/rewind [last|#<turn>]` retracts history into a `rewind` child. The app shell must provide the matching Session new, rewind, and handoff services; absent capabilities report actionable notices.

<a id="understand-the-implementation"></a>
## Understand the implementation

`src/controller.ts` registers the four commands, owns the in-flight switch guard, and delegates Agent replacement to `ctx.terminalUi.presentAgent` or process replacement to `ctx.terminalUi.handoff`. `src/rewind.ts` extracts user-turn checkpoints and declares the rewind service contract; `src/new-session.ts` declares the new-Session contract.

<a id="model-experience"></a>
## Model Experience

Indirectly, through Session replacement, the chosen Session history becomes the next model request prefix.

#### KV Cache effect

Rewinding or starting a new Session changes the conversation prefix; the plugin itself contributes no prompt or tool.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- `/resume` relies on the launcher handoff capability and replaces the process; compositions without it only list Sessions.
- `/rewind` retracts conversation history only and never restores workspace files.

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
