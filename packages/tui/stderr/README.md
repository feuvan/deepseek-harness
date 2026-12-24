---
description: "Terminal stderr-notice plugin: route direct stderr lines into transcript notices while the terminal owns the screen."
kind: "package-reference"
---

# @deepseek-ai/dsh-tui-stderr

English | [中文](README.zh.md)

## Summary

`dsh-tui-stderr` captures direct `process.stderr.write` output while the terminal owns the screen and turns complete lines into transcript notices through `ctx.terminalUi`. It installs on the ready callback, restores the original stream on disposal, and filters repeated routine model-listing success diagnostics.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

Mount this plugin with the terminal surface so direct plugin or host diagnostics do not paint over the composer. It is an optional presentation plugin; removing it leaves stderr writes untouched.

<a id="understand-the-implementation"></a>
## Understand the implementation

`src/stderr-capture.ts` buffers chunks, splits complete lines, bounds overlong lines, and restores the original stream method. `src/controller.ts` binds the capture to terminal ready and disposal callbacks and forwards lines to transcript notices.

<a id="model-experience"></a>
## Model Experience

None, as captured stderr lines are shown only in the terminal transcript and never enter model requests.

#### KV Cache effect

No direct effect; the terminal presentation surface adds no model request content.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The capture replaces the process-wide `process.stderr.write` while active; overlapping in-process terminals would not be isolated.
- Routine model-listing success messages are filtered by text pattern rather than structured logging.

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
