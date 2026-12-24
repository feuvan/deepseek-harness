---
description: "Terminal /btw side-question plugin: ephemeral read-only question card and activity."
kind: "package-reference"
---

# @deepseek-ai/dsh-tui-btw

English | [中文](README.zh.md)

## Summary

`dsh-tui-btw` registers `/btw` through `ctx.terminalUi` and renders its ephemeral side-question card above the composer. It snapshots the Session message surface, streams a read-only answer over `ctx.llm` and `ctx.tools`, denies mutating tools and approval asks, keeps answers terminal-local, and never writes to the Session log.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

`/btw <question>` runs a side question alongside a running main turn; bare `/btw` reopens the latest answer. Tab expands or collapses, arrows and PgUp/PgDn scroll, left/right cycle history, and Esc cancels or dismisses before the main turn is interrupted.

<a id="understand-the-implementation"></a>
## Understand the implementation

`src/btw.ts` owns snapshots, the read-only tool filter, streaming, and answer history. `src/components/btw-card.ts` renders the card and keyboard handling. `src/controller.ts` registers the command, composer card, input handlers, activity source, and Session switch reset.

<a id="model-experience"></a>
## Model Experience

Indirectly, through ephemeral `/btw` requests that send a derived message snapshot and read-only tools to the model.

#### KV Cache effect

No persistent Session mutation; each side question builds its own request and does not change later main-turn prefixes.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Answers are ephemeral and are lost on process exit; only the current terminal session keeps them in memory.
- Only a fixed read-only inspection tool set is exposed; mutating tools and interactive approval destinations are denied.

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
