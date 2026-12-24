/**
 * Terminal UI contribution seam: plugins can add compact strips, slash
 * commands, one bottom-dock surface, and child OSC 7501 status records without
 * importing the terminal application internals. The terminal remains the owner
 * of layout, input routing, and teardown; a contribution is an effect that
 * unwinds with its plugin.
 *
 * @module @deepseek-ai/dsh-tui/contribution
 */

import type { Component } from '@earendil-works/pi-tui'
import type { Agent, ModelSelection } from '@deepseek-ai/dsh-agent'
import type { MessageId } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { Palette } from './palette.ts'
import type { BusyEnter } from './config.ts'
import type { LocaleConfig } from './locale.ts'
import type { CollapseTiming, FoldedReplies, TranscriptViewMode } from './presentation.ts'
import type { ProgramStatusMode } from './program-status.ts'
import type { BashMode, UserBashCardSink } from './bash-context.ts'
import type {
  ChildProgramStatusHandle,
  ChildProgramStatusReport,
} from './program-status.ts'

/** Stable Cordis service name for the terminal contribution seam. */
export const TERMINAL_UI_SERVICE = 'terminalUi'

/** Child-record OSC 7501 status payload published by a contributed plugin. */
export type TerminalChildProgramStatus = ChildProgramStatusReport

/** Registration handle for one contributed OSC 7501 child record (`id`). */
export type TerminalProgramStatusHandle = ChildProgramStatusHandle

/** One component presented as a full-screen terminal overlay. */
export interface TerminalOverlayComponent extends Component {
  /**
   * Handle one input sequence while the overlay owns the screen.
   * @param data - raw terminal input.
   */
  handleInput?(data: string): void
}

/** Activity a contributed surface reports above the root program status. */
export interface TerminalActivityStatus {
  /** Whether the surface is doing background work or waiting on the user. */
  readonly state: 'working' | 'blocked'
  /** Blocked reason category, when the surface waits on the user. */
  readonly kind?: 'permission' | 'question' | 'auth'
  /** Single-line activity label. */
  readonly message: string
}

/** Contributed source of transient terminal activity. */
export interface TerminalActivitySource {
  /**
   * Read the surface's current activity.
   * @returns activity status, or undefined when the surface is idle.
   */
  status(): TerminalActivityStatus | undefined
}

/** Display-field identifiers the configuration surface can edit. */
export type TerminalDisplayField =
  | 'transcriptView'
  | 'collapseTiming'
  | 'foldedReplies'
  | 'color'
  | 'animation'
  | 'previewLines'
  | 'windowBlocks'
  | 'title'
  | 'locale'
  | 'busyEnter'
  | 'programStatus'
  | 'screen'

/** Current terminal display values shown by the configuration surface. */
export interface TerminalDisplayState {
  readonly color: boolean
  readonly animation: boolean
  readonly previewLines: number
  readonly windowBlocks: number
  readonly transcriptView: TranscriptViewMode
  readonly collapseTiming: CollapseTiming
  readonly foldedReplies: FoldedReplies
  readonly title: string
  readonly locale: LocaleConfig
  readonly busyEnter: BusyEnter
  readonly programStatus: ProgramStatusMode
  readonly screen: string
}

/** Result of one configuration action. */
export interface TerminalConfigActionResult {
  readonly notice?: string
  readonly restartRequired?: boolean
  readonly failed?: boolean
}

/** Current model route shown by the configuration surface. */
export interface TerminalModelState {
  readonly provider: string
  readonly model: string
  readonly effort: string | undefined
  readonly effortImplicit: boolean
}

/** One selectable permission preset. */
export interface TerminalPermissionOption {
  readonly value: string
  readonly name: string
  readonly description?: string
}

/** Permission state read by the configuration surface. */
export interface TerminalPermissionState {
  readonly current: string | undefined
  readonly options: readonly TerminalPermissionOption[]
  readonly defaultOptions: readonly TerminalPermissionOption[]
  readonly persist: boolean
}

