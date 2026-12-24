import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import {
  ReasoningEffortId,
  createAssistantMessage,
  createSystemMessage,
  createUserMessage,
  type ToolCallId,
} from '@deepseek-ai/dsh-llm'
import { SessionId, SessionSeq, type Session } from '@deepseek-ai/dsh-session'
import { formatBashContextMessage } from '../../src/bash-context.ts'
import { BottomList } from '../../src/bottom-list.ts'
import { Banner } from '../../src/components/banner.ts'
import { copy, setCopyLocale } from '../../src/copy.ts'
import { ModalHost, registerApprovalAnswerer, registerQuestionAnswerer } from '../../src/interactions.ts'
import { DOUBLE_ESCAPE_WINDOW_MS, TerminalApp } from '../../src/lifecycle.ts'
import { bindModelSelection } from '../../src/model-selection.ts'
import { createPalette } from '../../src/palette.ts'
import { SessionControlController } from '@deepseek-ai/dsh-tui-session-control/src/controller.ts'
import { SESSION_REWIND_SERVICE } from '@deepseek-ai/dsh-tui-session-control/src/rewind.ts'
import {
  collectRewindCheckpoints,
  resolveRewindArgument,
  type SessionRewind,
  type SessionRewindRequest,
} from '@deepseek-ai/dsh-tui-session-control/src/rewind.ts'
import { isUnadoptableSessionHeader } from '@deepseek-ai/dsh-session-lifecycle'
import { createSession, mountSessions } from '../support/fakes.ts'
import {
  agentDouble,
  agentsDouble,
  appExitDouble,
  commandsDouble,
  freshContext,
  headlessSession,
  llmDouble,
  observation,
  projectionsDouble,
  screenLines,
  terminalConfig,
  userQuestionsDouble,
  waitForScreen,
  type AgentDouble,
} from '../core/harness.ts'

afterEach(() => {
  vi.useRealTimers()
  setCopyLocale('en')
})

function callId(id: string): ToolCallId {
  return brandString<ToolCallId>(id)
}

function appendCompletedTurn(
  session: Session,
  turn: number,
  prompt: string,
  reply: string,
  toolCount = 0,
): SessionSeq {
  session.append('turn/start', { turn })
  session.append('user/message', createUserMessage({
    content: [{ type: 'text', text: prompt }],
    source: { kind: 'user' },
  }), { surfaceOp: 'append' })
  for (let idx = 0; idx < toolCount; idx += 1) {
    session.append('tool/call', {
      turn,
      step: 1,
      callId: callId(`call-${String(turn)}-${String(idx)}`),
      name: 'read',
      arguments: '{}',
    })
  }
  if (reply !== '') {
    session.append('assistant/message', {
      turn,
      step: 1,
      message: createAssistantMessage({
        content: [{ type: 'text', text: reply }],
        source: { provider: 'test', model: 'test' },
      }),
      stream: [],
    }, { surfaceOp: 'append' })
  }
  return session.append('turn/end', { turn, reason: { kind: 'completed' } }).seq
}

