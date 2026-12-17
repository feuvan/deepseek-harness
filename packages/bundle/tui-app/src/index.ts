/**
 * The TUI application's Agent owner: it creates the fresh Session or resumes
 * the exact persisted one the terminal will present, then disposes that Agent
 * with the application. The terminal plugin itself stays presentation-only.
 *
 * @module @deepseek-ai/dsh-tui-app
 */

import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type {} from '@deepseek-ai/dsh-cmdline'
import type {} from '@deepseek-ai/dsh-fs'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type {} from '@deepseek-ai/dsh-session-query'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type { AgentHandle, AgentOptions } from '@deepseek-ai/dsh-agent'
import type { Session, SessionEvent, SessionId, SessionOrigin } from '@deepseek-ai/dsh-session'
import type { AppExit } from '@deepseek-ai/dsh-cmdline'
import type { SessionNew, SessionNewRequest, SessionRewind, SessionRewindRequest } from '@deepseek-ai/dsh-tui'
import { brandString } from '@deepseek-ai/dsh-brand'
import { HarnessError } from '@deepseek-ai/dsh-error'
import z from '@deepseek-ai/schemastery'

/** Stable service key provided by this owner and consumed by the terminal's `/new`. */
const SESSION_NEW_SERVICE = 'terminalSessionNew'

/** Stable service key provided by this owner and consumed by the terminal's `/rewind`. */
const SESSION_REWIND_SERVICE = 'terminalSessionRewind'

/** Stable Cordis plugin name. */
export const name = 'tui-session'

/** Services required before the presented Agent can be created or resumed. */
export const inject = ['agentDefaultModel', 'agentPresets', 'agents']

/** Row configuration supplied from the app's startup service. */
export interface Config {
  /** Exact Session identity this launch presents. */
  sessionId: string
  /** Persisted Session to resume instead of creating a fresh one. */
  resumeSessionId?: string
  /** Agent preset requested for a fresh Session; the registry default when omitted. */
  preset?: string
}

/** Validated schema for {@link Config}. */
export const Config: z<Config> = z.object({
  sessionId: z.string().min(1),
  resumeSessionId: z.string().min(1),
  preset: z.string().min(1),
})

/** The Session facts that decide whether the TUI may drive a stored Session. */
interface AdoptableHeader {
  cwd?: string | undefined
  origin?: SessionOrigin | undefined
  parentSession?: SessionId | undefined
  agentPreset?: string | undefined
}

/** Structural view of `ctx.sessions` when a Session store is composed. */
interface SessionStoreLike {
  get(id: SessionId): Session | undefined
  flush(session: Session): Promise<void>
}

/** Mutable holder tracking the single live root Agent handle owned by `tui-session`. */
interface OwnedAgentSlot {
  current: AgentHandle | undefined
  rewinding: boolean
}

type TuiSessionErrorCode =
  | 'TUI_MALFORMED_PRESET_EVENT'
  | 'TUI_UNADOPTABLE_SESSION'
  | 'TUI_MISSING_CWD'
  | 'TUI_CWD_MISMATCH'
  | 'TUI_COMPOSITION_MISSING'
  | 'TUI_MISSING_PRESET'
  | 'TUI_PRESET_MISMATCH'
  | 'TUI_PRESET_CHANGED'
  | 'TUI_REWIND_IN_FLIGHT'
  | 'TUI_SESSION_SWITCH_IN_FLIGHT'

class TuiSessionError extends HarnessError {
  declare readonly code: TuiSessionErrorCode

  constructor(code: TuiSessionErrorCode, message: string) {
    super(message, code)
  }
}

/**
 * The preset a Session currently runs under: its creation header advanced by
 * the last recorded selection.
 * @param header - the Session header.
 * @param events - the Session's durable events in log order.
 * @param sessionId - the presented identity, used in diagnostics.
 * @returns the recorded preset, when one was selected.
 * @throws when a selection record is malformed, which must not read as "no preset".
 */
