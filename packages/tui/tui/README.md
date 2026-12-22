---
description: "The terminal front door: a Cordis plugin that renders the durable Session log, streams live output, presents tool results, and answers human interactions in the current terminal, inline by default and fullscreen on request."
kind: "package-reference"
---

# @deepseek-ai/dsh-tui

English | [中文](README.zh.md)

## Summary

`dsh-tui` presents one live root Agent in the current terminal. It replays the transcript, follows live assistant frames, renders tools through `presentCall`/`presentResult`, highlights fenced code, completes `/` commands and `@` mentions, attaches image mentions or clipboard images, and answers `ask_user_question` and approvals. It interrupts with Esc, queues input for the next turn, shows pending input and terminal activity, and switches between English and Chinese copy. It owns terminal input and presentation only: no Agent, no model-facing capability, and no Session write.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount this plugin in a profile whose composition already creates the root Agent. The shipped [`@deepseek-ai/dsh-tui-app`](../../bundle/tui-app/README.md) bundle does both; a deployment that composes its own tree supplies the same two rows.

```yaml
- name: '@deepseek-ai/dsh-tui'
  config:
    sessionId: '<exact Session identity of the presented Agent>'
```

| Field | Default | Meaning |
|---|---|---|
| `sessionId` | required | Exact Session identity of the live root Agent this terminal presents |
| `color` | `true` | Emit ANSI styling; `false` renders unstyled text |
| `animation` | `true` | Animate the running status sweep and advance the elapsed clock |
| `previewLines` | `10` | Body lines shown for a collapsed tool card |
| `windowBlocks` | `200` | Maximum transcript blocks kept rendered |
| `transcriptView` | `standard` | Work-details mode for grouping and folding transcript steps: `compact`, `standard`, `detailed`, or `verbose` |
| `collapseTiming` | `completion` | When a completed Turn folds its work details: `completion` or `next-input` |
| `foldedReplies` | `all` | Assistant replies kept visible after a Turn folds: `all` or `final` |
| `title` | `DeepSeek Harness` | Terminal title suffix; the Session title is shown before it |
| `locale` | `auto` | Interface language: `en`, `zh`, or `auto` to follow `DSH_LOCALE`, `LC_ALL`, `LC_MESSAGES`, then `LANG` |
| `busyEnter` | `queue` | Plain Enter while the Agent runs: `queue` for the next turn or `steer` into the running turn; Ctrl+Enter applies the opposite |
| `programStatus` | `auto` | OSC 7501 program-status reporting: `auto` emits after terminal feature-detection confirmation, `always` emits unconditionally, `off` disables OSC 7501 |
| `screen` | `inline` | Renderer: `inline` keeps history in the terminal scrollback with no mouse capture; `fullscreen` uses the alternate screen with app-owned scrolling |

The generated [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-tui) is the exhaustive source for every accepted field and its JSDoc.

The terminal is claimed only when stdin and stdout are both TTYs. A piped launch fails before the screen is entered and names the one-shot alternative, `dsh --profile headless "<task>"`. While the screen is owned, direct writes to standard error, such as provider model-listing failures, become dim transcript notices instead of overwriting the composer; routine successful model-listing refresh lines are dropped.

### Screen modes

`screen: inline` (default) renders the interface into the terminal's normal screen and scrollback: the first frame is bottom-anchored, later transcript output grows downward, and the terminal owns wheel scrolling, scrollback, and text selection because the application requests no mouse capture. `screen: fullscreen` uses the alternate screen with an app-owned scroll view, mouse capture, older-history paging, the back-to-bottom indicator, and transcript search. Set the mode in the profile's `cordis.yml`/patch (`config.screen`); HMR remounts the terminal surface, and `/terminal` reports the active mode.

### First-run setup

When the profile has neither a usable API-key credential nor a stored account route, the terminal opens a full-screen setup flow above the normal interface. It offers **Sign in with DeepSeek** through the system browser, **Use an API key**, or **Skip for now**. Account sign-in reuses the Desktop/Web account provider and starts a loopback-only OAuth callback server for the duration of the attempt; it stores the resulting grant in the shared credential store. API-key entry is masked, stores the key through `credentials.set` rather than in the profile patch, and then lists the discovered routes so the chosen model becomes the Session selection and the default for later Sessions. Setup never appears when a model route is already usable or when the composition has no credential/account seam, and `/login` reopens it later.

