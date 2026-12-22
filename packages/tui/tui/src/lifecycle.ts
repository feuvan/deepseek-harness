/**
 * Terminal application lifecycle: wait for the composed root Agent, take the
 * screen over, drive the composer and transcript, and restore the terminal on
 * every exit path.
 *
 * @module @deepseek-ai/dsh-tui/lifecycle
 */

import type { Context } from '@deepseek-ai/cordis'
import { statSync } from 'node:fs'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type {} from '@deepseek-ai/dsh-permission-presets'
import type {} from '@deepseek-ai/dsh-plugin-manager'
import type {} from '@deepseek-ai/dsh-shell'
import type { SessionRecord } from '@deepseek-ai/dsh-session-query'
import type { Agent, ModelSelection } from '@deepseek-ai/dsh-agent'
import { ReasoningEffortId, createUserMessage, type UserMessage } from '@deepseek-ai/dsh-llm'
import type { AppExit } from '@deepseek-ai/dsh-cmdline'
import type { CommandExecution } from '@deepseek-ai/dsh-commands'
import { SessionId, type SessionEvent, type TurnEndReason } from '@deepseek-ai/dsh-session'
import {
  ScrollView, VStack, isViewportTUI, matchesKey, type Component, type MarkdownTheme, type OverlayHandle, type TUI,
} from '@earendil-works/pi-tui'
import type { ResolvedConfig } from './config.ts'
import { copy, setCopyLocale } from './copy.ts'
import { TuiError } from './error.ts'
import { RUNNING_ANIMATION_INTERVAL_MS } from './animation.ts'
import { Composer } from './commands.ts'
import { Banner } from './components/banner.ts'
import { Footer } from './components/footer.ts'
import { ModelSelectorPanel, loadTuiModelCatalog, nextEffort, type TuiModelCatalog, type TuiModelRow } from './model-selector.ts'
import { TerminalAutocompleteProvider } from './autocomplete.ts'
import { expandPromptMentions } from './mentions.ts'
import { readClipboard, type ClipboardRead } from './clipboard.ts'
import { parsePastedPaths, resolvePastedFiles } from './pasted-files.ts'
import {
  nextTranscriptView, parseCollapseTiming, parseFoldedReplies, parseTranscriptView, TRANSCRIPT_VIEW_MODES,
} from './presentation.ts'
import { CARD_MODES, nextCardMode, parseCardMode, toggleCardMode } from './cards.ts'
import { ModalHost, registerApprovalAnswerer, registerQuestionAnswerer, type InteractionDock } from './interactions.ts'
import { StatusModel, resolvePlanModeStatus, type PlanModeService } from './status.ts'
import { openMarkdownInExternalEditor } from './external-editor.ts'
import { resolveLocale } from './locale.ts'
import { StderrCapture } from './stderr-capture.ts'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-deepseek-account'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import { signInWithAccount, AccountLoginError, accountClientMetadata, openBrowserUrl } from './account-login.ts'
import { OnboardingPanel } from './components/onboarding.ts'
import { AccountPanel } from './components/account.ts'
import { PluginPanel, type PluginPanelRow, type PluginTab } from './components/plugins.ts'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { PluginEntryId } from '@deepseek-ai/dsh-plugin-manager'
import { checkForTuiUpdate, formatResumeCommand, updateDetailLines, type TuiUpdateCheck } from './update-check.ts'
import { bindModelSelection, type ModelSelectionRef } from './model-selection.ts'
import { TerminalTranscript } from './transcript.ts'
import { createMarkdownTheme, createSelectListTheme } from './markdown.ts'
import { createPalette, type Palette } from './palette.ts'
import { createTerminalSession, type TerminalSession } from './terminal.ts'
import { ConfirmPanel, TextPanel } from './components/dialogs.ts'
import { BottomPanel, type DockSurface } from './components/bottom.ts'
import { BottomList, type BottomListItem } from './bottom-list.ts'
import { QueuePanel, type QueuePanelItem } from './components/queue-panel.ts'
import { BottomAnchor } from './components/bottom-anchor.ts'
import { ContributedStrips } from './components/contributed-strips.ts'
import type {
  TerminalChildProgramStatus,
  TerminalCommand,
  TerminalDockComponent,
  TerminalProgramStatusHandle,
} from './contribution.ts'
import {
  isValidProgramStatusId,
  type ProgramStatusController,
  type RootProgramStatusReport,
} from './program-status.ts'
import { SESSION_HANDOFF_SERVICE } from './handoff.ts'
import { CompletionController } from './completion.ts'
import { PendingStrip } from './components/pending.ts'
import {
  ConfigPanel,
  loadConfigRows,
  type ConfigActionResult,
  type ConfigPanelActions,
  type ConfigPermissionService,
  type ConfigRow,
  type ConfigTeamMode,
  type DisplayField,
} from './config-panel.ts'
import { PromptEditor } from './components/editor.ts'
import {
  parseLeadingBashCommand,
  startUserBashCommand,
  type ActiveBashRun,
  type BashMode,
} from './bash-mode.ts'
import { BtwController } from './btw.ts'
import { BtwCard } from './components/btw-card.ts'
import { SESSION_NEW_SERVICE } from './new-session.ts'
import {
  SESSION_REWIND_SERVICE,
  collectRewindCheckpoints,
  isUnadoptableSessionHeader,
  resolveRewindArgument,
  type RewindCheckpoint,
} from './rewind.ts'

/** Maximum gap in milliseconds between two `Esc` presses that clear the draft or open `/rewind`. */
export const DOUBLE_ESCAPE_WINDOW_MS = 500

/** Double-Escape actions sharing {@link DOUBLE_ESCAPE_WINDOW_MS}. */
type DoubleEscapeAction = 'clear' | 'rewind'

/** The subset of SettingsForms the terminal display rows use. */
interface SettingsService {
  /**
   * Persist volatile fields of one plugin configuration.
   * @param namespace - plugin configuration namespace.
   * @param patch - fields to write.
   * @returns completion after Loader reconciliation.
   */
  update(namespace: string, patch: Record<string, unknown>): Promise<void>
}

/** The subset of the composed Agent Teams service the `/config` switch writes through. */
interface TeamModeService {
  /**
   * Save the root Session's Team selection.
   * @param agent - the presented root Agent.
   * @param enabled - the requested selection.
   * @returns fulfillment after the selection flushes.
   */
  setEnabled(agent: Agent, enabled: boolean): Promise<void>
}

/** The root Session's saved Team selection as its `agentTeam` projection publishes it. */
interface TeamModeProjection {
  /** Whether shared task tools and Team guidance are enabled for the tree. */
  readonly enabled: boolean
}

/** Child program-status registration queued before `startTerminal` builds the terminal session. */
interface PendingChildProgramStatus {
  readonly id: string
  latest: TerminalChildProgramStatus | undefined
  attached: TerminalProgramStatusHandle | undefined
}

/** A startup or in-flight failure the terminal reports before exiting. */
export class TerminalApp {
  private readonly ctx: Context
  private config: ResolvedConfig
  private stderrCapture: StderrCapture | undefined
  private onboarding: OnboardingPanel | undefined
  private onboardingOverlay: OverlayHandle | undefined
  private onboardingAttempted = false
  private accountPanel: AccountPanel | undefined
  private accountQuery: AbortController | undefined
  private accountRequest = 0
  private accountTimeoutMs = ACCOUNT_QUERY_TIMEOUT_MS
  private updateResult: TuiUpdateCheck | undefined
  private updatePending: Promise<void> | undefined
  private pluginPanel: PluginPanel | undefined
  private pluginTab: PluginTab = 'session'
  private pluginRequest = 0
  private readonly appExit: AppExit
  private readonly palette: Palette
  private readonly modal = new ModalHost()
  private readonly disposers: (() => void)[] = []
  private terminal: TerminalSession | undefined
  private tui: TUI | undefined
  private editor: PromptEditor | undefined
  private transcript: TerminalTranscript | undefined
  private footer: Footer | undefined
  private status: StatusModel | undefined
  private composer: Composer | undefined
  private catalog: TuiModelCatalog | undefined
  private autocomplete: TerminalAutocompleteProvider | undefined
  private bottom: BottomPanel | undefined
  private bottomList: BottomList | undefined
  private queuePanel: QueuePanel | undefined
  private completion: CompletionController | undefined
  private configPanel: ConfigPanel | undefined
  private dockOverlay: DockSurface | undefined
  private dockVisible = false
  private pendingImages: import('@deepseek-ai/dsh-llm').ContentBlock[] = []
  private markdownTheme: MarkdownTheme | undefined
  private started = false
  private activeSessionId: SessionId
  private agent: Agent | undefined
  private selection: ModelSelectionRef | undefined
  private animation: ReturnType<typeof setInterval> | undefined
  private lastSeq = -1
  private lastDoubleEsc: { readonly action: DoubleEscapeAction; readonly at: number } | undefined
  private wheelEvents = 0
  private lastWheelAt: number | undefined
  private terminalFocused: boolean | undefined
  private inlineAnchor: BottomAnchor | undefined
  private disposed = false
  private exiting = false
  private switchingSessions = false
  private replayingHistory = false
  private unseenTurnOutcome: { readonly state: 'done' | 'error'; readonly message?: string } | undefined
  private bashMode: BashMode | null = null
  private activeBash: ActiveBashRun | undefined
  private readonly btw: BtwController
  private btwCard: BtwCard | undefined
  private btwVisible = false
  private btwExpanded = false
  private readonly createTerminal: () => TerminalSession
  private readonly contributedStrips: Component[] = []
  private readonly pendingCommands: TerminalCommand[] = []
  private readonly contributedCommandDisposers = new Map<TerminalCommand, () => void>()
  private readonly pendingProgramStatuses = new Map<string, PendingChildProgramStatus>()

  /**
   * @param ctx - host context carrying every service the terminal consumes.
   * @param config - resolved terminal configuration.
   * @param appExit - launcher exit request.
   * @param createTerminal - terminal factory; tests supply a headless terminal.
   */
  constructor(
    ctx: Context,
    config: ResolvedConfig,
    appExit: AppExit,
    createTerminal?: () => TerminalSession,
  ) {
    this.ctx = ctx
    this.config = config
    this.activeSessionId = config.sessionId
    this.appExit = appExit
    this.createTerminal = createTerminal ?? (() => createTerminalSession(undefined, {
      screen: config.screen,
      programStatus: config.programStatus,
    }))
    this.palette = createPalette(config.color)
    this.btw = new BtwController(() => {
      this.syncBtw()
      this.updateActivity()
    })
  }

  /**
   * Apply a committed volatile configuration update without restarting the terminal.
   * The Session identity and renderer mode are fixed for one launch; every other
   * display field updates in place.
   * @param next - fresh resolved configuration.
   */
  applyConfig(next: ResolvedConfig): void {
    if (this.disposed || next.sessionId !== this.config.sessionId) return
    const previous = this.config
    this.config = next
    if (next.color !== previous.color) this.palette.setColor(next.color)
    if (next.animation !== previous.animation) {
      if (next.animation) this.startAnimation()
      else this.stopAnimation()
    }
    this.transcript?.setPreviewLines(next.previewLines)
    this.transcript?.setWindowBlocks(next.screen === 'inline' ? Number.MAX_SAFE_INTEGER : next.windowBlocks)
    const presentationChanged = next.transcriptView !== previous.transcriptView
      || next.collapseTiming !== previous.collapseTiming
      || next.foldedReplies !== previous.foldedReplies
    if (next.transcriptView !== previous.transcriptView) this.transcript?.setTranscriptView(next.transcriptView)
    if (next.collapseTiming !== previous.collapseTiming) this.transcript?.setCollapseTiming(next.collapseTiming)
    if (next.foldedReplies !== previous.foldedReplies) this.transcript?.setFoldedReplies(next.foldedReplies)
    if (next.locale !== previous.locale) setCopyLocale(resolveLocale(next.locale))
    if (next.locale !== previous.locale || next.color !== previous.color) this.syncComposerAppearance()
    if (next.title !== previous.title) this.tui?.terminal.setTitle(this.titleLine())
    if (next.programStatus !== previous.programStatus) {
      this.terminal?.programStatus?.setMode(next.programStatus)
      this.updateActivity()
    }
    if (presentationChanged && this.transcript !== undefined && this.tui !== undefined) this.redrawTranscript()
    else this.tui?.requestRender()
  }

  /** Stop the running-status animation, if started. */
  private stopAnimation(): void {
    if (this.animation === undefined) return
    clearInterval(this.animation)
    this.animation = undefined
  }

  /**
   * Whether the application has begun disposal.
   * @returns whether disposal started.
   */
  private isDisposed(): boolean {
    return this.disposed
  }

  /** Begin the asynchronous startup sequence. */
  start(): void {
    void this.run().catch((error: unknown) => { this.fail(error) })
  }

  /**
   * Add one contributed strip above the composer.
   * @param component - strip component; zero rendered lines stays hidden.
   * @returns disposer removing it.
   */
  registerStrip(component: Component): () => void {
    this.contributedStrips.push(component)
    this.tui?.requestRender()
    return () => {
      const index = this.contributedStrips.indexOf(component)
      if (index >= 0) this.contributedStrips.splice(index, 1)
      this.tui?.requestRender()
    }
  }

  /**
   * Register one contributed slash command.
   * @param command - command definition.
   * @returns disposer removing it.
   */
  registerCommand(command: TerminalCommand): () => void {
    const composer = this.composer
    if (composer === undefined) {
      if (this.pendingCommands.some(pending => pending.name === command.name)) {
        throw new TuiError('TUI_COMMAND_EXISTS', `terminal-ui: command "/${command.name}" is already registered`)
      }
      this.pendingCommands.push(command)
      return () => {
        const index = this.pendingCommands.indexOf(command)
        if (index >= 0) this.pendingCommands.splice(index, 1)
        this.contributedCommandDisposers.get(command)?.()
        this.contributedCommandDisposers.delete(command)
      }
    }
    const dispose = composer.registerCommand(command)
    this.contributedCommandDisposers.set(command, dispose)
    return () => {
      dispose()
      this.contributedCommandDisposers.delete(command)
    }
  }

  /**
   * Claim one OSC 7501 child status record (`id`) beneath the root record.
   * Registrations submitted before `startTerminal()` are validated immediately
   * and attached once the terminal session is created.
   * @param id - `/`‑separated OSC 7501 record path.
   * @param initial - optional initial child status.
   * @returns handle updating the child record and clearing it on disposal.
   */
  registerProgramStatus(id: string, initial?: TerminalChildProgramStatus): TerminalProgramStatusHandle {
    const controller = this.terminal?.programStatus
    if (controller !== undefined) {
      return controller.registerChild(id, initial)
    }
    if (!isValidProgramStatusId(id)) {
      throw new TuiError(
        'TUI_INVALID_PROGRAM_STATUS_ID',
        `terminal-ui: invalid OSC 7501 record id "${id}" (expected 1..8 "/" segments of [A-Za-z0-9_.+-]{1,32} within 128 bytes)`,
      )
    }
    if (this.pendingProgramStatuses.has(id)) {
      throw new TuiError(
        'TUI_PROGRAM_STATUS_ID_EXISTS',
        `terminal-ui: OSC 7501 record id "${id}" is already registered`,
      )
    }
    const entry: PendingChildProgramStatus = { id, latest: initial, attached: undefined }
    this.pendingProgramStatuses.set(id, entry)
    let disposed = false
    return {
      id,
      update: (status) => {
        if (disposed) return
        entry.latest = status
        entry.attached?.update(status)
      },
      dispose: () => {
        if (disposed) return
        disposed = true
        this.pendingProgramStatuses.delete(id)
        entry.attached?.dispose()
        entry.attached = undefined
      },
    }
  }

  /**
   * Present one contributed component as the dock.
   * @param component - component owning dock input.
   * @param close - releases the dock.
   */
  openDock(component: TerminalDockComponent, close: () => void): void {
    this.setDockOverlay({
      component,
      handleInput: (data) => { component.handleInput(data); this.tui?.requestRender() },
      close: () => {
        close()
        this.setDockOverlay(undefined)
      },
    })
  }

  /** Release the contribution-owned dock. */
  closeDock(): void {
    this.setDockOverlay(undefined)
  }

  /**
   * Replace the composer text.
   * @param text - new editor content.
   */
  setEditorText(text: string): void {
    this.editor?.setText(text)
    this.tui?.requestRender()
  }

  /**
   * Append one terminal-only notice.
   * @param text - notice text.
   */
  notice(text: string): void {
    this.transcript?.notice(text)
  }

  /**
   * The terminal style table shared with contributed surfaces.
   * @returns the active palette.
   */
  get paletteTable(): Palette {
    return this.palette
  }

  /**
   * The presented root Agent.
   * @returns the Agent, or undefined before it exists.
   */
  currentAgent(): Agent | undefined {
    return this.agent
  }

  /** Ask the renderer for a frame. */
  requestRender(): void {
    this.tui?.requestRender()
  }

  /**
   * Stop every registration and restore the terminal; safe to call more than once.
   * @param fatalErrorMessage - when set by {@link fail}, emits a surviving `state=error` record after screen teardown.
   */
  dispose(fatalErrorMessage?: string): void {
    if (this.disposed) return
    this.disposed = true
    if (this.animation !== undefined) {
      clearInterval(this.animation)
      this.animation = undefined
    }
    this.activeBash?.cancel()
    this.activeBash = undefined
    this.btw.reset()
    this.modal.cancelCurrent()
    this.pendingProgramStatuses.clear()
    for (const dispose of this.disposers.splice(0)) {
      try {
        dispose()
      } catch (error: unknown) {
        // A disposer failure must not prevent terminal restoration; the
        // launcher's shutdown path reports the remaining diagnostics.
        void error
      }
    }
    this.status?.dispose()
    this.stderrCapture?.uninstall()
    this.stderrCapture = undefined
    if (fatalErrorMessage === undefined) {
      try {
        if (this.terminal?.programStatus !== undefined) {
          this.terminal.programStatus.clearAll()
        } else {
          this.terminal?.terminal.setProgramStatus({ state: 'clear', app: 'dsh' })
        }
      } catch (error: unknown) {
        void error
      }
      if (this.started) this.terminal?.stop()
      return
    }
    if (this.started) this.terminal?.stop()
    try {
      if (this.terminal?.programStatus !== undefined) {
        this.terminal.programStatus.emitFatalError(fatalErrorMessage)
      } else {
        this.terminal?.terminal.setProgramStatus({ state: 'error', app: 'dsh', message: fatalErrorMessage })
      }
    } catch (error: unknown) {
      void error
    }
  }

