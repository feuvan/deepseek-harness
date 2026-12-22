# Use the terminal interface

English | [中文](terminal.zh.md)

`dsh tui` runs the agent in the terminal you are already in. It uses the same model, tools, sessions, permissions, and approval policy as the Web UI, and it keeps working when no browser or server is involved.


By default the transcript grows in the terminal's normal scrollback: the terminal's own wheel, scrollbar, and selection work, and the app requests no mouse capture. Set `screen: fullscreen` in the TUI profile to switch to an alternate-screen interface with an app-owned scroll view and transcript search. `/terminal` shows which renderer is active.
## Start it

Run the command from the directory you want the agent to work in:

```sh
dsh tui
```

The terminal must be interactive: stdin and stdout both have to be a terminal. A piped or redirected launch stops before the screen changes and prints how to run the same task without interaction:

```sh
dsh --profile headless "run the tests"
```

The first launch initializes the `tui` profile under your Harness home, exactly like the other named profiles.

### Model credentials

The terminal uses the composed `dsh-base` credential chain: the launch environment, then `.env` in the directory you started from, then `.env` under the Harness home. A key or sign-in saved from the Web UI is stored in the managed credential store, which the base composition also reads, so an already configured model usually works unchanged. A fresh terminal with no usable credential opens first-run setup: sign in with a DeepSeek account through the browser, paste an API key, or skip and use `/login` later. `/account` shows the signed-in profile, recharge and bonus wallets, usage and top-up links, and offers refresh, re-login, and confirmed sign-out. Prebuilt Homebrew and GitHub installs check for a newer release at startup and use `/update` to show its release notes and upgrade command. The prebuilt wrapper also forwards `dsh-tui plugin ...` to the shared profile plugin CLI, defaulting to the `tui` profile; plugin package operations use the shared primary runtime under `$DSH_HOME/dsh-runtimes/dsh-primary-runtime` (shared by the desktop, web, and tui profiles), and the terminal should be stopped while plugins change. If that runtime is missing, install DeepSeek Harness or make `pnpm` available on `PATH`.

## What you see

The banner names the model and the Session. The transcript above the composer shows your prompts, streamed responses, tool cards, command results, and notices. The composer starts with `dsh>`. The footer shows the working directory, model and reasoning effort, reasoning and tool-card visibility, token totals, context use, the permission preset, and whether the agent is idle or running.

### Keys

| Key | Action |
|---|---|
| Enter | Send a prompt; while a turn runs, queue it for the next turn |
| `!` / `!!` | On an empty composer, activate Bash mode (`!` shares output with the agent; a second `!` runs local-only; `Backspace` steps back) |
| Ctrl+Enter | Steer while a turn runs (queues when busy Enter is set to steer); with an empty composer, steer every queued message |
| Alt+Enter or Ctrl+J | Insert a newline |
| Ctrl+C | Close the open panel, cancel a running turn, or exit when idle |
| Ctrl+O | Cycle tool-card visibility (collapsed → expanded → hidden) |
| Ctrl+R | Cycle reasoning visibility (compact → standard → detailed → verbose) |
| Ctrl+L | Repaint the screen |
| Esc | Dismiss or cancel `/btw`, or cancel Bash mode / kill a running `!` command; otherwise interrupt a running turn when the composer is empty, clear a non-empty composer with a double press, open `/rewind` when idle with an empty composer on a double press, or return to the bottom when scrolled in `fullscreen` mode |
| Ctrl+V | Attach copied image files or an image from the clipboard; other copied or dropped files and folders become `@path` references |
| Shift+Tab | Cycle the permission mode for this session |
| Ctrl+T | Advance the current model's reasoning effort |
| PgUp / PgDn | Scroll the terminal scrollback in `inline` mode; page app-owned history in `fullscreen` mode |
| Mouse wheel / drag | Native terminal scrolling and selection in `inline` mode; app-owned scrolling in `fullscreen` mode |
| Ctrl+Home / Ctrl+End | `fullscreen` mode: load the full app history / jump to the newest output |
| Ctrl+Shift+F | `fullscreen` mode: search the rendered transcript |