### Update notices

A prebuilt Homebrew or GitHub installation checks the latest GitHub Release in the background at startup. When a newer release is available, the transcript names the channel-specific upgrade command and points to `/update` for the release notes; Homebrew installations use `brew upgrade dsh-tui`, while GitHub installs use the one-line installer. Source, manual, and unversioned installations skip the check. Set `DSH_TUI_UPDATE_CHECK=0` to disable it.

### Plugin management

`/plugin` opens the plugin dock. The **Session** tab lists the plugin components mounted for the current Session; Enter toggles one through the profile plugin manager. The **Global** tab lists installed profile bundles, including shipped optional bundles; Enter enables or disables the selected bundle. `Tab` switches tabs, `r` reloads, and Esc closes. `/plugin add <spec>`, `/plugin remove <name>`, and `/plugin enable|disable <name>` manage the profile from the command line; changes that need a restart are reported as such.

The prebuilt `dsh-tui` wrapper forwards a leading `plugin` argument to the same profile plugin CLI as `dsh plugin`. The `tui` profile is the default; pass `--profile <name>` to manage another profile. Arguments after `plugin` are pnpm arguments forwarded verbatim:

```sh
dsh-tui plugin --help
dsh-tui plugin add <package>
dsh-tui plugin remove <package>
dsh-tui plugin why <package>
```

Prebuilt `dsh-tui` plugin commands and `/plugin` use the shared primary runtime under `$DSH_HOME/dsh-runtimes/dsh-primary-runtime`, which the desktop, web, and tui profiles share. If that runtime is not installed, install DeepSeek Harness or make `pnpm` available on `PATH`. Stop the running terminal before installing or removing plugins so the profile is not changed under a live process; restart the terminal to load the new composition.

### Account and quota

`/account` opens an interactive dock for the DeepSeek account: sign-in state, profile identity, recharge and bonus wallets, usage/top-up links, refresh, re-login, and confirmed sign-out. Profile and wallet commands have a 15-second terminal deadline; a failure of one section keeps the other section visible, and retry is available from the same dock. Signing out clears the shared credential and never touches the Desktop `desktop` profile.

### Interaction surface

Agent Teams ships with the terminal composition: the base layer supplies the Team service and task tools, and the [`@deepseek-ai/dsh-tui-agent-team`](../agent-team/README.md) plugin adds the terminal view through the seam. While Team mode is on, a dim Team strip above the composer appears once the Session has subagents or shared tasks, and `/team` opens a read-only dock with Members and Shared tasks sections (Tab/←/→ switch, ↑/↓ and PgUp/PgDn move, Esc closes). The dock reads the root Session's `agentTeam` projection and shows the same subagent/task facts as the native Agent Teams panel: subagent running/inactive state, model, task status/readiness, owner, blockers, write scopes, and warnings. Enter opens the selected subagent's transcript or expands the selected task's full description; task and message mutations stay in the Team tools and the conversation. The `/config` Model & effort section carries the **Use Agent Teams** switch, saved per root Session and off by default; it is hidden for subagent Sessions and compositions without the Team service, and turning it off after the Session has run asks for confirmation first. A composition without the Team service has neither the strip nor the switch, and `/team` reports that Agent Teams is unavailable. Enter sends an idle prompt and queues it for the next turn while the Agent runs; Ctrl+Enter applies the opposite delivery, and with an empty composer it steers every queued message. `/queue <text>` queues explicitly, `/queue` opens the queue dock (↑/↓, Enter steer, `e` edit in the composer, `x` remove, Esc close), and `/steer <text>` steers directly. Typing `!` on an empty composer enters `!>` Bash mode (runs through `ctx.shell` with full host access and injects the `<user-bash-command>` outcome into Agent context), typing `!` again enters `!!>` local-only Bash mode (excluded from context), Backspace on an empty buffer steps back, and Esc or Ctrl+C cancels Bash editing or kills a running Bash subprocess without interrupting a running Agent turn. Esc interrupts a running turn when the composer is empty; with draft content, two consecutive Esc presses within 500 ms clear the editor text and staged clipboard images without interrupting the turn. Ctrl+C closes the active panel, cancels a running turn, or exits when idle. Ctrl+O toggles between the collapsed work-details presentation and expanding every group and completed Turn (hidden cards remain available through `/cards hidden`) and Ctrl+R cycles the four work-details modes (`compact`, `standard`, `detailed`, `verbose`, matching Desktop), both redrawing the transcript in place and updating the footer and `/config` without notices; Ctrl+L repaints; Ctrl+V attaches an image from the host clipboard; Shift+Tab cycles the permission modes and Plan mode; Ctrl+T advances the current model's reasoning effort. In the default `inline` mode, history is written to the terminal's normal scrollback: the terminal's own wheel, scrollbar, and PgUp/PgDn handle it, text selection is native, and the application enables no mouse capture. In `fullscreen` mode, PgUp/PgDn page older history in at the top, the mouse wheel scrolls inside the alternate screen (alternate-scroll mode stays off so iTerm2 cannot turn wheel events into arrow keys), Ctrl+Home loads the full history, Ctrl+End jumps to the newest output, Esc returns to the bottom when scrolled, and Ctrl+Shift+F opens the transcript search. In both modes drag-select copies through OSC 52 where the terminal supports it. A dim strip above the composer shows steering and queued messages until the Agent consumes them, and the terminal reports activity through OSC 9;4 and OSC 7501 (`idle`, `working` with tool or compaction descriptions and `todos` percentage, `blocked` with `permission`/`question`/`auth` kinds and multi-question batch progress, `done` or `error` on turn completion reset on user input or focus-in, plus contributed child records).