  /**
   * Report one failure and request a failing exit.
   * @param error - the failure to report.
   */
  private fail(error: unknown): void {
    const message = error instanceof Error ? error.message : String(error)
    this.dispose(message)
    process.stderr.write(`dsh: ${message}\n`)
    if (!this.exiting) {
      this.exiting = true
      this.appExit(1)
    }
  }

  /** Resolve the composed Agent, build the interface, and replay history. */
  private async run(): Promise<void> {
    await this.ctx.get('loader')?.await()
    if (this.disposed) return
    const agent = await this.waitForAgent()
    if (agent === undefined || this.isDisposed()) return
    this.bindAgent(agent)
    this.selection = bindModelSelection(agent, initialSelection(agent))
    this.startTerminal(agent)
    this.subscribe()
    this.startAnimation()
    void this.ensureCatalog()
    await this.observeHistory(agent)
    if (this.isDisposed()) return
    this.started = true
    this.stderrCapture = new StderrCapture((line) => { this.transcript?.notice(line) })
    this.stderrCapture.install()
    this.syncComposerAppearance()
    this.tui?.start()
    this.updateActivity()
    if (this.editor !== undefined && !this.hasExclusiveDock()) this.tui?.setFocus(this.editor)
    void this.maybeOnboard()
    void this.checkForUpdates()
  }

  /**
   * Wait for the live root Agent of the configured Session.
   * @returns the Agent, or undefined when the application is disposed first.
   */
  private async waitForAgent(): Promise<Agent | undefined> {
    const existing = this.ctx.agents.get(this.config.sessionId)
    if (existing !== undefined) return existing
    return await new Promise<Agent | undefined>((resolve) => {
      let settled = false
      const finish = (agent: Agent | undefined): void => {
        if (settled) return
        settled = true
        resolve(agent)
      }
      const stop = this.ctx.on('agent/created', ({ agent }) => {
        if (agent.session.id !== this.config.sessionId) return
        stop()
        finish(agent)
      })
      this.disposers.push(() => {
        stop()
        finish(undefined)
      })
    })
  }

  /**
   * Bind the presented Agent to the transcript.
   * @param agent - the live root Agent.
   */
  private bindAgent(agent: Agent): void {
    this.agent = agent
    this.transcript?.setAgent(agent)
  }

  /**
   * Open the first-run setup flow when no usable model credential exists.
   *
   * Compositions without the credential or account seam (including headless
   * tests) never see the flow.
   */
  private async maybeOnboard(): Promise<void> {
    if (this.onboardingAttempted || this.disposed) return
    this.onboardingAttempted = true
    const credentials = this.ctx.get('credentials')
    const account = this.ctx.get('deepseekAccount')
    if (credentials === undefined && account === undefined) return
    if (account !== undefined) {
      try {
        if ((await account.getState()).status === 'credential-stored' && await this.selectStoredAccountModel()) return
      } catch (error: unknown) {
        // The account view is advisory here; the flow reports the real failure.
        void error
      }
    }
    if (credentials !== undefined) {
      try {
        if (await credentials.resolve(credentialRef('DEEPSEEK_API_KEY')) !== undefined) return
      } catch (error: unknown) {
        // A broken credential file is a setup problem; offer the flow instead of exiting.
        void error
      }
    }
    const catalog = await this.ensureCatalog()
    if (catalog !== undefined && catalog.rows.length > 0) return
    this.openOnboarding()
  }

  /**
   * Select the stored account route when its model catalog is available.
   * @returns whether one model was selected.
   */
  private async selectStoredAccountModel(): Promise<boolean> {
    try {
      const catalog = await loadTuiModelCatalog(this.ctx)
      const row = preferredRows(catalog.rows, 'deepseek-account')[0]
      if (row === undefined) return false
      await this.applyOnboardingModel(row)
      return true
    } catch {
      return false
    }
  }

  /** Check the release feed once in the background without blocking startup. */
  private async checkForUpdates(): Promise<void> {
    if (this.updateResult !== undefined || this.disposed) return
    if (this.updatePending !== undefined) return this.updatePending
    const pending = (async () => {
      const result = await checkForTuiUpdate({ env: process.env })
      if (this.disposed) return
      this.updateResult = result
      if (result.status === 'available') {
        this.transcript?.notice(`${copy.update.available(result.update.release.version, result.update.command)} ${copy.update.detailsHint}`)
      }
    })().finally(() => { this.updatePending = undefined })
    this.updatePending = pending
    await pending
  }

  /** Show the newest release notes or the reason no update is available. */
  private async showUpdate(): Promise<void> {
    if (this.disposed) return
    if (this.updateResult === undefined) {
      this.transcript?.notice(copy.update.checking)
      await this.checkForUpdates()
    }
    const result = this.updateResult
    if (result?.status === 'available') {
      this.showText(copy.update.title(result.update.release.version), updateDetailLines(result.update), 16)
      return
    }
    if (result?.status === 'current') {
      this.transcript?.notice(copy.update.upToDate)
      return
    }
    if (result?.status === 'unsupported') {
      this.transcript?.notice(copy.update.unsupported)
      return
    }
    this.transcript?.notice(copy.update.unavailable)
  }

  /**
   * Open plugin management or dispatch one plugin-management argument.
   * @param argument - empty to open the dock, or `session`, `global`, `add`, `remove`, `enable`, `disable`.
   */
  private async pluginCommand(argument: string | undefined): Promise<void> {
    const manager = this.ctx.get('pluginManager')
    if (manager === undefined) {
      this.transcript?.notice(copy.plugin.unavailable)
      return
    }
    const text = argument?.trim() ?? ''
    if (text === '') {
      this.openPluginPanel('session')
      return
    }
    const [verb = '', ...rest] = text.split(/\s+/u)
    const target = rest.join(' ')
    switch (verb.toLowerCase()) {
      case 'session':
        this.openPluginPanel('session')
        return
      case 'global':
        this.openPluginPanel('global')
        return
      case 'add':
      case 'install':
        if (target === '') {
          this.transcript?.notice(copy.plugin.usage)
          return
        }
        await this.installPlugin(target)
        return
      case 'remove':
        if (target === '') {
          this.transcript?.notice(copy.plugin.usage)
          return
        }
        await this.removePlugin(target)
        return
      case 'enable':
      case 'disable':
        if (target === '') {
          this.transcript?.notice(copy.plugin.usage)
          return
        }
        await this.setPluginBundleEnabled(target, verb.toLowerCase() === 'enable')
        return
      default:
        this.transcript?.notice(copy.plugin.usage)
    }
  }

  /**
   * Open the plugin dock on one tab.
   * @param tab - Session-mounted plugins or profile bundles.
   */
  private openPluginPanel(tab: PluginTab): void {
    const manager = this.ctx.get('pluginManager')
    if (manager === undefined) {
      this.transcript?.notice(copy.plugin.unavailable)
      return
    }
    this.pluginTab = tab
    const panel = new PluginPanel({
      palette: this.palette,
      actions: {
        switchTab: (next) => { this.openPluginPanel(next) },
        toggle: (row) => { void this.togglePluginRow(row) },
        refresh: () => { void this.refreshPluginPanel() },
        close: () => { this.closePluginPanel() },
        requestRender: () => { this.tui?.requestRender() },
      },
    })
    this.pluginPanel = panel
    this.setDockOverlay({
      component: panel,
      handleInput: (data) => { panel.handleInput(data) },
      close: () => { this.closePluginPanel() },
    })
    void this.refreshPluginPanel()
  }

  /** Close the plugin dock. */
  private closePluginPanel(): void {
    this.pluginPanel = undefined
    this.setDockOverlay(undefined)
  }

  /** @param value - localized text or its English fallback. @returns the active-language string. */
  private pluginText(value: string | { readonly en: string; readonly [locale: string]: string } | undefined): string | undefined {
    if (value === undefined) return undefined
    if (typeof value === 'string') return value
    return value[resolveLocale(this.config.locale)] ?? value.en
  }

  /** Load the active plugin tab into the visible dock. */
  private async refreshPluginPanel(): Promise<void> {
    const manager = this.ctx.get('pluginManager')
    const panel = this.pluginPanel
    if (manager === undefined || panel === undefined) return
    const request = ++this.pluginRequest
    panel.setView({ tab: this.pluginTab, rows: [], status: copy.plugin.loading })
    try {
      const rows: PluginPanelRow[] = this.pluginTab === 'session'
        ? (await manager.listPlugins()).map((plugin) => {
          const description = this.pluginText(plugin.meta?.description)
          return {
            id: `plugin:${plugin.entryId}`,
            kind: 'plugin',
            target: plugin.entryId,
            label: this.pluginText(plugin.meta?.title) ?? plugin.moduleName,
            enabled: plugin.enabled,
            readOnly: plugin.readOnlyReason !== undefined,
            value: plugin.enabled ? copy.plugin.on : copy.plugin.off,
            ...(description === undefined ? {} : { description }),
            ...(plugin.fiberPhase === 'failed' ? { marker: 'failed' } : {}),
          }
        })
        : (await manager.listBundles())
          .filter(bundle => bundle.installed || bundle.enabled || bundle.optional)
          .map((bundle) => {
            const description = bundle.description
            return {
              id: `bundle:${bundle.name}`,
              kind: 'bundle',
              target: bundle.name,
              label: this.pluginText(bundle.meta?.title) ?? bundle.name,
              enabled: bundle.enabled,
              readOnly: bundle.readOnlyReason !== undefined,
              value: bundle.enabled ? copy.plugin.on : copy.plugin.off,
              ...(description === undefined ? {} : { description }),
              ...(bundle.optional ? { marker: copy.plugin.optional } : {}),
            }
          })
      if (request !== this.pluginRequest || this.pluginPanel !== panel) return
      panel.setView({ tab: this.pluginTab, rows })
    } catch (error: unknown) {
      if (request !== this.pluginRequest || this.pluginPanel !== panel) return
      panel.setView({ tab: this.pluginTab, rows: [], error: copy.plugin.failed(error instanceof Error ? error.message : String(error)) })
    }
  }

  /**
   * Toggle one plugin entry or profile bundle.
   * @param row - selected plugin dock row.
   */
  private async togglePluginRow(row: PluginPanelRow): Promise<void> {
    const manager = this.ctx.get('pluginManager')
    if (manager === undefined) return
    try {
      const result = row.kind === 'plugin'
        ? await manager.setPluginEnabled(brandString<PluginEntryId>(row.target), !row.enabled)
        : await manager.setBundleEnabled(row.target, !row.enabled)
      if (result.application === 'restart-required') this.transcript?.notice(copy.plugin.restartRequired)
      else if (result.application === 'applied') this.transcript?.notice(copy.plugin.applied(row.label))
      else this.transcript?.notice(copy.plugin.failed(result.application))
      await this.refreshPluginPanel()
    } catch (error: unknown) {
      this.transcript?.notice(copy.plugin.failed(error instanceof Error ? error.message : String(error)))
    }
  }

  /** @param spec - package spec forwarded by `/plugin add`. */
  private async installPlugin(spec: string): Promise<void> {
    const manager = this.ctx.get('pluginManager')
    if (manager === undefined) return
    try {
      const result = await manager.installBundle(spec)
      if (result.application === 'restart-required') this.transcript?.notice(copy.plugin.restartRequired)
      else if (result.application === 'applied') this.transcript?.notice(copy.plugin.installed(spec))
      else if (result.packageResult?.kind === 'pnpm-missing') this.transcript?.notice(copy.plugin.pnpmMissing)
      else this.transcript?.notice(copy.plugin.failed(result.application))
      await this.refreshPluginPanel()
    } catch (error: unknown) {
      this.transcript?.notice(copy.plugin.failed(error instanceof Error ? error.message : String(error)))
    }
  }

  /** @param name - bundle package name removed by `/plugin remove`. */
  private async removePlugin(name: string): Promise<void> {
    const manager = this.ctx.get('pluginManager')
    if (manager === undefined) return
    try {
      const result = await manager.removeBundle(name)
      if (result.application === 'restart-required') this.transcript?.notice(copy.plugin.restartRequired)
      else if (result.application === 'applied') this.transcript?.notice(copy.plugin.removed(name))
      else if (result.packageResult?.kind === 'pnpm-missing') this.transcript?.notice(copy.plugin.pnpmMissing)
      else this.transcript?.notice(copy.plugin.failed(result.application))
      await this.refreshPluginPanel()
    } catch (error: unknown) {
      this.transcript?.notice(copy.plugin.failed(error instanceof Error ? error.message : String(error)))
    }
  }

  /**
   * Enable or disable one profile bundle by name.
   * @param name - bundle package name.
   * @param enabled - requested activation state.
   */
  private async setPluginBundleEnabled(name: string, enabled: boolean): Promise<void> {
    const manager = this.ctx.get('pluginManager')
    if (manager === undefined) return
    try {
      const result = await manager.setBundleEnabled(name, enabled)
      if (result.application === 'restart-required') this.transcript?.notice(copy.plugin.restartRequired)
      else if (result.application === 'applied') this.transcript?.notice(copy.plugin.applied(name))
      else this.transcript?.notice(copy.plugin.failed(result.application))
      await this.refreshPluginPanel()
    } catch (error: unknown) {
      this.transcript?.notice(copy.plugin.failed(error instanceof Error ? error.message : String(error)))
    }
  }

  /** Present the interactive account dock. */
  private openAccountPanel(): void {
    const account = this.ctx.get('deepseekAccount')
    if (account === undefined) {
      this.transcript?.notice(copy.account.unavailable)
      return
    }
    /* v8 ignore next 4 -- the dock owns input while open, so a second command cannot reach this branch */
    if (this.accountPanel !== undefined) {
      void this.refreshAccount()
      return
    }
    const panel = new AccountPanel({
      palette: this.palette,
      actions: {
        refresh: () => { void this.refreshAccount() },
        signIn: () => { void this.startAccountSignIn() },
        signOut: () => { void this.signOutAccount() },
        /* v8 ignore next -- platform browser launching is not exercised by headless tests */
        openUsage: (url) => { openBrowserUrl(url) },
        /* v8 ignore next -- platform browser launching is not exercised by headless tests */
        openTopUp: (url) => { openBrowserUrl(url) },
        close: () => { this.closeAccountPanel() },
        cancel: () => {
          this.accountQuery?.abort()
          this.accountQuery = undefined
          void this.refreshAccount()
        },
        requestRender: () => { this.tui?.requestRender() },
      },
    })
    this.accountPanel = panel
    this.setDockOverlay({
      component: panel,
      handleInput: (data) => { panel.handleInput(data) },
      /* v8 ignore next -- this close path is the dock surface's own cancel route */
      close: () => { this.closeAccountPanel() },
    })
    void this.refreshAccount()
  }

  /** Close the account dock and cancel its pending query. */
  private closeAccountPanel(): void {
    this.accountQuery?.abort()
    this.accountQuery = undefined
    this.accountPanel = undefined
    this.setDockOverlay(undefined)
    this.updateActivity()
  }

  /**
   * Load the account state, profile, and wallets into the visible panel.
   * A profile or wallet failure degrades one section instead of hiding the rest.
   */
  private async refreshAccount(): Promise<void> {
    const account = this.ctx.get('deepseekAccount')
    const panel = this.accountPanel
    /* v8 ignore next -- the panel closes before this method can run without both services */
    if (account === undefined || panel === undefined) return
    const request = ++this.accountRequest
    this.accountQuery?.abort()
    const controller = new AbortController()
    this.accountQuery = controller
    panel.setView({ status: 'loading', canSignIn: true })
    try {
      const state = await withAccountTimeout(account.getState(), controller.signal, this.accountTimeoutMs)
      /* v8 ignore next -- a newer request or closed panel supersedes this one */
      if (request !== this.accountRequest || this.accountPanel !== panel) return
      if (state.status === 'signed-out') {
        panel.setView({ status: 'signed-out', canSignIn: true, links: state.links })
        return
      }
      const client = accountClientMetadata(this.config.locale)
      const [profile, balance] = await Promise.all([
        settle(account.getProfile(client), controller.signal, this.accountTimeoutMs),
        settle(account.getBalance(client), controller.signal, this.accountTimeoutMs),
      ])
      /* v8 ignore next -- a newer request or closed panel supersedes this one */
      if (request !== this.accountRequest || this.accountPanel !== panel) return
      if (profile.ok && profile.value === null) {
        panel.setView({ status: 'signed-out', canSignIn: true, links: state.links })
        return
      }
      const profileValue = profile.ok && profile.value?.status === 'ready' ? profile.value.value : null
      const balanceValue = balance.ok && balance.value?.status === 'ready' ? balance.value : null
      panel.setView({
        status: 'signed-in',
        canSignIn: true,
        profile: profileValue,
        ...(profileValue === null ? { profileFailed: true } : {}),
        ...(balanceValue === null
          ? { balanceFailed: true }
          : { wallets: balanceValue.value, bonusWallets: balanceValue.bonusWallets }),
        ...(balanceValue === null ? {} : { balanceFailed: false }),
        links: state.links,
      })
    } catch (error: unknown) {
      /* v8 ignore next -- a newer request or closed panel supersedes this one */
      if (request !== this.accountRequest || this.accountPanel !== panel) return
      panel.setView({ status: 'error', canSignIn: true, error: this.accountError(error) })
    } finally {
      /* v8 ignore next -- a superseding request already installed a newer controller */
      if (this.accountQuery === controller) this.accountQuery = undefined
    }
  }