function currentPreset(header: AdoptableHeader, events: Iterable<SessionEvent>, sessionId: SessionId): string | undefined {
  let preset = header.agentPreset
  for (const event of events) {
    if (event.type !== 'agent-preset/selected') continue
    const selected: unknown = event.data.agentPreset
    if (typeof selected !== 'string' || selected === '') {
      throw new TuiSessionError(
        'TUI_MALFORMED_PRESET_EVENT',
        `session "${sessionId}" records a malformed agent-preset/selected event and cannot be resumed`,
      )
    }
    preset = selected
  }
  return preset
}

/**
 * Reject a Session the terminal must not adopt.
 * @param header - the Session header.
 * @param sessionId - the presented identity.
 * @param cwd - the current process working directory.
 * @throws when the Session is a subagent, side conversation, legacy fork, or recorded elsewhere.
 */
function assertAdoptable(header: AdoptableHeader, sessionId: SessionId, cwd: string): void {
  const unadoptable = header.origin !== 'rewind'
    && (header.origin === 'subagent' || header.origin === 'side' || header.parentSession !== undefined)
  if (unadoptable) {
    throw new TuiSessionError(
      'TUI_UNADOPTABLE_SESSION',
      `session "${sessionId}" is a subagent or forked session and cannot be driven directly`,
    )
  }
  if (header.cwd === undefined) {
    throw new TuiSessionError(
      'TUI_MISSING_CWD',
      `session "${sessionId}" recorded no working directory, so it cannot be resumed`,
    )
  }
  if (header.cwd !== cwd) {
    throw new TuiSessionError(
      'TUI_CWD_MISMATCH',
      `session "${sessionId}" was recorded in "${header.cwd}", not "${cwd}"; run dsh tui from that directory`,
    )
  }
}

/** Resolve the canonical process working directory through `ctx.fs` when mounted. */
async function resolveCwd(ctx: Context): Promise<string> {
  const fs = ctx.get('fs')
  return fs === undefined ? process.cwd() : fs.processPath(await fs.resolve('.'))
}

/**
 * Fork or recreate a `rewind` child Session in place, swap the owned root
 * Agent handle after the new Agent mounts, and dispose the previous handle.
 */
async function rewindOwnedAgent(
  ctx: Context,
  slot: OwnedAgentSlot,
  request: SessionRewindRequest,
): Promise<AgentHandle['agent']> {
  if (slot.rewinding) {
    throw new TuiSessionError('TUI_REWIND_IN_FLIGHT', `session "${request.sourceSessionId}" is already being rewound`)
  }
  if (ctx.get('sessionPersistence') === undefined) {
    throw new TuiSessionError('TUI_COMPOSITION_MISSING', 'tui /rewind requires the sessionPersistence service; dsh-base provides it')
  }
  const query = ctx.get('sessionQuery')
  if (query === undefined) {
    throw new TuiSessionError('TUI_COMPOSITION_MISSING', 'tui /rewind requires the sessionQuery service; dsh-base provides it')
  }
  slot.rewinding = true
  try {
    const cwd = await resolveCwd(ctx)
    const sessions = ctx.get('sessions') as SessionStoreLike | undefined
    const liveSource = sessions?.get(request.sourceSessionId)
    if (sessions !== undefined && liveSource !== undefined) {
      await sessions.flush(liveSource)
    }
    const presets = ctx.agentPresets
    const route = request.selection ?? ctx.agentDefaultModel.currentSelection()
    const agentOptions: AgentOptions = {
      provider: route.provider,
      model: route.model,
      ...(route.reasoningEffort === undefined ? {} : { reasoningEffort: route.reasoningEffort }),
    }
    let nextHandle: AgentHandle
    {
      using observation = await query.observeSession(request.sourceSessionId, { projectionMode: 'none' })
      assertAdoptable(observation.header, request.sourceSessionId, cwd)
      const presetId = currentPreset(observation.header, await observation.data.readEvents(), request.sourceSessionId)
      if (presetId === undefined) {
        throw new TuiSessionError(
          'TUI_MISSING_PRESET',
          `session "${request.sourceSessionId}" recorded no agent preset; the terminal runs agent presets, so start a new Session`,
        )
      }
      const preset = await presets.resolve(presetId)
      const childId = brandString<SessionId>(`session-${randomUUID()}`)
      await using scope = await presets.acquireScope(preset.id)
      void scope
      if (request.boundarySeq !== null) {
        const childData = await observation.data.fork(childId, {
          at: request.boundarySeq,
          meta: {
            cwd,
            origin: 'rewind',
            parentSession: request.sourceSessionId,
            agentPreset: preset.id,
          },
        })
        nextHandle = await ctx.agents.createFromData(childData, {
          mode: 'create',
          agentOptions,
          setup: async (agentCtx, agent) => {
            agent.inbox.clear()
            await presets.mount(agentCtx, preset.id)
          },
        })
      } else {
        nextHandle = await ctx.agents.create({
          sessionId: childId,
          meta: {
            cwd,
            origin: 'rewind',
            parentSession: request.sourceSessionId,
            agentPreset: preset.id,
          },
          agentOptions,
          setup: async (agentCtx) => { await presets.mount(agentCtx, preset.id) },
        })
      }
    }
    const previous = slot.current
    slot.current = nextHandle
    if (previous !== undefined) await previous.dispose()
    return nextHandle.agent
  } finally {
    slot.rewinding = false
  }
}

