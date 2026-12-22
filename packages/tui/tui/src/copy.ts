/**
 * Fixed interface copy for the terminal front door, in one place so every
 * component reads the active language without touching presentation code. The
 * process hosts one terminal, so the active locale is process-wide and is set
 * once at plugin activation.
 *
 * @module @deepseek-ai/dsh-tui/copy
 */

import type { Locale } from './locale.ts'

/** Interface copy in the source language, with literal types widened by {@link Copy}. */
const en = {
  /** Shared scrolling indicator text. */
  moreRows: (count: number): string => `${String(count)} more ${count === 1 ? 'row' : 'rows'}`,
  /** Startup banner and prompt labels. */
  banner: {
    /** Product name shown above the transcript. */
    title: 'DEEPSEEK HARNESS',
  },
  /** Composer copy. */
  composer: {
    /** Placeholder shown while the editor is empty and the agent is idle. */
    idle: 'Type a message. Enter sends; Ctrl+C cancels or exits; Esc Esc rewinds.',
    /** Placeholder shown while a turn runs. */
    running: 'Enter queues for the next turn; Ctrl+C cancels the turn.',
    /** Placeholder shown while `!` Bash mode is active (shared with Agent context). */
    bashContext: 'Bash mode (shared with agent): Enter runs · ! local-only · Esc cancels',
    /** Placeholder shown while `!!` Bash mode is active (terminal-local only). */
    bashLocal: 'Local bash mode (excluded from context): Enter runs · Backspace steps back · Esc cancels',
    /** Placeholder shown while Plan mode is active and the agent is idle. */
    planIdle: 'Plan mode: describe task · Shift+Tab or /plan leaves · Esc Esc rewinds',
    /** Placeholder shown while Plan mode is active and a turn runs. */
    planRunning: 'Plan mode running: Enter queues for the next turn · Ctrl+C cancels',
    /** Placeholder shown while a bottom-dock modal owns keyboard focus. */
    modalActive: 'Complete or press Esc in the panel below.',
    /** Label of the scroll-to-end indicator. */
    scrollToEnd: '↓ Back to bottom · esc',
  },
  /** Plan-mode footer badges, card header, and transition notices. */
  plan: {
    /** Footer badge while Plan mode is active. */
    footerActive: 'plan',
    /** Footer badge while Plan mode is queued for the next step. */
    footerEntering: 'plan (next step)',
    /** Footer badge while leaving Plan mode is queued for the next step. */
    footerLeaving: 'leaving plan',
    /** Transcript card prefix for a submitted plan. */
    cardHeader: 'Plan',
    /** Notice when Shift+Tab enters Plan mode. */
    switchedOn: (queued: boolean): string =>
      queued ? 'Entering plan mode (applies from the next step).' : 'Plan mode on.',
    /** Notice when Shift+Tab leaves Plan mode without a permission preset catalog. */
    switchedOff: (queued: boolean): string =>
      queued ? 'Leaving plan mode (applies from the next step).' : 'Plan mode off.',
    /** Notice when Shift+Tab steps out of Plan mode onto the first permission preset. */
    switchedToPermission: (label: string, queued: boolean): string =>
      queued
        ? `Leaving plan mode (next step) · Permission mode: ${label}`
        : `Plan mode off · Permission mode: ${label}`,
  },
  /** Interactive `!` / `!!` user Bash execution copy. */
  bash: {
    /** Header suffix marking a `!!` command excluded from Agent context. */
    localBadge: 'local',
    /** Status line when the user cancels a running shell command. */
    cancelled: '[cancelled]',
    /** Status line pointing to the full spilled output file. */
    fullOutput: (path: string): string => `[full output: ${path}]`,
    /** Notice when another user shell command is already running. */
    busy: 'A shell command is already running; press Esc to cancel it first.',
    /** Notice when the composition mounts no host shell service. */
    unavailable: 'This composition has no shell executor.',
  },
  /** Ephemeral `/btw` side-question card and notices. */
  btw: {
    /** Card badge prefix. */
    title: '/btw',
    /** Placeholder while waiting for the first streamed token or tool call. */
    thinking: 'Thinking…',
    /** Marker appended when the user cancels an in-flight side question. */
    cancelled: '[cancelled]',
    /** Notice when bare `/btw` is run before any side question exists in this session. */
    usage: 'Usage: /btw <question>',
    /** Notice when a new `/btw <question>` is submitted while one is still running. */
    busy: 'A /btw question is already running; press Esc to cancel it first.',
    /** Notice when no model route is selected yet. */
    noRoute: 'Select or connect a model first with /model or /login.',
    /** Summary line for completed read-only tool calls. */
    calledTools: (count: number, names: string): string =>
      count === 1 ? `Called 1 tool (${names})` : `Called ${String(count)} tools (${names})`,
    /** Indicator when live tool rows exceed the running preview window. */
    earlierTools: (count: number): string => `… ${String(count)} earlier tool call(s)`,
    /** Truncation line on a collapsed `/btw` card. */
    moreLines: (count: number): string => `… ${String(count)} more line(s) (Tab to expand)`,
    /** Footer key token to cancel a running question. */
    hintCancel: 'Esc cancel',
    /** Footer key token to dismiss a settled card. */
    hintDismiss: 'Esc dismiss',
    /** Footer key token to expand a collapsed card. */
    hintExpand: 'Tab expand',
    /** Footer key token to collapse an expanded card. */
    hintCollapse: 'Tab collapse',
    /** Footer key token to scroll an expanded overflowing card. */
    hintScroll: '↑/↓ scroll',
    /** Footer key token to cycle session `/btw` history. */
    hintHistory: '←/→ history',
  },
  /** Status labels. */
  status: {
    /** No driver activity. */
    idle: 'idle',
    /** A turn is running. */
    running: 'running',
    /** Cancellation is settling. */
    cancelling: 'cancelling',
  },
  /** Transcript notices. */
  notice: {
    /** Prefix for a user-authored message. */
    user: '›',
    /** Prefix for a host command invocation. */
    command: '❯',
    /** Marker shown when a compacted range was summarized. */
    compacted: 'Context compacted',
    /** Marker shown when a compaction failed. */
    compactionFailed: 'Context compaction failed',
    /** Marker shown when an attempt was abandoned without a settlement. */
    interrupted: 'Attempt interrupted',
    /** Notice shown when the user interrupts a running turn. */
    interrupting: 'Interrupting the running turn…',
    /** Notice naming a missing event range in the durable log. */
    gap: (from: number, to: number): string => `Transcript gap: events ${String(from)}..${String(to)} are missing.`,
    /** Label for a hidden reasoning preview. */
    hiddenLines: (count: number): string => `… ${count} more ${count === 1 ? 'line' : 'lines'}`,
    /** Label for a collapsed card body that Ctrl+O expands. */
    hiddenCardLines: (count: number): string =>
      `… ${count} more ${count === 1 ? 'line' : 'lines'} (Ctrl+O to expand)`,
  },
  /** Tool card labels. */
  card: {
    /** Header prefix for every tool card. */
    tool: 'Tool',
    /** Header suffix for a settled successful card. */
    success: 'ok',
    /** Header suffix for a failed card. */
    failed: 'failed',
    /** Header suffix for a pending card. */
    pending: 'running',
    /** Label before a shell command. */
    command: '$',
    /** Diff summary label. */
    diff: '+{added} -{removed}',
  },
  /** Interaction panels. */
  prompt: {
    /** Question panel heading. */
    question: 'Question',
    /** Approval panel heading. */
    approval: 'Approval required',
    /** Allow action label. */
    allow: 'Allow once',
    /** Reject action label. */
    reject: 'Reject',
    /** Hint line for an option list. */
    selectHint: '↑/↓ move · Enter select · Esc cancel',
    /** Hint line for a multi-select list. */
    multiHint: '↑/↓ move · Space toggle · Enter confirm · Esc cancel',
    /** Hint line for a plan-review option list. */
    planReviewHint: '↑/↓ move · Enter select · Esc cancel',
    /** Marker before the option that approves a reviewed plan. */
    approveMark: '✓',
    /** Marker before an option that declines a reviewed plan. */
    declineMark: '✗',
    /** Marker before the inline plan-revision option. */
    reviseMark: '✎',
    /** Marker before the discuss-in-chat plan-review option. */
    discussMark: '↩',
    /** Appended when a plan document is longer than the panel shows. */
    planTruncated: '… plan truncated; scroll the transcript for the full document',
    /** Action label approving a plan and switching the current Session to `auto`. */
    planApproveAuto: 'Approve & switch to auto',
    /** Supporting description for {@link planApproveAuto}. */
    planApproveAutoDescription: 'Leave plan mode, switch this session to auto, and execute the plan.',
    /** Localized display label for the standard plan-approval option. */
    planApprove: 'Approve',
    /** Supporting description for {@link planApprove}. */
    planApproveDescription: 'Leave plan mode and execute the plan under the current permission mode.',
    /** Action label opening the inline revision-feedback prompt in plan review. */
    planRevise: 'Revise with feedback…',
    /** Supporting description for {@link planRevise}. */
    planReviseDescription: 'Stay in plan mode and send your revision notes to the model in this turn.',
    /** Action label ending the review turn to continue in the composer while keeping plan mode active. */
    planDiscuss: 'Discuss in chat',
    /** Supporting description for {@link planDiscuss}. */
    planDiscussDescription: 'End this turn and stay in plan mode to inspect files or reply in the composer.',
    /** Hint line while typing inline plan-revision feedback. */
    planReviseHint: 'Type revision feedback · Enter send to model · Esc back',
    /** Validation message when inline plan-revision feedback is submitted blank. */
    planReviseRequired: 'Enter revision feedback, or press Esc to go back.',
    /** Error shown inside plan review when `$VISUAL` / `$EDITOR` fails. */
    planEditorFailed: (message: string): string => `Could not open editor: ${message}`,
    /** Compact hint tokens assembled according to active plan-review capabilities. */
    planHintSelect: '1-9/↑/↓/Enter select',
    planHintScroll: 'PgUp/PgDn scroll',
    planHintRevise: 'r revise',
    planHintEditor: 'e editor',
    planHintDiscuss: 'Esc discuss',
    /** Hint line for the custom answer. */
    customHint: 'Type an answer · Enter confirm · Esc back',
    /** Label for the custom answer action. */
    custom: 'Other answer…',
    /** Heading for a plan-review question. */
    planReview: 'Plan review',
    /** Heading for the permission-preset chooser. */
    permissionTitle: 'Permission preset',
    /** Heading for the agent-preset chooser. */
    presetTitle: 'Agent preset',
    /** Description marking the current agent preset. */
    presetCurrent: 'current',
    /** Description marking the current permission preset. */
    permissionCurrent: 'current',
    /** Notice after cycling the permission preset. */
    permissionSwitched: (label: string): string => `Permission mode: ${label}`,
    /** Notice when no permission preset catalog is composed. */
    permissionUnavailable: 'Permission presets are not composed.',
    /** Built-in explanations for the shipped permission presets, used when the catalog omits one. */
    permissionDescriptions: {
      'read-only': 'Read files only; no writes or state-changing commands.',
      'workspace-write': 'Write inside the workspace and run commands under the sandbox.',
      'danger-full-access': 'No sandbox; commands run with full host access.',
      'custom': 'The current knobs match no configured preset.',
      'auto': 'Experimental auto-review: risky calls are reviewed before running.',
    } as Readonly<Record<string, string>>,
    /** Batch progress formatter. */
    progress: (index: number, total: number): string => `${index}/${total}`,
  },
  /** Agent-preset labels and chooser copy. */
  preset: {
    /** Display names for the shipped presets; the id is the fallback. */
    names: {
      standard: 'Standard',
      chat: 'Chat',
      ptc: 'PTC',
      minimal: 'Minimal',
      cordis: 'Cordis',
    } as Readonly<Record<string, string>>,
    /** One-line descriptions for the shipped presets. */
    descriptions: {
      standard: 'Full coding tools, plan mode, goals, subagents, and skills.',
      chat: 'Web search and link reading without file or command tools.',
      ptc: 'Standard tools plus the PTC runtime and workflow tooling.',
      minimal: 'A compact prompt with files, a persistent shell, and compaction.',
      cordis: 'Standard tools plus the Cordis self-modification tools and skills.',
    } as Readonly<Record<string, string>>,
    /** Notice naming the selected preset. */
    selected: (name: string): string => `Agent preset: ${name}`,
    /** Notice that the session already started and cannot switch. */
    locked: 'This session has already started; its agent preset is fixed.',
    /** Notice that no preset service is composed. */
    unavailable: 'Agent presets are not composed in this terminal.',
    /** Notice that the preset could not be changed. */
    failed: (message: string): string => `Agent preset unchanged: ${message}`,
  },
  /** Stored-Session browser and resume notices. */
  sessions: {
    /** Chooser heading. */
    title: 'Sessions',
    /** Row description for one resumable Session. */
    description: (id: string, cwd: string, preset: string | undefined): string =>
      `${id} · ${cwd}${preset === undefined ? '' : ` · ${preset}`}`,
    /** Notice refusing a switch while a turn runs. */
    busy: 'Wait for the running turn to finish before resuming another Session.',
    /** Notice refusing a switch to the presented Session. */
    same: 'That Session is already open in this terminal.',
    /** Notice for an id absent from the Session corpus. */
    notFound: (id: string): string => `Session "${id}" was not found.`,
    /** Notice when the launcher cannot replace its process. */
    unavailable: 'This terminal cannot replace its own process; the Session remains resumable from the command line.',
    /** Notice when the recorded working directory is not a reachable directory. */
    cwdUnavailable: (cwd: string): string => `The Session working directory "${cwd}" is not reachable.`,
    /** Notice when flushing the current Session fails before a switch. */
    flushFailed: (message: string): string => `Could not save the current Session before resuming: ${message}`,
    /** Notice when the stored-Session listing fails. */
    listFailed: (message: string): string => `Could not list Sessions: ${message}`,
    /** Notice when re-reading the Session to resume fails. */
    failed: (message: string): string => `Could not resume the Session: ${message}`,
    /** Notice when no other Session can be resumed. */
    empty: 'No other resumable Sessions.',
    /** Row descriptions for Sessions the terminal cannot adopt. */
    disabled: {
      live: 'cannot resume: open in this process',
      migration: 'cannot resume: requires a Session format migration',
      subagent: 'cannot resume: subagent or forked Session',
      missingCwd: 'cannot resume: no recorded working directory',
      missingPreset: 'cannot resume: no recorded agent preset',
    },
  },
  /** Conversation `/rewind` chooser and notices. */
  rewind: {
    /** Chooser heading. */
    title: 'Rewind conversation (select turn to retract)',
    /** Placeholder when a turn carried only non-text attachments. */
    nonTextPrompt: '[attachment]',
    /** Tool-call count summary in a chooser row description. */
    tools: (count: number): string => count === 1 ? '1 tool' : `${String(count)} tools`,
    /** Outcome badge for a user-aborted turn without assistant text. */
    aborted: 'aborted',
    /** Outcome badge for a failed turn without assistant text. */
    failed: 'failed',
    /** Outcome badge for a crash-interrupted turn without assistant text. */
    interrupted: 'interrupted',
    /** Notice refusing a rewind while a turn or shell command runs. */
    busy: 'Wait for the running turn to finish before rewinding.',
    /** Notice when no human user turns exist yet. */
    empty: 'No user turns to rewind in this Session.',
    /** Notice when the composition provides no rewind service. */
    unavailable: 'Conversation rewind is not available in this composition.',
    /** Usage notice for an invalid `/rewind` argument. */
    usage: 'Usage: /rewind [last|#<turn>]',
    /** Notice when a requested turn number does not match any user turn. */
    notFound: (turn: number): string => `Turn #${String(turn)} has no user prompt to rewind.`,
    /** Confirmation notice after switching to the rewound Session. */
    rewound: (turn: number): string => `Rewound to before turn #${String(turn)}; prompt restored to composer.`,
    /** Notice when reading or creating the rewound Session fails. */
    failedNotice: (message: string): string => `Could not rewind the Session: ${message}`,
  },
  /** Fresh conversation `/new` notices. */
  newSession: {
    /** Notice refusing `/new` while a turn, shell command, or `/btw` query runs. */
    busy: 'Wait for the running turn to finish before starting a new Session.',
    /** Notice when the composition provides no new-session service. */
    unavailable: 'Starting a new Session in place is not available in this composition.',
    /** Confirmation notice when the previous Session was still blank. */
    started: 'Started a new Session.',
    /** Confirmation notice naming the saved previous Session and how to reopen it. */
    startedSaved: (previousId: string): string =>
      `Started a new Session (previous Session saved: /resume ${previousId}).`,
    /** Notice when flushing or creating the new Session fails. */
    failedNotice: (message: string): string => `Could not start a new Session: ${message}`,
  },
  /** Tool-card visibility labels. */
  cards: {
    /** Localized mode names, keyed by mode id. */
    levels: {
      collapsed: 'collapsed',
      expanded: 'expanded',
      hidden: 'hidden',
    },
    /** Footer segment naming the current mode. */
    label: (mode: string): string => `cards ${mode}`,
    /** Usage hint for an unknown mode argument. */
    available: (values: string): string => `Available card modes: ${values}`,
  },
  /** Work-details presentation preference labels. */
  workDetails: {
    /** Heading for the chooser, status row, and configuration row. */
    title: 'Work details',
    /** One-sentence configuration row meaning. */
    description: 'Choose how much detail to show for tool calls',
    /** Localized mode names, keyed by mode id. */
    levels: {
      compact: 'Compact',
      standard: 'Standard',
      detailed: 'Detailed',
      verbose: 'Verbose',
    },
    /** Footer segment naming the current mode. */
    label: (level: string): string => `work details ${level}`,
    /** Usage hint for an unknown mode argument. */
    available: (values: string): string => `Available work details modes: ${values}`,
    /** Collapse-timing preference labels. */
    collapse: {
      /** Configuration row label. */
      title: 'When to collapse work details',
      /** One-sentence configuration row meaning. */
      description: 'Choose when to automatically collapse work details',
      /** Localized timing names, keyed by timing id. */
      levels: {
        completion: 'On completion',
        'next-input': 'On next message',
      },
    },
    /** Folded-reply preference labels. */
    foldedReplies: {
      /** Configuration row label. */
      title: 'Replies after collapse',
      /** One-sentence configuration row meaning. */
      description: 'Choose which assistant replies stay visible when work details collapse',
      /** Localized reply names, keyed by choice id. */
      levels: {
        all: 'All replies',
        final: 'Final answer only',
      },
    },
  },
  /** Transcript process-group and completed-turn labels. */
  transcript: {
    /** Running label before any counted work category exists. */
    thinking: 'Analyzing the request',
    /** Running label after work categories were counted. */
    thinkingNext: (title: string): string => `${title}, thinking about the next step`,
    /** Join two closed category labels. */
    joinTwo: (first?: string, second?: string): string => `${first ?? ''} and ${second ?? ''}`,
    /** Continuation form of a category label after the first category. */
    continuation: (label?: string): string => {
      const text = label ?? ''
      return text.charAt(0).toLowerCase() + text.slice(1)
    },
    /** Separator between three or more closed category labels. */
    comma: ', ',
    /** Suffix when more than three categories were counted. */
    more: (title: string): string => `${title}, etc.`,
    /** Separator between a running group title and its live detail. */
    separator: ' · ',
    /** Completed-turn label when no elapsed duration is available. */
    worked: 'Completed',
    /** Prefix for a completed turn with an elapsed duration. */
    took: 'Completed in ',
    /** Completed-turn label for a failed turn. */
    failed: 'Failed',
    /** Completed-turn label for a stopped turn. */
    stopped: 'Stopped',
    /** Format one elapsed duration from its hour, minute, and second parts. */
    duration: (hours: number, minutes: number, seconds: number): string => {
      const parts: string[] = []
      if (hours > 0) parts.push(`${String(hours)}h`)
      if (hours > 0 || minutes > 0) parts.push(`${String(minutes)}m`)
      parts.push(`${String(seconds)}s`)
      return parts.join(' ')
    },
    /** Running group labels by activity category. */
    running: {
      read: 'Reading files',
      readImage: 'Reading images',
      search: 'Searching code',
      write: 'Writing files',
      edit: 'Editing files',
      commands: 'Running commands',
      code: 'Running code',
      webSearch: 'Searching the web',
      webFetch: 'Visiting web pages',
      subagents: 'Coordinating subagents',
      plan: 'Updating the plan',
      questions: 'Waiting for your action',
      tools: 'Calling tools',
      context: 'Analyzing the request',
    },
    /** Closed group labels by activity category. */
    done: {
      thinking: 'Analysis completed',
      read: 'Read files',
      readImage: 'Read images',
      search: 'Searched code',
      write: 'Wrote files',
      edit: 'Edited files',
      commands: 'Ran commands',
      code: 'Ran code',
      webSearch: 'Searched the web',
      webFetch: 'Visited web pages',
      subagents: 'Coordinated subagents',
      plan: 'Updated the plan',
      questions: 'Asked questions',
      tools: 'Called tools',
      context: 'Injected context',
    },
  },
  /** Bottom-dock completion labels. */
  completion: {
    /** Heading of the suggestion window. */
    title: 'Completions',
    /** Hint line. */
    hint: '↑/↓ move · Tab insert · Enter run a command or insert · Esc close',
  },
  /** Completion descriptions. */
  autocomplete: {
    /** A directory candidate keeps completion open. */
    directory: 'directory',
    /** A file candidate finishes the mention. */
    file: 'file',
  },
  /** `@` mention and image-attachment notices. */
  mention: {
    /** Model route does not advertise image input. */
    unsupportedModel: (model: string): string => `Model "${model}" does not support image input; the image mention was not attached.`,
    /** The composition mounts no attachment store. */
    noAttachments: 'This composition has no attachment store; the image mention was not attached.',
    /** The composition mounts no filesystem reader. */
    noFilesystem: 'This composition has no filesystem service; the image mention was not attached.',
    /** The mentioned path does not name a readable file. */
    notFound: (path: string): string => `Image mention "${path}" is not a readable file.`,
    /** The image exceeds the configured per-image byte limit. */
    tooLarge: (path: string, limit: number): string => `Image mention "${path}" exceeds the ${String(limit)}-byte image limit.`,
    /** The per-message image count limit was reached. */
    tooMany: (limit: number): string => `Only ${String(limit)} images can be attached to one message.`,
    /** Reading or admitting one image failed. */
    failed: (path: string, message: string): string => `Image mention "${path}" could not be attached: ${message}`,
  },
  /** Pending-input strip shown while a turn runs. */
  /** Queued-message dock and delivery notices. */
  queue: {
    /** Panel heading. */
    title: 'Queued messages',
    /** Panel hint. */
    hint: '↑/↓ move · Enter steer · e edit · x remove · Esc close',
    /** Notice after queueing a prompt while a turn runs. */
    queued: 'Queued for the next turn',
    /** Notice after steering a queued message. */
    steered: 'Steered into the running turn',
    /** Notice after steering every queued message. */
    steeredAll: (count: number): string => `Steered ${String(count)} queued message(s)`,
    /** Notice after removing one queued message. */
    removed: 'Removed the queued message',
    /** Notice when a queued row contains non-text content. */
    editUnsupported: 'This queued message contains non-text content and cannot be edited here.',
    /** Notice after moving a queued message back into the composer. */
    editMoved: 'Queued message moved into the composer; press Enter to send it.',
    /** Placeholder for a queued row whose content is not text. */
    nonText: 'non-text content',
    /** Notice when there is nothing to list. */
    empty: 'No queued messages.',
    /** Notice when steering has no running turn to target. */
    steerUnavailable: 'Steering is available only while the agent is running.',
  },
  pending: {
    /** Steer messages waiting for the next step boundary. */
    steering: (count: number): string => `steering next step (${count})`,
    /** Follow-up messages queued for the next turn. */
    queued: (count: number): string => `queued for next turn (${count})`,
    /** Hint naming the interrupt key. */
    hint: 'Esc interrupts and sends now',
    /** Hint for opening the queue editor. */
    queueHint: '/queue edits · Ctrl+Enter steers',
  },
  /** Clipboard and pasted-file notices. */
  clipboard: {
    /** The clipboard held no supported image or file. */
    unsupported: 'The clipboard holds no supported image or file.',
    /** Clipboard access is unavailable in this environment. */
    unavailable: 'Clipboard access is unavailable; use @ to reference files instead.',
    /** One image was admitted for the next prompt. */
    attached: (name: string): string => `Attached "${name}".`,
    /** Reading the host clipboard failed. */
    readFailed: (message: string): string => `Clipboard could not be read: ${message}`,
    /** Adjudicating or storing a clipboard image failed. */
    failed: (message: string): string => `Clipboard image could not be attached: ${message}`,
    /** A clipboard file path no longer exists. */
    missingFile: (path: string): string => `File not found: ${path}`,
    /** Resolving, stating, or reading a pasted file failed. */
    fileError: (path: string, message: string): string => `Could not read "${path}": ${message}`,
    /** A path cannot be represented by the composer's mention grammar. */
    unsupportedPath: (path: string): string => `Cannot reference "${path}" in a prompt.`,
    /** No filesystem service is composed. */
    noFilesystem: 'No filesystem service is composed; pasted files were not added.',
  },
  /** Composer command descriptions and panel copy. */
  commands: {
    /** Local command descriptions, keyed by command name without the slash. */
    help: 'Show keys and commands',
    status: 'Show Session, model, and usage facts',
    model: 'Select the model for this session',
    effort: 'Show or set the reasoning effort',
    permission: 'Show or switch the permission preset',
    clear: 'Clear the rendered transcript',
    reasoning: 'Cycle or set the work details mode',
    cards: 'Cycle or set the tool-card visibility',
    redraw: 'Repaint the screen',
    exit: 'Close the terminal',
    quit: 'Close the terminal',
    btw: 'Ask a side question without touching conversation history, or reopen answers',
    queue: 'Queue a message, or edit the queue without an argument',
    steer: 'Steer a message into the running turn, or steer all queued messages',
    config: 'Show and change the configuration',
    login: 'Sign in or configure a model',
    account: 'Show DeepSeek account status',
    update: 'Check for a newer dsh-tui release',
    plugin: 'Manage Session and profile plugins',
    preset: 'Show or switch the agent preset',
    newSession: 'Start a new conversation Session in this workspace',
    sessions: 'Browse stored Sessions and resume one',
    resume: 'Resume a stored Session by id, or browse without an argument',
    rewind: 'Rewind conversation history to before a user turn (or press Esc twice on an empty prompt)',
    terminal: 'Show terminal, input, and rendering diagnostics',
    /** The Agent is not live yet. */
    agentNotReady: 'The agent is not ready yet.',
    /** The Agent was disposed while the terminal was open. */
    disposed: 'The agent was disposed; closing the terminal.',
    /** Unknown registered command. */
    unknown: (name: string): string => `Unknown command: /${name}. Type /help for the available commands.`,
    /** A registered command failed. */
    failed: (message: string): string => `Command failed: ${message}`,
    /** Prompt preparation failed. */
    promptFailed: (message: string): string => `Prompt preparation failed: ${message}`,
    /** Help panel key section title. */
    helpTitle: 'Keys',
    /** Help panel key descriptions. */
    helpKeys: [
      '  Enter              send, steer, or run a command',
      '  ! / !!             activate bash mode (! adds to context, !! local-only; Esc cancels)',
      '  Esc                interrupt; in fullscreen mode it first returns to the transcript bottom',
      '  Esc Esc            clear the prompt, or open /rewind when idle with an empty prompt',
      '  Alt+Enter/Ctrl+J   insert a newline',
      '  Ctrl+C             cancel a running turn, then exit when idle',
      '  Ctrl+O             toggle collapsed and expanded work details',
      '  Ctrl+Enter         steer while running (queue when busy Enter is steer)',
      '  Ctrl+R             cycle work details mode',
      '  Ctrl+L             repaint',
      '  Ctrl+V             attach a clipboard image or file',
      '  Shift+Tab          cycle permission modes and plan mode',
      '  Ctrl+T             cycle reasoning effort',
      '  PgUp/PgDn          scroll the transcript (fullscreen mode pages older history in)',
    ],
    /** Help panel command section title. */
    helpCommandsTitle: 'Commands',
  },
  /** Command status panel labels. */
  statusPanel: {
    /** Session identity label. */
    session: 'Session',
    /** Creation time label. */
    created: 'Created',
    /** Working directory label. */
    cwd: 'Working dir',
    /** Provider label. */
    provider: 'Provider',
    /** Model label. */
    model: 'Model',
    /** Agent preset label. */
    preset: 'Agent preset',
    /** Reasoning effort label. */
    effort: 'Effort',
    /** Work-details label. */
    reasoning: 'Work details',
    /** Tool-card visibility label. */
    cards: 'Tool cards',
    /** Permission preset label. */
    permissions: 'Permissions',
    /** Agent status label. */
    state: 'Status',
    /** Token totals label. */
    tokens: 'Tokens',
    /** Cache rate label. */
    cache: 'Cache',
    /** Context occupancy label. */
    context: 'Context',
    /** Effort shown when no level is known. */
    effortDefault: 'default',
    /** Marker for an adapter default effort. */
    effortImplicit: (level: string): string => `${level} (default)`,
    /** Value shown for an unavailable ratio. */
    notAvailable: 'n/a',
  },
  /** `/terminal` diagnostic panel copy. */
  terminal: {
    title: 'Terminal diagnostics',
    environment: 'Environment',
    renderer: 'Renderer',
    input: 'Input',
    transcript: 'Transcript',
    emulator: 'emulator',
    term: 'TERM',
    multiplexer: 'multiplexer',
    ssh: 'ssh',
    size: 'size',
    screen: 'screen',
    screenInline: 'inline (terminal scrollback; no mouse capture)',
    screenFullscreen: 'fullscreen (alternate screen; mouse capture)',
    keyboard: 'keyboard protocol',
    keyboardKitty: 'kitty',
    keyboardLegacy: 'legacy',
    focus: 'focus',
    focused: 'focused',
    unfocused: 'unfocused',
    focusUnknown: 'unknown',
    programStatus: 'program status (OSC 7501)',
    programStatusOff: 'off',
    programStatusPending: (mode: string): string => `${mode} · pending negotiation`,
    programStatusUnsupported: 'auto · unsupported (using OSC 9;4)',
    programStatusAlways: (root: string, children: number): string =>
      `always · root=${root} · children=${String(children)}`,
    programStatusSupported: (mode: string, states: string, kinds: string, root: string, children: number): string =>
      `${mode} · supported (states=${states}; kinds=${kinds}) · root=${root} · children=${String(children)}`,
    viewport: 'viewport',
    wheel: 'wheel events',
    wheelNone: '0 — the terminal owns the wheel in inline mode',
    wheelSeen: (count: number, age: string): string => `${String(count)} (last ${age})`,
    transcriptValue: (blocks: number, archived: number): string => `${String(blocks)} blocks · ${String(archived)} archived`,
    hint: 'Inline mode keeps history in the terminal scrollback. If iTerm still scrolls its own history, check Profile → Terminal → Report mouse wheel events and keep the window focused.',
  },
  /** Configuration panel copy. */
  config: {
    /** Panel heading. */
    title: 'Configuration',
    /** Panel subtitle shown under the heading. */
    subtitle: 'Changes save automatically',
    /** Readiness labels for the dock header. */
    readyStatus: '● Ready',
    degradedStatus: '● Degraded',
    readOnlyStatus: '● Read only',
    /** Summary of actionable and read-only rows. */
    summary: (total: number, actions: number): string => `${String(actions)} actions · ${String(total - actions)} read-only`,
    /** Explanation shown when a read-only row is activated. */
    rowReadOnly: 'This value is owned by the profile and is read-only here.',
    /** Explanation shown when an unavailable row is activated. */
    rowUnavailable: 'This capability is unavailable in the current composition.',
    /** Contextual footer for an actionable row. */
    footerAction: 'Enter open',
    /** Contextual footer for a read-only row. */
    footerReadOnly: 'Enter explains read-only',
    /** Value shown for an action row. */
    action: 'Configure ›',
    /** One-sentence descriptions shown in the row description column. */
    descriptions: {
      modelCurrent: 'Current model route for this Session',
      modelChange: 'Choose the model used for this Session',
      effortCurrent: 'Current reasoning effort',
      effortChange: 'Choose how much reasoning the model shows',
      teamMode: 'Coordinate subagents through shared tasks for this Session tree',
      permission: 'Choose what the Agent may do in this workspace',
      cards: 'Cycle collapsed, expanded, and hidden tool cards',
      display: {
        color: 'Emit ANSI styling',
        animation: 'Animate the running status sweep and elapsed clock',
        previewLines: 'Body lines shown for a collapsed tool card',
        windowBlocks: 'Blocks attached before older history pages in',
        title: 'Terminal title suffix',
        locale: 'Interface language; auto follows the environment',
        busyEnter: 'Plain Enter while the Agent runs',
        programStatus: 'Report status via OSC 7501 (auto detects, always forces, off disables)',
        screen: 'Inline keeps history in the terminal scrollback',
      },
    },
    /** Filter input placeholder. */
    filter: 'Filter configuration',
    /** Label for the row that opens the model selector. */
    changeModel: 'Change model',
    /** Label for the row that opens the effort chooser. */
    changeEffort: 'Change effort',
    /** Label for the per-Session Agent Teams switch. */
    teamMode: 'Use Agent Teams',
    /** Label for the tool-card density action. */
    toolCards: 'Tool cards',
    /** Shown when the filter matches no row. */
    noMatches: 'no matches',
    /** Label for an empty catalog. */
    none: 'none',
    /** Short row marker for a change that needs a restart. */
    restartMarker: 'restart',
    /** Short row marker for a toggle whose write is in flight. */
    saving: 'saving',
    /** Label when the owning service is not composed. */
    unavailable: (service: string): string => `${service} unavailable`,
    /** Heading for the model and effort category. */
    modelSection: 'Model & effort',
    /** Heading for the permissions category. */
    permissionSection: 'Permissions',
    /** Heading for the display category. */
    displaySection: 'Terminal display',
    /** Row suffix naming the affected scope. */
    scopeSession: 'session',
    /** Row suffix naming the profile scope. */
    scopeProfile: 'profile',
    /** Row suffix naming the repository scope. */
    scopeRepository: 'repository',
    /** Marker for a read-only row. */
    readOnly: 'read only',
    /** Notice that a change needs a restart. */
    restartRequired: 'Saved. It takes effect after a restart.',
    /** Row value for an unset option. */
    notSet: 'not set',
    /** Row value for an enabled toggle. */
    on: 'on',
    /** Row value for a disabled toggle. */
    off: 'off',
    /** Heading of the confirmation shown before disabling Agent Teams. */
    teamDisableTitle: 'Disable Agent Teams?',
    /** What disabling Agent Teams keeps. */
    teamDisableDescription: 'Tasks and subagents are kept, and admitted task operations finish.',
    /** Why disabling Agent Teams asks for confirmation. */
    teamDisableWarning: 'It can affect cache reuse and increase token use for the rest of the conversation.',
    /** Confirm action label of that confirmation. */
    teamDisableConfirm: 'Disable',
    /** Cancel action label of that confirmation. */
    teamDisableCancel: 'Cancel',
    /** A configuration read failed. */
    failed: (message: string): string => `Configuration unavailable: ${message}`,
    /** A configuration write failed. */
    writeFailed: (message: string): string => `Configuration was not saved: ${message}`,
    /** Hint line. */
    hint: '↑/↓ move · Enter open or toggle · Esc close',
    /** Hint line naming the tab keys. */
    tabHint: '←/→ group · / search · ↑/↓ move · Esc close',
    searchHint: 'type to filter · ↑/↓ move · Enter open · Esc clear/close',
    editPrompt: (label: string, value: string): string => `${label}: ${value}▌`,
    editHint: 'Enter save · Esc cancel',
    invalidValue: (field: string): string => `Invalid value for ${field}`,
  },
  /** Model selector copy. */
  model: {
    /** Heading. */
    title: 'Select model',
    /** Filter placeholder. */
    filter: 'Filter models',
    /** Hint line. */
    hint: '↑/↓ move · Enter select · Ctrl+T reasoning effort · Esc cancel',
    /** Model advertises no reasoning effort to cycle. */
    noEffort: 'This model exposes no reasoning effort.',
    /** Heading for the reasoning-effort chooser. */
    effortTitle: 'Reasoning effort',
    /** Description suffix marking the current choice. */
    effortCurrent: 'current',
    /** Provider/default choice label. */
    effortDefault: 'default',
    /** Available effort list shown after an unknown `/effort` argument. */
    effortAvailable: (values: string): string => `Available efforts: ${values}`,
    /** Notice after cycling the reasoning effort. */
    effort: (label: string): string => `Reasoning effort: ${label}`,
    /** Effort-cycle failure. */
    effortFailed: (message: string): string => `Could not switch reasoning effort: ${message}`,
  },
  /** Help and status panels. */
  panel: {
    /** Help heading. */
    help: 'Help',
    /** Status heading. */
    status: 'Status',
    /** Close hint. */
    closeHint: 'Esc or Enter closes',
    /** Scrolling hint for long dock panels. */
    scrollHint: '↑/↓ scroll · Esc or Enter closes',
    /** Choice hint for a two-action dock confirmation. */
    confirmHint: '←/→ choose · Enter confirm · Esc cancel',
  },
  /** First-run model connection flow. */
  onboarding: {
    /** Headline above the setup choices. */
    title: 'Connect a model',
    /** Explanation of the first-run block. */
    subtitle: 'The terminal needs a model route before it can answer. Nothing is sent until you choose one.',
    /** Account sign-in choice. */
    account: 'Sign in with DeepSeek',
    /** Account sign-in detail. */
    accountDescription: 'Use your DeepSeek account through the browser.',
    /** API-key choice. */
    apiKey: 'Use an API key',
    /** API-key detail. */
    apiKeyDescription: 'Paste a DeepSeek API key. It is stored in the shared credential file.',
    /** Skip choice. */
    skip: 'Skip for now',
    /** Skip detail. */
    skipDescription: 'Start the terminal without a model; use /login later.',
    /** Choice hint. */
    selectHint: '↑/↓ move · Enter select · Esc skip',
    /** Account waiting heading. */
    accountTitle: 'Sign in with DeepSeek',
    /** Account waiting detail. */
    accountWaiting: 'Opening your browser. Approve the sign-in to continue.',
    /** Account URL fallback detail. */
    accountUrl: 'If the browser does not open, visit this URL:',
    /** Account cancelling hint. */
    accountCancel: 'Esc cancels the sign-in',
    /** Account success. */
    accountSuccess: (name: string): string => `Signed in as ${name}.`,
    /** Account success without a readable display name. */
    accountSuccessUnknown: 'Signed in to DeepSeek.',
    /** API-key heading. */
    apiKeyTitle: 'Use an API key',
    /** API-key input hint. */
    apiKeyHint: 'Paste the key and press Enter. Esc goes back.',
    /** API-key validation failure. */
    apiKeyInvalid: 'No DeepSeek model was returned for that key. Check the key and try again.',
    /** Model heading. */
    modelTitle: 'Choose a model',
    /** Model hint. */
    modelHint: '↑/↓ move · Enter use · Esc back',
    /** Default model choice label. */
    modelDefault: 'default',
    /** Setup completed notice. */
    connected: (provider: string, model: string): string => `Connected ${provider}/${model}.`,
    /** Setup skipped notice. */
    skipped: 'Model setup skipped. Use /login when you are ready.',
    /** Generic setup failure. */
    failed: (message: string): string => `Setup failed: ${message}`,
    /** Account sign-in failures keyed by stable provider code. */
    accountFailures: {
      unavailable: 'DeepSeek account sign-in is not available in this build.',
      cancelled: 'Sign-in cancelled.',
      expired: 'The sign-in request expired. Try again.',
      failed: 'The sign-in failed. Try again.',
      protocol: 'The account response was invalid. Try again.',
      'no-response': 'The account service did not respond. Check your network and try again.',
      network: 'The account service could not be reached. Check your network and try again.',
      storage: 'The credential could not be stored. Check the Harness home permissions.',
    } as Readonly<Record<string, string>>,
    /** Hint shown while an async setup step runs. */
    working: 'Working…',
    /** Hint shown after a recoverable failure. */
    retryHint: 'Enter retry · Esc back',
  },
  /** DeepSeek account status and actions. */
  account: {
    /** Dock heading. */
    title: 'DeepSeek account',
    /** Signed-in status. */
    signedIn: (name: string): string => `Signed in as ${name}`,
    /** Unknown display-name status. */
    signedInUnknown: 'Signed in',
    /** Signed-out status. */
    signedOut: 'Not signed in',
    /** Loading status. */
    loading: 'Loading account…',
    /** Profile label. */
    profileLabel: 'Profile',
    /** Contact label. */
    contactLabel: 'Contact',
    /** Balance label. */
    balanceLabel: 'Balance',
    /** Bonus label. */
    bonusLabel: 'Bonus',
    /** Unavailable profile value. */
    profileUnavailable: 'Profile unavailable',
    /** Unavailable balance value. */
    balanceUnavailable: 'Balance unavailable',
    /** Account service missing. */
    unavailable: 'DeepSeek account is not composed in this terminal.',
    /** Sign-in action. */
    signIn: 'Sign in with DeepSeek',
    /** Re-login action. */
    reLogin: 'Sign in again',
    /** Sign-out action. */
    signOut: 'Sign out',
    /** Refresh action. */
    refresh: 'Refresh',
    /** Retry action after a query failure. */
    retry: 'Retry',
    /** Open the usage page. */
    usage: 'Open usage page',
    /** Open the top-up page. */
    topUp: 'Open top-up page',
    /** Close action. */
    close: 'Close',
    /** Sign-out confirmation question. */
    confirmSignOut: 'Sign out of this DeepSeek account?',
    /** Confirmation yes. */
    confirmYes: 'Sign out',
    /** Confirmation no. */
    confirmNo: 'Cancel',
    /** Successful sign-out notice. */
    signedOutNotice: 'Signed out of DeepSeek.',
    /** Successful sign-in notice. */
    signedInNotice: 'Signed in to DeepSeek.',
    /** Query failure. */
    failed: (message: string): string => `Account request failed: ${message}`,
    /** Query timeout. */
    timeout: 'The account service did not respond in time. Try again.',
    /** Waiting for browser approval. */
    loginWaiting: 'Waiting for browser approval…',
    /** Browser URL fallback. */
    loginUrl: 'If the browser did not open, visit this URL:',
    /** Login cancellation hint. */
    loginCancel: 'Esc cancels sign-in',
    /** Busy action label. */
    working: 'Working…',
    /** Action hint. */
    hint: '↑/↓ move · Enter select · Esc close',
  },
  /** Plugin management dock. */
  plugin: {
    /** Dock heading. */
    title: 'Plugins',
    /** Tab label for plugins mounted in this Session. */
    sessionTab: 'Session',
    /** Tab label for profile/global plugins. */
    globalTab: 'Global',
    /** Loading value. */
    loading: 'Loading plugins…',
    /** Empty Session list. */
    emptySession: 'No plugins are mounted in this Session.',
    /** Empty global list. */
    emptyGlobal: 'No profile plugins are installed.',
    /** Enabled value. */
    on: 'on',
    /** Disabled value. */
    off: 'off',
    /** Read-only marker. */
    readOnly: 'read only',
    /** Optional profile bundle marker. */
    optional: 'optional',
    /** Toggle success. */
    applied: (label: string): string => `Plugin updated: ${label}`,
    /** Change requires restart. */
    restartRequired: 'Saved. Restart the terminal to load the change.',
    /** Install success. */
    installed: (name: string): string => `Installed plugin bundle: ${name}`,
    /** Remove success. */
    removed: (name: string): string => `Removed plugin bundle: ${name}`,
    /** Service unavailable. */
    unavailable: 'Plugin management is not composed in this terminal.',
    /** Operation failure. */
    failed: (message: string): string => `Plugin change failed: ${message}`,
    /** Package operation failure when no package manager is available. */
    pnpmMissing: 'pnpm was not found. Install DeepSeek Harness for the shared desktop/web/tui runtime, or add pnpm to PATH.',
    /** Usage for an unknown argument. */
    usage: 'Usage: /plugin [session|global|add <spec>|remove <name>|enable <name>|disable <name>]',
    /** Key hint. */
    hint: 'Tab switch · ↑/↓ move · Enter toggle · r refresh · Esc close',
  },
  /** Prebuilt-release update notice and details. */
  update: {
    /** Startup notice for one available release. */
    available: (version: string, command: string): string => `dsh-tui ${version} is available. Update with: ${command}`,
    /** Hint that `/update` shows the release notes. */
    detailsHint: 'Run /update for release notes.',
    /** Details panel title. */
    title: (version: string): string => `Update dsh-tui to ${version}`,
    /** Check in progress. */
    checking: 'Checking for a newer dsh-tui release…',
    /** Current installation is current. */
    upToDate: 'dsh-tui is up to date.',
    /** Source or unversioned installations have no automatic update path. */
    unsupported: 'Update checks are available for prebuilt Homebrew and GitHub installs.',
    /** The release feed could not be read. */
    unavailable: 'Could not check for a newer dsh-tui release.',
  },
  /** Terminal-level program status messages. */
  activity: {
    /** One-line status while a turn runs without a named tool call. */
    working: 'Working…',
    /** One-line status while context compaction runs. */
    compacting: 'Compacting context…',
    /** Fallback one-line status while a panel waits for the user. */
    blocked: 'Waiting for your input…',
    /** Fallback one-line status after a turn completes without visible prose. */
    done: 'Turn completed',
    /** One-line status after a turn stops at the output token ceiling. */
    maxTokens: 'Output token ceiling reached',
    /** One-line status after a turn ends blocked without an open prompt. */
    turnBlocked: 'Turn stopped blocked',
  },
  /** Exit path copy. */
  exit: {
    /** Notice appended when the user leaves. */
    requested: 'Closing terminal…',
    /** Heading printed to the restored terminal above the `--resume` command. */
    resumeHint: 'Resume this session with:',
  },
} as const

