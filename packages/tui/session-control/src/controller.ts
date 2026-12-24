/**
 * Terminal Session-control plugin: `/new`, `/sessions`, `/resume`, and
 * `/rewind` over `ctx.terminalUi` and the app-shell Session services.
 *
 * @module @deepseek-ai/dsh-tui-session-control
 */

import { statSync } from 'node:fs'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent, ModelSelection } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-permission-presets'
import type {} from '@deepseek-ai/dsh-agent-team'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { SessionRecord } from '@deepseek-ai/dsh-session-query'
import { isUnadoptableSessionHeader } from '@deepseek-ai/dsh-session-lifecycle'
import { copy } from '@deepseek-ai/dsh-tui/copy'
import { TuiError, type TerminalListRow, type TerminalUi } from '@deepseek-ai/dsh-tui'
import { SESSION_HANDOFF_SERVICE } from '@deepseek-ai/dsh-tui/handoff'
import { SESSION_NEW_SERVICE, type SessionNewRequest } from './new-session.ts'
import {
  SESSION_REWIND_SERVICE,
  collectRewindCheckpoints,
  resolveRewindArgument,
  type RewindCheckpoint,
  type SessionRewindRequest,
} from './rewind.ts'

/** One stored-Session chooser row and the reason it may be disabled. */
interface SessionChoice {
  readonly record: SessionRecord
  readonly disabled?: string
}

/** One failure rendered into a terminal notice. */
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Whether one path currently resolves to a directory. */
function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch (error: unknown) {
    // An unreachable directory rejects the switch instead of aborting the terminal.
    void error
    return false
  }
}

/** Choose the initial model selection for a replacement Agent. */
function fallbackSelection(agent: Agent): ModelSelection {
  const config = agent.session.requestHeader()?.config
  if (config !== undefined) {
    return {
      provider: config.provider,
      model: config.model,
      ...(config.reasoningEffort === undefined ? {} : { reasoningEffort: config.reasoningEffort }),
    }
  }
  return {
    provider: agent.options.provider ?? '',
    model: agent.options.model ?? '',
    ...(agent.options.reasoningEffort === undefined ? {} : { reasoningEffort: agent.options.reasoningEffort }),
  }
}

/** Owns Session switching commands and their preflight checks. */
export class SessionControlController {
  private switching = false
  private readonly state: { disposed: boolean } = { disposed: false }
  private get disposed(): boolean { return this.state.disposed }

  /**
   * @param ctx - host context carrying Session services and app-shell contracts.
   * @param ui - terminal contribution seam.
   */
  constructor(private readonly ctx: Context, private readonly ui: TerminalUi) {}

  /**
   * Register `/new`, `/sessions`, `/resume`, and `/rewind`.
   * @returns disposer removing commands and releasing a transition flag.
   */
  install(): () => void {
    const disposers = [
      this.ui.registerCommand({
        name: 'new',
        description: copy.commands.newSession,
        argumentHint: '[prompt]',
        run: argument => this.newSessionCommand(argument),
      }),
      this.ui.registerCommand({
        name: 'sessions',
        description: copy.commands.sessions,
        run: () => this.openSessionsPanel(),
      }),
      this.ui.registerCommand({
        name: 'resume',
        description: copy.commands.resume,
        argumentHint: '<id>',
        run: argument => this.resumeCommand(argument),
      }),
      this.ui.registerCommand({
        name: 'rewind',
        description: copy.commands.rewind,
        argumentHint: '[last|#<turn>]',
        run: argument => this.rewindCommand(argument),
      }),
      this.ui.onDispose(() => {
        this.state.disposed = true
      }),
    ]
    return () => {
      this.state.disposed = true
      this.switching = false
      this.ui.setSessionSwitchActive(false)
      for (const dispose of disposers.splice(0)) dispose()
    }
  }