Registered commands (`/compact`, `/goal`, `/plan`, `/permission`, `/skill:...`) dispatch through `ctx.commands` and render their recorded outcome (bare `/plan` toggles Plan mode off when Plan mode is already active, while `/plan on` and `/plan off` set it explicitly); terminal-only controls (`/help`, `/status`, `/model`, `/preset`, `/new`, `/sessions`, `/resume`, `/rewind`, `/team`, `/effort`, `/permission`, `/queue`, `/steer`, `/btw`, `/config`, `/login`, `/account`, `/update`, `/plugin`, `/terminal`, `/clear`, `/reasoning`, `/cards`, `/redraw`, `/exit`, `/quit`) are handled by the terminal itself. `/new [prompt]` flushes and saves the current Session, starts a fresh top-level Session in place under the active workspace, model selection, and Agent preset, resets conversation and ephemeral UI state, and submits an optional initial prompt. `/rewind [last|#<turn>]` (or pressing `Esc` twice on an empty idle composer) rewinds conversation history to before the selected user turn in a `rewind` child Session without touching workspace files and restores the retracted prompt into the composer. `/btw <question>` runs an ephemeral read-only side question in a card above the composer without interrupting a running turn or writing to the Session log (bare `/btw` reopens the latest answer; `Tab` expands/collapses; `↑/↓` and `PgUp/PgDn` scroll when expanded; `←/→` cycles history and `Enter` dismisses on an empty composer; `Esc` cancels or dismisses), and clean exit prints `dsh tui --resume <id>` (`dsh-tui --resume <id>` for prebuilt installs) to the restored terminal.

`/sessions` opens a bottom-dock chooser over stored top-level Sessions in every workspace, ordered newest first, with the logged title when a projection or its durable cache holds one and the Session id, workspace, and agent preset as row facts. Enter resumes the selected Session; `/resume <id>` resumes one exact identity and bare `/resume` opens the same chooser. Rows disable themselves with the reason they cannot be adopted: the Session already presented, another live Session, a subagent or forked Session, a Session requiring a format migration, a Session without a recorded workspace or agent preset, or an unreachable workspace. A switch flushes and rechecks the presented Session, refuses while a turn runs, then stops the terminal and hands the process to the app shell, which re-executes the same `dsh tui` invocation in the recorded workspace. A composition whose launcher provides no handoff still lists Sessions but reports that they remain resumable from the command line.