/** One copy tree with literal string types widened to `string`. */
type Widen<T> = T extends string
  ? string
  : T extends readonly (infer U)[]
    ? readonly Widen<U>[]
    : T extends (...args: infer A) => infer R
      ? (...args: A) => R
      : { readonly [K in keyof T]: Widen<T[K]> }

/** The interface copy contract every shipped locale satisfies. */
export type Copy = Widen<typeof en>

/** English interface copy. */
export const english: Copy = en

/** Chinese interface copy. */
export const chinese: Copy = {
  moreRows: count => `另外 ${String(count)} 行`,
  banner: {
    title: 'DEEPSEEK HARNESS',
  },
  composer: {
    idle: '输入消息。Enter 发送；Ctrl+C 取消或退出；Esc Esc 打开 /rewind。',
    running: 'Enter 排队到下一轮；Ctrl+C 取消当前轮次。',
    bashContext: 'Bash 模式（结果加入上下文）：Enter 执行 · ! 切为仅本地 · Esc 取消',
    bashLocal: '本地 Bash 模式（不加入上下文）：Enter 执行 · Backspace 返回上一级 · Esc 取消',
    planIdle: '计划模式：描述任务 · Shift+Tab 或 /plan 退出 · Esc Esc 打开 /rewind',
    planRunning: '计划模式运行中：Enter 排队到下一轮 · Ctrl+C 取消当前轮次',
    modalActive: '请在下方浮层完成操作（Esc 返回）。',
    scrollToEnd: '↓ 回到底部 · esc',
  },
  plan: {
    footerActive: '计划模式',
    footerEntering: '计划模式(下一步)',
    footerLeaving: '退出计划中',
    cardHeader: '计划',
    switchedOn: queued => queued ? '即将进入计划模式（从下一步生效）。' : '已开启计划模式。',
    switchedOff: queued => queued ? '即将退出计划模式（从下一步生效）。' : '已退出计划模式。',
    switchedToPermission: (label, queued) =>
      queued
        ? `即将退出计划模式（下一步）· 权限模式：${label}`
        : `已退出计划模式 · 权限模式：${label}`,
  },
  bash: {
    localBadge: '仅本地',
    cancelled: '[已取消]',
    fullOutput: path => `[完整输出：${path}]`,
    busy: '已有 shell 命令正在运行；可按 Esc 先取消。',
    unavailable: '当前组合没有 shell 执行服务。',
  },
  btw: {
    title: '/btw',
    thinking: '思考中…',
    cancelled: '[已取消]',
    usage: '用法：/btw <问题>',
    busy: '已有 /btw 问题正在运行；请先按 Esc 取消。',
    noRoute: '请先通过 /model 或 /login 选择或连接模型。',
    calledTools: (count, names) => `调用了 ${String(count)} 个工具（${names}）`,
    earlierTools: count => `… 更早的 ${String(count)} 次工具调用`,
    moreLines: count => `… 另外 ${String(count)} 行（Tab 展开）`,
    hintCancel: 'Esc 取消',
    hintDismiss: 'Esc 关闭',
    hintExpand: 'Tab 展开',
    hintCollapse: 'Tab 折叠',
    hintScroll: '↑/↓ 滚动',
    hintHistory: '←/→ 历史',
  },
  status: {
    idle: '空闲',
    running: '运行中',
    cancelling: '正在取消',
  },
  notice: {
    user: '›',
    command: '❯',
    compacted: '上下文已压缩',
    compactionFailed: '上下文压缩失败',
    interrupted: '尝试被中断',
    interrupting: '正在中断运行中的轮次…',
    gap: (from, to) => `Transcript 事件缺口：${String(from)}..${String(to)} 缺失。`,
    hiddenLines: count => `… 另外 ${String(count)} 行`,
    hiddenCardLines: count => `… 另外 ${String(count)} 行（Ctrl+O 展开）`,
  },
  card: {
    tool: '工具',
    success: '成功',
    failed: '失败',
    pending: '运行中',
    command: '$',
    diff: '+{added} -{removed}',
  },
  prompt: {
    question: '问题',
    approval: '需要审批',
    allow: '允许一次',
    reject: '拒绝',
    selectHint: '↑/↓ 移动 · Enter 选择 · Esc 取消',
    multiHint: '↑/↓ 移动 · Space 切换 · Enter 确认 · Esc 取消',
    planReviewHint: '↑/↓ 移动 · Enter 选择 · Esc 取消',
    approveMark: '✓',
    declineMark: '✗',
    reviseMark: '✎',
    discussMark: '↩',
    planTruncated: '… 计划已截断；可在 transcript 中查看完整文档',
    planApproveAuto: '批准并切换为 auto 执行',
    planApproveAutoDescription: '退出计划模式，当前会话切为 auto 并立即执行计划。',
    planApprove: '批准并按当前权限执行',
    planApproveDescription: '退出计划模式，按当前权限模式执行计划。',
    planRevise: '输入修改意见…',
    planReviseDescription: '留在计划模式，将修改意见发给模型当轮重新规划。',
    planDiscuss: '返回对话自由讨论',
    planDiscussDescription: '结束当前轮次并留在计划模式，回到输入框自由输入或执行命令。',
    planReviseHint: '输入修改意见 · Enter 发给模型修订 · Esc 返回选项',
    planReviseRequired: '请输入修改意见，或按 Esc 返回。',
    planEditorFailed: message => `无法打开外部编辑器：${message}`,
    planHintSelect: '1-9/↑/↓/Enter 选择',
    planHintScroll: 'PgUp/PgDn 滚读',
    planHintRevise: 'r 提意见',
    planHintEditor: 'e 编辑器查看',
    planHintDiscuss: 'Esc 返回对话',
    customHint: '输入答案 · Enter 确认 · Esc 返回',
    custom: '其他答案…',
    planReview: '计划评审',
    permissionTitle: '权限预设',
    /** agent preset 选择列表的标题。 */
    presetTitle: 'Agent preset',
    /** 标记当前 agent preset 的描述。 */
    presetCurrent: '当前',
    permissionCurrent: '当前',
    /** 权限模式循环后的通知。 */
    permissionSwitched: label => `权限模式：${label}`,
    /** 未组合权限预设目录时的通知。 */
    permissionUnavailable: '未组合权限预设。',
    permissionDescriptions: {
      'read-only': '只读取文件；不写入，也不执行改变状态的命令。',
      'workspace-write': '可在 workspace 内写入，并在沙箱中运行命令。',
      'danger-full-access': '不使用沙箱；命令拥有完整主机访问权限。',
      'custom': '当前的策略组合不匹配任何已配置预设。',
      'auto': '实验性自动审查：高风险调用先经审查再执行。',
    },
    progress: (index, total) => `${String(index)}/${String(total)}`,
  },
  completion: {
    title: '补全',
    hint: '↑/↓ 移动 · Tab 插入 · Enter 运行命令或插入 · Esc 关闭',
  },
  autocomplete: {
    directory: '目录',
    file: '文件',
  },
  mention: {
    unsupportedModel: model => `模型 "${model}" 不支持图片输入；该图片提及未附加。`,
    noAttachments: '当前组合没有附件存储；该图片提及未附加。',
    noFilesystem: '当前组合没有文件系统服务；该图片提及未附加。',
    notFound: path => `图片提及 "${path}" 不是可读文件。`,
    tooLarge: (path, limit) => `图片 "${path}" 超过 ${String(limit)} 字节的图片大小限制。`,
    tooMany: limit => `一条消息最多附加 ${String(limit)} 张图片。`,
    failed: (path, message) => `图片 "${path}" 附加失败：${message}`,
  },
  /** 排队消息面板与投递提示。 */
  queue: {
    title: '排队消息',
    hint: '↑/↓ 移动 · Enter 插话 · e 编辑 · x 删除 · Esc 关闭',
    queued: '已排队，下一轮发送',
    steered: '已插话到运行中的轮次',
    steeredAll: (count: number): string => `已插话 ${String(count)} 条排队消息`,
    removed: '已删除排队消息',
    editUnsupported: '这条排队消息包含非文本内容，无法在这里编辑。',
    editMoved: '排队消息已移回编辑器；按 Enter 发送。',
    nonText: '非文本内容',
    empty: '没有排队消息。',
    steerUnavailable: '只有 Agent 运行中才能插话。',
  },
  pending: {
    steering: count => `steering 下一步 (${String(count)})`,
    queued: count => `已排队到下一轮 (${String(count)})`,
    hint: 'Esc 中断并立即发送',
    queueHint: '/queue 编辑 · Ctrl+Enter 插话',
  },
  clipboard: {
    unsupported: '剪贴板中没有可附加的图片或受支持的文件。',
    unavailable: '剪贴板不可用；请改用 @ 引用文件。',
    attached: name => `已附加 "${name}"。`,
    readFailed: message => `读取剪贴板失败：${message}`,
    failed: message => `剪贴板图片附加失败：${message}`,
    missingFile: path => `找不到文件：${path}`,
    fileError: (path, message) => `读取文件 "${path}" 失败：${message}`,
    unsupportedPath: path => `无法在输入框中引用 "${path}"。`,
    noFilesystem: '当前组合没有文件系统服务；粘贴的文件未添加。',
  },
  commands: {
    help: '显示按键与命令',
    status: '显示会话、模型与用量信息',
    model: '为本会话选择模型',
    effort: '显示或设置推理强度',
    permission: '显示或切换权限预设',
    clear: '清空已渲染的 transcript',
    reasoning: '循环或设置工作步骤展示',
    cards: '循环或设置工具卡可见性',
    redraw: '重绘屏幕',
    exit: '关闭终端',
    quit: '关闭终端',
    btw: '不写入主对话历史地提问旁路问题，或重新打开回答卡片',
    queue: '排队一条消息；不带参数时编辑队列',
    steer: '把消息插话到运行中的轮次；不带参数时插话全部排队消息',
    config: '显示并修改配置',
    login: '登录或配置模型',
    account: '查看 DeepSeek 账号状态',
    update: '检查 dsh-tui 新版本',
    plugin: '管理会话与全局插件',
    preset: '显示或切换 agent preset',
    newSession: '在当前工作区开启新对话会话',
    sessions: '浏览已存会话并恢复其中一个',
    resume: '按标识恢复已存会话；不带参数时浏览会话',
    rewind: '回退对话历史到指定用户轮次之前（或空闲且输入框为空时双击 Esc）',
    terminal: '显示终端、输入与渲染诊断信息',
    agentNotReady: 'Agent 尚未就绪。',
    disposed: 'Agent 已被释放；正在关闭终端。',
    unknown: name => `未知命令：/${name}。输入 /help 查看可用命令。`,
    failed: message => `命令失败：${message}`,
    promptFailed: message => `提示准备失败：${message}`,
    helpTitle: '按键',
    helpKeys: [
      '  Enter              发送、steer 或执行命令',
      '  ! / !!             激活 Bash 模式（! 加入上下文，!! 仅本地；Esc 取消）',
      '  Esc                中断运行中的轮次；fullscreen 模式下先回到 transcript 底部',
      '  Esc Esc            清空输入框，或在空闲且输入框为空时打开 /rewind 回退对话',
      '  Alt+Enter/Ctrl+J   插入换行',
      '  Ctrl+C             取消运行中的轮次，空闲时退出',
      '  Ctrl+O             在折叠与展开工作步骤之间切换',
      '  Ctrl+Enter         运行中插话（busy Enter 为插话时改为排队）',
      '  Ctrl+R             循环工作步骤展示模式',
      '  Ctrl+L             重绘',
      '  Ctrl+V             从剪贴板附加图片或文件',
      '  Shift+Tab          在权限模式与计划模式之间循环切换',
      '  Ctrl+T             循环推理强度',
      '  PgUp/PgDn          滚动 transcript（fullscreen 模式在顶部载入更早历史）',
    ],
    helpCommandsTitle: '命令',
  },
  statusPanel: {
    session: '会话',
    created: '创建时间',
    cwd: '工作目录',
    provider: 'Provider',
    model: '模型',
    preset: 'Agent preset',
    effort: '推理强度',
    reasoning: '工作步骤展示',
    cards: '工具卡',
    permissions: '权限',
    state: '状态',
    tokens: 'Token',
    cache: '缓存',
    context: '上下文',
    effortDefault: '默认',
    effortImplicit: level => `${level}（默认）`,
    notAvailable: 'n/a',
  },
  /** `/terminal` 诊断面板文案。 */
  terminal: {
    title: '终端诊断',
    environment: '环境',
    renderer: '渲染',
    input: '输入',
    transcript: 'Transcript',
    emulator: '终端',
    term: 'TERM',
    multiplexer: '复用器',
    ssh: 'SSH',
    size: '尺寸',
    screen: '模式',
    screenInline: 'inline（终端 scrollback；不捕获鼠标）',
    screenFullscreen: 'fullscreen（alternate screen；捕获鼠标）',
    keyboard: '键盘协议',
    keyboardKitty: 'kitty',
    keyboardLegacy: 'legacy',
    focus: '焦点',
    focused: '聚焦',
    unfocused: '未聚焦',
    focusUnknown: '未知',
    programStatus: '程序状态（OSC 7501）',
    programStatusOff: 'off',
    programStatusPending: (mode: string): string => `${mode} · 等待协商`,
    programStatusUnsupported: 'auto · 不支持（回退 OSC 9;4）',
    programStatusAlways: (root: string, children: number): string =>
      `always · root=${root} · children=${String(children)}`,
    programStatusSupported: (mode: string, states: string, kinds: string, root: string, children: number): string =>
      `${mode} · 已支持（states=${states}; kinds=${kinds}）· root=${root} · children=${String(children)}`,
    viewport: '视口',
    wheel: '滚轮事件',
    wheelNone: '0——inline 模式下由终端处理滚轮',
    wheelSeen: (count: number, age: string): string => `${String(count)}（最近 ${age} 前）`,
    transcriptValue: (blocks: number, archived: number): string => `${String(blocks)} 块 · ${String(archived)} 归档`,
    hint: 'inline 模式把历史保留在终端 scrollback。如果 iTerm 仍在滚动自己的历史，请检查 Profile → Terminal → Report mouse wheel events，并保持窗口处于焦点。',
  },
  config: {
    title: '配置',
    subtitle: '修改会自动保存',
    readyStatus: '● 就绪',
    degradedStatus: '● 降级',
    readOnlyStatus: '● 只读',
    summary: (total, actions) => `${String(actions)} 个动作 · ${String(total - actions)} 个只读`,
    rowReadOnly: '该值由 profile 配置拥有，此处只读。',
    rowUnavailable: '当前组合中该能力不可用。',
    footerAction: 'Enter 打开',
    footerReadOnly: 'Enter 查看只读原因',
    action: '配置 ›',
    descriptions: {
      modelCurrent: '本会话当前使用的模型',
      modelChange: '选择本会话使用的模型',
      effortCurrent: '当前推理强度',
      effortChange: '选择模型展示多少推理',
      teamMode: '让本会话树通过共享任务协调子代理',
      permission: '选择 Agent 在此工作区可以做什么',
      cards: '循环折叠、展开与隐藏工具卡',
      display: {
        color: '输出 ANSI 样式',
        animation: '让运行中状态滚动换色并推进计时',
        previewLines: '折叠工具卡展示的正文行数',
        windowBlocks: '更早历史翻页前挂载的块数',
        title: '终端标题后缀',
        locale: '界面语言；auto 跟随环境',
        busyEnter: 'Agent 运行时普通 Enter 的行为',
        programStatus: '通过 OSC 7501 报告程序状态（auto 自动检测，always 强制发送，off 关闭）',
        screen: 'inline 模式把历史保留在终端 scrollback',
      },
    },
    filter: '筛选配置',
    changeModel: '更改模型',
    changeEffort: '更改推理强度',
    teamMode: '使用智能体团队',
    toolCards: '工具卡',
    noMatches: '无匹配项',
    none: '无',
    restartMarker: '重启后生效',
    /** 正在写入的开关的简短行标记。 */
    saving: '保存中',
    unavailable: service => `${service} 不可用`,
    modelSection: '模型与推理强度',
    permissionSection: '权限',
    displaySection: '终端显示',
    scopeSession: '会话',
    scopeProfile: 'profile',
    scopeRepository: '仓库',
    readOnly: '只读',
    restartRequired: '已保存，重启后生效。',
    notSet: '未设置',
    on: '开',
    off: '关',
    teamDisableTitle: '停用智能体团队？',
    teamDisableDescription: '任务与子代理会保留，已受理的任务操作会完成。',
    teamDisableWarning: '停用可能影响缓存复用，并增加后续对话的 token 用量。',
    teamDisableConfirm: '确认停用',
    teamDisableCancel: '取消',
    failed: message => `无法读取配置：${message}`,
    writeFailed: message => `配置未保存：${message}`,
    hint: '↑/↓ 移动 · Enter 打开或切换 · Esc 关闭',
    tabHint: '←/→ 分组 · / 搜索 · ↑/↓ 移动 · Esc 关闭',
    searchHint: '输入筛选 · ↑/↓ 移动 · Enter 打开 · Esc 清除/关闭',
    editPrompt: (label: string, value: string): string => `${label}: ${value}▌`,
    editHint: 'Enter 保存 · Esc 取消',
    invalidValue: (field: string): string => `字段 ${field} 的值无效`,
  },
  /** Agent preset 名称、描述与提示。 */
  preset: {
    names: {
      standard: '标准',
      chat: '聊天',
      ptc: 'PTC',
      minimal: '精简',
      cordis: 'Cordis',
    },
    descriptions: {
      standard: '完整编码工具、计划模式、目标、子代理与技能。',
      chat: '联网搜索与阅读链接，不读写文件也不运行命令。',
      ptc: '标准工具加上 PTC 运行时与工作流工具。',
      minimal: '精简提示，只含文件工具、持久 shell 与压缩。',
      cordis: '标准工具加上 Cordis 自我修改工具与技能。',
    },
    selected: (name: string): string => `Agent preset：${name}`,
    locked: '本会话已经开始，agent preset 不能再切换。',
    unavailable: '当前终端没有组装 agent preset。',
    failed: (message: string): string => `agent preset 未更改：${message}`,
  },
  /** 已存会话浏览与恢复提示。 */
  sessions: {
    /** 选择器标题。 */
    title: '会话',
    /** 一个可恢复会话的行描述。 */
    description: (id: string, cwd: string, preset: string | undefined): string =>
      `${id} · ${cwd}${preset === undefined ? '' : ` · ${preset}`}`,
    /** 运行中拒绝切换的提示。 */
    busy: '请等待当前轮次结束后再恢复其他会话。',
    /** 拒绝切换到当前会话的提示。 */
    same: '该会话已在此终端中打开。',
    /** 会话集合中不存在该标识的提示。 */
    notFound: (id: string): string => `未找到会话“${id}”。`,
    /** 启动器无法替换进程时的提示。 */
    unavailable: '当前终端无法替换自身进程；该会话仍可从命令行恢复。',
    /** 会话记录的工作目录不可访问时的提示。 */
    cwdUnavailable: (cwd: string): string => `会话的工作目录“${cwd}”不可访问。`,
    /** 切换前保存当前会话失败时的提示。 */
    flushFailed: (message: string): string => `恢复前无法保存当前会话：${message}`,
    /** 列出已存会话失败时的提示。 */
    listFailed: (message: string): string => `无法列出会话：${message}`,
    /** 恢复会话时重新读取失败时的提示。 */
    failed: (message: string): string => `无法恢复会话：${message}`,
    /** 没有其他可恢复会话时的提示。 */
    empty: '没有其他可恢复的会话。',
    /** 终端无法接管的会话行描述。 */
    disabled: {
      live: '无法恢复：正在此进程中打开',
      migration: '无法恢复：需要会话格式迁移',
      subagent: '无法恢复：子代理或分叉会话',
      missingCwd: '无法恢复：未记录工作目录',
      missingPreset: '无法恢复：未记录 agent preset',
    },
  },
  /** 对话 `/rewind` 选择器与提示。 */
  rewind: {
    title: '回退对话历史（选择要撤回的轮次）',
    nonTextPrompt: '[附件]',
    tools: (count: number): string => `${String(count)} 次工具调用`,
    aborted: '已中止',
    failed: '失败',
    interrupted: '已中断',
    busy: '请等待当前轮次结束后再回退对话。',
    empty: '当前会话还没有可回退的用户轮次。',
    unavailable: '当前组合不支持回退对话历史。',
    usage: '用法：/rewind [last|#<轮次号>]',
    notFound: (turn: number): string => `未找到可回退的第 #${String(turn)} 轮用户提问。`,
    rewound: (turn: number): string => `已回退至第 #${String(turn)} 轮之前，原提问已填回输入框。`,
    failedNotice: (message: string): string => `无法回退会话：${message}`,
  },
  newSession: {
    busy: '请等待当前轮次结束后再开启新会话。',
    unavailable: '当前组合不支持原地开启新会话。',
    started: '已开启新会话。',
    startedSaved: previousId => `已开启新会话（上一会话已保存：/resume ${previousId}）。`,
    failedNotice: message => `无法开启新会话：${message}`,
  },
  /** First-run model connection flow. */
  onboarding: {
    title: '连接模型',
    subtitle: '终端需要模型路由才能回答问题。选择之前不会发送任何内容。',
    account: '使用 DeepSeek 账号登录',
    accountDescription: '在浏览器中完成 DeepSeek 账号登录。',
    apiKey: '使用 API Key',
    apiKeyDescription: '粘贴 DeepSeek API Key，并保存到共享凭据文件。',
    skip: '暂时跳过',
    skipDescription: '不连接模型直接进入终端，之后可用 /login。',
    selectHint: '↑/↓ 移动 · Enter 选择 · Esc 跳过',
    accountTitle: '使用 DeepSeek 账号登录',
    accountWaiting: '正在打开浏览器，请完成授权。',
    accountUrl: '如果浏览器没有自动打开，请访问：',
    accountCancel: 'Esc 取消登录',
    accountSuccess: name => `已登录：${name}。`,
    accountSuccessUnknown: '已登录 DeepSeek。',
    apiKeyTitle: '使用 API Key',
    apiKeyHint: '粘贴 Key 后按 Enter；Esc 返回。',
    apiKeyInvalid: '该 Key 没有返回 DeepSeek 模型，请检查后重试。',
    modelTitle: '选择模型',
    modelHint: '↑/↓ 移动 · Enter 使用 · Esc 返回',
    modelDefault: '默认',
    connected: (provider, model) => `已连接 ${provider}/${model}。`,
    skipped: '已跳过模型设置，需要时使用 /login。',
    failed: message => `设置失败：${message}`,
    accountFailures: {
      unavailable: '当前构建不支持 DeepSeek 账号登录。',
      cancelled: '登录已取消。',
      expired: '登录请求已过期，请重试。',
      failed: '登录失败，请重试。',
      protocol: '账号服务返回了无效响应，请重试。',
      'no-response': '账号服务没有响应，请检查网络后重试。',
      network: '无法连接账号服务，请检查网络后重试。',
      storage: '无法保存凭据，请检查 Harness home 权限。',
    },
    working: '处理中…',
    retryHint: 'Enter 重试 · Esc 返回',
  },
  /** DeepSeek account status and actions. */
  account: {
    title: 'DeepSeek 账号',
    signedIn: name => `已登录：${name}`,
    signedInUnknown: '已登录',
    signedOut: '未登录',
    loading: '正在加载账号…',
    profileLabel: '资料',
    contactLabel: '联系方式',
    balanceLabel: '余额',
    bonusLabel: '赠送余额',
    profileUnavailable: '资料不可用',
    balanceUnavailable: '余额不可用',
    unavailable: '当前终端未组合 DeepSeek 账号服务。',
    signIn: '使用 DeepSeek 账号登录',
    reLogin: '重新登录',
    signOut: '退出登录',
    refresh: '刷新',
    retry: '重试',
    usage: '打开用量页面',
    topUp: '打开充值页面',
    close: '关闭',
    confirmSignOut: '要退出当前 DeepSeek 账号吗？',
    confirmYes: '退出登录',
    confirmNo: '取消',
    signedOutNotice: '已退出 DeepSeek 账号。',
    signedInNotice: '已登录 DeepSeek。',
    failed: message => `账号请求失败：${message}`,
    timeout: '账号服务没有及时响应，请重试。',
    loginWaiting: '等待浏览器授权…',
    loginUrl: '如果浏览器没有自动打开，请访问：',
    loginCancel: 'Esc 取消登录',
    working: '处理中…',
    hint: '↑/↓ 移动 · Enter 选择 · Esc 关闭',
  },
  /** Plugin management dock. */
  plugin: {
    title: '插件',
    sessionTab: '本会话',
    globalTab: '全局',
    loading: '正在读取插件…',
    emptySession: '当前会话没有挂载插件。',
    emptyGlobal: '当前 profile 没有安装插件。',
    on: '开',
    off: '关',
    readOnly: '只读',
    optional: '可选',
    applied: label => `插件已更新：${label}`,
    restartRequired: '已保存，请重启终端以加载更改。',
    installed: name => `已安装插件包：${name}`,
    removed: name => `已移除插件包：${name}`,
    unavailable: '当前终端未组合插件管理服务。',
    failed: message => `插件变更失败：${message}`,
    pnpmMissing: '没有找到 pnpm。请安装 DeepSeek Harness 以使用 desktop、web、tui 共享运行时，或将 pnpm 加入 PATH。',
    usage: '用法：/plugin [session|global|add <spec>|remove <name>|enable <name>|disable <name>]',
    hint: 'Tab 切换 · ↑/↓ 移动 · Enter 切换 · r 刷新 · Esc 关闭',
  },
  /** Prebuilt-release update notice and details. */
  update: {
    available: (version, command) => `dsh-tui ${version} 已发布。更新方式：${command}`,
    detailsHint: '运行 /update 查看 release notes。',
    title: version => `更新 dsh-tui 到 ${version}`,
    checking: '正在检查 dsh-tui 新版本…',
    upToDate: 'dsh-tui 已是最新版本。',
    unsupported: '仅预构建的 Homebrew 和 GitHub 安装支持自动更新检查。',
    unavailable: '无法检查 dsh-tui 新版本。',
  },
  /** 工具卡可见性文案。 */
  cards: {
    levels: {
      collapsed: '折叠',
      expanded: '展开',
      hidden: '隐藏',
    },
    label: (mode: string): string => `工具卡 ${mode}`,
    available: (values: string): string => `可用工具卡模式：${values}`,
  },
  workDetails: {
    title: '工作步骤展示',
    description: '选择希望看到多少工具调用细节',
    levels: {
      compact: '简洁',
      standard: '标准',
      detailed: '详细',
      verbose: '完全展开',
    },
    label: level => `工作步骤 ${level}`,
    available: values => `可用工作步骤展示模式：${values}`,
    collapse: {
      title: '工作步骤收起时机',
      description: '选择何时自动收起工作步骤',
      levels: {
        completion: '回答结束后',
        'next-input': '下次有新消息时',
      },
    },
    foldedReplies: {
      title: '收起后显示的回复',
      description: '工作步骤收起后，保留哪些助手回复',
      levels: {
        all: '全部回复',
        final: '仅最终回答',
      },
    },
  },
  transcript: {
    thinking: '正在分析请求',
    thinkingNext: title => `${title}，正在思考下一步`,
    joinTwo: (first = '', second = '') => {
      const shared = first.startsWith('已') && second.startsWith('已')
      return `${first}并${shared ? second.slice(1) : second}`
    },
    continuation: (label = '') => label,
    comma: '，',
    more: title => `${title}等`,
    separator: ' · ',
    worked: '已完成',
    took: '已完成，用时 ',
    failed: '处理失败',
    stopped: '已停止',
    duration: (hours, minutes, seconds) => {
      const parts: string[] = []
      if (hours > 0) parts.push(`${hours}小时`)
      if (hours > 0 || minutes > 0) parts.push(`${minutes}分`)
      parts.push(`${seconds}秒`)
      return parts.join('')
    },
    running: {
      read: '正在读取文件',
      readImage: '正在读取图片',
      search: '正在搜索代码',
      write: '正在写入文件',
      edit: '正在编辑文件',
      commands: '正在运行命令',
      code: '正在运行代码',
      webSearch: '正在搜索网页',
      webFetch: '正在访问网页',
      subagents: '正在协调子智能体',
      plan: '正在更新计划',
      questions: '等待你的操作',
      tools: '正在调用工具',
      context: '正在分析请求',
    },
    done: {
      thinking: '已完成分析',
      read: '已读取文件',
      readImage: '已读取图片',
      search: '已搜索代码',
      write: '已写入文件',
      edit: '修改了文件',
      commands: '执行了命令',
      code: '运行了代码',
      webSearch: '已搜索网页',
      webFetch: '已访问网页',
      subagents: '已协调子智能体',
      plan: '更新了计划',
      questions: '向用户提出了问题',
      tools: '已调用工具',
      context: '已注入上下文',
    },
  },
  model: {
    title: '选择模型',
    filter: '筛选模型',
    hint: '↑/↓ 移动 · Enter 选择 · Ctrl+T 推理强度 · Esc 取消',
    noEffort: '该模型没有可用的推理强度。',
    effortTitle: '推理强度',
    effortCurrent: '当前',
    effortDefault: '默认',
    effortAvailable: values => `可用强度：${values}`,
    effort: label => `推理强度：${label}`,
    effortFailed: message => `无法切换推理强度：${message}`,
  },
  panel: {
    help: '帮助',
    status: '状态',
    closeHint: 'Esc 或 Enter 关闭',
    scrollHint: '↑/↓ 滚动 · Esc 或 Enter 关闭',
    confirmHint: '←/→ 选择 · Enter 确认 · Esc 取消',
  },
  activity: {
    working: '运行中…',
    compacting: '正在压缩上下文…',
    blocked: '等待你的输入…',
    done: '轮次已完成',
    maxTokens: '已达到输出 token 上限',
    turnBlocked: '轮次因受阻停止',
  },
  exit: {
    requested: '正在关闭终端…',
    resumeHint: '恢复此会话：',
  },
}

/** Shipped dictionaries by locale. */
const DICTIONARIES: Readonly<Record<Locale, Copy>> = { en: english, zh: chinese }

/** The active dictionary; reassigned only by {@link setCopyLocale} at startup. */
export let copy: Copy = english

/**
 * Select the interface language for this process.
 * @param locale - the resolved interface locale.
 */
export function setCopyLocale(locale: Locale): void {
  copy = DICTIONARIES[locale]
}
