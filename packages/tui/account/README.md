---
description: "Terminal account surface: first-run credential setup, DeepSeek account sign-in, and the /account dock."
kind: "package-reference"
---

# @deepseek-ai/dsh-tui-account

English | [中文](README.zh.md)

## Summary

`dsh-tui-account` is the terminal account plugin. It registers `/login` and `/account` through `ctx.terminalUi`, presents the first-run account or API-key setup overlay, reads account identity and wallet balances, and reports sign-in activity over the terminal contribution seam. The terminal presentation core does not depend on credential, account, or loopback callback services; this plugin owns those interactions.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

Mount this plugin through the `tui` profile or another composition that provides `ctx.terminalUi`. It injects `terminalUi` and stays inert without that seam. Account sign-in uses the shared `deepseekAccount` service and a temporary loopback callback carrier only while one attempt runs.

<a id="understand-the-implementation"></a>
## Understand the implementation

`src/index.ts` mounts `AccountTuiController` from `src/controller.ts`, which registers the two commands, an activity source, and a first-run readiness callback. `src/account-login.ts` runs browser authorization and polls the account attempt. `src/components/account.ts` renders the account dock and `src/components/onboarding.ts` renders the setup overlay. All registrations and the capture/overlay lifecycle unwind with the plugin effect.

<a id="model-experience"></a>
## Model Experience

None, as the terminal account plugin only presents credentials, account details, and sign-in progress without registering model input.

#### KV Cache effect

No direct effect; the terminal presentation surface adds no model request content.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Browser sign-in relies on the host browser opener and a temporary loopback callback server; headless terminals cannot complete it.
- The dock is read-only; account deletion and other provider-side account management stay outside the terminal.

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