  /** Start browser sign-in or re-login from the account dock. */
  private async startAccountSignIn(): Promise<void> {
    const account = this.ctx.get('deepseekAccount')
    const panel = this.accountPanel
    /* v8 ignore next -- both services are present while the account dock is open */
    if (account === undefined || panel === undefined) return
    const previous = panel.currentView()
    this.accountQuery?.abort()
    const controller = new AbortController()
    this.accountQuery = controller
    panel.setView({ ...previous, canSignIn: true, login: { phase: 'starting' }, busy: undefined, error: undefined })
    this.updateActivity()
    try {
      await signInWithAccount(this.ctx, {
        locale: this.config.locale,
        signal: controller.signal,
        onUpdate: (update) => {
          /* v8 ignore next -- closing the dock supersedes the attempt */
          if (this.accountPanel === panel) {
            panel.setView({ ...previous, canSignIn: true, login: update, busy: undefined, error: undefined })
            this.updateActivity()
          }
        },
      })
      /* v8 ignore next -- closing the dock supersedes the completed attempt */
      if (this.accountPanel !== panel) return
      this.transcript?.notice(copy.account.signedInNotice)
      await this.refreshAccount()
    } catch (error: unknown) {
      /* v8 ignore next -- closing the dock supersedes the failed attempt */
      if (this.accountPanel !== panel) return
      if (error instanceof AccountLoginError && error.code === 'cancelled') {
        await this.refreshAccount()
        return
      }
      panel.setView({ status: 'error', canSignIn: true, error: this.accountError(error) })
    } finally {
      if (this.accountQuery === controller) this.accountQuery = undefined
      this.updateActivity()
    }
  }

  /** Sign out from the account dock and fall back from an account-only model route. */
  private async signOutAccount(): Promise<void> {
    const account = this.ctx.get('deepseekAccount')
    const panel = this.accountPanel
    /* v8 ignore next -- both services are present while the account dock is open */
    if (account === undefined || panel === undefined) return
    const previous = panel.currentView()
    panel.setView({ ...previous, canSignIn: true, busy: copy.account.working, error: undefined })
    try {
      await account.signOut(accountClientMetadata(this.config.locale))
      /* v8 ignore next -- closing the dock supersedes the completed sign-out */
      if (this.accountPanel !== panel) return
      this.transcript?.notice(copy.account.signedOutNotice)
      await this.refreshAccount()
    } catch (error: unknown) {
      /* v8 ignore next -- closing the dock supersedes the failed sign-out */
      if (this.accountPanel === panel) panel.setView({ status: 'error', canSignIn: true, error: this.accountError(error) })
    }
  }

  /**
   * Turn one account failure into user-facing text.
   * @param error - thrown account, network, or timeout failure.
   * @returns localized copy.
   */
  private accountError(error: unknown): string {
    if (error instanceof AccountLoginError) {
      return copy.onboarding.accountFailures[error.code] ?? copy.account.failed(error.message)
    }
    if (error instanceof AccountQueryTimeoutError) return copy.account.timeout
    return copy.account.failed(error instanceof Error ? error.message : String(error))
  }

  /** Present the first-run setup overlay. */
  private openOnboarding(): void {
    if (this.disposed || this.tui === undefined || this.onboarding !== undefined) return
    const credentials = this.ctx.get('credentials')
    const account = this.ctx.get('deepseekAccount')
    const panel = new OnboardingPanel({
      palette: this.palette,
      /* v8 ignore next -- the TUI is created before any setup overlay opens */
      rows: () => this.tui?.terminal.rows ?? 24,
      actions: {
        canSignIn: account !== undefined,
        signIn: async (update, signal) => {
          try {
            const result = await signInWithAccount(this.ctx, { locale: this.config.locale, onUpdate: update, signal })
            const rows = await this.loadOnboardingModels('deepseek-account')
            if (result.profile?.name !== null && result.profile?.name !== undefined) {
              this.transcript?.notice(copy.onboarding.accountSuccess(result.profile.name))
            } else {
              this.transcript?.notice(copy.onboarding.accountSuccessUnknown)
            }
            return rows
          } catch (error: unknown) {
            if (error instanceof AccountLoginError) throw error
            throw new AccountLoginError('failed', error instanceof Error ? error.message : String(error))
          }
        },
        saveApiKey: async (key) => {
          if (credentials === undefined) throw new TuiError('TUI_COMPOSITION_MISSING', 'the credential store is not composed')
          await credentials.set(credentialRef('DEEPSEEK_API_KEY'), key)
          return await this.loadOnboardingModels('deepseek-official')
        },
        chooseModel: async (row) => {
          await this.applyOnboardingModel(row)
          this.closeOnboarding()
        },
        skip: () => { this.closeOnboarding() },
        requestRender: () => {
          this.updateActivity()
          this.tui?.requestRender()
        },
      },
    })
    this.onboarding = panel
    this.onboardingOverlay = this.tui.showOverlay(panel, {
      width: '100%',
      maxHeight: '100%',
      anchor: 'center',
      margin: 0,
      nonCapturing: true,
    })
    this.updateActivity()
    this.tui.requestRender()
  }

  /**
   * Load the models of one provider, preferring DeepSeek Flash.
   * @param provider - provider route to list.
   * @returns ordered rows; throws when the provider exposes none.
   */
  private async loadOnboardingModels(provider: string): Promise<readonly TuiModelRow[]> {
    this.catalog = undefined
    const catalog = await loadTuiModelCatalog(this.ctx)
    this.catalog = catalog
    const rows = preferredRows(catalog.rows, provider)
    if (rows.length === 0) {
      const failure = catalog.failures.find(item => item.provider === provider)
      throw new TuiError('TUI_ONBOARDING_FAILED', failure?.message ?? copy.onboarding.apiKeyInvalid)
    }
    return rows
  }

  /**
   * Select one discovered model and persist it as the default for later sessions.
   * @param row - chosen catalog row.
   */
  private async applyOnboardingModel(row: TuiModelRow): Promise<void> {
    const selection: ModelSelection = {
      provider: row.provider,
      model: row.model,
      ...(row.defaultEffort === undefined ? {} : { reasoningEffort: ReasoningEffortId(row.defaultEffort) }),
    }
    /* v8 ignore next -- setup runs only after run() installs the selection */
    if (this.selection !== undefined) this.selection.current = selection
    const defaults = this.ctx.get('agentDefaultModel')
    if (defaults !== undefined) await defaults.saveSelection(selection)
    this.catalog = undefined
    this.footer?.invalidate()
    this.transcript?.notice(copy.onboarding.connected(row.providerName, row.name))
    this.tui?.requestRender()
  }

  /** Hide the setup overlay and restore input focus to the composer. */
  private closeOnboarding(): void {
    this.onboardingOverlay?.hide()
    this.onboardingOverlay = undefined
    this.onboarding = undefined
    this.updateActivity()
    /* v8 ignore next -- startTerminal creates the editor before setup opens */
    if (this.editor !== undefined) this.tui?.setFocus(this.editor)
    this.tui?.requestRender()
  }

  /**
   * Build the renderer, layout, composer, and interaction providers.
   * @param agent - the live root Agent.
   */
  private startTerminal(agent: Agent): void {
    const terminal = this.createTerminal()
    this.terminal = terminal
    terminal.programStatus?.setMode(this.config.programStatus)
    if (terminal.programStatus !== undefined) {
      for (const pending of this.pendingProgramStatuses.values()) {
        pending.attached = terminal.programStatus.registerChild(pending.id, pending.latest)
      }
      this.pendingProgramStatuses.clear()
    }
    const tui = terminal.tui
    this.tui = tui
    terminal.setInputInterceptor?.(data => this.interceptDockInput(data))
    tui.terminal.setTitle(this.config.title)
    const markdown = createMarkdownTheme(this.palette)
    this.markdownTheme = markdown
    const transcript = new TerminalTranscript({
      palette: this.palette,
      markdown,
      previewLines: this.config.previewLines,
      windowBlocks: this.config.screen === 'inline' ? Number.MAX_SAFE_INTEGER : this.config.windowBlocks,
      requestRender: () => { tui.requestRender() },
      findTool: name => this.ctx.tools.get(name, this.agent),
    })
    this.transcript = transcript
    transcript.setRenderWidth(tui.terminal.columns)
    transcript.setAgent(agent)
    transcript.setTranscriptView(this.config.transcriptView)
    transcript.setCollapseTiming(this.config.collapseTiming)
    transcript.setFoldedReplies(this.config.foldedReplies)
    const selection = this.selection
    /* v8 ignore next -- run() installs the selection before this renderer is built */
    if (selection === undefined) throw /* plain-error: TerminalApp.run installs this.selection before startTerminal runs. */ new Error('terminal-ui: model selection was not installed before the renderer started')
    const status = new StatusModel({
      ctx: this.ctx,
      agent: () => this.agent,
      selection,
      config: this.config,
      animation: () => this.config.animation,
      effort: () => this.effectiveEffort(),
      reasoning: () => this.transcript?.transcriptView() ?? 'standard',
      cards: () => this.transcript?.cardsMode() ?? 'collapsed',
      turnStartedAt: () => transcript.turnStartedAt(),
      requestRender: () => {
        this.syncComposerAppearance()
        tui.requestRender()
      },
    })
    this.status = status
    this.modal.onChange = () => { this.updateActivity() }
    const footer = new Footer(this.palette, () => status.snapshot())
    this.footer = footer
    const banner = new Banner(this.palette, {
      /* v8 ignore next -- run() installs a current selection before the banner can render */
      model: () => this.selection?.current?.model ?? '',
      sessionId: () => this.activeSessionId,
      cwd: () => status.snapshot().cwd,
    })
    const editor = new PromptEditor(
      tui,
      { borderColor: text => this.palette.border(text), selectList: createSelectListTheme(this.palette) },
      { prompt: `${this.palette.prompt('dsh>')} `, hint: this.palette.dim(copy.composer.idle) },
    )
    this.editor = editor
    const composer = new Composer({
      ctx: this.ctx,
      agent: () => this.agent,
      notice: (text) => { this.transcript?.notice(text) },
      busyEnter: () => this.config.busyEnter,
      expandPrompt: text => this.expandPrompt(text),
      isPlanModeActive: () => this.isPlanModeTargetActive(),
      onCommandSettled: () => {
        this.syncComposerAppearance()
        this.footer?.invalidate()
        tui.requestRender()
      },
      onPromptSubmitted: () => { this.transcript?.endDeferredFold() },
      choices: {
        efforts: () => this.effortChoices(),
        permissions: () => this.permissionChoices(),
      },
      local: {
        help: () => { this.showText(copy.panel.help, composer.helpLines()) },
        status: () => { this.showStatus() },
        model: () => { void this.openModelSelector() },
        clear: () => {
          this.unseenTurnOutcome = undefined
          this.transcript?.clear()
          this.updateActivity()
        },
        reasoning: (argument) => { this.setWorkDetails(argument) },
        cards: (argument) => { this.setCardsMode(argument) },
        effort: argument => this.setEffort(argument),
        permission: (argument) => { this.choosePermission(argument) },
        queue: argument => this.queuePrompt(argument),
        steer: argument => this.steerPrompt(argument),
        btw: (argument) => { this.btwCommand(argument) },
        config: () => { void this.openConfigPanel() },
        login: () => { this.openOnboarding() },
        account: () => { this.openAccountPanel() },
        update: () => { void this.showUpdate() },
        plugin: (argument) => { void this.pluginCommand(argument) },
        preset: (argument) => { void this.pickPreset(argument) },
        newSession: (argument) => { void this.newSessionCommand(argument) },
        sessions: () => { void this.openSessionsPanel() },
        resume: (argument) => { void this.resumeCommand(argument) },
        rewind: (argument) => { void this.rewindCommand(argument) },
        terminal: () => { this.showTerminalDiagnostics() },
        redraw: () => { tui.renderNow(true) },
        exit: () => { this.requestExit(0) },
      },
    })
    this.composer = composer
    editor.onSubmit = (line: string) => {
      editor.setText('')
      if (this.bashMode !== null) {
        const mode = this.bashMode
        this.setBashMode(null)
        if (line.trim() !== '') {
          const prefix = mode === 'local' ? '!!' : '!'
          editor.addToHistory(`${prefix}${line}`)
          this.runUserBash(mode, line)
        }
        return
      }
      const prefixed = parseLeadingBashCommand(line)
      if (prefixed !== undefined) {
        editor.addToHistory(line)
        this.runUserBash(prefixed.mode, prefixed.command)
        return
      }
      editor.addToHistory(line)
      composer.submit(line)
    }
    const transcriptHost: Component = {
      render: (width) => {
        transcript.setRenderWidth(width)
        return transcript.component.render(width)
      },
      invalidate: () => { transcript.component.invalidate() },
    }
    const transcriptView = isViewportTUI(tui)
      ? new ScrollView(transcriptHost, {
        follow: 'end',
        primary: true,
        overscroll: 'chain',
      })
      : transcriptHost
    const btwCard = new BtwCard({
      controller: this.btw,
      palette: this.palette,
      markdown,
      requestRender: () => { this.syncBtw() },
    })
    this.btwCard = btwCard
    const pending = new PendingStrip(this.palette, () => status.snapshot())
    const bottom = new BottomPanel(() => Math.max(16, tui.terminal.rows - 8))
    this.bottom = bottom
    this.bottomList = new BottomList(this.palette, () => { this.syncDock(); tui.requestRender() })
    this.queuePanel = new QueuePanel(this.palette, {
      steer: (item) => { this.steerQueued(item.id) },
      edit: (item) => { this.editQueued(item.id) },
      remove: (item) => { this.removeQueued(item.id) },
      close: () => { this.closeQueuePanel() },
    })
    this.completion = new CompletionController({
      provider: () => this.autocomplete,
      editor: () => this.editor,
      palette: this.palette,
      requestRender: () => { this.syncDock(); tui.requestRender() },
      submit: (line) => { editor.onSubmit?.(line) },
    })
    editor.onChange = () => { this.completion?.schedule() }
    for (const command of this.pendingCommands.splice(0)) {
      this.contributedCommandDisposers.set(command, composer.registerCommand(command))
    }
    const lower = new VStack([new ContributedStrips(this.contributedStrips), btwCard, pending, editor, bottom, footer])
    if (isViewportTUI(tui)) {
      tui.setLayoutRoot(new VStack([
        { component: banner, basis: 'auto' },
        { component: transcriptView, basis: 0, grow: 1, minSize: 1 },
        { component: lower, basis: 'auto' },
      ]))
    } else {
      const anchor = new BottomAnchor(new VStack([banner, transcriptView, lower]), () => tui.terminal.rows)
      this.inlineAnchor = anchor
      tui.addChild(anchor)
    }
    this.disposers.push(tui.addInputListener((data: string) => {
      this.acknowledgeInput(data)
      if (data !== '\x1b[I' && data !== '\x1b[O' && !matchesKey(data, 'escape')) {
        this.lastDoubleEsc = undefined
      }
      if (this.onboarding !== undefined) {
        this.lastDoubleEsc = undefined
        this.onboarding.handleInput(data)
        this.tui?.requestRender()
        return { consume: true }
      }
      if (matchesKey(data, 'ctrl+c')) {
        this.handleInterrupt()
        return { consume: true }
      }
      if (this.dockOverlay !== undefined) {
        this.lastDoubleEsc = undefined
        this.dockOverlay.handleInput(data)
        this.tui?.requestRender()
        return { consume: true }
      }
      if (this.configPanel !== undefined) {
        this.lastDoubleEsc = undefined
        this.configPanel.handleInput(data)
        this.tui?.requestRender()
        return { consume: true }
      }
      if (this.bottomList?.handleInput(data) === true) {
        this.lastDoubleEsc = undefined
        return { consume: true }
      }
      if (this.completion?.handleInput(data) === true) {
        this.lastDoubleEsc = undefined
        return { consume: true }
      }
      if ((this.editor?.getText() ?? '') === '') {
        if (data === '!' && this.bashMode === null) {
          this.setBashMode('context')
          return { consume: true }
        }
        if (data === '!' && this.bashMode === 'context') {
          this.setBashMode('local')
          return { consume: true }
        }
        if (matchesKey(data, 'backspace') && this.bashMode === 'local') {
          this.setBashMode('context')
          return { consume: true }
        }
        if (matchesKey(data, 'backspace') && this.bashMode === 'context') {
          this.setBashMode(null)
          return { consume: true }
        }
      }
      if (matchesKey(data, 'escape') && this.activeBash !== undefined) {
        this.lastDoubleEsc = undefined
        this.activeBash.cancel()
        return { consume: true }
      }
      if (matchesKey(data, 'escape') && this.bashMode !== null) {
        this.lastDoubleEsc = undefined
        this.cancelBashMode()
        return { consume: true }
      }
      if (!this.modal.hasActive()) {
        const composerEmpty = (this.editor?.getText() ?? '') === '' && this.bashMode === null
        if (this.btwCard?.handleKey(data, composerEmpty) === true) {
          this.lastDoubleEsc = undefined
          return { consume: true }
        }
      }
      if (this.bashMode === null && !this.modal.hasActive()) {
        const intent = this.filePasteIntent(data)
        if (intent !== undefined) {
          if (intent.kind === 'clipboard') void this.pasteFromClipboard()
          else void this.applyPastedFiles(intent.paths, intent.raw)
          return { consume: true }
        }
      }
      if (matchesKey(data, 'ctrl+enter')) {
        if (this.bashMode !== null) {
          this.editor?.onSubmit?.(this.editor.getText())
          return { consume: true }
        }
        const text = this.editor?.getText() ?? ''
        if (text.trim() !== '') {
          this.editor?.setText('')
          this.composer?.submit(text, this.config.busyEnter === 'queue' ? 'steer' : 'queue')
        } else if (this.agent?.status === 'running') {
          this.steerAllQueued()
        }
        return { consume: true }
      }
      if (matchesKey(data, 'escape') && this.terminal?.isFollowingEnd() === false) {
        this.lastDoubleEsc = undefined
        this.terminal.scrollToBottom()
        this.tui?.requestRender()
        return { consume: true }
      }
      if (matchesKey(data, 'escape') && !this.modal.hasActive()) {
        if (this.composerHasContent()) {
          if (this.pressDoubleEscape('clear')) this.clearComposerDraft()
          return { consume: true }
        }
        if (this.agent?.status === 'running') {
          this.lastDoubleEsc = undefined
          this.interruptTurn()
          return { consume: true }
        }
        if (this.pressDoubleEscape('rewind')) void this.rewindCommand(undefined)
        return { consume: true }
      }
      if (matchesKey(data, 'ctrl+o')) {
        this.setCardsMode(undefined, true)
        return { consume: true }
      }
      if (matchesKey(data, 'ctrl+r')) {
        this.setWorkDetails(undefined)
        return { consume: true }
      }
      if (matchesKey(data, 'ctrl+l')) {
        tui.renderNow(true)
        return { consume: true }
      }
      if (matchesKey(data, 'ctrl+v')) {
        void this.pasteFromClipboard()
        return { consume: true }
      }
      if (matchesKey(data, 'shift+tab')) {
        this.cyclePermission()
        return { consume: true }
      }
      if (matchesKey(data, 'ctrl+t')) {
        void this.cycleEffort()
        return { consume: true }
      }
      this.completion?.schedule()
      return undefined
    }))
    this.refreshAutocomplete()
    tui.setShowHardwareCursor(true)
  }