  /**
   * Present the stored-Session chooser.
   */
  private async openSessionsPanel(): Promise<void> {
    let records: readonly SessionRecord[]
    try {
      records = await this.listSessions()
    } catch (error: unknown) {
      this.ui.notice(copy.sessions.listFailed(errorMessage(error)))
      return
    }
    const rows: TerminalListRow[] = []
    const choices = new Map<string, SessionChoice>()
    for (const record of records) {
      const header = record.header
      if (isUnadoptableSessionHeader(header)) continue
      if (header.id === this.ui.agent()?.session.id) continue
      const disabled = this.sessionDisabled(record)
      choices.set(header.id, { record, ...(disabled === undefined ? {} : { disabled }) })
      rows.push({
        value: header.id,
        label: this.sessionTitle(record) ?? header.id,
        description: disabled ?? this.sessionDescription(record),
      })
    }
    if (rows.length === 0) {
      this.ui.notice(copy.sessions.empty)
      return
    }
    this.ui.openList(copy.sessions.title, rows, (item) => {
      const choice = choices.get(item.value)
      /* v8 ignore next -- the chooser only offers values inserted into the map */
      if (choice === undefined) return
      if (choice.disabled !== undefined) {
        this.ui.notice(choice.disabled)
        return
      }
      void this.resumeSession(choice.record)
    }, () => {})
  }

  /**
   * Resume one Session named on the command line, or open the chooser.
   * @param argument - exact stored Session identity, or undefined to browse.
   */
  private async resumeCommand(argument: string | undefined): Promise<void> {
    const requested = argument?.trim()
    if (requested === undefined || requested === '') {
      await this.openSessionsPanel()
      return
    }
    if (this.ui.agent()?.status === 'running') {
      this.ui.notice(copy.sessions.busy)
      return
    }
    const id = SessionId(requested)
    if (id === this.ui.agent()?.session.id) {
      this.ui.notice(copy.sessions.same)
      return
    }
    let records: readonly SessionRecord[]
    try {
      records = await this.listSessions()
    } catch (error: unknown) {
      this.ui.notice(copy.sessions.listFailed(errorMessage(error)))
      return
    }
    const record = records.find(item => item.header.id === id)
    if (record === undefined) {
      this.ui.notice(copy.sessions.notFound(id))
      return
    }
    const disabled = this.sessionDisabled(record)
    if (disabled !== undefined) {
      this.ui.notice(disabled)
      return
    }
    await this.resumeSession(record)
  }