describe('rewind checkpoint extraction and argument resolution', () => {
  it('classifies adoptable top-level and rewind headers separately from subagent, side, and legacy forks', () => {
    expect(isUnadoptableSessionHeader({})).toBe(false)
    expect(isUnadoptableSessionHeader({ origin: 'rewind', parentSession: SessionId('parent') })).toBe(false)
    expect(isUnadoptableSessionHeader({ origin: 'subagent', parentSession: SessionId('parent') })).toBe(true)
    expect(isUnadoptableSessionHeader({ origin: 'side', parentSession: SessionId('parent') })).toBe(true)
    expect(isUnadoptableSessionHeader({ parentSession: SessionId('legacy-fork') })).toBe(true)
  })

  it('extracts checkpoints, computes pre-turn boundaries, ignores bash context envelopes, and formats badges', async () => {
    const ctx = freshContext()
    await mountSessions(ctx)
    const session = createSession(ctx, SessionId('rewind-extract'))

    // Pre-turn system prompt
    session.append('system/message', {
      turn: 0,
      step: 0,
      message: createSystemMessage('system'),
    }, { surfaceOp: 'append' })

    // Turn 1: first user prompt + steering prompt + 1 tool call + long assistant reply
    const longPrompt = 'First prompt with extra words '.repeat(4).trim()
    const longReply = 'Assistant detailed response text '.repeat(3).trim()
    session.append('turn/start', { turn: 1 })
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: longPrompt }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    // Injected `!` bash message inside turn is ignored as a rewind prompt
    session.append('user/message', createUserMessage({
      content: [{
        type: 'text',
        text: formatBashContextMessage({
          mode: 'context',
          command: 'pwd',
          output: '/work',
          cancelled: false,
          exitCode: 0,
          signal: null,
        }),
      }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: 'steered addendum' }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    session.append('tool/call', {
      turn: 1,
      step: 1,
      callId: callId('t1'),
      name: 'read',
      arguments: '{}',
    })
    session.append('assistant/message', {
      turn: 1,
      step: 1,
      message: createAssistantMessage({
        content: [{ type: 'text', text: longReply }],
        source: { provider: 'test', model: 'test' },
      }),
      stream: [],
    }, { surfaceOp: 'append' })
    session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })

    // Standalone post-turn event (included in Turn 2's boundarySeq), followed by a queued append user/message (excluded)
    const titleSeq = session.append('session/title', {
      title: 'My title',
      messageSeqs: [],
      source: { kind: 'user' },
    }).seq
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: 'queued before turn 2' }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })

    // Turn 2: non-text attachment-only user message + 2 tools + aborted without assistant text
    session.append('turn/start', { turn: 2 })
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: '   ' }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    session.append('user/message', createUserMessage({
      content: [{
        type: 'reasoning',
        text: 'internal non-text block',
      }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    session.append('tool/call', {
      turn: 2, step: 1, callId: callId('t2a'), name: 'read', arguments: '{}',
    })
    session.append('tool/call', {
      turn: 2, step: 1, callId: callId('t2b'), name: 'grep', arguments: '{}',
    })
    const turn2EndSeq = session.append('turn/end', {
      turn: 2,
      reason: { kind: 'aborted', reason: { kind: 'user' } },
    }).seq

    // Turn 3: no human prompt at all (e.g. autonomous system/subagent turn) -> skipped
    session.append('turn/start', { turn: 3 })
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: 'model notice' }],
      source: { kind: 'model-selection' },
    }), { surfaceOp: 'append' })
    const turn3EndSeq = session.append('turn/end', { turn: 3, reason: { kind: 'completed' } }).seq

    // Turn 4: error ending without assistant reply, preceded by inbox splice
    session.append('agent/inbox/spliced', { target: 'next-turn', start: 0, removedCount: 0, inserted: [] })
    session.append('turn/start', { turn: 4 })
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: 'trigger failure' }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    const turn4EndSeq = session.append('turn/end', {
      turn: 4,
      reason: { kind: 'error', error: { message: 'boom', code: 'UNKNOWN' } },
    }).seq

    // Turn 5: crash-interrupted turn followed directly by unclosed Turn 6
    session.append('turn/start', { turn: 5 })
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: 'interrupted prompt' }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    session.append('turn/end', { turn: 5, reason: { kind: 'interrupted' } })

    session.append('turn/start', { turn: 6 })
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: 'unclosed prompt' }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    session.append('assistant/message', {
      turn: 6,
      step: 1,
      message: createAssistantMessage({
        content: [{ type: 'text', text: '   ' }],
        source: { provider: 'test', model: 'test' },
      }),
      stream: [],
    }, { surfaceOp: 'append' })
    session.append('turn/end', { turn: 6, reason: { kind: 'completed' } })
    session.append('turn/start', { turn: 7 })
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: 'final prompt' }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    session.append('turn/start', { turn: 8 })
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: 'trailing prompt' }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })

    const checkpoints = collectRewindCheckpoints(session.snapshotEvents(), copy.rewind)
    expect(checkpoints.map(item => item.turn)).toEqual([1, 2, 4, 5, 6, 7, 8])

    expect(checkpoints[0]).toMatchObject({
      turn: 1,
      boundarySeq: null,
      promptText: `${longPrompt}\nsteered addendum`,
    })
    expect(checkpoints[0]?.label.endsWith('…')).toBe(true)
    expect(checkpoints[0]?.description).toContain('1 tool · ')
    expect(checkpoints[0]?.description?.endsWith('…')).toBe(true)

    expect(checkpoints[1]).toEqual({
      turn: 2,
      boundarySeq: titleSeq,
      promptText: '',
      label: `#2  ${copy.rewind.nonTextPrompt}`,
      description: '2 tools · aborted',
    })

    expect(checkpoints[2]).toEqual({
      turn: 4,
      boundarySeq: turn3EndSeq,
      promptText: 'trigger failure',
      label: '#4  trigger failure',
      description: 'failed',
    })

    expect(checkpoints[3]).toEqual({
      turn: 5,
      boundarySeq: turn4EndSeq,
      promptText: 'interrupted prompt',
      label: '#5  interrupted prompt',
      description: 'interrupted',
    })

    expect(checkpoints[4]?.description).toBeUndefined()
    expect(turn2EndSeq).toBeLessThan(turn3EndSeq)

    expect(resolveRewindArgument(checkpoints, undefined)).toEqual({ kind: 'choose' })
    expect(resolveRewindArgument(checkpoints, '   ')).toEqual({ kind: 'choose' })
    expect(resolveRewindArgument(checkpoints, 'LAST')).toEqual({ kind: 'select', checkpoint: checkpoints[6] })
    expect(resolveRewindArgument(checkpoints, '#4')).toEqual({ kind: 'select', checkpoint: checkpoints[2] })
    expect(resolveRewindArgument(checkpoints, '2')).toEqual({ kind: 'select', checkpoint: checkpoints[1] })
    expect(resolveRewindArgument(checkpoints, '#3')).toEqual({ kind: 'not-found', turn: 3 })
    expect(resolveRewindArgument(checkpoints, 'two')).toEqual({ kind: 'invalid' })

    setCopyLocale('zh')
    const zhCheckpoints = collectRewindCheckpoints(session.snapshotEvents(), copy.rewind)
    expect(zhCheckpoints[1]?.description).toBe('2 次工具调用 · 已中止')
  })

  it('supports initialIndex clamping on BottomList, dynamic Banner sessionId, and ModelSelectionRef.rebind', async () => {
    const palette = createPalette(false)
    const list = new BottomList(palette, () => {})
    const chosen: string[] = []
    list.open('Rewind', [
      { value: '1', label: '#1 first' },
      { value: '2', label: '#2 second' },
    ], item => chosen.push(item.value), () => {}, 99)
    list.handleInput('\r')
    expect(chosen).toEqual(['2'])

    list.open('Empty', [], () => {}, () => {}, 5)
    expect(list.active).toBe(false)

    let activeId = 'session-a'
    const banner = new Banner(palette, {
      model: () => 'deepseek-chat',
      sessionId: () => activeId,
      cwd: () => '/work',
    })
    expect(banner.render(80).join('\n')).toContain('session-a')
    activeId = 'session-b'
    expect(banner.render(80).join('\n')).toContain('session-b')
    banner.invalidate()
    const staticBanner = new Banner(palette, {
      model: () => 'deepseek-chat',
      sessionId: 'session-static',
      cwd: () => '/work',
    })
    expect(staticBanner.render(80).join('\n')).toContain('session-static')

    // Dynamic sessionId getters on question and approval answerers follow Session rewrites
    const intCtx = freshContext({
      userQuestions: userQuestionsDouble(async function* () {}),
    })
    await mountSessions(intCtx)
    const targetSession = createSession(intCtx, SessionId('session-dynamic'))
    const targetAgent = agentDouble({ session: targetSession }).agent
    let presentedPanel = 0
    const modal = new ModalHost()
    const deps = {
      ctx: intCtx,
      dock: { present: () => { presentedPanel += 1 }, dismiss: () => {} },
      palette,
      markdown: {} as never,
      agent: () => targetAgent,
      requestRender: () => {},
    }
    let currentTarget = 'session-other'
    registerQuestionAnswerer(deps, () => currentTarget, modal)
    registerApprovalAnswerer(deps, () => currentTarget, modal)
    currentTarget = 'session-dynamic'
    const qAbort = new AbortController()
    const qPromise = intCtx.waterfall('user-questions/request', {
      agent: targetAgent,
      questions: [{ question: 'Q?', header: 'H', options: [{ label: 'A', description: 'a' }] }],
      signal: qAbort.signal,
    } as never, async () => ({ answers: {} }) as never)
    await vi.waitFor(() => { expect(presentedPanel).toBe(1) })
    qAbort.abort()
    await expect(qPromise).rejects.toThrow()
    const aAbort = new AbortController()
    const aPromise = intCtx.waterfall('approval/request', {
      agent: targetAgent,
      toolName: 'bash',
      reason: 'run',
      signal: aAbort.signal,
    } as never, async () => 'rejected' as const)
    await vi.waitFor(() => { expect(presentedPanel).toBe(2) })
    aAbort.abort()
    await expect(aPromise).resolves.toBe('cancelled')

    const ctx = freshContext()
    await mountSessions(ctx)
    const firstAgent = agentDouble({ session: createSession(ctx, SessionId('m1')) })
    const secondAgent = agentDouble({ session: createSession(ctx, SessionId('m2')) })
    const ref = bindModelSelection(firstAgent.agent, { provider: 'p1', model: 'm1' })
    ref.rebind?.(secondAgent.agent, {
      provider: 'p2',
      model: 'm2',
      reasoningEffort: ReasoningEffortId('high'),
    })
    expect(ref.current).toEqual({
      provider: 'p2',
      model: 'm2',
      reasoningEffort: ReasoningEffortId('high'),
    })
    ref.current = { provider: 'p3', model: 'm3' }
    expect(secondAgent.agent.model.current()).toEqual({ provider: 'p3', model: 'm3' })
  })
})

