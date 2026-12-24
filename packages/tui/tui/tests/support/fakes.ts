/**
 * Test doubles and real minimal services for terminal tests.
 *
 * @module tests/support/fakes
 */

import { Context } from '@deepseek-ai/cordis'
import { onTestFinished } from 'vitest'
import { MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import { buildSessionHeader, SessionId, SessionLogOffset } from '@deepseek-ai/dsh-session'
import type { Session, SessionEvent, SessionHeaderMeta } from '@deepseek-ai/dsh-session'
import SessionStore, { Session as ConcreteSession } from '@deepseek-ai/dsh-session-store'
import type { Agent, AgentStatus, ModelSelection } from '@deepseek-ai/dsh-agent'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import type { Inbox } from '@deepseek-ai/dsh-agent'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'

/**
 * Create a context with the supplied services provided directly.
 * @param services - service name to test double.
 * @returns the context.
 */
export function testContext(services: Record<string, unknown> = {}): Context {
  const ctx = new Context()
  for (const [name, value] of Object.entries(services)) ctx.provide(name, value)
  return ctx
}

/**
 * Mount the real Session store and in-memory Session data service on one context.
 * @param ctx - the owning context.
 * @returns a promise settled after both fibers activate.
 */
export async function mountSessions(ctx: Context): Promise<void> {
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(SessionStore)
}

/** Seed and header overrides for {@link createSession}. */
export interface CreateTestSessionOptions {
  /** Replay events copied into the Session data before entering the store. */
  readonly seed?: readonly SessionEvent[]
  /** Header metadata layered into `buildSessionHeader`. */
  readonly meta?: SessionHeaderMeta
}

/**
 * Create a real live Session in the provided store.
 * @param ctx - context carrying `ctx.sessions` and `MemorySessionDataService`.
 * @param id - exact Session identity.
 * @param seedOrOptions - seed events or creation options.
 * @returns the live Session.
 */
export function createSession(
  ctx: Context,
  id: string | SessionId = 'session-test',
  seedOrOptions: readonly SessionEvent[] | CreateTestSessionOptions = [],
): Session {
  const sessionId = SessionId(id)
  const isSeedList = (value: readonly SessionEvent[] | CreateTestSessionOptions): value is readonly SessionEvent[] =>
    Array.isArray(value)
  const options: CreateTestSessionOptions = isSeedList(seedOrOptions)
    ? { seed: seedOrOptions }
    : seedOrOptions
  const data = (ctx.sessionData as MemorySessionDataService).replayDecodedLog({
    header: buildSessionHeader(sessionId, options.meta),
    events: options.seed ?? [],
    inheritedEventCount: SessionLogOffset(0),
    eventState: 'shared-frozen',
  })
  const session = ctx.sessions.prepare(data, { mode: 'create' })
  const detach = ctx.sessions.enter(session)
  ctx.effect(() => detach, 'fakes.createSession')
  ctx.sessions.announce(session)
  return session
}

/**
 * Create a real detached Session backed by per-test in-memory data.
 * @param id - exact Session identity.
 * @returns the detached Session.
 */
export function detachedSession(id: string | SessionId = 'session-test'): Session {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  const dataService = new MemorySessionDataService(ctx)
  const sessionId = SessionId(id)
  return ConcreteSession.fromData(dataService.replayDecodedLog({
    header: buildSessionHeader(sessionId),
    events: [],
    inheritedEventCount: SessionLogOffset(0),
    eventState: 'detached',
  }), { mode: 'create' })
}

/** Options for {@link testInbox}. */
export interface TestInboxOptions {
  /** Messages already waiting for the next turn. */
  readonly nextTurn?: readonly UserMessage[]
  /** Records the identity of every removed next-turn message. */
  readonly removed?: string[]
}

/** An inbox double whose next-turn queue is mutable and observable. */
export function testInbox(options: TestInboxOptions = {}): Inbox {
  const nextTurn = [...(options.nextTurn ?? [])]
  const removed = options.removed
  return {
    nextTurn,
    nextStep: [],
    clear: () => { nextTurn.splice(0) },
    append: () => {},
    prepend: () => {},
    replace: () => false,
    remove: (id) => {
      const index = nextTurn.findIndex(message => message.id === id)
      if (index < 0) return false
      nextTurn.splice(index, 1)
      removed?.push(String(id))
      return true
    },
    splice: () => [],
  }
}

/** Options for {@link testAgent}. */
export interface TestAgentOptions {
  /** The real Session the Agent presents. */
  readonly session: Session
  /** Initial status; defaults to idle. */
  readonly status?: AgentStatus
  /** Agent creation options; defaults to a test provider/model. */
  readonly options?: Agent['options']
  /** Received prompts and steering input, in call order. */
  readonly received?: string[]
  /** Cancellation causes received, in call order. */
  readonly cancels?: string[]
}

/**
 * Build one Agent double around a real Session and a real scoped context.
 * @param options - session, status, and recording sinks.
 * @returns the Agent and its scoped context.
 */
export function testAgent(options: TestAgentOptions): { agent: Agent; ctx: Context } {
  const ctx = new Context()
  const received = options.received ?? []
  const cancels = options.cancels ?? []
  const inbox = testInbox()
  let modelSelection: ModelSelection | undefined
  const agent: Agent = {
    id: options.session.id,
    session: options.session,
    inbox,
    status: options.status ?? 'idle',
    model: {
      current: () => {
        if (modelSelection !== undefined) return modelSelection
        const route = options.options
        if (route?.provider === undefined || route.model === undefined) return undefined
        return {
          provider: route.provider,
          model: route.model,
          ...route.reasoningEffort === undefined ? {} : { reasoningEffort: route.reasoningEffort },
        }
      },
      select: (selection) => {
        modelSelection = { ...selection }
      },
    },
    ctx,
    options: options.options ?? { provider: 'test', model: 'test' },
    cancel: (cause) => { cancels.push(cause.kind) },
    whenIdle: async () => {},
    runMaintenance: async task => task(new AbortController().signal),
    send: (message) => { received.push(message.content.map(block => block.type === 'text' ? block.text : '').join('')) },
    followup: (message) => { received.push(message.content.map(block => block.type === 'text' ? block.text : '').join('')) },
    steer: (message) => { received.push(message.content.map(block => block.type === 'text' ? block.text : '').join('')) },
    inject: () => {},
    wake: () => {},
  }
  return { agent, ctx }
}

/** Presenter overrides for a test tool. */
export interface TestToolPresenters {
  /** Call-time presenter. */
  readonly presentCall?: ToolDefinition['presentCall']
  /** Result-time presenter. */
  readonly presentResult?: ToolDefinition['presentResult']
}

/**
 * Build one registered-tool double with optional presenters.
 * @param name - registered tool name.
 * @param presenters - presenter overrides.
 * @returns the tool definition.
 */
export function testTool(name: string, presenters: TestToolPresenters = {}): ToolDefinition {
  const tool = defineTool({
    name,
    description: 'test tool',
    parameters: { value: { type: 'string' } },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute() {
      return ''
    },
  })
  return {
    ...tool,
    ...(presenters.presentCall === undefined ? {} : { presentCall: presenters.presentCall }),
    ...(presenters.presentResult === undefined ? {} : { presentResult: presenters.presentResult }),
  }
}
