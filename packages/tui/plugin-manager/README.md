---
description: "Terminal plugin-management surface: /plugin command and Session/Global plugin dock."
kind: "package-reference"
---

# @deepseek-ai/dsh-tui-plugin-manager

English | [中文](README.zh.md)

## Summary

`dsh-tui-plugin-manager` registers `/plugin` through `ctx.terminalUi` and presents the Session-mounted plugins and profile bundles in the bottom dock. It reads and changes Plugin Manager state through `ctx.pluginManager`, reports applied or restart-required results as transcript notices, and stays inert when the terminal seam is absent.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

`/plugin` opens the plugin dock; Up/Down and PageUp/PageDown move the selection, Enter toggles a row, and Tab switches tabs. `/plugin global` opens bundles; `/plugin add|remove|enable|disable <target>` runs one management operation. The command requires a composition that provides `ctx.pluginManager`.

<a id="understand-the-implementation"></a>
## Understand the implementation

`src/controller.ts` registers the command, owns the dock lifecycle, and delegates operations to the Plugin Manager service. `src/components/plugins.ts` renders tabs, rows, selection, and prompts. Every registration and the dock close through the Cordis effect disposer.

<a id="model-experience"></a>
## Model Experience

None, as the terminal plugin dock only presents and edits installed plugins without registering model input.

#### KV Cache effect

No direct effect; the terminal presentation surface adds no model request content.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Plugin installation and removal delegate to the Plugin Manager and may require a restart when HMR is absent.
- The dock shows plugin metadata supplied by manifests; it does not edit plugin configuration.

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