/**
 * Flush the current Session, mint a brand-new top-level Session in the same
 * working directory under the active Agent preset, swap the owned root Agent
 * handle once creation succeeds, and dispose the previous handle.
 */
async function createNewOwnedAgent(
  ctx: Context,
  config: Config,
  slot: OwnedAgentSlot,
  request: SessionNewRequest,
): Promise<AgentHandle['agent']> {
  if (slot.rewinding) {
    throw new TuiSessionError('TUI_SESSION_SWITCH_IN_FLIGHT', `session "${request.sourceSessionId}" is already switching`)
  }
  slot.rewinding = true
  try {
    const cwd = await resolveCwd(ctx)
    const sessions = ctx.get('sessions') as SessionStoreLike | undefined
    const liveSource = sessions?.get(request.sourceSessionId)
    if (sessions !== undefined && liveSource !== undefined) {
      await sessions.flush(liveSource)
    }
    let presetId: string | undefined
    const query = ctx.get('sessionQuery')
    if (query !== undefined) {
      try {
        using observation = await query.observeSession(request.sourceSessionId, { projectionMode: 'none' })
        presetId = currentPreset(observation.header, await observation.data.readEvents(), request.sourceSessionId)
      } catch (error: unknown) {
        if (error instanceof TuiSessionError) throw error
        presetId = liveSource?.header.agentPreset ?? config.preset
      }
    } else {
      presetId = liveSource?.header.agentPreset ?? config.preset
    }
    const presets = ctx.agentPresets
    const preset = await presets.resolve(presetId ?? config.preset)
    const route = request.selection ?? ctx.agentDefaultModel.currentSelection()
    const agentOptions: AgentOptions = {
      provider: route.provider,
      model: route.model,
      ...(route.reasoningEffort === undefined ? {} : { reasoningEffort: route.reasoningEffort }),
    }
    const nextSessionId = brandString<SessionId>(`session-${randomUUID()}`)
    await using scope = await presets.acquireScope(preset.id)
    void scope
    const nextHandle = await ctx.agents.create({
      sessionId: nextSessionId,
      meta: { cwd, agentPreset: preset.id },
      agentOptions,
      setup: async (agentCtx) => { await presets.mount(agentCtx, preset.id) },
    })
    const previous = slot.current
    slot.current = nextHandle
    if (previous !== undefined) await previous.dispose()
    return nextHandle.agent
  } finally {
    slot.rewinding = false
  }
}

/** Report a contained startup failure and request a failing exit. */
function fail(exit: AppExit, error: unknown): void {
  process.stderr.write(`dsh: ${error instanceof Error ? error.message : String(error)}\n`)
  exit(1)
}

/**
 * Create or resume the presented Agent after the complete application mounts.
 * @param ctx - plugin context carrying the core Agent services.
 * @param config - validated row configuration.
 * @param slot - mutable owner slot tracking the active root Agent handle.
 */