Completion appears as you type, but only where it is meaningful: prose and bare paths never open it (a space does not list the workspace). Typing `/` lists commands with their descriptions; typing `@` completes files and directories from the workspace, including paths with spaces through the quoted `@"..."` form. `Tab` accepts the highlighted entry.

### Bash mode

Press `!` on an empty `dsh>` prompt to switch to `!>`: the command runs directly in the Session's working directory with full host access, streams into a `$ <command>` transcript card, and queues its output into the agent's context for the next turn without immediately waking the model. Press `!` a second time on an empty `!>` prompt to switch to `!!>` (`local`), which runs and renders identically without adding anything to the agent's context. Press `Backspace` on an empty prompt to step back (`!!>` → `!>` → `dsh>`), or `Esc` to cancel Bash mode (or terminate a running `!` / `!!` command) and return to `dsh>`.

### Steering and the queue

Busy-Enter matches Desktop's default: plain Enter queues the prompt for the next turn instead of interrupting the current one, and `/queue <text>` does the same explicitly. `Ctrl+Enter` applies the opposite delivery: it steers the prompt into the running turn, and with an empty composer it steers every queued message. The `busyEnter` field of the `terminal-ui` row flips the two plain-Enter behaviours (`queue` or `steer`); `/config` shows the resolved value.

`/queue` without text opens the queue below the composer. ↑/↓ moves, Enter steers the selected message, `e` moves its text back into the composer for editing, `x` removes it, and Esc closes. `/steer <text>` steers one prompt into the running turn, or queues it as the next turn when the Agent is idle. The strip above the composer keeps showing how many messages are steering and queued.

### Mentions, images, and highlighting

An accepted `@` mention is ordinary prompt text: the model reads the referenced file with its tools. When the mention names an image (`.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`), the terminal also attaches that image to the message, provided the selected model accepts image input; otherwise it shows a notice and sends the text. Read and admission failures are notices, not lost prompts.

Fenced code in responses and plan reviews is syntax-highlighted in the terminal's colors. Very long plan documents are capped in the review panel so the options stay reachable.

A question tagged as a plan review renders its own panel: the plan document is framed, the approving option carries a check mark, declining options carry cross marks, and there is no free-text answer row.

### Reasoning effort

`Ctrl+T` cycles the effort levels the current model advertises and reports the new level in the transcript. The same choice can be made inside `/model` while selecting among models; both record the selection in the Session log. `Shift+Tab` cycles the composed permission presets for the current session only and reports the selected mode.

### Commands

Terminal-only controls: `/help`, `/status`, `/model`, `/preset`, `/sessions`, `/resume`, `/rewind`, `/effort`, `/permission`, `/queue`, `/btw`, `/config`, `/plugin`, `/terminal`, `/clear`, `/reasoning`, `/cards`, `/redraw`, `/exit`, `/quit`. `/terminal` reports the renderer, terminal environment, focus, OSC 7501 program-status support and active records, transcript size, and received wheel events. `/rewind [last|#<turn>]` (or pressing `Esc` twice on an empty idle composer) rewinds conversation history to before a chosen user turn without modifying workspace files and restores the retracted prompt into the composer so you can edit and resend it. `/btw <question>` asks an ephemeral side question in a card above the composer without interrupting a running turn or adding anything to the Session history; the model can use read-only inspection tools (`read`, `grep`, `glob`, `web_search`, `web_fetch`) without modifying the workspace or prompting for approvals, bare `/btw` reopens the latest answer in the current session, `Tab` expands or collapses long answers (`↑/↓` and `PgUp/PgDn` scroll when expanded), `←/→` cycles session `/btw` answers when the composer is empty, and `Esc` (or `Enter` on an empty composer) cancels or dismisses the card while leaving the composer editable.

Registered agent commands also work from the composer, including `/compact`, `/goal`, `/plan`, `/permission`, and skill invocations. Their recorded outcome appears in the transcript like any other command.