Typing `/` or `@` opens a completion dock below the composer with each command's description or file kind; Up/Down move, Tab inserts, Enter runs an accepted command (or inserts a mention or argument), Esc closes. Prose and bare paths never open completion — a space does not list the workspace, and local files are referenced explicitly with `@` — and the editor's old inline dropdown is gone. Command arguments complete too: `/effort ` offers the current model's advertised levels, and `/permission ` offers the composed permission presets with their descriptions. `/effort` without an argument opens a titled chooser over the same levels; `/effort <level>` applies one directly, and the chosen (or adapter-default) level appears in the footer immediately after the model name. Bare `/permission` opens a bottom-dock chooser that lists every composed permission preset with its description and marks the current value; choosing one dispatches it through the registered command, `/permission <preset>` dispatches directly, and both persist configured presets to `permission.defaultPreset` for future Sessions while current-Session-only presets such as `auto` stay local to the Session. Bare `/effort` uses the same dock. An accepted `@` mention stays literal prompt text except when it names a supported image file: the image is read from the workspace, admitted by the attachment store, and attached to the outgoing user message. Any admission failure becomes a transcript notice while the text is still sent. Ctrl+T cycles the effort levels the adapter advertises for the current model and records the choice in the Session log through the same model selection the selector uses; the footer always shows the effective level, including a default the user never chose explicitly. Shift+Tab cycles the composed permission presets and Plan mode for the current Session only without changing the saved profile default; while Plan mode is active, the prompt switches to `plan>` with an informational border and a `plan` footer badge, and `exit_plan_mode` deliverables render their full Markdown in the transcript regardless of the collapsed/hidden card setting. A question tagged `plan-review` renders in a height-bounded review panel with a fixed heading, a scrollable Markdown viewport (`PgUp/PgDn`, `Ctrl+U/Ctrl+D`, `g`/`G`, mouse wheel), an optional `$VISUAL`/`$EDITOR` viewer (`e`), and numbered actions to approve (including switching the Session to `auto`), send inline revision feedback (`r`), or return to chat (`Esc` / `ASK_CANCELLED`), while unfocusing the top composer cursor until the dock closes.

`/terminal` opens a diagnostic panel with the emulator, TERM, multiplexer/SSH state, renderer mode, keyboard protocol, focus, OSC 7501 program-status negotiation and active record counts, transcript stats, and received wheel events; use it to distinguish terminal-side wheel handling from application-side capture. In inline mode, wheel events are expected to stay in the terminal scrollback and the panel reports zero captured events.

A plugin extension seam (`ctx.terminalUi`, `src/contribution.ts`) lets plugins add strips, commands, child OSC 7501 status records (`registerProgramStatus`), and one dock component without importing the application internals; each registration is an effect and its disposer unwinds with the plugin. Every panel renders in the bottom dock — help/status, the model selector, questions, approvals, the choosers, `/config`, and `/plugin`; no floating overlay exists, long pages scroll, and Esc closes the panel. `/config` opens a structured bottom-dock configuration panel: a title and "Changes save automatically" subtitle, a readiness line (`Ready`, `Degraded`, or `Read only` with action/read-only counts), tabs per category (Model & effort, Permissions, Terminal display), and three-column rows with label, value, and description. Tab/Left/Right switch tabs, Up/Down and PageUp/PageDown move, Enter activates, `/` starts a filter (typing narrows the rows, Esc clears it), and Esc closes. The footer shows only the actions available for the selected row; activating a read-only row explains why it cannot change. The selected row is highlighted across the full width. It reads the live services: model and effort, the per-Session Agent Teams switch (read from the saved `agentTeam` projection, hidden for subagent Sessions and compositions without the Team service, and confirmed before disabling a Session that has run), the permission presets (switching the current Session and saving configured presets as the profile default), and the terminal display values, which edit the profile's volatile `terminal-ui` fields through the settings service and apply live (booleans toggle, locale, busy-Enter, and OSC 7501 program status cycle, line budgets and title use an inline prompt); `screen` stays read-only because changing the renderer mode remounts the terminal surface. Interface copy ships in English and Chinese. `locale` selects one explicitly; `auto` follows the launch environment. The status footer, panels, notices, help, and diagnostics all read the active dictionary.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The plugin waits for the complete application (`ctx.get('loader')?.await()`), resolves the live Agent with the configured identity, installs one model selection on that Agent's scope, and only then starts the renderer. History is read through `ctx.sessionQuery.observeSession()` after subscribing to `session/event`, so the live tail and the replayed prefix splice by sequence number. The terminal never calls the deprecated synchronous Session readers.

