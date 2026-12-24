---
description: "Terminal update notices: background prebuilt release check and /update details."
kind: "package-reference"
---

# @deepseek-ai/dsh-tui-update

English | [中文](README.zh.md)

## Summary

`dsh-tui-update` checks the fork prebuilt release feed after the terminal becomes ready, announces a newer release as a transcript notice, and serves `/update` details over `ctx.terminalUi`. It reads the release feed without blocking startup and leaves source or unknown installations alone.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

Mount the plugin with the terminal surface. `/update` shows the newest notes or the reason no update is available. The release feed and install channels belong to the fork distribution configuration.

<a id="understand-the-implementation"></a>
## Understand the implementation

`src/update-check.ts` detects the installation channel, compares release versions, and formats upgrade commands. `src/controller.ts` runs the startup check on the ready callback and renders details through `showText`. Late results after disposal are discarded.

<a id="model-experience"></a>
## Model Experience

None, as the terminal update plugin only reports release metadata without registering model input.

#### KV Cache effect

No direct effect; the terminal presentation surface adds no model request content.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Only the fork prebuilt release feed is recognized; source launches and unknown installers get no update notice.
- The startup check is best effort and fails silently offline.

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