/** Saved Agent Teams switch state read by the configuration surface. */
export interface TerminalTeamModeState {
  readonly enabled: boolean | undefined
}

/** Composer state exposed to contributed input handlers. */
export interface TerminalInputContext {
  readonly composerEmpty: boolean
  readonly composerText: string
  readonly modalActive: boolean
  readonly composerModeActive: boolean
}

/** Composer chrome contributed for one active mode. */
export interface TerminalComposerAppearance {
  readonly prompt: string
  readonly hint: string
  readonly borderColor: (text: string) => string
}

/** Final outcome reported by a contributed activity source. */
export interface TerminalOutcome {
  readonly state: 'done' | 'error'
  readonly message?: string
}

/** Options for replacing the presented Agent in place. */
export interface TerminalPresentAgentOptions {
  /** Model route carried to the replacement Agent. */
  readonly selection: Readonly<ModelSelection>
  /** Composer text restored after the replacement. */
  readonly editorText?: string
  /** Whether to scroll the transcript to the newest output. */
  readonly scrollToBottom?: boolean
}

/** One selectable row in a contributed bottom-dock list. */
export interface TerminalListRow {
  readonly value: string
  readonly label: string
  readonly description?: string
}

/** One slash command a plugin contributes to the composer. */
export interface TerminalCommand {
  /** Lower-case command name without the slash. */
  readonly name: string
  /** Description shown in completion and help. */
  readonly description: string
  /** Optional argument hint shown by completion. */
  readonly argumentHint?: string
  /** Optional argument completion source. */
  readonly getArgumentCompletions?: (prefix: string) => readonly { value: string; label: string }[]
  /** Run one submission; the argument is the trimmed text after the command. */
  run(argument: string | undefined): void | Promise<void>
}

/** A component that owns dock input. */
export interface TerminalDockComponent extends Component {
  /**
   * Handle one input sequence while the surface owns the dock.
   * @param data - raw terminal input.
   * @returns whether the sequence was consumed.
   */
  handleInput(data: string): boolean | void
}