`/model` opens the model list. Type to filter; `Ctrl+T` cycles the highlighted model's reasoning effort; Enter selects it for this session only. The switch is recorded in the Session log for later readers. Use `Ctrl+T` in the composer to change effort without opening the list; `Shift+Tab` changes the permission mode.

`/effort` opens a bottom-dock chooser over the current model's levels, and `/effort high` (or any advertised level) applies one directly. `/permission` without an argument opens the same kind of list, showing every available permission preset with its description and marking the current one; `/permission <preset>` switches directly. Both switch the current session through the registered command and save configured presets (such as `read-only`, `workspace-write`, or `danger-full-access`) to the profile as the default for new sessions, as `/config` → Permissions also does; resumed sessions keep their own recorded permission, and session-only presets such as `auto` are not saved as defaults. The footer always shows the effective level right after the model name, including the adapter default you never chose explicitly.

### Command arguments

Every panel opens in the dock below the composer: `/help`, `/status`, `/model`, `/config`, `/plugin`, questions, approvals, and the choosers. Long pages such as `/help` scroll with ↑/↓ or PgUp/PgDn, and Esc closes the panel. While a panel owns the dock, keys go to it: they neither scroll the transcript nor edit the composer behind it.

Command arguments complete: type `/effort ` and press Tab to pick from the model's levels, or type `/permission ` and press Tab to pick from the composed permission presets, each with its description. The footer reflects a permission switch after the command completes.

### Pending input and interruption

While a turn runs, Enter steers it at the next step boundary. A dim strip above the composer shows how many steering and queued messages the Agent has accepted but not consumed yet. `/queue <text>` queues a message for the next turn instead of steering; it expands `@` mentions like a normal prompt. With the composer empty, Esc cancels the running turn; with draft content, two consecutive Esc presses within 500 ms clear the composer without interrupting the turn, and while a panel is open Esc closes the panel.

### Clipboard images and files

Ctrl+V reads copied files reported by the system clipboard first: image files attach to the next prompt when the selected model accepts image input, while other files and folders are inserted as `@path` references; an image that cannot be attached also falls back to its `@path` reference. Without copied files, Ctrl+V falls back to attaching an image from the clipboard. Pasting or dropping file paths with the terminal's native paste also attaches image files instead of inserting their paths and turns other existing files or folders into `@path` references; a path-like paste that resolves to no file stays ordinary text. Clipboard images and `@` image mentions can be combined in one prompt; a staged clipboard image is cleared with the draft by a double Esc, and the attachment is cleared after the prompt is sent. Inline image rendering is still not implemented, so attached images appear as labeled placeholders in the transcript.

### Reasoning visibility

Reasoning blocks render at one of four visibility levels, matching the Desktop work-details modes: `compact` (a one-line preview), `standard` (a short preview), `detailed` (a longer preview), and `verbose` (the complete block). Ctrl+R cycles the levels, `/reasoning <level>` sets one directly (the localized names work too), and every switch redraws the rendered transcript in place without appending a notice while updating the active level in the footer, `/status`, and `/config`.

### Tool cards

Tool-card bodies render in one of three visibility modes, independent of reasoning visibility: `collapsed` (a preview bounded by `previewLines`), `expanded` (the complete body), and `hidden` (no tool cards). Ctrl+O or `/cards` cycles the modes, `/cards <mode>` sets one directly (the localized names work too), and Tab completes the mode argument. Every switch redraws the rendered transcript in place without appending a notice, and the active mode appears in the footer, `/status`, and the Terminal display tab of `/config`.

### Configuration

`/plugin` opens a plugin dock with **Session** components and **Global** profile bundles; Tab switches views, Enter toggles the selected entry, `r` reloads, and `/plugin add|remove|enable|disable` manage the profile from the command line.

