/**
 * Footer state: model, tokens, context pressure, permission preset, working
 * directory, title, and running status read from Session projections.
 *
 * @module @deepseek-ai/dsh-tui/status
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-token-meter'
import type {} from '@deepseek-ai/dsh-permission-presets'
import type {} from '@deepseek-ai/dsh-session-title'
import type {} from '@deepseek-ai/dsh-working-directory'
import { RUNNING_ANIMATION_INTERVAL_MS } from './animation.ts'
import { copy } from './copy.ts'
import { DEFAULT_TRANSCRIPT_VIEW } from './presentation.ts'
import type { ModelSelectionRef } from './model-selection.ts'
import type { ResolvedConfig } from './config.ts'
import type { FooterSnapshot, PlanModeStatus } from './components/footer.ts'

/** Narrow interface of the optional composed `ctx.planMode` service. */
export interface PlanModeService {
  /**
   * Read the logged plan state and any pending selection awaiting the next accepted pre-step.
   * @param agent - the presented root Agent.
   * @returns current logged state plus an optional pending target.
   */
  get(agent: Agent): { readonly active: boolean; readonly pending?: boolean }
  /**
   * Select whether plan mode should be active for `agent`.
   * @param agent - the presented root Agent.
   * @param active - target plan-mode state.
   * @returns transition outcome.
   */
  set(agent: Agent, active: boolean): 'committed' | 'queued' | 'cancelled' | 'noop'
}

/** Narrow wire view published by the `plan` projection unit. */
export interface PlanProjectionView {
  /** Logged plan-mode state. */
  readonly active: boolean
  /** Whether a pending `/plan` selection differs from {@link active}. */
  readonly pending: boolean
}

/**
 * Resolve the visible Plan-mode status from `ctx.planMode` (when composed on
 * the host) or the `plan` Session projection view.
 *
 * @param ctx - host context.
 * @param agent - presented Agent.
 * @param projectionValues - client-visible projection map, when available.
 * @returns active/transition status, or `undefined` when Plan mode is inactive.
 */
export function resolvePlanModeStatus(
  ctx: Context,
  agent: Agent,
  projectionValues?: unknown,
): PlanModeStatus | undefined {
  const service = ctx.get('planMode') as PlanModeService | undefined
  if (service !== undefined) {
    const state = service.get(agent)
    const target = state.pending ?? state.active
    if (state.active && target) return 'active'
    if (!state.active && target) return 'entering'
    if (state.active && !target) return 'leaving'
    return undefined
  }
  const view = (projectionValues as { readonly plan?: PlanProjectionView } | undefined)?.plan
  if (view === undefined) return undefined
  if (view.active && !view.pending) return 'active'
  if (!view.active && view.pending) return 'entering'
  if (view.active && view.pending) return 'leaving'
  return undefined
}

/** Values the status model needs from the terminal application. */
export interface StatusDeps {
  /** Host context carrying the Session projection registry. */
  readonly ctx: Context
  /** @returns the presented Agent. */
  readonly agent: () => Agent | undefined
  /** The mutable per-step model selection installed on the Agent scope. */
  readonly selection: ModelSelectionRef
  /** Resolved terminal configuration. */
  readonly config: ResolvedConfig
  /** @returns whether the running status sweep animates. */
  readonly animation: () => boolean
  /** @returns the effort the next request uses, including an advertised default. */
  readonly effort: () => { readonly level: string | undefined; readonly implicit: boolean }
  /** @returns the active work-details mode. */
  readonly reasoning: () => import('./presentation.ts').TranscriptViewMode
  /** @returns the active tool-card visibility mode. */
  readonly cards: () => import('./cards.ts').CardMode
  /** @returns when the running turn started, or undefined while idle. */
  readonly turnStartedAt: () => number | undefined
  /** Ask for a frame after a projection change. */
  readonly requestRender: () => void
}

/** Computes the footer snapshot and keeps it current through projection changes. */
export class StatusModel {
  private readonly deps: StatusDeps
  private stopChanges: (() => void) | undefined

  /**
   * @param deps - application values.
   */
  constructor(deps: StatusDeps) {
    this.deps = deps
    const projections = deps.ctx.get('sessionProjections')
    if (projections !== undefined) {
      this.stopChanges = projections.onChanged((session) => {
        if (session === deps.agent()?.session) deps.requestRender()
      })
    }
  }

  /** Stop listening to projection changes. */
  dispose(): void {
    this.stopChanges?.()
    this.stopChanges = undefined
  }

  /**
   * Read the current footer values.
   * @returns one immutable snapshot, complete even before the Agent exists.
   */
  snapshot(): FooterSnapshot {
    const agent = this.deps.agent()
    const selection = this.deps.selection.current
    if (agent === undefined || selection === undefined) {
      return {
        cwd: this.deps.config.sessionId,
        title: undefined,
        model: 'starting',
        effort: undefined,
        effortImplicit: false,
        reasoning: copy.workDetails.label(copy.workDetails.levels[DEFAULT_TRANSCRIPT_VIEW]),
        cards: copy.cards.label(copy.cards.levels['collapsed']),
        inputTokens: 0,
        outputTokens: 0,
        cacheRate: undefined,
        contextPercent: undefined,
        permission: undefined,
        status: copy.status.idle,
        elapsedSeconds: undefined,
        pendingSteering: 0,
        pendingQueued: 0,
      }
    }
    const projections = this.deps.ctx.get('sessionProjections')
    const session = agent.session
    // The footer shows the client-visible views, not the host fold states.
    const values = projections?.getProjections(session).values
    const usage = values?.tokenUsage
    const pressure = values?.contextPressure
    const permissions = values?.permissions
    const title = values?.title
    const directory = values?.workingDirectory
    const inputTokens = usage === undefined
      ? 0
      : usage.uncachedInputTokens + usage.cacheReadTokens + usage.cacheWriteTokens
    const cacheRate = inputTokens > 0 && usage !== undefined ? usage.cacheReadTokens / inputTokens : undefined
    const occupied = pressure?.projectedTokens ?? pressure?.pressureTokens
    const contextPercent = occupied !== undefined && pressure?.contextWindow !== undefined
      ? occupied / pressure.contextWindow
      : undefined
    const inbox = values?.inbox
    const startedAt = this.deps.turnStartedAt()
    const elapsedSeconds = agent.status === 'running' && startedAt !== undefined
      ? Math.max(0, Math.floor((Date.now() - startedAt) / 1000))
      : undefined
    const effort = this.deps.effort()
    const planMode = resolvePlanModeStatus(this.deps.ctx, agent, values)
    return {
      cwd: directory ?? session.header.cwd ?? process.cwd(),
      title: title ?? undefined,
      model: selection.model,
      effort: effort.level,
      effortImplicit: effort.implicit,
      reasoning: copy.workDetails.label(copy.workDetails.levels[this.deps.reasoning()]),
      cards: copy.cards.label(copy.cards.levels[this.deps.cards()]),
      inputTokens,
      outputTokens: usage?.outputTokens ?? 0,
      cacheRate,
      contextPercent,
      permission: permissions?.currentValue,
      ...(planMode === undefined ? {} : { planMode }),
      status: agent.status === 'running' ? copy.status.running : copy.status.idle,
      ...(agent.status === 'running' && this.deps.animation()
        ? { statusPhase: Math.floor(Date.now() / RUNNING_ANIMATION_INTERVAL_MS) }
        : {}),
      elapsedSeconds,
      pendingSteering: inbox?.['next-step'].length ?? 0,
      pendingQueued: inbox?.['next-turn'].length ?? 0,
    }
  }
}
