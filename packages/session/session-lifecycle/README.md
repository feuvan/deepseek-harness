---
description: "Shared Host-side Session lifecycle: preset composition, Agent creation and resume, directory identity, and adoption checks."
kind: "package-reference"
---

# @deepseek-ai/dsh-session-lifecycle

English | [中文](README.zh.md)

## Summary

`dsh-session-lifecycle` is the shared Host helper library used by root-Agent owners such as the API Session Controller and the TUI application bundle. It resolves preset composition, creates and resumes Agents, applies directory canonicalization and adoption rules, and reads recorded presets from observations or logs.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

Construct `new SessionLifecycle(ctx)` inside a Host plugin that carries Agent, default-model, Session, persistence, and optional preset/fs services. Call `composeAgent`, `createAgent`, `createAgentFromData`, or `resumeAgent`; use `presetForSession`, `presetForObservation`, `recordPresetFromLog`, and `isUnadoptableSessionHeader` for adoption checks.

<a id="understand-the-implementation"></a>
## Understand the implementation

`src/index.ts` wraps Agent registry creation and resume with preset resolution, model-selection installation, directory canonicalization, and optional preset-generation retention. The class carries no process-global state; each owner constructs one instance over its own Context.

<a id="model-experience"></a>
## Model Experience

Indirectly, through Agent creation and resume, its preset composition mounts the prompt sections and tools that enter model requests.

#### KV Cache effect

No direct effect; the composed preset determines the request prefix and tool catalog.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The class is a Host library rather than a Cordis Service row; callers own its lifecycle and must provide the services it reads from Context.
- The preset-generation retention option is used by extended surfaces and is skipped when the composed registry has no `acquireScope`.

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