`/config` opens a structured configuration dock below the composer with a title/subtitle, a readiness line (`Ready`, `Degraded`, or `Read only`), one tab per category, and label/value/description rows; Tab or Left/Right switches tabs, Up/Down and PgUp/PgDn move, Enter opens or toggles (read-only rows explain why), `/` starts a filter (Esc clears it), and Esc closes. The footer lists only actions available for the selected row. The selected row is highlighted across the full width; closing the dock redraws the terminal so the composer returns to the bottom. It shows the settings grouped by scope. Model and reasoning effort open the same selector and chooser as `/model` and `/effort`. The permission section switches the current session's preset. Terminal display values are editable: styling and animation toggle, language, busy-Enter, and OSC 7501 program status (`auto`, `always`, `off`) cycle, and card lines, transcript window, and title use an inline prompt. Writes persist to the profile's volatile `terminal-ui` fields and apply to the running terminal; `screen` remains read-only because changing the renderer mode remounts the terminal surface.

### Interface language

The terminal ships English and Chinese copy. Set `locale` on the `terminal-ui` row to `en` or `zh`, or leave it `auto` to follow `DSH_LOCALE`, `LC_ALL`, `LC_MESSAGES`, then `LANG`. Every panel, notice, help line, and status label follows the selected language; other languages fall back to English.

## Agent presets

The terminal composes the same five built-in agent presets as Desktop and Web: `standard` (the default), `chat`, `ptc`, `minimal`, and `cordis`. A fresh launch runs under `standard`; add `--preset <id>` to start under another one:

```sh
dsh tui --preset ptc
```

`/preset` lists the five with one-line descriptions and marks the current one. Choosing a preset before the first turn recomposes that Session and records `agent-preset/selected`; after the first turn the composition is fixed and `/preset` reports that it is locked. `/status` shows the current preset. Sessions created in Desktop or Web under any of these presets resume here, and Sessions created here resume there.

## Agent Teams

Agent Teams ships with the terminal composition and is off by default. Turn on **Use Agent Teams** in the root Session's `/config` → Model & effort section to enable collaboration for that Session tree; the saved selection survives restart. Turning it off keeps the tasks and teammates but hides the Team tools and collaboration guidance from later steps; after the Session has run, turning it off asks for confirmation first.

While Team mode is on, a dim strip above the composer reports teammates, running members, and shared-task counts once the Session has teammates or shared tasks; a Team projection failure shows the strip in warning tone even with Team mode off. `/team` opens the same read-only Agent Teams view as the native panel: a Members section over the root Session's subagent tree with each member's running state and description, and a Shared tasks section with task status, readiness, owner, blockers, write scopes, and warnings. Tab or ←/→ switches sections, ↑/↓ and PgUp/PgDn move, Esc closes. Press Enter on a member to open its read-only transcript, or on a task to expand its full description and metadata; Esc returns. The panel has no mutation controls; tasks and messages are created and updated through the Team tools and the conversation. Rows refresh while the panel stays open.

On Members, Enter opens the selected teammate's read-only transcript (↑/↓ scroll, Esc returns). On Tasks, Enter opens a read-only task detail with the full description, status, owner, blockers, scopes, and warnings; ↑/↓ scrolls and Esc returns. The panel does not spawn, message, claim, complete, or edit anything.

The teammate transcript is a viewer, not a driven conversation. With Team mode off, the strip stays hidden except for a Team projection failure, and `/team` reports that Team mode is off for the Session and explains how to turn it on in `/config` → Model & effort; a composition without the Team service reports that Agent Teams is not available.

## Continue a session

Resume an exact Session identity with `--resume`:

```sh
dsh tui --resume session-<id>
```

The terminal replays the stored transcript before accepting input. It refuses an unknown identity, a subagent Session, a Session recorded in a different working directory, a Session recorded without an agent preset (an earlier preset-less terminal launch), and a `--preset` that conflicts with the recorded one.

## Exit

`/exit`, `/quit`, or Ctrl+C while idle closes the terminal, restores your prompt, and prints the command to resume the session (`dsh tui --resume <session-id>`, or `dsh-tui --resume <session-id>` for prebuilt installs). A running turn is cancelled, queued input is discarded, and the Session is flushed before the process exits.

## Related documentation

- [Terminal front door subsystem](../../subsystems/tui.md) — the implementation contract.
- [Configure models](./providers.md) — providers and custom endpoints, shared with the Web UI.
- [Use the Web UI](./index.md) — the browser surface.