  /**
   * Subscribe to the durable log, live frames, agent status, and interface events.
   * @param agent - the presented root Agent.
   */
  private subscribe(): void {
    this.disposers.push(this.ctx.on('session/event', (session, event) => {
      if (session !== this.agent?.session) return
      if (event.type === 'session/title') this.tui?.terminal.setTitle(this.titleLine())
      this.appendEvent(event)
      if (!this.replayingHistory) this.onLiveSessionEvent(event)
    }))
    this.disposers.push(this.ctx.on('agent/assistant-stream', ({ agent: subject, frame }) => {
      if (subject !== this.agent) return
      this.transcript?.live(frame)
    }))
    this.disposers.push(this.ctx.on('agent/status', ({ agent: subject }) => {
      if (subject !== this.agent) return
      this.syncComposerAppearance()
      this.updateActivity()
      this.tui?.requestRender()
    }))
    this.disposers.push(this.ctx.on('agent/created', ({ agent: subject }) => {
      if (subject.session.id !== this.activeSessionId || subject === this.agent) return
      this.btw.reset()
      this.unseenTurnOutcome = undefined
      this.bindAgent(subject)
      this.transcript?.clear()
      this.lastSeq = -1
      void this.observeHistory(subject).catch((error: unknown) => { this.fail(error) })
    }))
    this.disposers.push(this.ctx.on('agent/disposed', ({ agent: subject }) => {
      if (subject !== this.agent || this.switchingSessions) return
      this.transcript?.notice(copy.commands.disposed, 'warning')
      this.requestExit(0)
    }))
    this.disposers.push(this.ctx.on('commands/change', () => { this.refreshAutocomplete() }))
    this.disposers.push(this.ctx.on('permission-presets/catalog-changed', () => { this.refreshAutocomplete() }))
    const projections = this.ctx.get('sessionProjections')
    if (projections !== undefined) {
      this.disposers.push(projections.onChanged((session) => {
        if (session === this.agent?.session) this.updateActivity()
      }))
    }
    const markdown = this.markdownTheme
    /* v8 ignore next -- startTerminal() always records the markdown theme before subscribe() */
    if (markdown === undefined) throw /* plain-error: TerminalApp.startTerminal records this.markdownTheme before subscribe runs. */ new Error('terminal-ui: interaction providers require the markdown theme')
    this.disposers.push(registerQuestionAnswerer({
      ctx: this.ctx,
      dock: this.interactionDock(),
      palette: this.palette,
      markdown,
      locale: () => resolveLocale(this.config.locale),
      /* v8 ignore next -- the question answerer presents request.agent, not this dependency */
      agent: () => this.agent,
      requestRender: () => {
        this.syncComposerAppearance()
        this.tui?.requestRender()
      },
      /* v8 ignore next -- startTerminal() installs this.tui before subscribe() */
      maxDockRows: () => Math.max(16, (this.tui?.terminal.rows ?? 36) - 8),
      canApprovePlanWithAuto: subject => this.canSwitchSessionToAuto(subject),
      approvePlanWithAuto: (subject) => { this.switchSessionToAuto(subject) },
      openPlanInEditor: (planMarkdown, signal) => this.openMarkdownInEditor(planMarkdown, signal),
    }, () => this.activeSessionId, this.modal))
    this.disposers.push(registerApprovalAnswerer({
      ctx: this.ctx,
      dock: this.interactionDock(),
      palette: this.palette,
      markdown,
      locale: () => resolveLocale(this.config.locale),
      /* v8 ignore next -- the approval answerer presents request.agent, not this dependency */
      agent: () => this.agent,
      /* v8 ignore next -- approvals carry no timed-wait countdown to repaint */
      requestRender: () => { this.tui?.requestRender() },
    }, () => this.activeSessionId, this.modal))
  }

  /** @returns a title line combining the Session title and the configured prefix. */
  private titleLine(): string {
    const title = this.status?.snapshot().title
    return title === undefined ? this.config.title : `${title} — ${this.config.title}`
  }

  /**
   * Append one durable event with sequence continuity checks.
   * @param event - the committed Session event.
   */
  private appendEvent(event: SessionEvent): void {
    if (event.seq <= this.lastSeq) return
    if (this.lastSeq >= 0 && event.seq > this.lastSeq + 1) {
      this.transcript?.notice(copy.notice.gap(this.lastSeq + 1, event.seq - 1), 'warning')
    }
    this.lastSeq = event.seq
    this.transcript?.append(event)
  }

  /**
   * Replay the Session history and continue live from the first unseen event.
   * @param agent - the presented root Agent.
   */
  private async observeHistory(agent: Agent): Promise<void> {
    const query = this.ctx.get('sessionQuery')
    if (query === undefined) throw new TuiError('TUI_COMPOSITION_MISSING', 'terminal-ui requires the sessionQuery service to read Session history')
    const buffered: SessionEvent[] = []
    const stop = this.ctx.on('session/event', (session, event) => {
      if (session === agent.session) buffered.push(event)
    })
    this.replayingHistory = true
    try {
      using observation = await query.observeSession(agent.session.id, { projectionMode: 'none' })
      const events = await observation.data.readEvents()
      const transcript = this.transcript
      const replay = (): void => {
        for (const event of events) this.appendEvent(event)
        for (const event of buffered) this.appendEvent(event)
      }
      /* v8 ignore next -- startTerminal() constructs the transcript before observeHistory() runs */
      if (transcript === undefined) replay()
      else transcript.batch(replay)
    } finally {
      this.replayingHistory = false
      stop()
    }
  }

  /** Start the running-status sweep and elapsed clock when animation is enabled. */
  private startAnimation(): void {
    if (!this.config.animation || this.animation !== undefined) return
    this.animation = setInterval(() => {
      if (this.agent?.status !== 'running') return
      this.footer?.invalidate()
      this.tui?.requestRender()
    }, RUNNING_ANIMATION_INTERVAL_MS)
    this.animation.unref()
  }

  /** Rebuild the editor autocomplete from the current command catalog. */
  private refreshAutocomplete(): void {
    /* v8 ignore next -- startTerminal() installs both before it first refreshes autocomplete */
    if (this.editor === undefined || this.composer === undefined) return
    this.autocomplete = new TerminalAutocompleteProvider({
      ctx: this.ctx,
      agent: () => this.agent,
      cwd: () => this.status?.snapshot().cwd ?? process.cwd(),
      commands: () => this.composer?.slashCommands() ?? [],
      isBashMode: () => this.bashMode !== null,
    })
  }

  /** Whether an exclusive bottom-dock panel currently owns keyboard focus instead of the composer. */
  private hasExclusiveDock(): boolean {
    if (this.dockOverlay !== undefined) return this.dockOverlay.consumeAll !== false
    return this.configPanel !== undefined || this.bottomList?.active === true
  }

  /** Whether Plan mode is currently active or queued to enter at the next step boundary. */
  private isPlanModeTargetActive(): boolean {
    const agent = this.agent
    /* v8 ignore next -- startTerminal() runs after bindAgent() */
    if (agent === undefined) return false
    const projections = this.ctx.get('sessionProjections')
    const values = projections?.getProjections(agent.session).values
    const state = resolvePlanModeStatus(this.ctx, agent, values)
    return state === 'active' || state === 'entering'
  }

  /** Whether `agent`'s Session can switch to the `auto` permission preset from plan review. */
  private canSwitchSessionToAuto(_agent: Agent): boolean {
    const presets = this.ctx.get('permissionPresets')
    if (presets === undefined) return false
    const hasAuto = presets.catalog().options.some(option => option.value === 'auto')
    if (!hasAuto) return false
    return this.status?.snapshot().permission !== 'auto'
  }

  /** Switch `agent`'s Session to the `auto` permission preset without changing saved profile defaults. */
  private switchSessionToAuto(agent: Agent): void {
    const presets = this.ctx.get('permissionPresets')
    /* v8 ignore next -- approveAndAuto is offered only when canSwitchSessionToAuto found presets */
    if (presets === undefined) return
    presets.set(agent.session, 'auto')
    this.footer?.invalidate()
  }

  /** Suspend terminal raw mode, view `markdown` in `$VISUAL` / `$EDITOR`, and restore the screen. */
  private async openMarkdownInEditor(markdown: string, signal?: AbortSignal): Promise<void> {
    await openMarkdownInExternalEditor(markdown, {
      ...(signal === undefined ? {} : { signal }),
      suspend: () => { this.tui?.stop() },
      resume: () => {
        this.tui?.start()
        this.reanchorInline()
        this.tui?.renderNow(true)
      },
    })
  }

  /** Sync the composer prompt, border color, and placeholder hint with the current mode and Agent state. */
  private syncComposerAppearance(): void {
    const editor = this.editor
    /* v8 ignore next -- applyConfig may fire before startTerminal constructs the editor */
    if (editor === undefined) return
    let hint: string
    if (this.bashMode === 'context') {
      editor.setPrompt(`${this.palette.warning('!>')} `)
      editor.setBorderColor(text => this.palette.warning(text))
      hint = copy.composer.bashContext
    } else if (this.bashMode === 'local') {
      editor.setPrompt(`${this.palette.secondary('!!>')} `)
      editor.setBorderColor(text => this.palette.secondary(text))
      hint = copy.composer.bashLocal
    } else if (this.isPlanModeTargetActive()) {
      editor.setPrompt(`${this.palette.bold(this.palette.info('plan>'))} `)
      editor.setBorderColor(text => this.palette.info(text))
      hint = this.agent?.status === 'running' ? copy.composer.planRunning : copy.composer.planIdle
    } else {
      editor.setPrompt(`${this.palette.prompt('dsh>')} `)
      editor.setBorderColor(text => this.palette.border(text))
      hint = this.agent?.status === 'running' ? copy.composer.running : copy.composer.idle
    }
    editor.setHint(this.palette.dim(this.hasExclusiveDock() ? copy.composer.modalActive : hint))
  }

  /**
   * Switch the composer between normal prompt mode and `!` / `!!` Bash modes.
   * @param mode - next Bash mode, or null for normal `dsh>` mode.
   */
  private setBashMode(mode: BashMode | null): void {
    this.bashMode = mode
    this.syncComposerAppearance()
    this.completion?.close()
    this.tui?.requestRender()
  }

  /** Exit `!` / `!!` Bash mode and clear any draft command text. */
  private cancelBashMode(): void {
    this.editor?.setText('')
    this.setBashMode(null)
  }

  /**
   * Launch one user-initiated `!` or `!!` shell command against the host shell executor.
   * @param mode - `'context'` (`!`) or `'local'` (`!!`).
   * @param rawCommand - command text entered in the composer.
   */
  private runUserBash(mode: BashMode, rawCommand: string): void {
    const command = rawCommand.trim()
    if (command === '') return
    if (this.activeBash !== undefined) {
      this.transcript?.notice(copy.bash.busy, 'warning')
      return
    }
    const shell = this.ctx.get('shell')
    const transcript = this.transcript
    /* v8 ignore next -- runUserBash runs from editor.onSubmit after startTerminal creates transcript */
    if (shell === undefined || transcript === undefined) {
      this.transcript?.notice(copy.bash.unavailable, 'warning')
      return
    }
    const card = transcript.appendUserBash(command, mode)
    const run = startUserBashCommand({
      ctx: this.ctx,
      shell,
      agent: this.agent,
      mode,
      command,
      card,
      recordInjectedMessage: (id) => { transcript.recordInjectedBashMessage(id) },
      onDone: (settled) => {
        if (this.activeBash === run) this.activeBash = undefined
        if (!this.disposed) {
          if (settled.cancelled) {
            this.unseenTurnOutcome = undefined
          } else if (this.agent?.status !== 'running' && this.transcript?.turnStartedAt() === undefined) {
            if (settled.exitCode === 0) {
              this.unseenTurnOutcome = { state: 'done', message: `$ ${command}` }
            } else {
              const exitDetail = settled.exitCode === null ? '' : ` (exit ${String(settled.exitCode)})`
              this.unseenTurnOutcome = { state: 'error', message: `$ ${command}${exitDetail}` }
            }
          }
          this.updateActivity()
        }
        this.tui?.requestRender()
      },
    })
    this.activeBash = run
    this.unseenTurnOutcome = undefined
    this.updateActivity()
  }

  /** Cancel the running turn from the Esc binding, reporting the interrupt. */
  private interruptTurn(): void {
    const agent = this.agent
    if (agent === undefined || agent.status !== 'running') return
    this.transcript?.notice(copy.notice.interrupting)
    agent.cancel({ kind: 'user' })
    this.tui?.requestRender()
  }

  /** Whether the composer holds editor text or a staged clipboard image. */
  private composerHasContent(): boolean {
    return (this.editor?.getText() ?? '') !== '' || this.pendingImages.length > 0
  }

  /** Empty the editor and drop staged clipboard images without leaving the composer. */
  private clearComposerDraft(): void {
    this.editor?.setText('')
    this.pendingImages = []
    this.tui?.requestRender()
  }

  /**
   * Record one Escape press for a double-Escape action.
   * @param action - action this press arms or completes.
   * @returns whether this press completes the same action within the window.
   */
  private pressDoubleEscape(action: DoubleEscapeAction): boolean {
    const now = Date.now()
    const previous = this.lastDoubleEsc
    if (previous?.action === action && now - previous.at <= DOUBLE_ESCAPE_WINDOW_MS) {
      this.lastDoubleEsc = undefined
      return true
    }
    this.lastDoubleEsc = { action, at: now }
    return false
  }

  /**
   * Queue one message for the next turn, expanding `@` mentions first.
   * @param argument - the `/queue` text.
   */
  private async queuePrompt(argument: string | undefined): Promise<void> {
    const text = argument?.trim() ?? ''
    if (text === '') {
      this.openQueuePanel()
      return
    }
    const agent = this.agent
    if (agent === undefined) {
      this.transcript?.notice(copy.commands.agentNotReady)
      return
    }
    try {
      const expanded = await this.expandPrompt(text)
      for (const notice of expanded.notices) this.transcript?.notice(notice)
      const current = this.agent
      if (current === undefined) {
        this.transcript?.notice(copy.commands.agentNotReady)
        return
      }
      current.followup(createUserMessage({ content: [...expanded.content], source: { kind: 'user' } }))
    } catch (error: unknown) {
      this.transcript?.notice(copy.commands.promptFailed(error instanceof Error ? error.message : String(error)))
    }
  }

  /**
   * Steer one prompt into the running turn, or steer every queued message.
   * @param argument - the `/steer` text, or absent to steer the queue.
   */
  private async steerPrompt(argument: string | undefined): Promise<void> {
    const text = argument?.trim() ?? ''
    if (text === '') {
      this.steerAllQueued()
      return
    }
    const agent = this.agent
    if (agent === undefined) {
      this.transcript?.notice(copy.commands.agentNotReady)
      return
    }
    try {
      const expanded = await this.expandPrompt(text)
      for (const notice of expanded.notices) this.transcript?.notice(notice)
      const current = this.agent
      if (current === undefined) {
        this.transcript?.notice(copy.commands.agentNotReady)
        return
      }
      const message = createUserMessage({ content: [...expanded.content], source: { kind: 'user' } })
      if (current.status === 'running') {
        current.steer(message)
        this.transcript?.notice(copy.queue.steered)
      } else {
        current.followup(message)
        this.transcript?.notice(copy.queue.queued)
      }
    } catch (error: unknown) {
      this.transcript?.notice(copy.commands.promptFailed(error instanceof Error ? error.message : String(error)))
    }
  }

  /** @returns the queued next-turn Messages in delivery order. */
  private queuedMessages(): readonly UserMessage[] {
    return this.agent?.inbox.nextTurn ?? []
  }

  /**
   * Build one dock row for a queued Message.
   * @param message - the queued Message.
   * @param index - its zero-based position.
   * @returns the row.
   */
  private queueItem(message: UserMessage, index: number): QueuePanelItem {
    const text = message.content.flatMap(block => block.type === 'text' ? [block.text] : []).join(' ').trim()
    const nonText = message.content.some(block => block.type !== 'text')
    return {
      id: String(message.id),
      label: `${String(index + 1)}. ${text === '' ? copy.queue.nonText : text}`,
      ...(nonText ? { description: copy.queue.nonText } : {}),
    }
  }

  /** Refresh the queue dock rows, closing it when the queue drains. */
  private refreshQueuePanel(): void {
    const panel = this.queuePanel
    if (panel === undefined) return
    const items = this.queuedMessages().map((message, index) => this.queueItem(message, index))
    if (items.length === 0) {
      this.closeQueuePanel()
      return
    }
    panel.setItems(items)
    this.tui?.requestRender()
  }

  /** Present the queued messages in the dock. */
  private openQueuePanel(): void {
    const panel = this.queuePanel
    if (panel === undefined) return
    const items = this.queuedMessages().map((message, index) => this.queueItem(message, index))
    if (items.length === 0) {
      this.transcript?.notice(copy.queue.empty)
      return
    }
    panel.setItems(items)
    this.setDockOverlay({
      component: panel,
      handleInput: (data) => { panel.handleInput(data); this.tui?.requestRender() },
      close: () => { this.closeQueuePanel() },
    })
  }

  /** Release the queue dock. */
  private closeQueuePanel(): void {
    this.queuePanel?.setItems([])
    if (this.queuePanel === undefined) return
    this.setDockOverlay(undefined)
  }

