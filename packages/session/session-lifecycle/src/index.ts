/**
 * Shared Host-side Session lifecycle: preset composition, Agent creation and
 * resume, directory identity, and bulk Session adoption checks used by every
 * surface that owns root Agents.
 *
 * @module @deepseek-ai/dsh-session-lifecycle
 */

import { mkdir } from 'node:fs/promises'
import type { Context } from '@deepseek-ai/cordis'
import { installModelSelection } from '@deepseek-ai/dsh-agent'
import type { AgentHandle, AgentOptions, AgentSetup } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import type {} from '@deepseek-ai/dsh-fs'
import type { Session, SessionEvent, SessionId, SessionOrigin } from '@deepseek-ai/dsh-session'
import type { SessionData } from '@deepseek-ai/dsh-session-data'
import type { SessionObservation } from '@deepseek-ai/dsh-session-query'

/** Resolved Agent preset identity and pre-publication setup callback. */
export interface SessionComposition {
  /** Preset identity recorded on the new Agent, when a preset roster is composed. */
  readonly agentPreset?: string
  /** Setup run while the Agent activates, before publication. */
  readonly setup: AgentSetup
}

/** Structural Session header fields that decide adoption and lineage. */
export interface SessionOriginHeader {
  /** Durable Session classification, when created from another Session. */
  readonly origin?: SessionOrigin | undefined
  /** Creator or source Session identity, when recorded. */
  readonly parentSession?: SessionId | undefined
}

/** Header fields used when reading a recorded Agent preset. */
export interface RecordedPresetHeader {
  /** Preset recorded on the Session creation header, when any. */
  readonly agentPreset?: string | undefined
}

/** Result of reading the current preset from a Session's durable log. */
export interface RecordedPresetReading {
  /** Latest recorded preset identity, when one exists. */
  readonly preset?: string
  /** Whether a selection record was malformed and must not be read as "no preset". */
  readonly malformed: boolean
}

/**
 * Check whether a Session header belongs to a subagent, side conversation, or
 * legacy fork that must not be driven as a top-level Session.
 *
 * A `rewind` child names its source in `parentSession` for lineage yet acts as
 * an ordinary top-level conversation.
 * @param header - Session header metadata.
 * @returns `true` when the Session must not be adopted directly.
 */
export function isUnadoptableSessionHeader(header: SessionOriginHeader): boolean {
  if (header.origin === 'rewind') return false
  return header.origin === 'subagent' || header.origin === 'side' || header.parentSession !== undefined
}

/**
 * Read the latest recorded Agent preset from a Session creation header and
 * its durable event log.
 * @param header - Session creation header.
 * @param events - Session events in log order.
 * @returns the recorded preset and whether a selection record was malformed.
 */
export function recordPresetFromLog(
  header: RecordedPresetHeader,
  events: Iterable<SessionEvent>,
): RecordedPresetReading {
  let preset = header.agentPreset
  for (const event of events) {
    if (event.type !== 'agent-preset/selected') continue
    const selected: unknown = event.data.agentPreset
    if (typeof selected !== 'string' || selected === '') return { malformed: true }
    preset = selected
  }
  return {
    ...(preset === undefined ? {} : { preset }),
    malformed: false,
  }
}

/** Request to create one root Agent from an empty Session. */
export interface CreateSessionAgentRequest {
  /** Session and Agent identity. */
  readonly sessionId: SessionId
  /** Project directory the Session owns. */
  readonly cwd: string
  /** Preset composition and setup callback. */
  readonly composition: SessionComposition
  /** Agent options; defaults to {@link SessionLifecycle.agentOptions}. */
  readonly agentOptions?: AgentOptions
  /** Lineage metadata layered into the Session header. */
  readonly origin?: SessionOrigin
  /** Source Session identity for a child Session. */
  readonly parentSession?: SessionId
  /** Whether to create the project directory when absent. */
  readonly ensureDirectory?: boolean
  /** Whether to canonicalize the header cwd through `ctx.fs`; defaults to true. */
  readonly canonicalizeCwd?: boolean
  /** Keep the preset generation retained across creation (extended surfaces). */
  readonly holdPresetScope?: boolean
  /** Observe the created handle before the preset scope releases. */
  readonly onCreated?: (handle: AgentHandle) => void | Promise<void>
}