  /**
   * Save the presented Session and hand the process to the launcher.
   * @param record - the listed target Session.
   */
  private async resumeSession(record: SessionRecord): Promise<void> {
    if (this.switching || this.disposed) return
    if (this.ui.agent()?.status === 'running') {
      this.ui.notice(copy.sessions.busy)
      return
    }
    const handoff = this.ctx.get(SESSION_HANDOFF_SERVICE)
    if (handoff === undefined) {
      this.ui.notice(copy.sessions.unavailable)
      return
    }
    const query = this.ctx.get('sessionQuery')
    /* v8 ignore next 4 -- the terminal plugin injects sessionQuery before it activates */
    if (query === undefined) {
      this.ui.notice(copy.sessions.failed('the sessionQuery service is not composed'))
      return
    }
    this.switching = true
    this.ui.setSessionSwitchActive(true)
    try {
      const observation = await query.observeSession(record.header.id, { projectionMode: 'none' })
      const header = observation.header
      observation[Symbol.dispose]()
      if (isUnadoptableSessionHeader(header)) {
        this.ui.notice(copy.sessions.disabled.subagent)
        return
      }
      if (header.cwd === undefined) {
        this.ui.notice(copy.sessions.disabled.missingCwd)
        return
      }
      if (header.agentPreset === undefined) {
        this.ui.notice(copy.sessions.disabled.missingPreset)
        return
      }
      if (!isDirectory(header.cwd)) {
        this.ui.notice(copy.sessions.cwdUnavailable(header.cwd))
        return
      }
      const agent = this.ui.agent()
      /* v8 ignore next -- the composer is live only after the Agent is presented */
      if (agent !== undefined) {
        try {
          await this.ctx.sessions.flush(agent.session)
        } catch (error: unknown) {
          this.ui.notice(copy.sessions.flushFailed(errorMessage(error)))
          return
        }
      }
      const current = this.ui.agent()
      if (current !== undefined && current.status === 'running') {
        this.ui.notice(copy.sessions.busy)
        return
      }
      await this.ui.handoff(header.id, header.cwd)
    } catch (error: unknown) {
      this.ui.notice(copy.sessions.failed(errorMessage(error)))
    } finally {
      /* v8 ignore next -- terminal teardown during an in-flight handoff leaves the switch flag inert */
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- teardown can run while an awaited operation is pending
      if (!this.disposed) {
        this.switching = false
        this.ui.setSessionSwitchActive(false)
      }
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
   * @returns the logged title, or undefined when neither projection nor cache holds one.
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
    if (isUnadoptableSessionHeader(record.header)) return copy.sessions.disabled.subagent
    if (record.live) return copy.sessions.disabled.live
    if (record.header.cwd === undefined) return copy.sessions.disabled.missingCwd
    if (record.header.agentPreset === undefined) return copy.sessions.disabled.missingPreset
    return undefined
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
   * Open the `/rewind` chooser or immediately rewind to an explicit selector.
   * @param argument - optional `last` or `#<turn>` selector.
   */
  private async rewindCommand(argument: string | undefined): Promise<void> {
    if (this.switching || this.disposed) return
    const agent = this.ui.agent()
    /* v8 ignore next 4 -- the composer is live only after run() binds an Agent */
    if (agent === undefined) {
      this.ui.notice(copy.commands.agentNotReady)
      return
    }
    if (this.ui.isBusy()) {
      this.ui.notice(copy.rewind.busy)
      return
    }
    if (this.ctx.get(SESSION_REWIND_SERVICE) === undefined) {
      this.ui.notice(copy.rewind.unavailable)
      return
    }
    const query = this.ctx.get('sessionQuery')
    /* v8 ignore next 4 -- the terminal plugin injects sessionQuery before activation */
    if (query === undefined) {
      this.ui.notice(copy.rewind.failedNotice('the sessionQuery service is not composed'))
      return
    }
    let checkpoints: readonly RewindCheckpoint[]
    try {
      await this.ctx.sessions.flush(agent.session)
      using observation = await query.observeSession(agent.session.id, { projectionMode: 'none' })
      checkpoints = collectRewindCheckpoints(await observation.data.readEvents(), copy.rewind)
    } catch (error: unknown) {
      this.ui.notice(copy.rewind.failedNotice(errorMessage(error)))
      return
    }
    if (checkpoints.length === 0) {
      this.ui.notice(copy.rewind.empty)
      return
    }
    const resolution = resolveRewindArgument(checkpoints, argument)
    if (resolution.kind === 'invalid') {
      this.ui.notice(copy.rewind.usage)
      return
    }
    if (resolution.kind === 'not-found') {
      this.ui.notice(copy.rewind.notFound(resolution.turn))
      return
    }
    if (resolution.kind === 'select') {
      await this.performRewind(resolution.checkpoint)
      return
    }
    const byTurn = new Map(checkpoints.map(item => [String(item.turn), item]))
    const rows: TerminalListRow[] = checkpoints.map(item => ({
      value: String(item.turn),
      label: item.label,
      ...(item.description === undefined ? {} : { description: item.description }),
    }))
    this.ui.openList(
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
   * Replace the presented Session with a rewind child and restore the prompt.
   * @param checkpoint - chosen user-turn checkpoint to retract.
   */
  private async performRewind(checkpoint: RewindCheckpoint): Promise<void> {
    /* v8 ignore next -- rewindCommand checks the switch flag and closes the chooser on selection */
    if (this.switching || this.disposed) return
    const agent = this.ui.agent()
    /* v8 ignore next -- rewindCommand validates a bound Agent before opening or selecting */
    if (agent === undefined) return
    if (this.ui.isBusy()) {
      this.ui.notice(copy.rewind.busy)
      return
    }
    const rewindService = this.ctx.get(SESSION_REWIND_SERVICE)
    /* v8 ignore next 4 -- rewindCommand checks SESSION_REWIND_SERVICE before opening */
    if (rewindService === undefined) {
      this.ui.notice(copy.rewind.unavailable)
      return
    }
    this.switching = true
    this.ui.setSessionSwitchActive(true)
    try {
      /* v8 ignore next -- run() installs this.selection before startTerminal enables commands */
      const carrySelection = this.ui.currentSelection() ?? fallbackSelection(agent)
      const carryPermission = checkpoint.boundarySeq === null
        ? this.ctx.get('permissionPresets')?.current(agent.session)
        : undefined
      const carryTeamEnabled = checkpoint.boundarySeq === null ? this.teamModeEnabled() : undefined
      const request: SessionRewindRequest = {
        sourceSessionId: agent.session.id,
        boundarySeq: checkpoint.boundarySeq,
        selection: carrySelection,
      }
      const nextAgent = await rewindService.rewind(request)
      /* v8 ignore next -- terminal teardown during an in-flight rewind stops UI updates */
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- teardown can run while an awaited operation is pending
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
        await this.ctx.get('agentTeams')?.setEnabled(nextAgent, true)
      }
      await this.ui.presentAgent(nextAgent, {
        selection: carrySelection,
        editorText: checkpoint.promptText,
      })
      this.ui.notice(copy.rewind.rewound(checkpoint.turn))
    } catch (error: unknown) {
      this.ui.notice(copy.rewind.failedNotice(errorMessage(error)))
    } finally {
      /* v8 ignore next -- terminal teardown during an in-flight rewind leaves the switch flag inert */
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- teardown can run while an awaited operation is pending
      if (!this.disposed) {
        this.switching = false
        this.ui.setSessionSwitchActive(false)
      }
    }
  }

  /**
   * Start a fresh top-level Session in place.
   * @param argument - optional initial prompt.
   */
  private async newSessionCommand(argument: string | undefined): Promise<void> {
    if (this.switching || this.disposed) return
    const agent = this.ui.agent()
    /* v8 ignore next 4 -- the composer is live only after run() binds an Agent */
    if (agent === undefined) {
      this.ui.notice(copy.commands.agentNotReady)
      return
    }
    if (this.ui.isBusy()) {
      this.ui.notice(copy.newSession.busy)
      return
    }
    const newService = this.ctx.get(SESSION_NEW_SERVICE)
    if (newService === undefined) {
      this.ui.notice(copy.newSession.unavailable)
      return
    }
    const previousSavedId = this.ui.hasSessionHistory() ? agent.session.id : undefined
    const initialPrompt = argument?.trim() ?? ''
    this.switching = true
    this.ui.setSessionSwitchActive(true)
    let switched = false
    try {
      /* v8 ignore next -- run() installs this.selection before startTerminal enables commands */
      const carrySelection = this.ui.currentSelection() ?? fallbackSelection(agent)
      const request: SessionNewRequest = {
        sourceSessionId: agent.session.id,
        selection: carrySelection,
      }
      const nextAgent = await newService.create(request)
      /* v8 ignore next -- terminal teardown during an in-flight switch stops UI updates */
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- teardown can run while an awaited operation is pending
      if (this.disposed) return
      await this.ui.presentAgent(nextAgent, {
        selection: carrySelection,
        editorText: '',
        scrollToBottom: true,
      })
      this.ui.notice(
        previousSavedId === undefined
          ? copy.newSession.started
          : copy.newSession.startedSaved(previousSavedId),
      )
      switched = true
    } catch (error: unknown) {
      this.ui.notice(copy.newSession.failedNotice(errorMessage(error)))
    } finally {
      /* v8 ignore next -- terminal teardown during an in-flight switch leaves the switch flag inert */
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- teardown can run while an awaited operation is pending
      if (!this.disposed) {
        this.switching = false
        this.ui.setSessionSwitchActive(false)
      }
    }
    if (switched && initialPrompt !== '') {
      this.ui.submitPrompt(initialPrompt)
    }
  }

  /** @returns whether the presented root Session enabled Agent Teams. */
  private teamModeEnabled(): boolean | undefined {
    const teams = this.ctx.get('agentTeams')
    if (teams === undefined) return undefined
    const agent = this.ui.agent()
    if (agent === undefined) return undefined
    const projection = this.ctx.get('sessionProjections')?.getProjections(agent.session).values.agentTeam as
      | { readonly enabled?: boolean }
      | undefined
    return projection?.enabled
  }
}