  /**
   * Steer one queued Message into the running turn.
   * @param id - queued Message identity.
   */
  private steerQueued(id: string): void {
    const agent = this.agent
    if (agent === undefined) return
    const message = agent.inbox.nextTurn.find(item => String(item.id) === id)
    if (message === undefined) {
      this.refreshQueuePanel()
      return
    }
    if (agent.status !== 'running') {
      this.transcript?.notice(copy.queue.steerUnavailable)
      return
    }
    agent.inbox.remove(message.id)
    agent.steer(message)
    this.transcript?.notice(copy.queue.steered)
    this.refreshQueuePanel()
  }

  /**
   * Move one queued Message's text back into the composer.
   * @param id - queued Message identity.
   */
  private editQueued(id: string): void {
    const agent = this.agent
    if (agent === undefined) return
    const message = agent.inbox.nextTurn.find(item => String(item.id) === id)
    if (message === undefined) {
      this.refreshQueuePanel()
      return
    }
    if (message.content.some(block => block.type !== 'text')) {
      this.transcript?.notice(copy.queue.editUnsupported)
      return
    }
    const text = message.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('')
    agent.inbox.remove(message.id)
    this.editor?.setText(text)
    this.closeQueuePanel()
    this.transcript?.notice(copy.queue.editMoved)
    this.tui?.requestRender()
  }

  /**
   * Remove one queued Message.
   * @param id - queued Message identity.
   */
  private removeQueued(id: string): void {
    const agent = this.agent
    if (agent === undefined) return
    const message = agent.inbox.nextTurn.find(item => String(item.id) === id)
    if (message === undefined) {
      this.refreshQueuePanel()
      return
    }
    agent.inbox.remove(message.id)
    this.transcript?.notice(copy.queue.removed)
    this.refreshQueuePanel()
  }

  /** Steer every queued Message into the running turn. */
  private steerAllQueued(): void {
    const agent = this.agent
    if (agent === undefined) return
    const messages = [...agent.inbox.nextTurn]
    if (messages.length === 0) {
      this.transcript?.notice(copy.queue.empty)
      return
    }
    if (agent.status !== 'running') {
      this.transcript?.notice(copy.queue.steerUnavailable)
      return
    }
    for (const message of messages) {
      agent.inbox.remove(message.id)
      agent.steer(message)
    }
    this.transcript?.notice(copy.queue.steeredAll(messages.length))
    this.refreshQueuePanel()
  }

  /** @returns the surface that currently owns dock input, if any. */
  private activeDockSurface(): DockSurface | undefined {
    if (this.dockOverlay !== undefined) return this.dockOverlay
    const configPanel = this.configPanel
    if (configPanel !== undefined) {
      return {
        component: configPanel,
        handleInput: (data) => { configPanel.handleInput(data) },
        consumeAll: true,
        close: () => { this.closeConfigPanel() },
      }
    }
    const list = this.bottomList
    if (list?.active === true) {
      return {
        component: list,
        handleInput: data => list.handleInput(data),
        consumeAll: true,
        close: () => { list.close() },
      }
    }
    const completion = this.completion
    if (completion?.active === true) {
      return {
        component: completion,
        handleInput: data => completion.handleInput(data),
        consumeAll: false,
        close: () => { completion.close() },
      }
    }
    return undefined
  }

  /**
   * Present the stored-Session chooser. Only top-level Sessions other than the
   * presented one appear; each row carries the reason it cannot be resumed.
   */
  private async openSessionsPanel(): Promise<void> {
    let records: readonly SessionRecord[]
    try {
      records = await this.listSessions()
    } catch (error: unknown) {
      this.transcript?.notice(copy.sessions.listFailed(errorMessage(error)))
      return
    }
    const rows: BottomListItem[] = []
    const choices = new Map<string, SessionChoice>()
    for (const record of records) {
      const header = record.header
      if (isUnadoptableSessionHeader(header)) continue
      if (header.id === this.activeSessionId) continue
      const disabled = this.sessionDisabled(record)
      choices.set(header.id, { record, ...(disabled === undefined ? {} : { disabled }) })
      rows.push({
        value: header.id,
        label: this.sessionTitle(record) ?? header.id,
        description: disabled ?? this.sessionDescription(record),
      })
    }
    if (rows.length === 0) {
      this.transcript?.notice(copy.sessions.empty)
      return
    }
    this.completion?.close()
    this.closeConfigPanel()
    this.bottomList?.open(copy.sessions.title, rows, (item) => {
      const choice = choices.get(item.value)
      /* v8 ignore next -- the chooser only offers values inserted into the map */
      if (choice === undefined) return
      if (choice.disabled !== undefined) {
        this.transcript?.notice(choice.disabled)
        return
      }
      void this.resumeSession(choice.record)
    }, () => {})
  }

  /**
   * Resume one Session named on the command line, or open the chooser without
   * an argument.
   * @param argument - exact stored Session identity, or undefined to browse.
   */
  private async resumeCommand(argument: string | undefined): Promise<void> {
    const requested = argument?.trim()
    if (requested === undefined || requested === '') {
      await this.openSessionsPanel()
      return
    }
    if (this.agent?.status === 'running') {
      this.transcript?.notice(copy.sessions.busy)
      return
    }
    const id = SessionId(requested)
    if (id === this.activeSessionId) {
      this.transcript?.notice(copy.sessions.same)
      return
    }
    let records: readonly SessionRecord[]
    try {
      records = await this.listSessions()
    } catch (error: unknown) {
      this.transcript?.notice(copy.sessions.listFailed(errorMessage(error)))
      return
    }
    const record = records.find(item => item.header.id === id)
    if (record === undefined) {
      this.transcript?.notice(copy.sessions.notFound(id))
      return
    }
    const disabled = this.sessionDisabled(record)
    if (disabled !== undefined) {
      this.transcript?.notice(disabled)
      return
    }
    await this.resumeSession(record)
  }

  /**
   * Save the presented Session and hand the process to the launcher for the
   * chosen stored Session. Preflight re-reads the target before teardown so a
   * stale chooser row cannot drive a Session whose header moved.
   * @param record - the listed target Session.
   */
  private async resumeSession(record: SessionRecord): Promise<void> {
    if (this.switchingSessions) return
    if (this.agent?.status === 'running') {
      this.transcript?.notice(copy.sessions.busy)
      return
    }
    const handoff = this.ctx.get(SESSION_HANDOFF_SERVICE)
    if (handoff === undefined) {
      this.transcript?.notice(copy.sessions.unavailable)
      return
    }
    const query = this.ctx.get('sessionQuery')
    /* v8 ignore next 4 -- the terminal plugin injects sessionQuery before it activates */
    if (query === undefined) {
      this.transcript?.notice(copy.sessions.failed('the sessionQuery service is not composed'))
      return
    }
    this.switchingSessions = true
    try {
      const observation = await query.observeSession(record.header.id, { projectionMode: 'none' })
      const header = observation.header
      // Release the read lease before any teardown: the launcher disposes the
      // tree that owns the observation once the handoff begins.
      observation[Symbol.dispose]()
      if (isUnadoptableSessionHeader(header)) {
        this.transcript?.notice(copy.sessions.disabled.subagent)
        return
      }
      if (header.cwd === undefined) {
        this.transcript?.notice(copy.sessions.disabled.missingCwd)
        return
      }
      if (header.agentPreset === undefined) {
        this.transcript?.notice(copy.sessions.disabled.missingPreset)
        return
      }
      if (!isDirectory(header.cwd)) {
        this.transcript?.notice(copy.sessions.cwdUnavailable(header.cwd))
        return
      }
      const agent = this.agent
      /* v8 ignore next -- the composer is live only after the Agent is presented */
      if (agent !== undefined) {
        try {
          await this.ctx.sessions.flush(agent.session)
        } catch (error: unknown) {
          this.transcript?.notice(copy.sessions.flushFailed(errorMessage(error)))
          return
        }
      }
      const current = this.agent
      if (current !== undefined && current.status === 'running') {
        this.transcript?.notice(copy.sessions.busy)
        return
      }
      this.dispose()
      try {
        await handoff.resume(header.id, header.cwd)
      } catch (error: unknown) {
        this.fail(error)
        return
      }
      /* v8 ignore next -- a successful handoff replaces the process and never returns */
      this.fail(/* plain-error: SessionHandoff.resume replaces the process image and never resolves. */ new Error('terminal-ui: the launcher returned from Session handoff'))
    } catch (error: unknown) {
      this.transcript?.notice(copy.sessions.failed(errorMessage(error)))
    } finally {
      /* v8 ignore next -- terminal teardown during an in-flight rewind leaves switchingSessions inert */
      if (!this.disposed) this.switchingSessions = false
    }
  }

  /** @returns stored Sessions from the unified query service. */
  private async listSessions(): Promise<readonly SessionRecord[]> {
    const query = this.ctx.get('sessionQuery')
    /* v8 ignore next 2 -- the terminal plugin injects sessionQuery before it activates */
    if (query === undefined) throw new TuiError('TUI_COMPOSITION_MISSING', 'the sessionQuery service is not composed')
    return await query.listSessions()
  }

  /**
   * Read the advisory display title for one listed Session.
   * @param record - the listed Session.
   * @returns the logged title, preferring the live projection and falling back
   *   to the durable cache; undefined when neither holds one.
   */
  private sessionTitle(record: SessionRecord): string | undefined {
    const projections = this.ctx.get('sessionProjections')
    const live = this.ctx.sessions.get(record.header.id)
    if (live !== undefined) {
      const title = projections?.getProjections(live).values.title
      if (typeof title === 'string' && title !== '') return title
    }
    try {
      const title = projections?.getProjectionsFromCache(record.header, ['title'], { acceptLowerFormatVersion: true })?.values.title
      return typeof title === 'string' && title !== '' ? title : undefined
    } catch (error: unknown) {
      // The cache is an advisory title source; a bad row must not hide the Session.
      void error
      return undefined
    }
  }

  /**
   * Explain why one listed Session cannot be adopted by this terminal.
   * @param record - the listed Session.
   * @returns the disabled reason, or undefined when it can be resumed.
   */
  private sessionDisabled(record: SessionRecord): string | undefined {
    if (record.formatStatus === 'migration-required') return copy.sessions.disabled.migration
    if (isUnadoptableSessionHeader(record.header)) {
      return copy.sessions.disabled.subagent
    }
    if (record.live) return copy.sessions.disabled.live
    if (record.header.cwd === undefined) return copy.sessions.disabled.missingCwd
    if (record.header.agentPreset === undefined) return copy.sessions.disabled.missingPreset
    return undefined
  }

  /**
   * Open the conversation `/rewind` chooser or immediately rewind to an
   * explicit `last` / `#<turn>` checkpoint.
   * @param argument - optional `last` or `#<turn>` selector.
   */
  private async rewindCommand(argument: string | undefined): Promise<void> {
    if (this.switchingSessions) return
    const agent = this.agent
    /* v8 ignore next 4 -- the composer is live only after run() binds an Agent */
    if (agent === undefined) {
      this.transcript?.notice(copy.commands.agentNotReady)
      return
    }
    if (agent.status === 'running' || this.activeBash !== undefined || this.btw.isRunning()) {
      this.transcript?.notice(copy.rewind.busy)
      return
    }
    if (this.ctx.get(SESSION_REWIND_SERVICE) === undefined) {
      this.transcript?.notice(copy.rewind.unavailable)
      return
    }
    const query = this.ctx.get('sessionQuery')
    /* v8 ignore next 4 -- the terminal plugin injects sessionQuery before activation */
    if (query === undefined) {
      this.transcript?.notice(copy.rewind.failedNotice('the sessionQuery service is not composed'))
      return
    }
    let checkpoints: readonly RewindCheckpoint[]
    try {
      await this.ctx.sessions.flush(agent.session)
      using observation = await query.observeSession(agent.session.id, { projectionMode: 'none' })
      checkpoints = collectRewindCheckpoints(await observation.data.readEvents(), copy.rewind)
    } catch (error: unknown) {
      this.transcript?.notice(copy.rewind.failedNotice(errorMessage(error)))
      return
    }
    if (checkpoints.length === 0) {
      this.transcript?.notice(copy.rewind.empty)
      return
    }
    const resolution = resolveRewindArgument(checkpoints, argument)
    if (resolution.kind === 'invalid') {
      this.transcript?.notice(copy.rewind.usage)
      return
    }
    if (resolution.kind === 'not-found') {
      this.transcript?.notice(copy.rewind.notFound(resolution.turn))
      return
    }
    if (resolution.kind === 'select') {
      await this.performRewind(resolution.checkpoint)
      return
    }
    const byTurn = new Map(checkpoints.map(item => [String(item.turn), item]))
    const rows: BottomListItem[] = checkpoints.map(item => ({
      value: String(item.turn),
      label: item.label,
      ...(item.description === undefined ? {} : { description: item.description }),
    }))
    this.completion?.close()
    this.closeConfigPanel()
    this.bottomList?.open(
      copy.rewind.title,
      rows,
      (selected) => {
        const checkpoint = byTurn.get(selected.value)
        /* v8 ignore next -- chooser items are populated directly from byTurn */
        if (checkpoint === undefined) return
        void this.performRewind(checkpoint)
      },
      () => {},
      rows.length - 1,
    )
  }

  /**
   * Replace the presented Session with a `rewind` child forked before
   * `checkpoint`, rebuild the transcript in place, and restore the retracted
   * user prompt into the composer editor.
   * @param checkpoint - chosen user-turn checkpoint to retract.
   */
  private async performRewind(checkpoint: RewindCheckpoint): Promise<void> {
    /* v8 ignore next -- rewindCommand checks switchingSessions and closes the chooser on selection */
    if (this.switchingSessions) return
    const agent = this.agent
    /* v8 ignore next -- rewindCommand validates a bound Agent before opening or selecting */
    if (agent === undefined) return
    if (agent.status === 'running' || this.activeBash !== undefined || this.btw.isRunning()) {
      this.transcript?.notice(copy.rewind.busy)
      return
    }
    const rewindService = this.ctx.get(SESSION_REWIND_SERVICE)
    /* v8 ignore next 4 -- rewindCommand checks SESSION_REWIND_SERVICE before opening */
    if (rewindService === undefined) {
      this.transcript?.notice(copy.rewind.unavailable)
      return
    }
    this.switchingSessions = true
    try {
      /* v8 ignore next -- run() installs this.selection before startTerminal enables commands */
      const carrySelection = this.selection?.current ?? initialSelection(agent)
      const carryPermission = checkpoint.boundarySeq === null
        ? this.ctx.get('permissionPresets')?.current(agent.session)
        : undefined
      const carryTeamEnabled = checkpoint.boundarySeq === null ? this.teamMode()?.enabled : undefined
      const nextAgent = await rewindService.rewind({
        sourceSessionId: agent.session.id,
        boundarySeq: checkpoint.boundarySeq,
        selection: carrySelection,
      })
      /* v8 ignore next -- terminal teardown during an in-flight rewind stops UI updates */
      if (this.disposed) return
      if (carryPermission !== undefined) {
        try {
          this.ctx.get('permissionPresets')?.set(nextAgent.session, carryPermission)
        } catch (error: unknown) {
          // Derived custom policy knobs fall back to the new Session's default preset.
          void error
        }
      }
      if (carryTeamEnabled === true) {
        await (this.ctx.get('agentTeams') as TeamModeService | undefined)?.setEnabled(nextAgent, true)
      }
      this.lastDoubleEsc = undefined
      this.unseenTurnOutcome = undefined
      this.pendingImages = []
      this.closeQueuePanel()
      this.btw.reset()
      this.syncBtw()
      this.activeSessionId = nextAgent.session.id
      this.bindAgent(nextAgent)
      this.selection?.rebind?.(nextAgent, carrySelection)
      nextAgent.model.select(carrySelection)
      this.transcript?.clear()
      this.lastSeq = -1
      await this.observeHistory(nextAgent)
      this.setBashMode(null)
      this.editor?.setText(checkpoint.promptText)
      this.transcript?.notice(copy.rewind.rewound(checkpoint.turn))
      this.tui?.terminal.setTitle(this.titleLine())
      this.footer?.invalidate()
      this.syncComposerAppearance()
      this.updateActivity()
      this.redrawTranscript()
    } catch (error: unknown) {
      this.transcript?.notice(copy.rewind.failedNotice(errorMessage(error)))
    } finally {
      /* v8 ignore next -- terminal teardown during an in-flight rewind leaves switchingSessions inert */
      if (!this.disposed) this.switchingSessions = false
    }
  }

  /**
   * Start a fresh top-level Session in place (`/new [prompt]`): flush and save
   * the current Session, reset conversation and ephemeral UI state, clear and
   * re-anchor the screen, and submit an optional initial prompt.
   * @param argument - optional initial prompt to send in the new Session.
   */
  private async newSessionCommand(argument: string | undefined): Promise<void> {
    if (this.switchingSessions) return
    const agent = this.agent
    /* v8 ignore next 4 -- the composer is live only after run() binds an Agent */
    if (agent === undefined) {
      this.transcript?.notice(copy.commands.agentNotReady)
      return
    }
    if (agent.status === 'running' || this.activeBash !== undefined || this.btw.isRunning()) {
      this.transcript?.notice(copy.newSession.busy)
      return
    }
    const newService = this.ctx.get(SESSION_NEW_SERVICE)
    if (newService === undefined) {
      this.transcript?.notice(copy.newSession.unavailable)
      return
    }
    const previousSavedId = this.lastSeq >= 0 ? agent.session.id : undefined
    const initialPrompt = argument?.trim() ?? ''
    this.switchingSessions = true
    let switched = false
    try {
      /* v8 ignore next -- run() installs this.selection before startTerminal enables commands */
      const carrySelection = this.selection?.current ?? initialSelection(agent)
      const nextAgent = await newService.create({
        sourceSessionId: agent.session.id,
        selection: carrySelection,
      })
      /* v8 ignore next -- terminal teardown during an in-flight switch stops UI updates */
      if (this.disposed) return
      this.lastDoubleEsc = undefined
      this.unseenTurnOutcome = undefined
      this.pendingImages = []
      this.completion?.close()
      this.closeConfigPanel()
      this.closeQueuePanel()
      this.btw.reset()
      this.syncBtw()
      this.activeSessionId = nextAgent.session.id
      this.bindAgent(nextAgent)
      this.selection?.rebind?.(nextAgent, carrySelection)
      nextAgent.model.select(carrySelection)
      this.transcript?.clear()
      this.lastSeq = -1
      await this.observeHistory(nextAgent)
      this.setBashMode(null)
      this.editor?.setText('')
      this.transcript?.notice(
        previousSavedId === undefined
          ? copy.newSession.started
          : copy.newSession.startedSaved(previousSavedId),
      )
      this.tui?.terminal.setTitle(this.titleLine())
      this.footer?.invalidate()
      this.syncComposerAppearance()
      this.updateActivity()
      this.terminal?.scrollToBottom()
      this.redrawTranscript()
      switched = true
    } catch (error: unknown) {
      this.transcript?.notice(copy.newSession.failedNotice(errorMessage(error)))
    } finally {
      /* v8 ignore next -- terminal teardown during an in-flight switch leaves switchingSessions inert */
      if (!this.disposed) this.switchingSessions = false
    }
    if (switched && initialPrompt !== '') {
      this.composer?.submit(initialPrompt)
    }
  }