/** Request to create one root Agent from imported or forked Session data. */
export interface CreateSessionAgentFromDataRequest {
  /** Imported or forked Session data. */
  readonly data: SessionData
  /** Preset composition and setup callback. */
  readonly composition: SessionComposition
  /** Agent options; defaults to {@link SessionLifecycle.agentOptions}. */
  readonly agentOptions?: AgentOptions
  /** Keep the preset generation retained across creation (extended surfaces). */
  readonly holdPresetScope?: boolean
  /** Observe the created handle before the preset scope releases. */
  readonly onCreated?: (handle: AgentHandle) => void | Promise<void>
}

/** Request to resume one persisted Session as a root Agent. */
export interface ResumeSessionAgentRequest {
  /** Persisted Session identity to reopen for writing. */
  readonly sessionId: SessionId
  /** Preset composition and setup callback. */
  readonly composition: SessionComposition
  /** Agent options; defaults to {@link SessionLifecycle.agentOptions}. */
  readonly agentOptions?: AgentOptions
  /** Keep the preset generation retained across resume (extended surfaces). */
  readonly holdPresetScope?: boolean
  /** Observe the resumed handle before the preset scope releases. */
  readonly onCreated?: (handle: AgentHandle) => void | Promise<void>
}

/**
 * Owns the Host-side lifecycle shared by root-Agent owners.
 */
export class SessionLifecycle {
  /** @param ctx - host context carrying Agent, model, persistence, and fs services. */
  constructor(private readonly ctx: Context) {}

  /**
   * Agent options read from the default model selection on each access.
   * @returns options whose provider, model, and effort follow default changes.
   * @throws when the composition provides no `agentDefaultModel` service.
   */
  agentOptions(): AgentOptions {
    const defaults = this.ctx.get('agentDefaultModel')
    if (defaults === undefined) {
      throw /* plain-error: missing composition service is a startup invariant reported as plain text */ new Error('session-lifecycle: agentDefaultModel is required to create Agents')
    }
    return {
      get provider() { return defaults.currentSelection().provider },
      get model() { return defaults.currentSelection().model },
      get reasoningEffort() { return defaults.currentSelection().reasoningEffort },
    }
  }

  /**
   * Resolve the preset id and pre-publication Agent setup for one create or resume.
   * Without a preset roster, setup installs only the model selection.
   * @param presetId - requested preset, or the registry default when omitted.
   * @returns resolved preset identity and setup callback.
   */
  async composeAgent(presetId: string | undefined): Promise<SessionComposition> {
    const presets = this.ctx.get('agentPresets')
    if (presets === undefined) {
      return { setup: (agentCtx) => { installModelSelection(agentCtx) } }
    }
    const resolvedId = (await presets.resolve(presetId)).id
    return {
      agentPreset: resolvedId,
      setup: async (agentCtx) => {
        installModelSelection(agentCtx)
        await presets.mount(agentCtx, resolvedId)
      },
    }
  }

  /**
   * Read the current Agent preset from the Session projection.
   * @param session - live Session whose projection state is available.
   * @returns current preset, or undefined without a roster or recorded selection.
   */
  presetForSession(session: Session): string | undefined {
    return this.ctx.get('agentPresets')?.presetForSession(session) ?? undefined
  }

  /**
   * Read the current Agent preset from an all-projections observation.
   * @param observation - exact Session observation carrying its projection snapshot.
   * @returns current preset, or undefined when absent.
   * @throws when the observation carries no projection snapshot.
   */
  presetForObservation(observation: SessionObservation): string | undefined {
    if (observation.projections === undefined) {
      throw /* plain-error: an unprojected observation is a caller defect reported as plain text */ new Error('session-lifecycle: Agent activation requires a projected Session observation')
    }
    return observation.projections.values.agentPreset ?? undefined
  }