describe('TerminalApp /rewind and double-Esc integration', () => {
  interface RewindHarness {
    readonly ctx: ReturnType<typeof freshContext>
    readonly app: TerminalApp
    readonly session: Session
    readonly agent: AgentDouble
    readonly headless: ReturnType<typeof headlessSession>['headless']
    readonly requests: SessionRewindRequest[]
    readonly setRewindImpl: (impl: ((req: SessionRewindRequest) => Promise<AgentDouble['agent']>) | undefined) => void
    readonly sessionsById: Map<SessionId, Session>
    readonly setPermissionsThrow: (flag: boolean) => void
    readonly appliedPermissions: { sessionId: SessionId; preset: string }[]
    readonly teamUpdates: { sessionId: SessionId; enabled: boolean }[]
  }

  async function startRewindApp(options: {
    withService?: boolean
    teamEnabled?: boolean
    withTeamService?: boolean
    onObserve?: (id: SessionId) => void
  } = {}): Promise<RewindHarness> {
    const exit = appExitDouble()
    const agents = agentsDouble()
    const sessionsById = new Map<SessionId, Session>()
    const requests: SessionRewindRequest[] = []
    const appliedPermissions: { sessionId: SessionId; preset: string }[] = []
    const teamUpdates: { sessionId: SessionId; enabled: boolean }[] = []
    let permissionsThrow = false
    let customRewind: ((req: SessionRewindRequest) => Promise<AgentDouble['agent']>) | undefined

    const sessionQuery = {
      observeSession: async (id: SessionId) => {
        options.onObserve?.(id)
        const target = sessionsById.get(id)
        if (target === undefined) throw new Error(`missing session ${id}`)
        return observation(target.snapshotEvents(), target.header)
      },
      listSessions: async () => [...sessionsById.values()].map(item => ({
        header: item.header,
        live: false,
        formatStatus: 'current' as const,
      })),
    }
    const projections = projectionsDouble(
      options.teamEnabled === true ? { agentTeam: { enabled: true } } : {},
    )
    const commands = commandsDouble()
    const services: Record<string, unknown> = {
      agents: agents.service,
      sessionProjections: projections.service,
      sessionQuery,
      sessionHandoff: { resume: async () => {} },
      commands: commands.service,
      userQuestions: userQuestionsDouble(async function* () {}),
      approval: {},
      llm: llmDouble({
        providers: [],
        listModels: async () => [],
        resolveModelInfo: async (provider, id) => ({
          provider,
          id,
          name: id,
          maxInputTokens: 64000,
          maxOutputTokens: 8000,
        }),
      }),
      tools: { get: () => undefined },
      permissionPresets: {
        current: () => 'danger-full-access',
        set: (targetSession: Session, preset: string) => {
          if (permissionsThrow) throw new Error('custom preset not writable')
          appliedPermissions.push({ sessionId: targetSession.id, preset })
        },
        catalog: () => ({ options: [], defaultOptions: [] }),
      },
      ...(options.withTeamService === false ? {} : {
        agentTeams: {
          setEnabled: async (targetAgent: AgentDouble['agent'], enabled: boolean) => {
            teamUpdates.push({ sessionId: targetAgent.session.id, enabled })
          },
        },
      }),
    }
    const ctx = freshContext(services)
    await mountSessions(ctx)

    if (options.withService !== false) {
      let counter = 0
      const rewindService: SessionRewind = {
        rewind: async (request) => {
          requests.push(request)
          if (customRewind !== undefined) return await customRewind(request)
          counter += 1
          const source = sessionsById.get(request.sourceSessionId)
          if (source === undefined) throw new Error('source missing')
          const childId = SessionId(`session-rewound-${String(counter)}`)
          const child = createSession(ctx, childId, {
            meta: {
              cwd: '/workspace',
              origin: 'rewind',
              parentSession: source.id,
              agentPreset: 'standard',
            },
          })
          if (request.boundarySeq !== null) {
            for (const event of source.snapshotEvents()) {
              if (event.seq > request.boundarySeq) break
              if (event.type === 'turn/start') child.append('turn/start', event.data)
              else if (event.type === 'user/message') child.append('user/message', event.data, { surfaceOp: 'append' })
              else if (event.type === 'assistant/message') child.append('assistant/message', event.data, { surfaceOp: 'append' })
              else if (event.type === 'turn/end') child.append('turn/end', event.data)
            }
          }
          sessionsById.set(childId, child)
          const next = agentDouble({
            session: child,
            options: {
              provider: request.selection?.provider ?? 'test',
              model: request.selection?.model ?? 'test',
            },
          })
          agents.bind(next.agent)
          return next.agent
        },
      }
      ctx.provide(SESSION_REWIND_SERVICE, rewindService)
    }

    const session = createSession(ctx, SessionId('session-initial'), {
      meta: { cwd: '/workspace', agentPreset: 'standard' },
    })
    sessionsById.set(session.id, session)
    const agent = agentDouble({ session })
    agents.bind(agent.agent)

    const owned = headlessSession({ mainScreen: true })
    const config = terminalConfig({ sessionId: session.id, screen: 'inline' })
    const app = new TerminalApp(ctx, config, exit.exit, () => owned.session)
    onTestFinished(() => { app.dispose() })
    onTestFinished(new SessionControlController(ctx, app.createContribution()).install())
    app.start()
    await waitForScreen(owned.headless, 'dsh>')

    return {
      ctx,
      app,
      session,
      agent,
      headless: owned.headless,
      requests,
      setRewindImpl: (impl) => { customRewind = impl },
      sessionsById,
      setPermissionsThrow: (flag) => { permissionsThrow = flag },
      appliedPermissions,
      teamUpdates,
    }
  }

  async function typeAndSubmit(headless: ReturnType<typeof headlessSession>['headless'], line: string): Promise<void> {
    for (const ch of line) headless.press(ch)
    headless.press('\r')
    await Promise.resolve()
  }

  it('handles unavailable service, busy turn, empty session, invalid arguments, and failed rewinds cleanly', async () => {
    const withoutService = await startRewindApp({ withService: false })
    await typeAndSubmit(withoutService.headless, '/rewind')
    await waitForScreen(withoutService.headless, copy.rewind.unavailable)

    const h = await startRewindApp()
    // Empty session has no user turns
    await typeAndSubmit(h.headless, '/rewind')
    await waitForScreen(h.headless, copy.rewind.empty)

    // Busy turn rejects /rewind
    appendCompletedTurn(h.session, 1, 'hello', 'world')
    h.agent.setStatus('running')
    await typeAndSubmit(h.headless, '/rewind')
    await waitForScreen(h.headless, copy.rewind.busy)
    h.agent.setStatus('idle')

    // Invalid argument syntax and unknown turn number
    await typeAndSubmit(h.headless, '/rewind bogus-arg')
    await waitForScreen(h.headless, copy.rewind.usage)
    await typeAndSubmit(h.headless, '/rewind #9')
    await waitForScreen(h.headless, copy.rewind.notFound(9))

    // Rewind failure keeps the original session active and shows notice
    h.setRewindImpl(async () => { throw new Error('disk full') })
    await typeAndSubmit(h.headless, '/rewind last')
    await waitForScreen(h.headless, copy.rewind.failedNotice('disk full'))
    expect(h.app.currentAgent()).toBe(h.agent.agent)

    // History observation failure during /rewind reports failedNotice
    h.sessionsById.delete(h.session.id)
    await typeAndSubmit(h.headless, '/rewind')
    await waitForScreen(h.headless, copy.rewind.failedNotice('missing session session-initial'))
    h.sessionsById.set(h.session.id, h.session)

    // If Agent transitions to running while the /rewind chooser is open, selecting a row refuses with busy notice
    h.setRewindImpl(undefined)
    await typeAndSubmit(h.headless, '/rewind')
    await waitForScreen(h.headless, copy.rewind.title)
    // Pressing Esc cancels the /rewind chooser without reopening it on a single subsequent Esc
    h.headless.press('\u001b')
    await Promise.resolve()
    expect((await screenLines(h.headless)).join('\n')).not.toContain(copy.rewind.title)

    await typeAndSubmit(h.headless, '/rewind')
    await waitForScreen(h.headless, copy.rewind.title)
    h.agent.setStatus('running')
    h.headless.press('\r')
    await waitForScreen(h.headless, copy.rewind.busy)
    h.agent.setStatus('idle')

    // Concurrent /rewind while a rewind is already in flight is ignored cleanly
    const beforeCount = h.requests.length
    let releaseRewind: (() => void) | undefined
    h.setRewindImpl(async () => {
      await new Promise<void>((resolve) => { releaseRewind = resolve })
      throw new Error('cancelled test rewind')
    })
    const pendingSubmit = typeAndSubmit(h.headless, '/rewind last')
    await vi.waitFor(() => { expect(releaseRewind).toBeDefined() })
    await typeAndSubmit(h.headless, '/rewind last')
    expect(h.requests).toHaveLength(beforeCount + 1)
    releaseRewind?.()
    await pendingSubmit
    await waitForScreen(h.headless, copy.rewind.failedNotice('cancelled test rewind'))
  })

  it('opens /rewind on double-Esc with the latest turn selected, swaps Session in place, and restores prompt', async () => {
    const h = await startRewindApp({ teamEnabled: true })
    const turn1End = appendCompletedTurn(h.session, 1, 'first question', 'first answer')
    appendCompletedTurn(h.session, 2, 'second question to edit', 'second answer', 1)

    // Single Esc followed by typing + Backspace + Esc does NOT open /rewind
    h.headless.press('\u001b')
    h.headless.press('a')
    h.headless.press('\u007f')
    h.headless.press('\u001b')
    await Promise.resolve()
    expect((await screenLines(h.headless)).join('\n')).not.toContain(copy.rewind.title)

    // Closing /help with Esc then pressing Esc once does NOT trigger /rewind
    await typeAndSubmit(h.headless, '/help')
    await waitForScreen(h.headless, copy.commands.helpTitle)
    h.headless.press('\u001b') // closes /help dock
    h.headless.press('\u001b') // only first idle Esc
    await Promise.resolve()
    expect((await screenLines(h.headless)).join('\n')).not.toContain(copy.rewind.title)

    // Second consecutive idle Esc within DOUBLE_ESCAPE_WINDOW_MS opens /rewind with Turn #2 pre-selected
    expect(DOUBLE_ESCAPE_WINDOW_MS).toBeGreaterThanOrEqual(300)
    h.headless.press('\u001b')
    await waitForScreen(h.headless, copy.rewind.title)
    const chooserScreen = (await screenLines(h.headless)).join('\n')
    expect(chooserScreen).toContain('#1  first question')
    expect(chooserScreen).toContain('❯ #2  second question to edit')

    // Pressing Enter rewinds Turn #2 -> forks at turn1End, updates Banner sessionId, and prefills prompt
    h.headless.press('\r')
    await waitForScreen(h.headless, copy.rewind.rewound(2))
    expect(h.requests).toHaveLength(1)
    expect(h.requests[0]).toMatchObject({
      sourceSessionId: SessionId('session-initial'),
      boundarySeq: turn1End,
    })

    const afterTurn2Rewind = (await screenLines(h.headless)).join('\n')
    expect(afterTurn2Rewind).toContain('session-rewound-1')
    expect(afterTurn2Rewind).toContain('second question to edit')
    expect(afterTurn2Rewind).not.toContain('second answer')

    // Pressing Enter submits the prefilled prompt directly to the newly bound rewound Agent
    const rewoundAgent1 = h.app.currentAgent()!
    expect(rewoundAgent1.session.id).toBe(SessionId('session-rewound-1'))
    h.headless.press('\r')
    await Promise.resolve()

    // Now rewind Turn #1 (`boundarySeq === null`) via `/rewind #1` and verify permission + Team carry-over
    h.setPermissionsThrow(true) // verifies graceful catch when a custom permission preset is not settable
    await typeAndSubmit(h.headless, '/rewind #1')
    await waitForScreen(h.headless, copy.rewind.rewound(1))
    expect(h.requests).toHaveLength(2)
    expect(h.requests[1]).toMatchObject({
      sourceSessionId: SessionId('session-rewound-1'),
      boundarySeq: null,
    })
    expect(h.teamUpdates).toEqual([{ sessionId: SessionId('session-rewound-2'), enabled: true }])
    expect((await screenLines(h.headless)).join('\n')).toContain('first question')

    // Also verify non-throwing permission carry-over on a Turn-1 rewind (Ctrl+U clears the prefilled prompt first)
    h.headless.press('\u0015')
    h.setPermissionsThrow(false)
    const secondChild = h.sessionsById.get(SessionId('session-rewound-2'))!
    // Turn without assistant message or tool calls renders a chooser row with description === undefined
    secondChild.append('turn/start', { turn: 1 })
    secondChild.append('user/message', createUserMessage({
      content: [{ type: 'text', text: 'retry turn one' }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    await typeAndSubmit(h.headless, '/rewind')
    await waitForScreen(h.headless, '#1  retry turn one')
    h.headless.press('\r')
    await waitForScreen(h.headless, 'session-rewound-3')
    expect(h.appliedPermissions).toEqual([
      { sessionId: SessionId('session-rewound-3'), preset: 'danger-full-access' },
    ])

    // /sessions lists the prior pre-rewind and rewound Sessions as adoptable while excluding the active Session
    h.headless.press('\u0015')
    await typeAndSubmit(h.headless, '/sessions')
    await waitForScreen(h.headless, 'session-initial')
    const sessionsScreen = (await screenLines(h.headless)).join('\n')
    expect(sessionsScreen).toContain('session-rewound-1')
    expect(sessionsScreen).toContain('session-rewound-2')
    h.headless.press('\u001b')

    // Turn-1 rewind when agentTeam projection is enabled but agentTeams service is not composed,
    // plus observeHistory buffering live events emitted while observeSession resolves
    let emittedDuringObserve = false
    const holder: { app?: RewindHarness } = {}
    const noTeamSvc = await startRewindApp({
      teamEnabled: true,
      withTeamService: false,
      onObserve: (id) => {
        const ref = holder.app
        if (emittedDuringObserve || id !== SessionId('session-rewound-1') || ref === undefined) return
        emittedDuringObserve = true
        const unrelated = createSession(ref.ctx, SessionId('unrelated-live'))
        unrelated.append('turn/start', { turn: 1 })
        const target = ref.sessionsById.get(id)
        target?.append('session/title', {
          title: 'Buffered Rewind Title',
          messageSeqs: [],
          source: { kind: 'user' },
        })
      },
    })
    holder.app = noTeamSvc
    appendCompletedTurn(noTeamSvc.session, 1, 'team without service', 'reply')
    await typeAndSubmit(noTeamSvc.headless, '/rewind #1')
    await waitForScreen(noTeamSvc.headless, copy.rewind.rewound(1))
    expect(noTeamSvc.teamUpdates).toEqual([])
    expect(emittedDuringObserve).toBe(true)
  })

  it('clears a non-empty composer on double-Esc without rewinding, then opens /rewind from the empty prompt', async () => {
    const h = await startRewindApp()
    const editor = Reflect.get(h.app, 'editor') as { getText(): string }
    appendCompletedTurn(h.session, 1, 'first question', 'first answer')
    for (const character of 'draft text') h.headless.press(character)
    expect(editor.getText()).toBe('draft text')

    h.headless.press('\u001b')
    h.headless.press('\u001b')
    expect(editor.getText()).toBe('')
    await Promise.resolve()
    expect((await screenLines(h.headless)).join('\n')).not.toContain(copy.rewind.title)
    expect(h.requests).toEqual([])

    h.headless.press('\u001b')
    h.headless.press('\u001b')
    await waitForScreen(h.headless, copy.rewind.title)
  })
})