  /**
   * Render one Session row's supporting facts.
   * @param record - the listed Session.
   * @returns the identity, workspace, and preset description.
   */
  private sessionDescription(record: SessionRecord): string {
    return copy.sessions.description(
      record.header.id,
      record.header.cwd ?? '',
      record.header.agentPreset,
    )
  }

  /**
   * Clear any unacknowledged `done` or `error` status once the user focuses or
   * interacts with the terminal; focus-out (`CSI O`) leaves the outcome intact.
   * @param data - raw terminal input sequence.
   */
  private acknowledgeInput(data: string): void {
    if (data === '\x1b[O') return
    if (this.unseenTurnOutcome === undefined) return
    this.unseenTurnOutcome = undefined
    this.updateActivity()
  }

  /**
   * Record input facts used by `/terminal` diagnostics.
   * @param data - one raw input sequence.
   */
  private trackTerminalInput(data: string): void {
    this.acknowledgeInput(data)
    if (data === '\x1b[I') {
      this.terminalFocused = true
      return
    }
    if (data === '\x1b[O') {
      this.terminalFocused = false
      return
    }
    const sgr = /^\x1b\[<(\d+);/u.exec(data)
    const button = sgr === null ? undefined : Number(sgr[1])
    if (button !== undefined && (button & 64) !== 0) {
      this.wheelEvents += 1
      this.lastWheelAt = Date.now()
    }
  }

  /** Format the `/terminal` diagnostic line for OSC 7501 program status. */
  private formatProgramStatusDiagnostic(): string {
    const t = copy.terminal
    const controller: ProgramStatusController | undefined = this.terminal?.programStatus
    if (controller === undefined) {
      return this.config.programStatus === 'off' ? t.programStatusOff : t.programStatusPending(this.config.programStatus)
    }
    const diag = controller.diagnostics()
    if (diag.mode === 'off') return t.programStatusOff
    const rootLabel = diag.rootState ?? 'none'
    if (diag.detection === 'supported') {
      return t.programStatusSupported(
        diag.mode,
        diag.supportedStates.join(','),
        diag.supportedKinds.join(','),
        rootLabel,
        diag.childCount,
      )
    }
    if (diag.mode === 'always') {
      return t.programStatusAlways(rootLabel, diag.childCount)
    }
    if (diag.detection === 'unsupported') return t.programStatusUnsupported
    return t.programStatusPending(diag.mode)
  }

  /** Build and present the terminal diagnostic panel. */
  private showTerminalDiagnostics(): void {
    const t = copy.terminal
    const fullscreen = this.tui !== undefined && isViewportTUI(this.tui)
    const emulator = [process.env.TERM_PROGRAM, process.env.TERM_PROGRAM_VERSION].filter(part => part !== undefined && part !== '').join(' ') || 'unknown'
    let multiplexer = 'none'
    if (process.env.TMUX !== undefined) multiplexer = 'tmux'
    else if (process.env.ZELLIJ !== undefined) multiplexer = 'zellij'
    else if (process.env.STY !== undefined) multiplexer = 'screen'
    const ssh = process.env.SSH_CONNECTION !== undefined || process.env.SSH_TTY !== undefined ? 'yes' : 'no'
    let focus = t.focusUnknown
    if (this.terminalFocused !== undefined) focus = this.terminalFocused ? t.focused : t.unfocused
    const age = this.lastWheelAt === undefined ? '' : `${((Date.now() - this.lastWheelAt) / 1000).toFixed(1)}s`
    const wheel = this.wheelEvents === 0 ? t.wheelNone : t.wheelSeen(this.wheelEvents, age)
    const transcript = this.transcript?.stats()
    let viewportLine = ''
    if (fullscreen) {
      let viewportValue = t.focusUnknown
      if (this.terminal !== undefined) {
        const follow = this.terminal.isFollowingEnd() ? 'following end' : 'scrolled'
        viewportValue = `${String(this.terminal.scrollTop())} · ${follow}`
      }
      viewportLine = `  ${t.viewport}: ${viewportValue}`
    }
    const lines = [
      t.environment,
      `  ${t.emulator}: ${emulator}`,
      `  ${t.term}: ${process.env.TERM ?? 'unknown'}`,
      `  ${t.multiplexer}: ${multiplexer} · ${t.ssh}: ${ssh}`,
      `  ${t.size}: ${String(this.tui?.terminal.columns ?? 0)}x${String(this.tui?.terminal.rows ?? 0)}`,
      t.renderer,
      `  ${t.screen}: ${fullscreen ? t.screenFullscreen : t.screenInline}`,
      `  ${t.keyboard}: ${this.terminal?.terminal.kittyProtocolActive === true ? t.keyboardKitty : t.keyboardLegacy}`,
      `  ${t.focus}: ${focus}`,
      `  ${t.programStatus}: ${this.formatProgramStatusDiagnostic()}`,
      viewportLine,
      t.transcript,
      `  ${t.transcriptValue(transcript?.blocks ?? 0, transcript?.archived ?? 0)}`,
      `  ${t.wheel}: ${wheel}`,
      '',
      t.hint,
    ].filter(line => line !== '')
    this.showText(t.title, lines, 16)
  }

  /**
   * Page older transcript blocks into the scroll view when the reader reaches
   * the top. Input still flows to the viewport so its page/wheel scroll applies
   * after the content grows; the added line count keeps the viewport anchored
   * on the block it was showing.
   * @param data - one raw input sequence.
   */
  private loadOlderTranscript(data: string): void {
    const transcript = this.transcript
    const terminal = this.terminal
    if (transcript === undefined || terminal === undefined || !transcript.hasOlder()) return
    if (terminal.scrollTop() !== 0) return
    if (this.dockOverlay !== undefined || this.configPanel !== undefined || this.modal.hasActive()) return
    if (this.bottomList?.active === true || this.completion?.active === true) return
    const all = matchesKey(data, 'ctrl+home')
    const wheelUp = /^\x1b\[<64;\d+;\d+[Mm]$/.test(data)
    if (!all && !wheelUp && !matchesKey(data, 'pageUp')) return
    const added = transcript.showOlder(all)
    if (added > 0) terminal.scrollBy(added)
  }

  /**
   * Pre-dispatch input hook: while a dock surface owns input, every sequence
   * except Ctrl+C goes to it, so the renderer's viewport cannot also scroll or
   * edit the composer underneath.
   * @param data - raw terminal input.
   * @returns whether the sequence was consumed.
   */
  private interceptDockInput(data: string): boolean {
    this.trackTerminalInput(data)
    if (matchesKey(data, 'ctrl+c')) return false
    const surface = this.activeDockSurface()
    if (surface === undefined) {
      if ((matchesKey(data, 'pageUp') || matchesKey(data, 'pageDown')) && this.btwCard?.handleKey(data, false) === true) {
        return true
      }
      this.loadOlderTranscript(data)
      return false
    }
    const handled = surface.handleInput(data)
    if (surface.consumeAll === false && handled !== true) return false
    this.tui?.requestRender()
    return true
  }

  /**
   * Install or clear the exclusive dock surface (text panels, model selector, or an interaction panel).
   * @param surface - the surface to own the dock, or undefined to release it.
   */
  private setDockOverlay(surface: DockSurface | undefined): void {
    this.dockOverlay = surface
    this.syncDock()
    this.tui?.requestRender()
  }

  /**
   * Re-anchor the inline renderer after the bottom dock closes. The full
   * render clears the dock rows and rebuilds the scrollback with the composer
   * at the bottom; fullscreen keeps its app-owned scroll position.
   */
  private reanchorInline(): void {
    const anchor = this.inlineAnchor
    const tui = this.tui
    if (anchor === undefined || tui === undefined || isViewportTUI(tui)) return
    anchor.reanchor()
    tui.setClearOnShrink(true)
    try {
      tui.renderNow()
    } finally {
      tui.setClearOnShrink(false)
    }
  }

  /** @returns the dock presenter the interaction answerers use. */
  private interactionDock(): InteractionDock {
    return {
      present: (panel) => {
        this.setDockOverlay({
          component: panel,
          handleInput: (data) => { panel.handleInput(data) },
          close: () => { this.setDockOverlay(undefined) },
        })
      },
      dismiss: () => { this.setDockOverlay(undefined) },
    }
  }

  /** Mirror the active bottom surface into the dock slot and re-anchor when it disappears. */
  private syncDock(): void {
    if (this.dockOverlay !== undefined) {
      this.bottom?.setContent(this.dockOverlay.component)
    } else if (this.configPanel !== undefined) {
      this.bottom?.setContent(this.configPanel)
    } else if (this.bottomList?.active === true) {
      this.bottom?.setContent(this.bottomList)
    } else if (this.completion?.active === true) {
      this.bottom?.setContent(this.completion)
    } else {
      this.bottom?.setContent(undefined)
    }
    const visible = this.dockOverlay !== undefined
      || this.configPanel !== undefined
      || this.bottomList?.active === true
      || this.completion?.active === true
    if (this.onboarding === undefined && this.editor !== undefined) {
      this.tui?.setFocus(this.hasExclusiveDock() ? null : this.editor)
    }
    this.syncComposerAppearance()
    if (this.dockVisible && !visible) this.reanchorInline()
    this.dockVisible = visible
  }

  /** Present the configuration panel over the composed services. */
  private async openConfigPanel(): Promise<void> {
    await this.ensureCatalog()
    const selection = this.selection?.current
    if (selection === undefined) {
      this.transcript?.notice(copy.commands.agentNotReady)
      return
    }
    const permissionPresets = this.ctx.get('permissionPresets')
    const teamMode = this.teamMode()
    const actions: ConfigPanelActions = {
      pickModel: () => { this.closeConfigPanel(); void this.openModelSelector(); return undefined },
      pickEffort: () => { this.closeConfigPanel(); void this.setEffort(undefined); return undefined },
      setTeamMode: async (enabled) => {
        const teams = this.ctx.get('agentTeams') as TeamModeService | undefined
        const agent = this.agent
        if (teams === undefined || agent === undefined) {
          return { failed: true, notice: copy.config.failed(copy.config.unavailable('agentTeams')) }
        }
        if (!enabled && this.teamModeUsed() && !await this.confirmTeamDisable()) return { failed: true }
        try {
          await teams.setEnabled(agent, enabled)
          return undefined
        } catch (error: unknown) {
          return { failed: true, notice: copy.config.writeFailed(error instanceof Error ? error.message : String(error)) }
        }
      },
      setPermission: async (value) => {
        const result = await this.switchPermission(value)
        panel.setRows(buildRows())
        return result
      },
      toggleCards: () => {
        this.setCardsMode(undefined)
        panel.setRows(buildRows())
        return undefined
      },
      setDisplay: async (field, value) => {
        const settings = this.ctx.get('settings') as SettingsService | undefined
        if (settings === undefined) return { failed: true, notice: copy.config.failed(copy.config.unavailable('settings')) }
        const next = this.displayValue(field, value)
        if (next === undefined) return { failed: true, notice: copy.config.writeFailed(copy.config.invalidValue(field)) }
        try {
          await settings.update('terminal-ui', { [field]: next })
          return undefined
        } catch (error: unknown) {
          return { failed: true, notice: copy.config.writeFailed(error instanceof Error ? error.message : String(error)) }
        }
      },
    }
    const displayState = () => ({
      color: this.config.color,
      animation: this.config.animation,
      previewLines: this.config.previewLines,
      windowBlocks: this.config.screen === 'inline' ? Number.MAX_SAFE_INTEGER : this.config.windowBlocks,
      transcriptView: this.config.transcriptView,
      collapseTiming: this.config.collapseTiming,
      foldedReplies: this.config.foldedReplies,
      title: this.config.title,
      locale: this.config.locale,
      busyEnter: this.config.busyEnter,
      programStatus: this.config.programStatus,
      screen: this.config.screen,
    })
    let configPermissionPresets: ConfigPermissionService | undefined
    if (permissionPresets !== undefined) {
      configPermissionPresets = {
        catalog: () => {
          const catalog = permissionPresets.catalog()
          return {
            options: catalog.options.map((option) => {
              const description = option.description ?? copy.prompt.permissionDescriptions[option.value]
              if (description === undefined) return option
              return { ...option, description }
            }),
            defaultOptions: catalog.defaultOptions,
          }
        },
      }
    }
    const buildRows = (): readonly ConfigRow[] => loadConfigRows({
      model: {
        provider: selection.provider,
        model: selection.model,
        effort: selection.reasoningEffort,
        effortImplicit: this.effectiveEffort().implicit,
      },
      permission: this.status?.snapshot().permission,
      display: displayState(),
      /* v8 ignore start -- openConfigPanel runs after startTerminal created this.transcript */
      cardsMode: copy.cards.levels[this.transcript?.cardsMode() ?? 'collapsed'],
      /* v8 ignore stop */
      persistPermissions: this.ctx.get('settings') !== undefined,
      ...(teamMode === undefined ? {} : { teamMode }),
      permissionPresets: configPermissionPresets,
      actions,
    })

    const panel = new ConfigPanel({
      rows: buildRows(),
      palette: this.palette,
      handlers: {
        onCancel: () => { this.closeConfigPanel() },
        onNotice: (message) => { this.transcript?.notice(message) },
        onRestartNotice: (message) => { this.transcript?.notice(message) },
        onChanged: () => { this.tui?.requestRender() },
      },
    })
    this.completion?.close()
    this.bottomList?.close()
    this.configPanel = panel
    this.syncDock()
    this.tui?.requestRender()
  }

  /**
   * Read the presented root Session's saved Agent Teams selection.
   * @returns the projection's selection, or undefined when the composition mounts no Team service or presents a subagent Session.
   */
  private teamMode(): ConfigTeamMode | undefined {
    const agent = this.agent
    const teams = this.ctx.get('agentTeams') as TeamModeService | undefined
    if (agent === undefined || teams === undefined) return undefined
    if (agent.session.header.origin === 'subagent') return undefined
    const values = this.ctx.get('sessionProjections')?.getProjections(agent.session).values
    const projection = values === undefined
      ? undefined
      : (values as { agentTeam?: TeamModeProjection }).agentTeam
    return { enabled: projection?.enabled }
  }

  /**
   * Whether the presented root Session already recorded a model request, the
   * point after which disabling Team mode can affect cache reuse.
   * @returns whether the Session has run.
   */
  private teamModeUsed(): boolean {
    const agent = this.agent
    if (agent === undefined) return false
    const selection = this.ctx.get('sessionProjections')?.getProjections(agent.session).values.modelSelection
    return selection !== undefined && selection.lastUsed !== null
  }

  /**
   * Ask the user to confirm disabling Agent Teams for the presented root Session.
   * @returns whether the user confirmed; Esc and Ctrl+C keep the current mode.
   */
  private async confirmTeamDisable(): Promise<boolean> {
    return await new Promise<boolean>((resolve) => {
      const close = (confirmed: boolean): void => {
        this.setDockOverlay(undefined)
        resolve(confirmed)
      }
      const panel = new ConfirmPanel({
        title: copy.config.teamDisableTitle,
        lines: [copy.config.teamDisableDescription, copy.config.teamDisableWarning],
        confirmLabel: copy.config.teamDisableConfirm,
        cancelLabel: copy.config.teamDisableCancel,
        palette: this.palette,
        onDecision: close,
      })
      this.setDockOverlay({
        component: panel,
        handleInput: (data) => { panel.handleInput(data) },
        close: () => { close(false) },
      })
    })
  }

  /**
   * Convert one display row value into the terminal-ui configuration value.
   * @param field - terminal-ui configuration field.
   * @param value - display value entered or selected by the user.
   * @returns the configured value, or undefined when invalid.
   */
  private displayValue(field: DisplayField, value: string): boolean | number | string | undefined {
    switch (field) {
      case 'color':
      case 'animation':
        return value === copy.config.on
      case 'previewLines':
      case 'windowBlocks': {
        const parsed = Number(value)
        return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined
      }
      case 'title':
        return value.trim() === '' ? undefined : value
      case 'locale':
      case 'busyEnter':
        return value
      case 'transcriptView':
        return parseTranscriptView(value)
      case 'collapseTiming':
        return parseCollapseTiming(value)
      case 'foldedReplies':
        return parseFoldedReplies(value)
      case 'programStatus':
        return value === 'auto' || value === 'always' || value === 'off' ? value : undefined
      case 'screen':
        return undefined
    }
  }

  /** Close the bottom-dock configuration panel. */
  private closeConfigPanel(): void {
    this.configPanel = undefined
    this.syncDock()
    this.tui?.requestRender()
  }

  /** Recompute inline top padding and force a full screen and scrollback repaint. */
  private redrawTranscript(): void {
    this.inlineAnchor?.reanchor()
    this.tui?.renderNow(true)
  }

  /**
   * Cycle or set the transcript's work-details mode.
   * @param argument - an optional mode id or localized name.
   */
  private setWorkDetails(argument: string | undefined): void {
    const transcript = this.transcript
    if (transcript === undefined) return
    const query = argument?.trim()
    let level
    if (query === undefined || query === '') {
      level = nextTranscriptView(transcript.transcriptView())
    } else {
      const parsed = parseTranscriptView(query)
      if (parsed === undefined) {
        transcript.notice(copy.workDetails.available(TRANSCRIPT_VIEW_MODES.join(', ')))
        return
      }
      level = parsed
    }
    transcript.setTranscriptView(level)
    this.footer?.invalidate()
    this.redrawTranscript()
  }

  /**
   * Cycle or set the tool-card visibility mode.
   * @param argument - explicit mode id or localized name; absent cycles.
   * @param expandToggle - when true, an absent argument toggles only collapsed and expanded.
   */
  private setCardsMode(argument: string | undefined, expandToggle = false): void {
    const transcript = this.transcript
    if (transcript === undefined) return
    const query = argument?.trim()
    let mode
    if (query === undefined || query === '') {
      mode = expandToggle ? toggleCardMode(transcript.cardsMode()) : nextCardMode(transcript.cardsMode())
    } else {
      const parsed = parseCardMode(query)
      if (parsed === undefined) {
        transcript.notice(copy.cards.available(CARD_MODES.join(', ')))
        return
      }
      mode = parsed
    }
    transcript.setCardsMode(mode)
    this.footer?.invalidate()
    this.redrawTranscript()
  }

  /** Update OSC 7501 state after one live committed Session event. */
  private onLiveSessionEvent(event: SessionEvent): void {
    switch (event.type) {
      case 'turn/start':
        this.unseenTurnOutcome = undefined
        this.updateActivity()
        return
      case 'tool/call':
      case 'tool/result':
      case 'compaction/start':
      case 'compaction/summary':
      case 'compaction/end':
        this.updateActivity()
        return
      case 'turn/end':
        this.recordTurnOutcome(event.data.reason)
        this.updateActivity()
        return
      default:
        return
    }
  }

  /** Record the unseen turn outcome (`done` or `error`) or reset to `idle` on user cancellation. */
  private recordTurnOutcome(reason: TurnEndReason): void {
    switch (reason.kind) {
      case 'completed':
        this.unseenTurnOutcome = {
          state: 'done',
          message: this.transcript?.lastAssistantSummary() ?? copy.activity.done,
        }
        return
      case 'max-tokens':
        this.unseenTurnOutcome = {
          state: 'done',
          message: copy.activity.maxTokens,
        }
        return
      case 'error':
        this.unseenTurnOutcome = {
          state: 'error',
          message: `${reason.error.code}: ${reason.error.message}`,
        }
        return
      case 'blocked':
        this.unseenTurnOutcome = {
          state: 'error',
          message: copy.activity.turnBlocked,
        }
        return
      case 'aborted':
      case 'interrupted':
      case 'forked':
      default:
        this.unseenTurnOutcome = undefined
    }
  }

  /** Derive integer checklist progress (`0..100`) from the presented Session's `todos` projection. */
  private readTodoProgress(): number | undefined {
    const agent = this.agent
    if (agent === undefined) return undefined
    const values = this.ctx.get('sessionProjections')?.getProjections(agent.session).values as
      | { readonly todos?: unknown }
      | undefined
    const todos = values?.todos
    if (!Array.isArray(todos) || todos.length === 0) return undefined
    let completed = 0
    for (const item of todos) {
      if (typeof item === 'object' && item !== null && (item as { readonly status?: unknown }).status === 'completed') {
        completed += 1
      }
    }
    return Math.round((completed / todos.length) * 100)
  }

  /** Compute the current root OSC 7501 status report from live terminal and Session state. */
  private deriveRootProgramStatus(): Exclude<RootProgramStatusReport, { readonly state: 'clear' }> {
    const modal = this.modal.active()
    if (modal !== undefined) {
      return {
        state: 'blocked',
        app: 'dsh',
        kind: modal.kind,
        message: modal.message,
        ...(modal.progress === undefined ? {} : { progress: modal.progress }),
      }
    }
    if (this.onboarding !== undefined) {
      const onboardingStatus = this.onboarding.programStatus()
      if (onboardingStatus.phase === 'working') {
        return { state: 'working', app: 'dsh', message: onboardingStatus.message }
      }
      return { state: 'blocked', app: 'dsh', kind: 'auth', message: onboardingStatus.message }
    }
    if (this.accountPanel?.currentView().login !== undefined) {
      return { state: 'blocked', app: 'dsh', kind: 'auth', message: copy.account.loginWaiting }
    }
    const turnRunning = this.agent?.status === 'running' || this.transcript?.turnStartedAt() !== undefined
    if (turnRunning) {
      const progress = this.readTodoProgress()
      return {
        state: 'working',
        app: 'dsh',
        message: this.transcript?.activeActivityMessage() ?? copy.activity.working,
        ...(progress === undefined ? {} : { progress }),
      }
    }
    if (this.activeBash !== undefined) {
      return { state: 'working', app: 'dsh', message: `$ ${this.activeBash.command}` }
    }
    if (this.btw.isRunning()) {
      const question = this.btw.current()?.question ?? ''
      const message = question === '' ? copy.btw.thinking : `${copy.btw.title}: ${question}`
      return { state: 'working', app: 'dsh', message }
    }
    if (this.unseenTurnOutcome !== undefined) {
      return {
        state: this.unseenTurnOutcome.state,
        app: 'dsh',
        ...(this.unseenTurnOutcome.message === undefined ? {} : { message: this.unseenTurnOutcome.message }),
      }
    }
    return { state: 'idle', app: 'dsh' }
  }

  /** Push the derived root status and OSC 9;4 progress state to the terminal. */
  private updateActivity(): void {
    const session = this.terminal
    if (session === undefined || this.disposed) return
    const root = this.deriveRootProgramStatus()
    const working = root.state === 'working'
    if (session.syncProgress !== undefined) {
      session.syncProgress(working)
    } else {
      session.terminal.setProgress(working)
    }
    if (session.programStatus !== undefined) {
      session.programStatus.setRoot(root)
    } else {
      session.terminal.setProgramStatus({
        state: root.state,
        app: root.app,
        ...(root.state === 'blocked' && root.kind !== undefined ? { kind: root.kind } : {}),
        ...(root.message === undefined ? {} : { message: root.message }),
      })
    }
  }

  /** Handle Ctrl+C: close a modal, cancel a turn, or exit. */
  private handleInterrupt(): void {
    if (this.modal.cancelCurrent()) return
    if (this.dockOverlay !== undefined) {
      this.dockOverlay.close()
      return
    }
    if (this.configPanel !== undefined) {
      this.closeConfigPanel()
      return
    }
    if (this.bottomList?.active === true) {
      this.bottomList.close()
      return
    }
    if (this.completion?.active === true) {
      this.completion.close()
      return
    }
    if (this.activeBash !== undefined) {
      this.activeBash.cancel()
      return
    }
    if (this.bashMode !== null) {
      this.cancelBashMode()
      return
    }
    if (this.btw.isRunning()) {
      this.btw.dismissOrCancel()
      return
    }
    const agent = this.agent
    if (agent !== undefined && agent.status === 'running') {
      agent.cancel({ kind: 'user' })
      return
    }
    this.requestExit(0)
  }

  /**
   * Request a clean exit: cancel, settle, flush, restore, then exit.
   * @param code - the process exit code.
   */
  private requestExit(code: number): void {
    if (this.exiting) return
    this.exiting = true
    this.transcript?.notice(copy.exit.requested)
    this.tui?.renderNow(true)
    void (async () => {
      const agent = this.agent
      /* v8 ignore next -- every requestExit() caller runs after the Agent was bound */
      if (agent !== undefined) {
        if (agent.status === 'running') agent.cancel({ kind: 'user' })
        try {
          await agent.whenIdle()
        } catch (error: unknown) {
          void error
        }
        try {
          await this.ctx.sessions.flush(agent.session)
        } catch (error: unknown) {
          void error
        }
      }
      /* v8 ignore next -- every requestExit() caller runs after the Agent and terminal were bound */
      const terminal = this.terminal?.terminal
      this.dispose()
      /* v8 ignore next -- every requestExit() caller runs after the Agent and terminal were bound */
      if (agent !== undefined && terminal !== undefined && agent.session.header.origin !== 'subagent') {
        const resumeCommand = formatResumeCommand(agent.session.id)
        const banner = `\r\n${this.palette.dim(copy.exit.resumeHint)}\r\n  ${this.palette.code(resumeCommand)}\r\n`
        try {
          terminal.write(banner)
        } catch (_error) {
          // A broken output stream after terminal teardown must not prevent process exit.
        }
      }
      this.appExit(code)
    })()
  }

  /** Request a frame after `/btw` state changes and re-anchor inline mode when the card shrinks or hides. */
  private syncBtw(): void {
    const visible = this.btw.isVisible()
    const expanded = visible && this.btwCard?.isExpanded === true
    const shrank = (this.btwVisible && !visible) || (this.btwExpanded && !expanded)
    this.btwVisible = visible
    this.btwExpanded = expanded
    if (shrank) this.reanchorInline()
    this.tui?.requestRender()
  }

  /**
   * Start an ephemeral `/btw` side question, or reopen the latest answer in this Session.
   * @param argument - side question text, or empty/undefined to reopen.
   */
  private btwCommand(argument: string | undefined): void {
    const query = argument?.trim() ?? ''
    if (query === '') {
      if (!this.btw.reopen()) {
        this.transcript?.notice(copy.btw.usage)
      }
      return
    }
    if (this.btw.isRunning()) {
      this.transcript?.notice(copy.btw.busy)
      return
    }
    const agent = this.agent
    const selection = this.selection?.current
    /* v8 ignore start -- the composer runs only after startTerminal bound the Agent and selection */
    if (agent === undefined || selection === undefined) {
      this.transcript?.notice(copy.btw.noRoute)
      return
    }
    /* v8 ignore stop */
    void this.btw.ask({
      ctx: this.ctx,
      agent,
      selection,
      question: query,
    })
  }

  /**
   * Present a read-only text panel.
   * @param title - panel heading.
   * @param lines - plain body lines.
   */
  private showText(title: string, lines: readonly string[], maxVisible = 12): void {
    const panel = new TextPanel(title, lines, this.palette, () => { this.setDockOverlay(undefined) }, maxVisible)
    this.setDockOverlay({
      component: panel,
      handleInput: (data) => { panel.handleInput(data) },
      close: () => { this.setDockOverlay(undefined) },
    })
  }

  /**
   * Load the advisory model catalog once, then refresh the footer so the
   * advertised default effort appears without opening the selector.
   * @returns the catalog, or undefined when provider enumeration failed entirely.
   */
  private async ensureCatalog(): Promise<TuiModelCatalog | undefined> {
    try {
      this.catalog ??= await loadTuiModelCatalog(this.ctx)
      this.footer?.invalidate()
      this.tui?.requestRender()
      return this.catalog
    } catch {
      return undefined
    }
  }

  /** @returns the catalog row matching the current selection, when both are available. */
  private currentModelRow(): ReturnType<TuiModelCatalog['rows']['find']> {
    const current = this.selection?.current
    if (current === undefined || this.catalog === undefined) return undefined
    return this.catalog.rows.find(row => row.provider === current.provider && row.model === current.model)
  }

  /**
   * The effort the next request uses: an explicitly selected level, otherwise
   * the adapter-advertised default.
   * @returns the effective effort id, or undefined when the route exposes none.
   */
  private effectiveEffort(): { level: string | undefined; implicit: boolean } {
    const selected = this.selection?.current?.reasoningEffort
    if (selected !== undefined) return { level: selected, implicit: false }
    const level = this.currentModelRow()?.defaultEffort
    return { level, implicit: level !== undefined }
  }

  /**
   * List the current model's effort choices for completion and the chooser.
   * @returns the advertised efforts, plus the provider default when the adapter offers no default.
   */
  private async effortChoices(): Promise<{ value: string; label: string; description?: string }[]> {
    await this.ensureCatalog()
    const row = this.currentModelRow()
    if (row === undefined || row.efforts.length === 0) return []
    const current = this.effectiveEffort().level
    const items = row.efforts.map(effort => ({
      value: effort.id,
      label: effort.name,
      ...(effort.id === current ? { description: copy.model.effortCurrent } : {}),
    }))
    if (row.defaultEffort === undefined) {
      items.unshift({
        value: copy.model.effortDefault,
        label: copy.model.effortDefault,
        ...(current === undefined ? { description: copy.model.effortCurrent } : {}),
      })
    }
    return items
  }

  /**
   * List the composed permission presets for `/permission` argument completion.
   * @returns the catalog options, or an empty list when the service is absent.
   */
  private permissionChoices(): { value: string; label: string; description?: string }[] {
    const presets = this.ctx.get('permissionPresets')
    if (presets === undefined) return []
    return presets.catalog().options.map((option) => {
      const description = option.description ?? copy.prompt.permissionDescriptions[option.value]
      return {
        value: option.value,
        label: option.name,
        ...(description === undefined ? {} : { description }),
      }
    })
  }

  /**
   * Apply an effort id (or the provider default) to the current selection.
   * @param value - an advertised effort id or the `default` sentinel.
   */
  private applyEffort(value: string): void {
    const selection = this.selection
    const current = selection?.current
    if (selection === undefined || current === undefined) return
    if (value === copy.model.effortDefault) {
      selection.current = { provider: current.provider, model: current.model }
    } else {
      selection.current = { provider: current.provider, model: current.model, reasoningEffort: ReasoningEffortId(value) }
    }
    this.footer?.invalidate()
    this.tui?.requestRender()
    this.transcript?.notice(copy.model.effort(effectiveLabel(selection.current.reasoningEffort, this.currentModelRow())))
  }

  /**
   * Dispatch one registered command line and surface its immediate failure.
   * @param text - the command line, including its leading slash and argument.
   * @returns the settled command execution, or `undefined` when not executed.
   */
  private async dispatchCommand(text: string): Promise<CommandExecution | undefined> {
    const agent = this.agent
    if (agent === undefined) {
      this.transcript?.notice(copy.commands.agentNotReady)
      return undefined
    }
    const controller = new AbortController()
    try {
      const result = await this.ctx.commands.execute(agent, text, [], controller.signal)
      if (result === undefined) this.transcript?.notice(copy.commands.unknown(text.replace(/^\//u, '')))
      return result
    } catch (error: unknown) {
      this.transcript?.notice(copy.commands.failed(error instanceof Error ? error.message : String(error)))
      return undefined
    }
  }

  /**
   * Switch the current Session's permission preset through `/permission` and,
   * when `ctx.settings` is composed and the preset is eligible as a default,
   * persist it as `permission.defaultPreset` for future Sessions.
   * @param preset - preset value selected by `/permission` or `/config`.
   * @returns `{ failed: true }` when the switch or persistence fails, otherwise `undefined`.
   */
  private async switchPermission(preset: string): Promise<ConfigActionResult | undefined> {
    const execution = await this.dispatchCommand(`/permission ${preset}`)
    if (execution?.result.kind !== 'success') return { failed: true }
    return await this.persistDefaultPermission(preset)
  }

  /**
   * Save one permission preset as the profile default for future Sessions when
   * both `ctx.settings` and `ctx.permissionPresets` are composed and the
   * catalog advertises the preset in `defaultOptions`.
   * @param preset - preset value already applied to the current Session.
   * @returns `{ failed: true }` when the settings write fails, otherwise `undefined`.
   */
  private async persistDefaultPermission(preset: string): Promise<ConfigActionResult | undefined> {
    const settings = this.ctx.get('settings') as SettingsService | undefined
    const presets = this.ctx.get('permissionPresets')
    if (settings === undefined || presets === undefined) return undefined
    const eligible = presets.catalog().defaultOptions.some(option => option.value === preset)
    if (!eligible) return undefined
    try {
      await settings.update('permission', { defaultPreset: preset })
      return undefined
    } catch (error: unknown) {
      this.transcript?.notice(copy.config.writeFailed(errorMessage(error)))
      return { failed: true }
    }
  }

  /**
   * Show the permission-preset chooser in the bottom dock, or dispatch a preset name directly.
   * @param argument - the optional `/permission` argument.
   */
  private choosePermission(argument: string | undefined): void {
    const query = argument?.trim()
    if (query !== undefined && query !== '') {
      void this.switchPermission(query)
      return
    }
    const choices = this.permissionChoices()
    if (choices.length === 0) {
      void this.dispatchCommand('/permission')
      return
    }
    const current = this.status?.snapshot().permission
    this.completion?.close()
    this.bottomList?.open(
      copy.prompt.permissionTitle,
      choices.map((item) => {
        const description = item.value === current ? copy.prompt.permissionCurrent : item.description
        return {
          value: item.value,
          label: item.label,
          ...(description === undefined ? {} : { description }),
        }
      }),
      (item) => { void this.switchPermission(item.value) },
      () => {},
    )
  }

  /**
   * Show the effort chooser in the bottom dock, or apply the argument directly.
   * @param argument - the optional `/effort` argument.
   */
  private async setEffort(argument: string | undefined): Promise<void> {
    const choices = await this.effortChoices()
    if (choices.length === 0) {
      this.transcript?.notice(copy.model.noEffort)
      return
    }
    const query = argument?.trim().toLowerCase()
    if (query !== undefined && query !== '') {
      const match = choices.find(item => item.value.toLowerCase() === query || item.label.toLowerCase() === query)
      if (match === undefined) {
        this.transcript?.notice(copy.model.effortAvailable(choices.map(item => item.value).join(', ')))
        return
      }
      this.applyEffort(match.value)
      return
    }
    this.completion?.close()
    this.bottomList?.open(
      copy.model.effortTitle,
      choices.map(item => ({
        value: item.value,
        label: item.label,
        ...(item.description === undefined ? {} : { description: item.description }),
      })),
      (item) => { this.applyEffort(item.value) },
      () => {},
    )
  }

  /**
   * Expand `@` mentions of one prompt into image blocks when the composition
   * mounts the services; every failure becomes a transcript notice.
   * @param text - the submitted prompt line.
   * @returns the message content and any attachment diagnostics.
   */
  private async expandPrompt(text: string): Promise<{ content: readonly import('@deepseek-ai/dsh-llm').ContentBlock[]; notices: readonly string[] }> {
    const agent = this.agent
    const expanded = await expandPromptMentions({
      ctx: this.ctx,
      cwd: () => this.status?.snapshot().cwd ?? agent?.session.header.cwd ?? process.cwd(),
      route: () => {
        const current = this.selection?.current
        return current === undefined ? undefined : { provider: current.provider, model: current.model }
      },
    }, text)
    const pending = this.pendingImages
    if (pending.length === 0) return expanded
    this.pendingImages = []
    return { content: [...expanded.content, ...pending], notices: expanded.notices }
  }

  /**
   * Recognize a bracketed terminal paste or raw drag/drop path chunk that may
   * carry clipboard media or filesystem paths.
   * @param data - one terminal input sequence.
   * @returns clipboard media or candidate paths, or undefined for ordinary input.
   */
  private filePasteIntent(data: string):
    | { readonly kind: 'clipboard' }
    | { readonly kind: 'paths'; readonly paths: readonly string[]; readonly raw: string }
    | undefined {
    const start = '\x1b[200~'
    const end = '\x1b[201~'
    if (data.startsWith(start) && data.endsWith(end)) {
      const content = data.slice(start.length, -end.length)
      if (content === '') return { kind: 'clipboard' }
      const paths = parsePastedPaths(content)
      return paths === undefined ? undefined : { kind: 'paths', paths, raw: data }
    }
    if (data.length <= 2 || data.startsWith('\x1b') || /[\u0000-\u001f\u007f]/u.test(data)) return undefined
    const paths = parsePastedPaths(data)
    return paths === undefined ? undefined : { kind: 'paths', paths, raw: data }
  }

  /** Read the host clipboard and attach its files or image. */
  private async pasteFromClipboard(): Promise<void> {
    const read = await readClipboard()
    switch (read.kind) {
      case 'files':
        await this.applyPastedFiles(read.paths)
        return
      case 'image':
        await this.admitClipboardImage(read)
        return
      case 'unavailable':
        this.transcript?.notice(copy.clipboard.unavailable)
        return
      case 'none':
        this.transcript?.notice(copy.clipboard.unsupported)
        return
      case 'failed':
        this.transcript?.notice(copy.clipboard.readFailed(read.message))
        return
    }
  }

  /** Admit one clipboard image and hold it for the next submitted prompt. */
  private async admitClipboardImage(read: Extract<ClipboardRead, { readonly kind: 'image' }>): Promise<void> {
    const route = this.selection?.current
    if (route !== undefined) {
      const info = await this.ctx.llm.resolveModelInfo(route.provider, route.model)
      if (info.inputModalities !== undefined && !info.inputModalities.includes('image')) {
        this.transcript?.notice(copy.mention.unsupportedModel(route.model))
        return
      }
    }
    const attachments = this.ctx.get('attachments')
    if (attachments === undefined) {
      this.transcript?.notice(copy.mention.noAttachments)
      return
    }
    try {
      const admitted = await attachments.admitPromptContent([{
        type: 'image',
        mediaType: read.mediaType,
        data: Buffer.from(read.bytes).toString('base64'),
        name: read.name,
      }])
      const block = admitted[0]
      /* v8 ignore next -- admitting one image part always returns one image part */
      if (block?.type !== 'image') return
      this.pendingImages.push(block)
      this.transcript?.notice(copy.clipboard.attached(read.name))
      this.tui?.requestRender()
    } catch (error: unknown) {
      this.transcript?.notice(copy.clipboard.failed(error instanceof Error ? error.message : String(error)))
    }
  }

  /**
   * Resolve pasted or dropped paths into attachments and `@path` references;
   * a path-like paste that matches no file is inserted as ordinary text.
   * @param paths - candidate paths.
   * @param fallbackRaw - original input to paste when no path exists.
   */
  private async applyPastedFiles(paths: readonly string[], fallbackRaw?: string): Promise<void> {
    const result = await resolvePastedFiles({
      ctx: this.ctx,
      cwd: () => this.status?.snapshot().cwd ?? this.agent?.session.header.cwd ?? process.cwd(),
      route: () => {
        const current = this.selection?.current
        return current === undefined ? undefined : { provider: current.provider, model: current.model }
      },
      pendingImageCount: this.pendingImages.length,
    }, paths)
    if (fallbackRaw !== undefined && result.matched === 0) {
      this.editor?.handleInput(fallbackRaw)
      this.tui?.requestRender()
      return
    }
    for (const image of result.images) this.pendingImages.push(image.block)
    if (result.references.length > 0) this.insertReferences(result.references)
    for (const notice of result.notices) this.transcript?.notice(notice)
    for (const image of result.images) this.transcript?.notice(copy.clipboard.attached(image.name))
    this.tui?.requestRender()
  }

  /** Insert `@path` references at the composer cursor with token separation. */
  private insertReferences(tokens: readonly string[]): void {
    const editor = this.editor
    if (editor === undefined) return
    const { line, col } = editor.getCursor()
    const lineText = editor.getText().split('\n')[line] ?? ''
    const before = lineText.slice(0, col)
    const after = lineText.slice(col)
    const prefix = before !== '' && !/\s$/u.test(before) ? ' ' : ''
    const suffix = after === '' || !/^\s/u.test(after) ? ' ' : ''
    editor.insertTextAtCursor(`${prefix}${tokens.join(' ')}${suffix}`)
  }

  /** Advance through composed permission presets and Plan mode (`Shift+Tab`). */
  private cyclePermission(): void {
    const presets = this.ctx.get('permissionPresets')
    const planMode = this.ctx.get('planMode') as PlanModeService | undefined
    const agent = this.agent
    if (agent === undefined || (presets === undefined && planMode === undefined)) {
      this.transcript?.notice(copy.prompt.permissionUnavailable)
      return
    }
    const choices = presets === undefined ? [] : this.permissionChoices()
    if (choices.length === 0 && planMode === undefined) {
      this.transcript?.notice(copy.prompt.permissionUnavailable)
      return
    }
    if (choices.length === 0 && planMode !== undefined) {
      const currentPlan = planMode.get(agent)
      const nextActive = !(currentPlan.pending ?? currentPlan.active)
      const outcome = planMode.set(agent, nextActive)
      this.syncComposerAppearance()
      this.footer?.invalidate()
      this.tui?.requestRender()
      const queued = outcome === 'queued'
      this.transcript?.notice(nextActive ? copy.plan.switchedOn(queued) : copy.plan.switchedOff(queued))
      return
    }
    if (planMode !== undefined && this.isPlanModeTargetActive()) {
      const first = choices[0]
      /* v8 ignore next -- choices.length > 0 was proven above */
      if (first === undefined) return
      const outcome = planMode.set(agent, false)
      /* v8 ignore next -- choices is non-empty only when presets is defined */
      presets?.set(agent.session, first.value)
      this.syncComposerAppearance()
      this.footer?.invalidate()
      this.tui?.requestRender()
      this.transcript?.notice(copy.plan.switchedToPermission(first.label, outcome === 'queued'))
      return
    }
    const current = this.status?.snapshot().permission
    const index = choices.findIndex(item => item.value === current)
    if (planMode !== undefined && index === choices.length - 1) {
      const outcome = planMode.set(agent, true)
      this.syncComposerAppearance()
      this.footer?.invalidate()
      this.tui?.requestRender()
      this.transcript?.notice(copy.plan.switchedOn(outcome === 'queued'))
      return
    }
    const next = choices[(index + 1) % choices.length]
    /* v8 ignore next -- a non-empty list always has a next entry */
    if (next === undefined) return
    /* v8 ignore next -- choices is non-empty only when presets is defined */
    presets?.set(agent.session, next.value)
    this.syncComposerAppearance()
    this.footer?.invalidate()
    this.tui?.requestRender()
    this.transcript?.notice(copy.prompt.permissionSwitched(next.label))
  }

  /** Advance the current model's reasoning effort and report the new level. */
  private async cycleEffort(): Promise<void> {
    const selection = this.selection
    const current = selection?.current
    if (selection === undefined || current === undefined) return
    try {
      this.catalog ??= await loadTuiModelCatalog(this.ctx)
      const row = this.catalog.rows.find(candidate => candidate.provider === current.provider && candidate.model === current.model)
      if (row === undefined || row.efforts.length === 0) {
        this.transcript?.notice(copy.model.noEffort)
        return
      }
      const effort = nextEffort(row, this.effectiveEffort().level)
      selection.current = {
        provider: current.provider,
        model: current.model,
        ...(effort === undefined ? {} : { reasoningEffort: ReasoningEffortId(effort) }),
      }
      this.footer?.invalidate()
      this.tui?.requestRender()
      this.transcript?.notice(copy.model.effort(effort ?? 'default'))
    } catch (error: unknown) {
      this.transcript?.notice(copy.model.effortFailed(error instanceof Error ? error.message : String(error)))
    }
  }

  /** @returns the preset recorded for the presented Session, if any. */
  private presetId(): string | undefined {
    const agent = this.agent
    if (agent === undefined) return undefined
    return this.ctx.get('agentPresets')?.presetForSession(agent.session) ?? undefined
  }

  /** @returns the localized display name for one preset identity. */
  private presetLabel(id: string): string {
    return copy.preset.names[id] ?? id
  }

  /**
   * Switch the Session to one agent preset before its first turn.
   * @param id - the requested preset identity.
   * @param label - display name already resolved for the chooser row.
   */
  private async selectPreset(id: string, label?: string): Promise<void> {
    const presets = this.ctx.get('agentPresets')
    const agent = this.agent
    if (presets === undefined || agent === undefined) {
      this.transcript?.notice(copy.preset.unavailable)
      return
    }
    const name = label ?? this.presetLabel(id)
    if (this.presetId() === id) {
      this.transcript?.notice(copy.preset.selected(name))
      return
    }
    const boundary = this.ctx.agents.turnBoundaryOf(agent.session)
    if (boundary.openTurnStartSeq !== null || boundary.lastTurn > 0) {
      this.transcript?.notice(copy.preset.locked)
      return
    }
    try {
      const selected = await presets.select(agent, id)
      this.transcript?.notice(copy.preset.selected(label ?? this.presetLabel(selected)))
    } catch (error: unknown) {
      this.transcript?.notice(copy.preset.failed(error instanceof Error ? error.message : String(error)))
    }
    this.tui?.requestRender()
  }

  /**
   * Choose an agent preset, or apply one named on the command line.
   * @param argument - explicit preset identity, when given.
   */
  private async pickPreset(argument: string | undefined): Promise<void> {
    const presets = this.ctx.get('agentPresets')
    const agent = this.agent
    if (presets === undefined || agent === undefined) {
      this.transcript?.notice(copy.preset.unavailable)
      return
    }
    const requested = argument?.trim()
    if (requested !== undefined && requested !== '') {
      await this.selectPreset(requested)
      return
    }
    const rows = await presets.list()
    const current = this.presetId()
    this.completion?.close()
    this.closeConfigPanel()
    this.bottomList?.open(
      copy.prompt.presetTitle,
      rows.map((row) => {
        const description = row.id === current
          ? copy.prompt.presetCurrent
          : (copy.preset.descriptions[row.id] ?? row.description)
        return {
          value: row.id,
          label: row.name ?? this.presetLabel(row.id),
          ...(description === undefined ? {} : { description }),
        }
      }),
      (item) => { void this.selectPreset(item.value, item.label) },
      () => {},
    )
  }

  /** Present the Session status panel. */
  private showStatus(): void {
    const state = this.status?.snapshot()
    const agent = this.agent
    /* v8 ignore next -- the status panel opens only after the interface exists */
    if (state === undefined || agent === undefined) {
      this.showText(copy.panel.status, [copy.commands.agentNotReady])
      return
    }
    const labels = copy.statusPanel
    let effort: string
    if (state.effort === undefined) effort = labels.effortDefault
    else effort = state.effortImplicit ? labels.effortImplicit(state.effort) : state.effort
    const preset = this.presetId()
    const lines = [
      `${labels.session.padEnd(12, ' ')} ${agent.session.id}`,
      `${labels.created.padEnd(12, ' ')} ${new Date(agent.session.header.createdAt).toISOString()}`,
      `${labels.cwd.padEnd(12, ' ')} ${state.cwd}`,
      /* v8 ignore start -- run() installs a current selection before the status panel opens */
      `${labels.provider.padEnd(12, ' ')} ${this.selection?.current?.provider ?? agent.options.provider}`,
      /* v8 ignore stop */
      `${labels.model.padEnd(12, ' ')} ${state.model}`,
      `${labels.preset.padEnd(12, ' ')} ${preset === undefined ? labels.notAvailable : this.presetLabel(preset)}`,
      `${labels.effort.padEnd(12, ' ')} ${effort}`,
      `${labels.reasoning.padEnd(12, ' ')} ${copy.workDetails.levels[this.transcript?.transcriptView() ?? 'standard']}`,
      `${labels.cards.padEnd(12, ' ')} ${copy.cards.levels[this.transcript?.cardsMode() ?? 'collapsed']}`,
      `${labels.permissions.padEnd(12, ' ')} ${state.permission ?? 'unknown'}`,
      `${labels.state.padEnd(12, ' ')} ${state.status}`,
      `${labels.tokens.padEnd(12, ' ')} ↑${String(state.inputTokens)} ↓${String(state.outputTokens)}`,
      `${labels.cache.padEnd(12, ' ')} ${state.cacheRate === undefined ? labels.notAvailable : `${String(Math.round(state.cacheRate * 100))}%`}`,
      `${labels.context.padEnd(12, ' ')} ${state.contextPercent === undefined ? labels.notAvailable : `${String(Math.round(state.contextPercent * 100))}%`}`,
    ]
    this.showText(copy.panel.status, lines)
  }

  /** Present the model selector over the live advisory catalog. */
  private async openModelSelector(): Promise<void> {
    const catalog = await loadTuiModelCatalog(this.ctx)
    this.catalog = catalog
    const close = (): void => { this.setDockOverlay(undefined) }
    const panel = new ModelSelectorPanel(
      catalog,
      this.palette,
      (selection) => {
        /* v8 ignore next -- the selector opens only after run() installed the selection */
        /* v8 ignore next -- setup runs only after run() installs the selection */
        if (this.selection !== undefined) this.selection.current = selection
        this.footer?.invalidate()
        this.tui?.requestRender()
        close()
      },
      close,
    )
    this.setDockOverlay({
      component: panel,
      handleInput: (data) => { panel.handleInput(data) },
      close,
    })
  }
}

/** Deadline for one account profile or wallet query. */
const ACCOUNT_QUERY_TIMEOUT_MS = 15_000

/** One stored-Session chooser row and the reason it may be disabled. */
interface SessionChoice {
  /** The listed Session the row represents. */
  readonly record: SessionRecord
  /** Why the terminal cannot adopt it, when it cannot. */
  readonly disabled?: string
}

/**
 * Whether one path currently resolves to a directory.
 * @param path - absolute directory path from a Session header.
 * @returns whether the path is a readable directory.
 */
function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch (error: unknown) {
    // An unreachable directory rejects the switch instead of aborting the terminal.
    void error
    return false
  }
}

/**
 * Render one arbitrary failure for a terminal notice.
 * @param error - thrown value.
 * @returns its message.
 */
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** One account query exceeded the terminal's wait budget. */
class AccountQueryTimeoutError extends TuiError {
  constructor(message: string) {
    super('TUI_ACCOUNT_QUERY_TIMEOUT', message)
  }
}

/**
 * Bound one account request without leaving its rejection unhandled.
 * @param promise - provider operation.
 * @param signal - closes the panel or supersedes the request.
 * @returns the provider value.
 * @throws {AccountQueryTimeoutError} after the terminal's deadline.
 */
async function withAccountTimeout<T>(promise: Promise<T>, signal: AbortSignal, timeoutMs: number): Promise<T> {
  /* v8 ignore next -- callers check a live panel before starting the request */
  if (signal.aborted) throw new AccountQueryTimeoutError(copy.account.timeout)
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new AccountQueryTimeoutError(copy.account.timeout)) }, timeoutMs)
    /* v8 ignore next -- panel close/refresh cancellation is covered by the timeout path */
    const onAbort = (): void => { cleanup(); reject(new AccountQueryTimeoutError(copy.account.timeout)) }
    const cleanup = (): void => { clearTimeout(timer); signal.removeEventListener('abort', onAbort) }
    signal.addEventListener('abort', onAbort, { once: true })
    // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- preserve the provider's rejection reason
    promise.then(() => { cleanup(); resolve() }, (error: unknown) => { cleanup(); reject(error) })
  })
  return await promise
}