Durable events fold into ordered blocks: user messages, separate reasoning and reply blocks, tool cards, command outcomes, compaction markers, and turn-end notices. Live `agent/assistant-stream` frames update pending reasoning and reply blocks per attempt; the durable settlement for the same step replaces them, so a committed message is rendered exactly once. Observed Turns group contiguous reasoning and tool blocks, label the group from tool categories, and fold completed work behind a duration/status control according to `transcriptView`, `collapseTiming`, and `foldedReplies`; replies remain visible unless `foldedReplies` is `final`. Tool cards run `ctx.tools.get(name, agent)?.presentCall/presentResult` with the parsed call arguments and the recorded result content plus `meta`; a missing or throwing presenter falls back to the generic card and the raw content. Collapsed tool and user Bash cards label hidden lines with the omitted count and `Ctrl+O to expand`.

Questions and approvals are answerers on their Agent-scoped waterfalls. Every panel is presented in the one bottom dock through a serialized queue, so no floating overlay exists and only one surface owns input; a question that carries a timed wait claims it through `ctx.userQuestions.attachWait` and shows the remaining time. Cancellation settles the waterfall instead of leaving the tool waiting.

The palette is one table of standard 16-color SGR pairs; `color: false` returns every string unchanged. `displayText()` escapes every C0 and C1 control except line feeds before any model, tool, or diagnostic text reaches the renderer or the terminal title.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: configuration, TTY proof, application lifecycle |
| [`src/lifecycle.ts`](src/lifecycle.ts) | Agent wait, model selection, history replay, first-run setup, layout, input, exit |
| [`src/account-login.ts`](src/account-login.ts) | Browser account sign-in with a temporary loopback callback server |
| [`src/components/onboarding.ts`](src/components/onboarding.ts) | Full-screen account/API-key/model setup panel |
| [`src/components/account.ts`](src/components/account.ts) | `/account` identity, wallet, re-login, and sign-out dock |
| [`src/update-check.ts`](src/update-check.ts) | Background release check, channel detection, version ordering, and `/update` notes |
| [`src/transcript.ts`](src/transcript.ts) | Durable fold, live assistant frames, process grouping, and Turn folding |
| [`src/presentation.ts`](src/presentation.ts) | Work-details modes, collapse timing, folded replies, and process summaries |
| [`src/components/`](src/components) | Banner, footer, composer, transcript blocks, dialogs |
| [`src/interactions.ts`](src/interactions.ts) | Question and approval answerers presented in the bottom dock |
| [`src/external-editor.ts`](src/external-editor.ts) | `$VISUAL` / `$EDITOR` viewer for inspecting reviewed plan Markdown |
| [`src/commands.ts`](src/commands.ts) | Composer submission, terminal-local commands, command catalog |
| [`src/bash-mode.ts`](src/bash-mode.ts) | `!` and `!!` Bash mode execution, streaming output, and `<user-bash-command>` context envelopes |
| [`src/btw.ts`](src/btw.ts) | Ephemeral `/btw` side-question loop, read-only tool filtering, and session-local answer history |
| [`src/components/btw-card.ts`](src/components/btw-card.ts) | Framed `/btw` card above the composer with live tool rows, collapse/expand, scrolling, and history navigation |
| [`src/handoff.ts`](src/handoff.ts) | App-shell Session handoff contract used by `/resume` and `/sessions` |
| [`src/new-session.ts`](src/new-session.ts) | App-shell `terminalSessionNew` contract for `/new` |
| [`src/rewind.ts`](src/rewind.ts) | User-turn checkpoint extraction and app-shell `terminalSessionRewind` contract for `/rewind` |
| [`src/model-selector.ts`](src/model-selector.ts) | Advisory model catalog and selector |
| [`src/status.ts`](src/status.ts) | Footer values from Session projections |
| [`src/autocomplete.ts`](src/autocomplete.ts) | `/` command and `@` mention completion |
| [`src/mentions.ts`](src/mentions.ts) | Image mention expansion and attachment admission |
| [`src/highlight.ts`](src/highlight.ts) | Fenced-code highlighting over the standard palette |
| [`src/clipboard.ts`](src/clipboard.ts) | Clipboard file and image reading plus media-type detection |
| [`src/pasted-files.ts`](src/pasted-files.ts) | Pasted and dropped path parsing, image attachment, and `@path` reference formatting |
| [`src/locale.ts`](src/locale.ts) | Interface-locale resolution |
| [`src/program-status.ts`](src/program-status.ts) | OSC 7501 rev 0.4 codec, capability reply parser, deduplication, and multi-record LRU coordinator |
| [`src/components/pending.ts`](src/components/pending.ts) | Pending steering and queued-input strip |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Terminal front door subsystem](../../../docs/subsystems/tui.md) — configuration, lifecycle, transcript, and interaction contracts.
- [Session projection](../../session/session-projection/README.md) — the projection values the footer reads.
- [User questions](../../interaction/user-questions/README.md) and [approval](../../interaction/user-approval/README.md) — the seams the panels answer.

