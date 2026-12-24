---
description: "Shared agent-preset realm bundle: agent-plane transition, preset roster, and host rows presets read."
kind: "package-bundle"
---

# @deepseek-ai/dsh-agent-realm

English | [中文](README.zh.md)

## Summary

`dsh-agent-realm` is the shared bundle layer for surfaces that run Agents under agent presets. It disables the base agent-plane rows, inserts the process-global host rows presets read, enables the preset registry with the default `standard`, and declares the five shipped presets (`standard`, `chat`, `ptc`, `minimal`, `cordis`) for Web and TUI profiles.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

Shipped Web and TUI profile templates place this bundle between `dsh-base` and the surface bundle; existing profiles gain it before the surface bundle on load. The Schedule service and subagent model-selection settings are mounted here so every preset-driven surface sees the same host plane.

<a id="understand-the-implementation"></a>
## Understand the implementation

`cordis.patch.yml` owns the shared agent-plane transition and host rows. `presets/*.patch.yml` declare one `@deepseek-ai/dsh-agent-preset` row per shipped preset. The SDK preset bundle generates its copies from these declarations, and the runtime closure checks read them from this package.

<a id="model-experience"></a>
## Model Experience

Indirectly, through its preset declarations, the mounted preset rows define the tools, prompt sections, and delegation backends each Agent requests.

#### KV Cache effect

No direct effect; each Session preset composition decides its request prefix and tool catalog.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Profile patches that override a preset row must target the row id declared here rather than a surface bundle copy.
- Preset declarations are static per package build; custom presets require a user profile patch or a separate bundle.

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