  /**
   * Canonical spelling of one project directory, as Session headers record it.
   * @param cwd - project directory path.
   * @returns canonical path through `ctx.fs`, or the input path without it.
   */
  async canonicalDirectory(cwd: string): Promise<string> {
    const fs = this.ctx.get('fs')
    return fs === undefined ? cwd : fs.processPath(await fs.resolve(cwd))
  }

  /**
   * Whether a request names the directory a header records, by spelling or canonical form.
   * @param recorded - cwd recorded on the header.
   * @param requested - requested project directory.
   * @returns whether the two name the same directory.
   */
  async namesDirectory(recorded: string | undefined, requested: string): Promise<boolean> {
    return recorded === requested || (recorded !== undefined && recorded === await this.canonicalDirectory(requested))
  }

  /**
   * Whether a Session has no started turn and no open turn boundary.
   * @param session - live or observed Session.
   * @returns whether the Session is blank and may be reused.
   */
  isBlank(session: Session): boolean {
    const boundary = this.ctx.agents.turnBoundaryOf(session)
    return boundary.openTurnStartSeq === null && boundary.lastTurn === 0
  }

  /**
   * Create one root Agent from an empty Session.
   * @param request - identity, directory, composition, and metadata.
   * @returns the Agent handle, whose disposal remains with the caller.
   */
  async createAgent(request: CreateSessionAgentRequest): Promise<AgentHandle> {
    return await this.withPresetScope(request.composition.agentPreset, request.holdPresetScope === true, async () => {
      const cwd = request.canonicalizeCwd === false
        ? request.cwd
        : await this.canonicalDirectory(request.cwd)
      if (request.ensureDirectory === true) {
        try {
          await mkdir(cwd, { recursive: true })
        } catch (error: unknown) {
          throw /* plain-error: preserves the original filesystem failure as cause for the caller's report */ new Error(`failed to ensure project directory "${cwd}": ${String(error)}`, { cause: error })
        }
      }
      const handle = await this.ctx.agents.create({
        sessionId: request.sessionId,
        agentOptions: request.agentOptions ?? this.agentOptions(),
        meta: {
          cwd,
          ...(request.origin === undefined ? {} : { origin: request.origin }),
          ...(request.parentSession === undefined ? {} : { parentSession: request.parentSession }),
          ...(request.composition.agentPreset === undefined ? {} : { agentPreset: request.composition.agentPreset }),
        },
        setup: request.composition.setup,
      })
      await request.onCreated?.(handle)
      return handle
    })
  }

  /**
   * Create one root Agent from imported or forked Session data.
   * @param request - Session data, composition, and options.
   * @returns the Agent handle.
   */
  async createAgentFromData(request: CreateSessionAgentFromDataRequest): Promise<AgentHandle> {
    return await this.withPresetScope(request.composition.agentPreset, request.holdPresetScope === true, async () => {
      const handle = await this.ctx.agents.createFromData(request.data, {
        agentOptions: request.agentOptions ?? this.agentOptions(),
        setup: request.composition.setup,
      })
      await request.onCreated?.(handle)
      return handle
    })
  }

  /**
   * Resume one persisted Session as a root Agent.
   * @param request - persisted identity, composition, and options.
   * @returns the Agent handle.
   */
  async resumeAgent(request: ResumeSessionAgentRequest): Promise<AgentHandle> {
    return await this.withPresetScope(request.composition.agentPreset, request.holdPresetScope === true, async () => {
      const handle = await this.ctx.agents.resume({
        resumeSessionId: request.sessionId,
        agentOptions: request.agentOptions ?? this.agentOptions(),
        setup: request.composition.setup,
      })
      await request.onCreated?.(handle)
      return handle
    })
  }

  private async withPresetScope<Value>(
    presetId: string | undefined,
    hold: boolean,
    operation: () => Promise<Value>,
  ): Promise<Value> {
    const presets = this.ctx.get('agentPresets')
    if (!hold || presetId === undefined || typeof presets?.acquireScope !== 'function') return await operation()
    await using scope = await presets.acquireScope(presetId)
    void scope
    return await operation()
  }
}