-----

<a id="model-experience"></a>
## Model Experience

None, as the plugin presents existing Sessions and registers no prompt, tool, schema, or Session event; the shipped bundle composes the file-reference provider, whose `@` guidance section that package owns.

#### KV Cache effect

No direct effect; the composed model route and prompt owner decide every request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Agent Teams view is read-only, like the native panel.** The teammate transcript is a viewer and the task board has no mutation controls; creating/updating tasks and messaging stay in the Team tools and the conversation, and the `/config` switch only saves the root Session's mode. Opening a teammate as the main Session remains a Web/Desktop workflow.
- **Presets come from the bundle.** The terminal itself only reads and switches the composed preset registry; the shipped `@deepseek-ai/dsh-tui-app` bundle declares the five built-in presets and defaults to `standard`.
- **No inline image rendering.** Clipboard images and image files reported as copied files by the platform clipboard helper or pasted as terminal paths attach through the attachment store, while other files and directories become `@path` references; images can also be attached by naming them with an `@` mention. An attached or received image block renders as a labeled placeholder rather than pixels. PTC mode is not selected by the shipped bundle.
- **Resume needs a launcher handoff.** `/sessions` and `/resume` replace the process through the app shell's `terminalSessionHandoff`; a composition without it lists Sessions but cannot switch and directs the user to the command line. The chooser shows logged titles, workspaces, and presets, not per-turn outcomes or full-text search.
- **Contribution seam, one dock.** A plugin can register compact strips and slash commands and open one bottom-dock component through `ctx.terminalUi`; the terminal still owns layout, input routing, and the single-dock ownership (questions, approvals, `/config`, and the other built-ins use the same slot).
- **Inline is the default renderer.** History lives in the terminal scrollback and the terminal owns wheel scrolling and selection; app-side paging keys, the back-to-bottom indicator, and transcript search apply to `fullscreen` mode only.
- **Fullscreen transcript history pages in.** `windowBlocks` bounds the blocks attached to the scroll view; reaching the top with PgUp, the mouse wheel, or Ctrl+Home reloads archived blocks above the current viewport instead of dropping them.
- **Work details mirrors Desktop without pointer disclosure.** `compact`, `standard`, `detailed`, and `verbose` group and fold Turns like Desktop, including `collapseTiming` and `foldedReplies`; the terminal has no per-group click target, so `Ctrl+O` toggles between the collapsed presentation and expanding every group and Turn while `verbose` shows flat process rows.
- **Two interface languages.** English and Chinese ship in the terminal; other languages fall back to English until a dictionary is added.
- **Windows is unverified by the shipped acceptance lane.** The renderer uses pi-tui's process terminal, but the PTY acceptance runs on POSIX hosts.

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The historical `@deepseek-ai/dsh-tui` package was deleted in August 2026 with the implicit bare-`dsh` entry point. This implementation starts from the current host contract instead: the composed profile supplies the Agent, the shared services own interaction state, and the terminal owns only presentation and input. The reintroduction decision and its verification are recorded in the [terminal front door note](../../../.agents/notes/implemented/architecture/2026-10-23-terminal-tui-front-door.md).

</details>