async function start(ctx: Context, config: Config, slot: OwnedAgentSlot): Promise<void> {
  // Loader siblings mount concurrently; wait for the composed tools, adapters,
  // and policies before the first Agent is published.
  await ctx.get('loader')?.await()
  const presets = ctx.agentPresets
  const selection = ctx.agentDefaultModel.currentSelection()
  const agentOptions: AgentOptions = {
    provider: selection.provider,
    model: selection.model,
    ...(selection.reasoningEffort === undefined ? {} : { reasoningEffort: selection.reasoningEffort }),
  }
  const cwd = await resolveCwd(ctx)
  const sessionId = brandString<SessionId>(config.sessionId)
  if (config.resumeSessionId === undefined) {
    const preset = await presets.resolve(config.preset)
    await using scope = await presets.acquireScope(preset.id)
    void scope
    slot.current = await ctx.agents.create({
      sessionId,
      meta: { cwd, agentPreset: preset.id },
      agentOptions,
      setup: async (agentCtx) => { await presets.mount(agentCtx, preset.id) },
    })
    return
  }
  const resumeSessionId = brandString<SessionId>(config.resumeSessionId)
  if (ctx.get('sessionPersistence') === undefined) {
    throw new TuiSessionError('TUI_COMPOSITION_MISSING', 'tui --resume requires the sessionPersistence service; dsh-base provides it')
  }
  const query = ctx.get('sessionQuery')
  if (query === undefined) {
    throw new TuiSessionError('TUI_COMPOSITION_MISSING', 'tui --resume requires the sessionQuery service; dsh-base provides it')
  }
  let presetId: string | undefined
  {
    using observation = await query.observeSession(resumeSessionId, { projectionMode: 'none' })
    assertAdoptable(observation.header, resumeSessionId, cwd)
    presetId = currentPreset(observation.header, await observation.data.readEvents(), resumeSessionId)
  }
  if (presetId === undefined) {
    throw new TuiSessionError(
      'TUI_MISSING_PRESET',
      `session "${resumeSessionId}" recorded no agent preset; the terminal runs agent presets, so start a new Session`,
    )
  }
  if (config.preset !== undefined && config.preset !== presetId) {
    throw new TuiSessionError(
      'TUI_PRESET_MISMATCH',
      `session "${resumeSessionId}" runs under agent preset "${presetId}", not "${config.preset}"; drop --preset or start a new Session`,
    )
  }
  const preset = await presets.resolve(presetId)
  await using scope = await presets.acquireScope(preset.id)
  void scope
  slot.current = await ctx.agents.resume({
    resumeSessionId,
    agentOptions,
    setup: async (agentCtx) => { await presets.mount(agentCtx, preset.id) },
  })
  // The observation was a snapshot: another writer may have moved the Session
  // before this process took the write lease.
  using resumed = await query.observeSession(resumeSessionId, { projectionMode: 'none' })
  assertAdoptable(resumed.header, resumeSessionId, cwd)
  const resumedPreset = currentPreset(resumed.header, await resumed.data.readEvents(), resumeSessionId)
  if (resumedPreset !== presetId) {
    throw new TuiSessionError(
      'TUI_PRESET_CHANGED',
      `session "${resumeSessionId}" changed agent preset to "${resumedPreset ?? 'none'}" while the terminal was resuming it`,
    )
  }
}

/**
 * Mount the Agent owner for the terminal front door.
 * @param ctx - plugin context carrying the Agent registry and default model.
 * @param config - validated row configuration.
 * @throws when the launcher did not provide the exit request.
 */
export function apply(ctx: Context, config: Config): void {
  // appExit is a launcher-provided host value, not an injected service.
  const exit = ctx.get('appExit')
  if (exit === undefined) {
    throw new TuiSessionError('TUI_COMPOSITION_MISSING', 'tui-session: the launcher must provide ctx.appExit before the tree mounts')
  }
  const slot: OwnedAgentSlot = { current: undefined, rewinding: false }
  ctx.effect(() => () => slot.current?.dispose(), 'tui-session: presented Agent')
  const rewindService: SessionRewind = {
    rewind: request => rewindOwnedAgent(ctx, slot, request),
  }
  const newService: SessionNew = {
    create: request => createNewOwnedAgent(ctx, config, slot, request),
  }
  ctx.provide(SESSION_REWIND_SERVICE, rewindService)
  ctx.provide(SESSION_NEW_SERVICE, newService)
  void start(ctx, config, slot).catch((error: unknown) => { fail(exit, error) })
}