/** The service plugins consume to extend the terminal interface. */
export interface TerminalUi {
  /** Terminal style table shared by built-in and contributed surfaces. */
  readonly palette: Palette
  /** Current resolved interface locale, updated live when configuration changes. */
  readonly locale: 'en' | 'zh'
  /** @returns the presented root Agent, or undefined before it exists. */
  agent(): Agent | undefined
  /** Ask the renderer for a frame after a contribution changes state. */
  requestRender(): void
  /**
   * Subscribe to the current interface locale changing.
   * @param listener - receives the new resolved locale.
   * @returns disposer removing the listener.
   */
  onLocaleChange(listener: (locale: 'en' | 'zh') => void): () => void
  /**
   * Run a callback once the renderer and transcript are ready, or immediately
   * when they already are.
   * @param listener - startup callback.
   * @returns disposer cancelling the callback before it runs.
   */
  whenReady(listener: () => void): () => void
  /**
   * Read the current terminal dimensions.
   * @returns terminal columns and rows.
   */
  terminalSize(): { readonly columns: number; readonly rows: number }
  /**
   * Add one component line above the composer.
   * @param component - strip component; render zero lines to stay hidden.
   * @returns disposer removing the strip.
   */
  registerStrip(component: Component): () => void
  /**
   * Add one slash command to the composer.
   * @param command - command definition.
   * @returns disposer removing the command.
   */
  registerCommand(command: TerminalCommand): () => void
  /**
   * Claim one OSC 7501 child status record (`id`) beneath the root terminal record.
   * @param id - `/`‑separated record path (`1..8` segments of `[A-Za-z0-9_.+-]{1,32}`, max `128` bytes).
   * @param initial - optional initial child status emitted immediately.
   * @returns handle updating the child record and clearing it (`state=clear:id=<id>`) on disposal.
   */
  registerProgramStatus(id: string, initial?: TerminalChildProgramStatus): TerminalProgramStatusHandle
  /**
   * Present one component as the bottom dock.
   * @param component - component owning dock input.
   * @param close - releases the dock.
   */
  openDock(component: TerminalDockComponent, close: () => void): void
  /** Release the contribution-owned dock, if any. */
  closeDock(): void
  /**
   * Present one component as a full-screen overlay above the interface.
   * @param component - overlay content and optional input handler.
   * @returns disposer hiding the overlay and restoring composer focus.
   */
  openOverlay(component: TerminalOverlayComponent): () => void
  /**
   * Present a read-only text panel in the bottom dock.
   * @param title - panel heading.
   * @param lines - plain body lines.
   * @param maxVisible - maximum visible body rows.
   */
  showText(title: string, lines: readonly string[], maxVisible?: number): void
  /**
   * Register a transient activity source for OSC 7501 program status.
   * @param source - activity reader.
   * @returns disposer removing the source.
   */
  registerActivitySource(source: TerminalActivitySource): () => void
  /** Repaint the root program status from the current activity sources. */
  refreshActivity(): void
  /**
   * Replace the composer text.
   * @param text - new editor content.
   */
  setEditorText(text: string): void
  /**
   * Select the presented Agent's model route.
   * @param selection - next provider/model/effort route.
   * @param options - persist the route as the default model selection when true.
   */
  selectModel(selection: Readonly<ModelSelection>, options?: { readonly persistDefault?: boolean }): Promise<void>
  /** Load the advisory model catalog before showing configuration rows. */
  prepareModelCatalog(): Promise<void>
  /** @returns the presented model route and effective effort, when available. */
  modelState(): TerminalModelState | undefined
  /** Open the model selector dock. */
  openModelSelector(): Promise<void>
  /** Open the reasoning-effort chooser dock. */
  openEffortChooser(): Promise<void>
  /** @returns the current terminal display values. */
  displayState(): TerminalDisplayState
  /**
   * Apply one display-row value through the settings service.
   * @param field - terminal-ui configuration field.
   * @param value - raw value from the configuration row.
   * @returns the action outcome.
   */
  setDisplay(field: TerminalDisplayField, value: string): Promise<TerminalConfigActionResult | undefined>
  /** @returns the composed permission presets and current Session permission, when permitted. */
  permissionState(): TerminalPermissionState | undefined
  /**
   * Switch the current Session's permission preset and persist eligible defaults.
   * @param value - selected preset value.
   * @returns the action outcome.
   */
  switchPermission(value: string): Promise<TerminalConfigActionResult | undefined>
  /** @returns the presented root Session's saved Agent Teams switch, when available. */
  teamModeState(): TerminalTeamModeState | undefined
  /**
   * Save the presented root Session's Agent Teams switch.
   * @param enabled - requested switch state.
   * @returns the action outcome.
   */
  setTeamMode(enabled: boolean): Promise<TerminalConfigActionResult | undefined>
  /** @returns the current tool-card visibility mode. */
  cardsMode(): 'collapsed' | 'expanded' | 'hidden'
  /** Cycle the current tool-card visibility mode. */
  toggleCards(): void
  /**
   * Append one terminal-only transcript notice.
   * @param text - notice text.
   * @param tone - notice style; defaults to dim.
   */
  notice(text: string, tone?: 'dim' | 'warning' | 'error' | 'success'): void
  /**
   * Register a pre-composer input handler. Handlers run after dock and
   * completion surfaces have declined the sequence and before core shortcuts.
   * @param handler - returns true when it consumed the input.
   * @returns disposer removing the handler.
   */
  registerInputHandler(handler: (data: string, context: TerminalInputContext) => boolean | void): () => void
  /**
   * Register a pre-dispatch input interceptor that runs before transcript viewport scrolling.
   * @param handler - returns true when it consumed the sequence.
   * @returns disposer removing the handler.
   */
  registerInputInterceptor(handler: (data: string) => boolean | void): () => void
  /**
   * Register a Ctrl+C handler between dock/list cleanup and Agent interruption.
   * @param handler - returns true when it handled the interrupt.
   * @returns disposer removing the handler.
   */
  registerInterruptHandler(handler: () => boolean): () => void
  /**
   * Register a submission handler before ordinary composer submission.
   * @param handler - returns true when it consumed the line.
   * @returns disposer removing the handler.
   */
  registerSubmitHandler(handler: (line: string) => boolean | void): () => void
  /**
   * Register a composer appearance provider for a contributed mode.
   * @param provider - returns the appearance while the mode is active.
   * @returns disposer removing the provider.
   */
  registerComposerAppearance(provider: () => TerminalComposerAppearance | undefined): () => void
  /**
   * Register one dynamic card above the composer.
   * @param component - card component; render zero lines while hidden.
   * @returns disposer removing the card.
   */
  registerComposerCard(component: Component): () => void
  /** @returns the presented model selection, when available. */
  currentSelection(): Readonly<ModelSelection> | undefined
  /** Append one line to the composer history. */
  addHistory(line: string): void
  /** Re-anchor the inline renderer after vertical content shrinks. */
  reanchor(): void
  /** Recompute composer prompt, hint, and border color. */
  refreshComposerAppearance(): void
  /**
   * Subscribe to the presented Agent changing.
   * @param listener - receives the newly bound Agent.
   * @returns disposer removing the listener.
   */
  onAgentChange(listener: (agent: Agent) => void): () => void
  /** @returns whether a turn, Bash command, or side question currently owns the terminal. */
  isBusy(): boolean
  /**
   * Replace the presented Agent in place after a Session transition.
   * @param agent - replacement root Agent.
   * @param options - carried selection and UI restoration options.
   */
  presentAgent(agent: Agent, options: TerminalPresentAgentOptions): Promise<void>
  /**
   * Tear down the terminal and hand the process to the launcher for a stored Session.
   * @param sessionId - validated target Session identity.
   * @param cwd - target working directory.
   */
  handoff(sessionId: SessionId, cwd: string): Promise<void>
  /**
   * Append one live user Bash block to the transcript.
   * @param command - command text.
   * @param mode - `'context'` or `'local'`.
   * @returns card sink for streaming and settlement.
   */
  appendUserBashCard(command: string, mode: BashMode): UserBashCardSink
  /**
   * Record an injected Bash `UserMessage` id so live commit does not duplicate its card.
   * @param id - injected message identity.
   */
  recordInjectedBashMessage(id: MessageId): void
  /**
   * Report or clear a transient terminal outcome after contributed work settles.
   * @param outcome - done/error outcome, or undefined to clear.
   */
  reportOutcome(outcome: TerminalOutcome | undefined): void
  /**
   * Register a teardown callback fired when the terminal application disposes.
   * @param listener - teardown callback.
   * @returns disposer removing the listener.
   */
  onDispose(listener: () => void): () => void
  /**
   * Present a selectable list in the bottom dock.
   * @param title - list heading.
   * @param rows - selectable rows.
   * @param onSelect - invoked with the chosen row.
   * @param onCancel - invoked when the list closes without a selection.
   * @param initialIndex - initially highlighted row.
   */
  openList(
    title: string,
    rows: readonly TerminalListRow[],
    onSelect: (row: TerminalListRow) => void,
    onCancel?: () => void,
    initialIndex?: number,
  ): void
  /**
   * Submit text through the normal composer path.
   * @param text - prompt or command text.
   */
  submitPrompt(text: string): void
  /**
   * Mark a Session replacement transition in progress so the presented Agent
   * disposal does not end the terminal.
   * @param active - whether a replacement is in flight.
   */
  setSessionSwitchActive(active: boolean): void
  /** @returns whether the presented Session has rendered at least one durable event. */
  hasSessionHistory(): boolean
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Terminal UI contribution seam, provided by the terminal plugin. */
    terminalUi?: TerminalUi
  }
}
