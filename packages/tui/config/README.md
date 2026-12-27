---
description: "Terminal configuration surface: /config command and tabbed settings dock."
kind: "package-reference"
---

# @deepseek-ai/dsh-tui-config

English | [中文](README.zh.md)

## Summary

`dsh-tui-config` registers `/config` through `ctx.terminalUi` and presents the tabbed configuration dock for model, permission, display, and Agent Teams settings. It reads live state and applies changes through controls on the terminal contribution seam, including profile writes to the `terminal-ui` row.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

`/config` opens the dock; Tab/←/→ switch sections, ↑/↓ and PageUp/PageDown scroll (also while filtering), Enter activates a row, `/` searches, and Esc closes. The command requires a bound root Agent and a composition exposing the terminal controls.

<a id="understand-the-implementation"></a>
## Understand the implementation

`src/config-panel.ts` owns row loading, rendering, search, editing, and activation. `src/controller.ts` registers the command and maps each action to the terminal seam controls. Missing service capabilities appear as unavailable rows rather than hiding the panel.

<a id="model-experience"></a>
## Model Experience

None, as the terminal configuration dock only drives existing settings and presentation controls without registering model input.

#### KV Cache effect

No direct effect; the terminal presentation surface adds no model request content.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Renderer mode and Session identity are fixed for one launch and remain read-only rows.
- Model, effort, and permission actions reuse the terminal selector docks; the configuration dock does not duplicate their editors.

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