/**
 * Settle one account query for partial rendering.
 * @param promise - provider operation.
 * @param signal - closes the panel or supersedes the request.
 * @returns the value or its failure.
 */
async function settle<T>(
  promise: Promise<T>,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> {
  try {
    return { ok: true, value: await withAccountTimeout(promise, signal, timeoutMs) }
  } catch (error: unknown) {
    return { ok: false, error }
  }
}

/**
 * Order one provider's rows with DeepSeek Flash first.
 * @param rows - catalog rows.
 * @param provider - provider route to keep.
 * @returns the provider's rows, preferred model first.
 */
function preferredRows(rows: readonly TuiModelRow[], provider: string): readonly TuiModelRow[] {
  return rows.filter(row => row.provider === provider)
    .sort((left, right) => Number(right.model === 'deepseek-flash') - Number(left.model === 'deepseek-flash'))
}

/** Label one effective effort for the transcript notice.
 * @param selected - the explicitly selected effort, when any.
 * @param row - the current model row, when the catalog loaded.
 * @returns the selected level, the advertised default, or `default`.
 */
function effectiveLabel(selected: string | undefined, row: TuiModelRow | undefined): string {
  return selected ?? row?.defaultEffort ?? copy.model.effortDefault
}

/**
 * Choose the initial model selection: the latest logged request route when one
 * exists, otherwise the Agent's creation route.
 * @param agent - the presented root Agent.
 * @returns the selection installed on the Agent scope.
 */
function initialSelection(agent: Agent): ModelSelection {
  const config = agent.session.requestHeader()?.config
  if (config !== undefined) {
    return {
      provider: config.provider,
      model: config.model,
      ...(config.reasoningEffort === undefined ? {} : { reasoningEffort: config.reasoningEffort }),
    }
  }
  const { provider, model } = agent.options
  if (provider === undefined || model === undefined) {
    throw new TuiError('TUI_MISSING_ROUTE', 'terminal-ui: the presented Agent carries no provider/model route')
  }
  return {
    provider,
    model,
    ...(agent.options.reasoningEffort === undefined ? {} : { reasoningEffort: agent.options.reasoningEffort }),
  }
}
