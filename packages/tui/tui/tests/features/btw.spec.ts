import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import {
  LlmError,
  ReasoningEffortId,
  createAssistantMessage,
  createSystemMessage,
  createToolResultMessage,
  createUserMessage,
  type GenerateOptions,
  type LlmCallConfig,
  type PreparedLlmCall,
  type ReplayEnvelope,
  type StreamChunk,
  type ToolCallBlock,
  type ToolCallId,
} from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import {
  type PreToolDecision,
  type ToolBatchInput,
  type ToolBatchResult,
  type ToolDefinition,
  type ToolExecution,
} from '@deepseek-ai/dsh-tools'
import { visibleWidth } from '@earendil-works/pi-tui'
import { BtwTuiController } from '@deepseek-ai/dsh-tui-btw/src/controller.ts'
import {
  BtwController,
  READ_ONLY_BTW_TOOLS,
  formatBtwQuestion,
  formatBtwToolLabel,
  snapshotMessagesForBtw,
} from '@deepseek-ai/dsh-tui-btw/src/btw.ts'
import {
  BTW_COLLAPSED_LINES, BTW_EXPANDED_LINES, BtwCard,
} from '@deepseek-ai/dsh-tui-btw/src/components/btw-card.ts'
import { copy, setCopyLocale } from '../../src/copy.ts'
import { TerminalApp } from '../../src/lifecycle.ts'
import { createMarkdownTheme } from '../../src/markdown.ts'
import { createPalette } from '../../src/palette.ts'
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
  sessionQueryDouble,
  terminalConfig,
  userQuestionsDouble,
  waitForScreen,
} from '../core/harness.ts'

afterEach(() => {
  setCopyLocale('en')
})

function callId(id: string): ToolCallId {
  return brandString<ToolCallId>(id)
}

function toolCallBlock(id: string, name: string, args: string): ToolCallBlock {
  return { type: 'tool-call', id: callId(id), name, arguments: args }
}

const STUB_TOOL_OUTPUT = {
  schema: { type: 'string' },
  render: () => [],
} satisfies ToolDefinition['output']

async function* streamOf(chunks: readonly StreamChunk[]): AsyncGenerator<StreamChunk> {
  for (const chunk of chunks) {
    yield chunk
  }
}

function createGate(): { readonly promise: Promise<undefined>; resolve(): void } {
  const { promise, resolve } = Promise.withResolvers<undefined>()
  return { promise, resolve: () => { resolve(undefined) } }
}

describe('snapshotMessagesForBtw and helpers', () => {
  it('prepends a system prompt on a blank Session and formats the side-question wrapper', async () => {
    const ctx = freshContext()
    await mountSessions(ctx)
    const session = createSession(ctx, SessionId('btw-blank'))

    const messages = snapshotMessagesForBtw(session)

    expect(messages).toHaveLength(1)
    expect(messages[0]?.role).toBe('system')
    expect(session.seq).toBe(0)
    expect(formatBtwQuestion('what is parseCmdline?')).toContain('<btw-side-question>')
    expect(formatBtwQuestion('what is parseCmdline?')).toContain('what is parseCmdline?')
    expect(READ_ONLY_BTW_TOOLS.has('read')).toBe(true)
    expect(READ_ONLY_BTW_TOOLS.has('write')).toBe(false)
  })

  it('keeps an existing system prompt and synthesizes local placeholders only for unanswered tool calls', async () => {
    const ctx = freshContext()
    await mountSessions(ctx)
    const session = createSession(ctx, SessionId('btw-inflight'))
    session.append('turn/start', { turn: 1 })
    session.append('step/start', { turn: 1, step: 1 })
    session.append('system/message', { turn: 1, step: 1, message: createSystemMessage('Existing system prompt') }, { surfaceOp: 'append' })
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: 'Inspect files' }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    session.append('assistant/message', {
      turn: 1,
      step: 1,
      message: createAssistantMessage({
        content: [
          { type: 'text', text: 'Inspecting workspace' },
          toolCallBlock('c-done', 'read', '{"file_path":"a.ts"}'),
          toolCallBlock('c-mid', 'grep', '{"pattern":"x"}'),
        ],
        source: { provider: 'test', model: 'test' },
      }),
      stream: [],
    }, { surfaceOp: 'append' })
    session.append('tool/result', {
      turn: 1,
      step: 1,
      message: createToolResultMessage({
        callId: callId('c-done'),
        isError: false,
        content: [{ type: 'text', text: 'content a' }],
      }),
    }, { surfaceOp: 'append' })
    // Follow with another user message and a tail unanswered call so both mid-log and end-of-log flushes execute.
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: 'Steering note' }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    session.append('assistant/message', {
      turn: 1,
      step: 1,
      message: createAssistantMessage({
        content: [toolCallBlock('c-tail', 'glob', '{"pattern":"*.ts"}')],
        source: { provider: 'test', model: 'test' },
      }),
      stream: [],
    }, { surfaceOp: 'append' })

    const beforeSeq = session.seq
    const snapshot = snapshotMessagesForBtw(session)

    expect(session.seq).toBe(beforeSeq)
    expect(snapshot.filter(item => item.role === 'system')).toHaveLength(1)
    const toolMessages = snapshot.filter(item => item.role === 'tool')
    expect(toolMessages.map(item => ({ id: item.source.callId, isError: item.isError }))).toEqual([
      { id: callId('c-done'), isError: false },
      { id: callId('c-mid'), isError: true },
      { id: callId('c-tail'), isError: true },
    ])
  })

  it('formats tool labels from presentCall and falls back cleanly on missing or invalid JSON', () => {
    const withTitle: ToolDefinition = {
      name: 'read',
      description: 'Read file',
      parameters: { type: 'object', additionalProperties: false },
      output: STUB_TOOL_OUTPUT,
      execute: async () => ({ content: [] }),
      presentCall: (args) => {
        const record = args as { file_path?: string }
        return record.file_path === undefined
          ? undefined
          : { card: 'generic', title: `Read ${record.file_path}` }
      },
    }
    const bare: ToolDefinition = {
      name: 'glob',
      description: 'Glob',
      parameters: { type: 'object', additionalProperties: false },
      output: STUB_TOOL_OUTPUT,
      execute: async () => ({ content: [] }),
    }

    expect(formatBtwToolLabel(toolCallBlock('1', 'unknown', '{}'), undefined)).toBe('unknown')
    expect(formatBtwToolLabel(toolCallBlock('2', 'glob', '{}'), bare)).toBe('glob')
    expect(formatBtwToolLabel(toolCallBlock('3', 'read', '{"file_path":"src/index.ts"}'), withTitle))
      .toBe('Read src/index.ts')
    expect(formatBtwToolLabel(toolCallBlock('4', 'read', ''), withTitle)).toBe('read')
    expect(formatBtwToolLabel(toolCallBlock('5', 'read', '{bad json'), withTitle)).toBe('read')
  })
})

describe('BtwController', () => {
  it('manages empty history, multi-entry selection, reopen, dismiss, and reset', async () => {
    let updates = 0
    const controller = new BtwController(() => { updates += 1 })
    expect(controller.isVisible()).toBe(false)
    expect(controller.isRunning()).toBe(false)
    expect(controller.count()).toBe(0)
    expect(controller.index()).toBe(0)
    expect(controller.current()).toBeUndefined()
    expect(controller.reopen()).toBe(false)
    expect(controller.selectPrevious()).toBe(false)
    expect(controller.selectNext()).toBe(false)
    controller.dismissOrCancel()
    controller.cancelActive()
    controller.reset()
    expect(updates).toBe(0)

    const requests: GenerateOptions[] = []
    const ctx = freshContext({
      llm: {
        stream: (request: GenerateOptions) => {
          requests.push(request)
          return streamOf([
            { type: 'reasoning-delta', index: 0, text: 'thinking' },
            { type: 'text-delta', index: 1, text: `Answer #${String(requests.length)}` },
            { type: 'finish', reason: { kind: 'stop' } },
          ])
        },
      },
    })
    await mountSessions(ctx)
    const session = createSession(ctx, SessionId('btw-ctrl'))
    const agent = agentDouble({ session }).agent

    await controller.ask({
      ctx,
      agent,
      selection: { provider: 'p', model: 'm', reasoningEffort: ReasoningEffortId('high') },
      question: 'first?',
    })
    expect(controller.isVisible()).toBe(true)
    expect(controller.count()).toBe(1)
    expect(controller.current()?.text).toBe('Answer #1')
    expect(controller.current()?.reasoning).toBe('thinking')
    expect(requests[0]?.reasoningEffort).toBe(ReasoningEffortId('high'))

    await controller.ask({
      ctx,
      agent,
      selection: { provider: 'p', model: 'm' },
      question: 'second?',
    })
    expect(controller.count()).toBe(2)
    expect(controller.index()).toBe(1)
    expect(controller.selectNext()).toBe(false)
    expect(controller.selectPrevious()).toBe(true)
    expect(controller.index()).toBe(0)
    expect(controller.selectPrevious()).toBe(false)
    expect(controller.selectNext()).toBe(true)
    expect(controller.index()).toBe(1)

    controller.dismissOrCancel()
    expect(controller.isVisible()).toBe(false)
    expect(controller.selectPrevious()).toBe(false)
    expect(controller.reopen()).toBe(true)
    expect(controller.isVisible()).toBe(true)
    expect(controller.index()).toBe(1)

    const beforeReset = updates
    controller.reset()
    expect(updates).toBeGreaterThan(beforeReset)
    expect(controller.count()).toBe(0)
    expect(controller.isVisible()).toBe(false)
  })

  it('executes multi-step read-only tools, preserves replayState, filters mutating tools, and blocks approval asks', async () => {
    const readTool: ToolDefinition = {
      name: 'read',
      description: 'Read text',
      parameters: { type: 'object', additionalProperties: false, properties: { file_path: { type: 'string' } } },
      output: STUB_TOOL_OUTPUT,
      execute: async () => ({ content: [] }),
      presentCall: args => ({ card: 'generic', title: `Read ${(args as { file_path: string }).file_path}` }),
    }
    const grepTool: ToolDefinition = {
      name: 'grep',
      description: 'Grep text',
      parameters: { type: 'object', additionalProperties: false, properties: { pattern: { type: 'string' } } },
      output: STUB_TOOL_OUTPUT,
      execute: async () => ({ content: [] }),
    }
    const deferredTool: ToolDefinition = {
      name: 'web_fetch',
      description: 'Deferred',
      parameters: { type: 'object', additionalProperties: false },
      output: STUB_TOOL_OUTPUT,
      deferLoading: true,
      execute: async () => ({ content: [] }),
    }
    const writeTool: ToolDefinition = {
      name: 'write',
      description: 'Mutate file',
      parameters: { type: 'object', additionalProperties: false },
      output: STUB_TOOL_OUTPUT,
      execute: async () => ({ content: [] }),
    }

    const observedPreExecuteDecisions: PreToolDecision[] = []
    let stepCount = 0
    const replay: ReplayEnvelope = { response: { id: 'r1' } }

    const ctx = freshContext()
    ctx.on('tools/pre-execute', async (exec, next) => {
      if (exec.name === 'grep') return { kind: 'ask', reason: 'outside workspace' }
      return await next()
    })

    const toolsService = {
      getAll: () => [readTool, grepTool, deferredTool, writeTool],
      execute: async (input: ToolBatchInput): Promise<ToolBatchResult> => {
        expect(input.log).toBeUndefined()
        // Dispatch an unrelated signal first to prove `/btw`'s guard ignores non-/btw calls.
        const unrelatedExec = {
          name: 'write',
          signal: new AbortController().signal,
        } as ToolExecution
        const unrelatedDecision = await ctx.waterfall(
          'tools/pre-execute',
          unrelatedExec,
          () => Promise.resolve<PreToolDecision>({ kind: 'allow' }),
        )
        expect(unrelatedDecision).toEqual({ kind: 'allow' })

        const results = []
        for (const call of input.calls) {
          const exec = {
            callId: call.id,
            rootCallId: call.id,
            name: call.name,
            arguments: JSON.parse(call.arguments),
            signal: input.signal,
            agent: input.agent,
          } as ToolExecution
          const gate = await ctx.waterfall(
            'tools/pre-execute',
            exec,
            () => Promise.resolve<PreToolDecision>({ kind: 'allow' }),
          )
          observedPreExecuteDecisions.push(gate)
          if (gate.kind !== 'allow') {
            const reason = gate.kind === 'deny' ? gate.reason : 'blocked'
            results.push({
              callId: call.id,
              result: {
                isError: true as const,
                error: { message: reason },
                content: [{ type: 'text' as const, text: reason }],
              },
            })
          } else {
            results.push({
              callId: call.id,
              result: {
                isError: false as const,
                value: 'file body',
                content: [{ type: 'text' as const, text: 'file body' }],
              },
            })
          }
        }
        return { results, additionalContexts: [], concluded: false }
      },
    }
    ctx.provide('tools', toolsService)

    const capturedRequests: GenerateOptions[] = []
    ctx.provide('llm', {
      prepareCall: async (config: LlmCallConfig): Promise<PreparedLlmCall> => ({
        config,
        adapterDefaults: {},
        retryPolicy: { mode: 'normal', maxRetries: 1, retryableCodes: ['TIMEOUT'], initialDelayMs: 100, maxDelayMs: 100, jitterRatio: 0 },
        stream: (request: GenerateOptions) => {
          capturedRequests.push(request)
          stepCount += 1
          if (stepCount === 1) {
            return streamOf([
              { type: 'reasoning-delta', index: 0, text: 'step1 reasoning' },
              { type: 'text-delta', index: 1, text: 'Checking files.' },
              { type: 'block-end', index: 2, block: toolCallBlock('call-read', 'read', '{"file_path":"pkg.json"}') },
              { type: 'block-end', index: 3, block: toolCallBlock('call-grep', 'grep', '{"pattern":"ver"}') },
              { type: 'block-end', index: 4, block: toolCallBlock('call-write', 'write', '{}') },
              { type: 'finish', reason: { kind: 'tool-calls' }, replayState: replay },
            ])
          }
          return streamOf([
            { type: 'reasoning-delta', index: 0, text: 'step2 reasoning' },
            { type: 'text-delta', index: 1, text: 'Version is 1.0.0.' },
            { type: 'finish', reason: { kind: 'stop' } },
          ])
        },
      }),
      stream: () => streamOf([]),
    })

    await mountSessions(ctx)
    const session = createSession(ctx, SessionId('btw-tools'))
    const agent = agentDouble({ session }).agent
    const controller = new BtwController(() => {})

    await controller.ask({
      ctx,
      agent,
      selection: { provider: 'p', model: 'm' },
      question: 'what version?',
    })

    expect(session.seq).toBe(0)
    expect(capturedRequests[0]?.tools?.map(tool => tool.name)).toEqual(['read', 'grep'])
    expect(observedPreExecuteDecisions).toEqual([
      { kind: 'allow' },
      { kind: 'deny', reason: 'Tool "grep" requires interactive approval and cannot run in /btw.' },
      { kind: 'deny', reason: 'Tool "write" is not available in /btw (read-only side questions only).' },
    ])
    const assistantMsg = capturedRequests[1]?.messages.find(msg => msg.role === 'assistant')
    expect(assistantMsg?.role === 'assistant' ? assistantMsg.source.replayState : undefined).toEqual(replay)
    const entry = controller.current()
    expect(entry?.status).toBe('done')
    expect(entry?.text).toBe('Checking files.\n\nVersion is 1.0.0.')
    expect(entry?.reasoning).toBe('step1 reasoning\n\nstep2 reasoning')
    expect(entry?.tools.map(item => ({ name: item.name, label: item.label, status: item.status }))).toEqual([
      { name: 'read', label: 'Read pkg.json', status: 'done' },
      { name: 'grep', label: 'grep', status: 'error' },
      { name: 'write', label: 'write', status: 'error' },
    ])
  })

  it('handles NO_ADAPTER prepareCall fallback, missing tool executor, getAll failures, error finishes, non-Error throws, and aborts', async () => {
    // 1. NO_ADAPTER fallback + missing tools.execute + maxSteps termination
    const ctxFallback = freshContext({
      tools: {
        getAll: () => { throw new Error('no root registry') },
      },
      llm: {
        prepareCall: async () => { throw new LlmError('no direct adapter', 'NO_ADAPTER') },
        stream: () => streamOf([
          { type: 'block-end', index: 0, block: toolCallBlock('c1', 'read', '{}') },
          { type: 'finish', reason: { kind: 'tool-calls' } },
        ]),
      },
    })
    await mountSessions(ctxFallback)
    const agentFallback = agentDouble({ session: createSession(ctxFallback, SessionId('btw-fallback')) }).agent
    const ctrlFallback = new BtwController(() => {})
    await ctrlFallback.ask({
      ctx: ctxFallback,
      agent: agentFallback,
      selection: { provider: 'p', model: 'm' },
      question: 'q',
      maxSteps: 2,
    })
    expect(ctrlFallback.current()?.status).toBe('done')
    expect(ctrlFallback.current()?.tools[0]?.status).toBe('error')

    // 2. prepareCall non-NO_ADAPTER failure
    const ctxAuthErr = freshContext({
      llm: {
        prepareCall: async () => { throw new LlmError('bad key', 'AUTH') },
        stream: () => streamOf([]),
      },
    })
    await mountSessions(ctxAuthErr)
    const agentAuth = agentDouble({ session: createSession(ctxAuthErr, SessionId('btw-auth')) }).agent
    const ctrlAuth = new BtwController(() => {})
    await ctrlAuth.ask({ ctx: ctxAuthErr, agent: agentAuth, selection: { provider: 'p', model: 'm' }, question: 'q' })
    expect(ctrlAuth.current()?.status).toBe('error')
    expect(ctrlAuth.current()?.errorMessage).toContain('bad key')

    // 3. Stream finish.kind === 'error' and finish.kind === 'aborted' and non-Error throw
    let mode: 'error-finish' | 'aborted-finish' | 'string-throw' = 'error-finish'
    const ctxFinish = freshContext({
      llm: {
        stream: () => {
          if (mode === 'string-throw') {
            throw 'raw failure'
          }
          if (mode === 'aborted-finish') {
            return streamOf([{ type: 'finish', reason: { kind: 'aborted', failure: { code: 'ABORTED', message: 'stopped' } } }])
          }
          return streamOf([{ type: 'finish', reason: { kind: 'error', failure: { code: 'NETWORK', message: 'disconnected' } } }])
        },
      },
    })
    await mountSessions(ctxFinish)
    const agentFinish = agentDouble({ session: createSession(ctxFinish, SessionId('btw-finish')) }).agent
    const ctrlFinish = new BtwController(() => {})

    await ctrlFinish.ask({ ctx: ctxFinish, agent: agentFinish, selection: { provider: 'p', model: 'm' }, question: 'q1' })
    expect(ctrlFinish.current()?.status).toBe('error')
    expect(ctrlFinish.current()?.errorMessage).toContain('disconnected')

    mode = 'aborted-finish'
    await ctrlFinish.ask({ ctx: ctxFinish, agent: agentFinish, selection: { provider: 'p', model: 'm' }, question: 'q2' })
    expect(ctrlFinish.current()?.status).toBe('cancelled')

    mode = 'string-throw'
    await ctrlFinish.ask({ ctx: ctxFinish, agent: agentFinish, selection: { provider: 'p', model: 'm' }, question: 'q3' })
    expect(ctrlFinish.current()?.status).toBe('error')
    expect(ctrlFinish.current()?.errorMessage).toBe('raw failure')

    // 4. Active tool execution cancelled mid-flight settles pending tools as 'error' and entry as 'cancelled'
    let releaseTool!: () => void
    const toolStarted = createGate()
    const ctxCancel = freshContext({
      tools: {
        execute: async (input: ToolBatchInput): Promise<ToolBatchResult> => {
          toolStarted.resolve()
          await new Promise<void>((resolve, reject) => {
            releaseTool = resolve
            input.signal.addEventListener('abort', () => { reject(new Error('aborted')) }, { once: true })
          })
          return { results: [], additionalContexts: [], concluded: false }
        },
      },
      llm: {
        stream: () => streamOf([
          { type: 'usage', usage: { inputTokens: 5, outputTokens: 3 } },
          { type: 'block-end', index: 0, block: toolCallBlock('c-hang', 'read', '{}') },
          { type: 'finish', reason: { kind: 'tool-calls' } },
        ]),
      },
    })
    await mountSessions(ctxCancel)
    const agentCancel = agentDouble({ session: createSession(ctxCancel, SessionId('btw-cancel')) }).agent
    const ctrlCancel = new BtwController(() => {})
    const running = ctrlCancel.ask({ ctx: ctxCancel, agent: agentCancel, selection: { provider: 'p', model: 'm' }, question: 'cancel me' })
    await toolStarted.promise
    expect(ctrlCancel.isRunning()).toBe(true)
    expect(ctrlCancel.current()?.tools[0]?.status).toBe('running')
    // Include an already-settled tool beside the running tool so settlePendingTools leaves settled entries intact.
    ctrlCancel.current()?.tools.unshift({
      callId: callId('c-prior'),
      name: 'glob',
      label: 'glob',
      status: 'done',
    })
    ctrlCancel.dismissOrCancel()
    releaseTool()
    await running
    expect(ctrlCancel.current()?.status).toBe('cancelled')
    expect(ctrlCancel.current()?.tools.map(item => item.status)).toEqual(['done', 'error'])
  })
})

describe('BtwCard rendering and keyboard interaction', () => {
  function makeCard(controller: BtwController): { card: BtwCard; renders: () => number } {
    let count = 0
    const palette = createPalette(false)
    const card = new BtwCard({
      controller,
      palette,
      markdown: createMarkdownTheme(palette),
      requestRender: () => { count += 1 },
    })
    return { card, renders: () => count }
  }

  it('renders nothing while hidden and clamps every row width including narrow terminals', async () => {
    const ctx = freshContext()
    const streamGate = createGate()
    ctx.provide('llm', {
      stream: async function* () {
        await streamGate.promise
        yield { type: 'text-delta' as const, index: 0, text: 'Short answer' }
        yield { type: 'finish' as const, reason: { kind: 'stop' as const } }
      },
    })
    await mountSessions(ctx)
    const agent = agentDouble({ session: createSession(ctx, SessionId('card-narrow')) }).agent
    const controller = new BtwController(() => {})
    const { card } = makeCard(controller)

    expect(card.render(80)).toEqual([])
    expect(card.handleKey('\u001b', true)).toBe(false)
    card.invalidate()

    const pending = controller.ask({ ctx, agent, selection: { provider: 'p', model: 'm' }, question: 'narrow question' })
    // While waiting with no text, reasoning, or tools, shows Thinking…
    const thinkingLines = card.render(60)
    expect(thinkingLines.join('\n')).toContain(copy.btw.thinking)
    expect(thinkingLines.join('\n')).toContain(copy.btw.hintCancel)
    for (const line of thinkingLines) expect(visibleWidth(line)).toBe(60)

    // When a tool is running before any text or reasoning arrives, suppress Thinking… and show the live tool row
    controller.current()!.tools.push({ callId: callId('early'), name: 'read', label: 'Read early.ts', status: 'running' })
    const toolOnlyLines = card.render(60).join('\n')
    expect(toolOnlyLines).toContain('Read early.ts')
    expect(toolOnlyLines).not.toContain(copy.btw.thinking)
    controller.current()!.tools.length = 0

    // Narrow (< 8 columns) compact mode never exceeds width
    const tinyLines = card.render(6)
    for (const line of tinyLines) expect(visibleWidth(line)).toBeLessThanOrEqual(6)

    streamGate.resolve()
    await pending

    const settledLines = card.render(60)
    expect(settledLines.join('\n')).toContain('Short answer')
    expect(settledLines.join('\n')).toContain(copy.btw.hintDismiss)
    // Short expanded card has no scroll overflow, so Up/Down pass through to the composer
    expect(card.handleKey('\t', true)).toBe(true)
    expect(card.isExpanded).toBe(true)
    expect(card.handleKey('\u001b[A', true)).toBe(false)
  })

  it('renders live reasoning, live tool overflow, settled tool summary, expand/collapse, scrolling, and history keys', async () => {
    const ctx = freshContext()
    let mode: 'reasoning' | 'long' | 'error' = 'reasoning'
    const gate = createGate()
    ctx.provide('llm', {
      stream: async function* () {
        if (mode === 'error') {
          throw new Error('provider boom')
        }
        if (mode === 'reasoning') {
          yield { type: 'reasoning-delta' as const, index: 0, text: 'line one of reasoning\nline two of reasoning' }
          await gate.promise
          const longBody = Array.from({ length: 24 }, (_, idx) => `Line ${String(idx + 1)} of answer`).join('\n\n')
          yield { type: 'text-delta' as const, index: 1, text: longBody }
          yield { type: 'finish' as const, reason: { kind: 'stop' as const } }
          return
        }
        const secondBody = Array.from({ length: 24 }, (_, idx) => `Second ${String(idx + 1)}`).join('\n\n')
        yield { type: 'text-delta' as const, index: 0, text: secondBody }
        yield { type: 'finish' as const, reason: { kind: 'stop' as const } }
      },
    })
    await mountSessions(ctx)
    const agent = agentDouble({ session: createSession(ctx, SessionId('card-full')) }).agent
    const controller = new BtwController(() => {})
    const { card } = makeCard(controller)

    const firstRun = controller.ask({ ctx, agent, selection: { provider: 'p', model: 'm' }, question: 'explain all lines' })
    await vi.waitFor(() => { expect(controller.current()?.reasoning).toContain('line two') })

    // Live reasoning preview + manual live tool rows exceeding LIVE_TOOL_WINDOW (4)
    const liveEntry = controller.current()!
    liveEntry.tools.push(
      { callId: callId('t1'), name: 'read', label: 'Read 1', status: 'done' },
      { callId: callId('t2'), name: 'read', label: 'Read 2', status: 'error' },
      { callId: callId('t3'), name: 'grep', label: 'Grep 3', status: 'done' },
      { callId: callId('t4'), name: 'glob', label: 'Glob 4', status: 'done' },
      { callId: callId('t5'), name: 'read', label: 'Read 5', status: 'running' },
    )
    const liveRendered = card.render(72).join('\n')
    expect(liveRendered).toContain('Read 5')
    expect(liveRendered).toContain('line two of reasoning')
    card.handleKey('\t', true) // Expand to see row 0 (`earlierTools`)
    expect(card.render(72).join('\n')).toContain(copy.btw.earlierTools(1))
    card.handleKey('\t', true) // Collapse back

    // While running with > BTW_COLLAPSED_LINES lines, collapsed view slices the live tail
    liveEntry.text = Array.from({ length: 10 }, (_, idx) => `Streaming ${String(idx + 1)}`).join('\n\n')
    const runningCollapsed = card.render(72).join('\n')
    expect(runningCollapsed).toContain('Streaming 10')
    expect(runningCollapsed).toContain('Tab to expand')

    liveEntry.tools.at(-1)!.status = 'done'
    gate.resolve()
    await firstRun

    // Settled collapsed card shows deduped tool summary + top lines + Tab expand hint
    const settledCollapsed = card.render(72).join('\n')
    expect(settledCollapsed).toContain('Called 5 tools (read, grep, glob)')
    expect(settledCollapsed).toContain('Line 1 of answer')
    expect(settledCollapsed).toContain(copy.btw.hintExpand)
    expect(BTW_COLLAPSED_LINES).toBe(6)
    expect(BTW_EXPANDED_LINES).toBe(16)

    // Tab expands; Down, PageDown, Up, PageUp scroll; Tab collapses and resets scroll
    expect(card.handleKey('\t', false)).toBe(true)
    expect(card.isExpanded).toBe(true)
    const expandedTop = card.render(72).join('\n')
    expect(expandedTop).toContain(copy.btw.hintCollapse)
    expect(expandedTop).toContain(copy.btw.hintScroll)
    expect(expandedTop).toContain('↓')

    expect(card.handleKey('\u001b[B', false)).toBe(true) // Down
    expect(card.render(72).join('\n')).toContain('↑')
    expect(card.handleKey('\u001b[6~', false)).toBe(true) // PageDown
    expect(card.handleKey('\u001b[A', false)).toBe(true) // Up
    expect(card.handleKey('\u001b[5~', false)).toBe(true) // PageUp
    expect(card.handleKey('x', true)).toBe(false) // Unhandled key passes through
    expect(card.handleKey('\t', false)).toBe(true) // Collapse
    expect(card.isExpanded).toBe(false)

    // Ask a second & third entry to test [i/total], ←/→ cycling, non-empty composer passthrough, and error rendering
    mode = 'long'
    await controller.ask({ ctx, agent, selection: { provider: 'p', model: 'm' }, question: 'second q' })
    mode = 'error'
    await controller.ask({ ctx, agent, selection: { provider: 'p', model: 'm' }, question: 'third err' })

    const errRendered = card.render(72).join('\n')
    expect(errRendered).toContain('[3/3]')
    expect(errRendered).toContain('provider boom')
    expect(errRendered).toContain(copy.btw.hintHistory)

    // Non-empty composer keeps Left/Right and Enter for prompt editing!
    expect(card.handleKey('\u001b[D', false)).toBe(false)
    expect(card.handleKey('\u001b[C', false)).toBe(false)
    expect(card.handleKey('\r', false)).toBe(false)

    // Empty composer cycles history with Left/Right and dismisses with Enter
    expect(card.handleKey('\u001b[D', true)).toBe(true)
    expect(controller.index()).toBe(1)
    expect(card.handleKey('\u001b[C', true)).toBe(true)
    expect(controller.index()).toBe(2)
    expect(card.handleKey('\r', true)).toBe(true)
    expect(controller.isVisible()).toBe(false)

    // Reopen a cancelled entry and verify the [cancelled] marker renders
    controller.reopen()
    controller.current()!.status = 'cancelled'
    expect(card.render(72).join('\n')).toContain(copy.btw.cancelled)
  })
})

describe('TerminalApp /btw integration', () => {
  async function startBtwApp(options: {
    readonly screen?: 'inline' | 'fullscreen'
    readonly stream?: (request: GenerateOptions) => AsyncIterable<StreamChunk>
  } = {}) {
    const exit = appExitDouble()
    const agents = agentsDouble()
    const projections = projectionsDouble({})
    const query = sessionQueryDouble(async () => observation([]))
    const commands = commandsDouble()
    const llm = llmDouble({
      providers: [],
      listModels: async () => [],
      resolveModelInfo: async (provider, model) => ({ provider, id: model, name: model }),
    })
    const llmService = options.stream === undefined
      ? llm
      : { ...llm, stream: options.stream }
    const ctx = freshContext({
      agents: agents.service,
      sessionProjections: projections.service,
      sessionQuery: query.service,
      commands: commands.service,
      userQuestions: userQuestionsDouble(async function* () {}),
      llm: llmService,
      tools: { get: () => undefined },
    })
    await mountSessions(ctx)
    const session = createSession(ctx, SessionId('session-test'), { meta: { cwd: '/workspace' } })
    const agent = agentDouble({ session })
    agents.bind(agent.agent)

    const screen = options.screen ?? 'inline'
    const owned = headlessSession(screen === 'inline' ? { mainScreen: true } : { screen: 'fullscreen' })
    const config = terminalConfig({ screen })
    const app = new TerminalApp(ctx, config, exit.exit, () => owned.session)
    onTestFinished(() => { app.dispose() })
    onTestFinished(new BtwTuiController(ctx, app.createContribution()).install())
    app.start()
    await waitForScreen(owned.headless, 'dsh>')
    return { ctx, app, session, agent, headless: owned.headless, exit }
  }

  async function typeAndSubmit(headless: ReturnType<typeof headlessSession>['headless'], line: string): Promise<void> {
    for (const ch of line) headless.press(ch)
    headless.press('\r')
    await Promise.resolve()
  }

  it('runs /btw alongside a running main turn, protects main Esc/Ctrl+C, allows typing below, and resets on Session switch', async () => {
    const firstGate = createGate()
    const secondGate = createGate()
    let callCount = 0
    const h = await startBtwApp({
      screen: 'inline',
      stream: async function* () {
        callCount += 1
        if (callCount === 1) {
          yield { type: 'text-delta' as const, index: 0, text: 'Live side reply…' }
          await firstGate.promise
          yield { type: 'finish' as const, reason: { kind: 'stop' as const } }
          return
        }
        if (callCount === 2) {
          yield { type: 'text-delta' as const, index: 0, text: 'Ctrl+C target…' }
          await secondGate.promise
          return
        }
        const manyLines = Array.from({ length: 12 }, (_, idx) => `Item ${String(idx + 1)}`).join('\n\n')
        yield { type: 'text-delta' as const, index: 0, text: manyLines }
        yield { type: 'finish' as const, reason: { kind: 'stop' as const } }
      },
    })

    // 1. Bare /btw before any side question prints usage notice
    await typeAndSubmit(h.headless, '/btw')
    await waitForScreen(h.headless, copy.btw.usage)

    // 2. Put main Agent into running state and launch /btw <question>
    h.agent.setStatus('running')
    await typeAndSubmit(h.headless, '/btw what is happening?')
    await waitForScreen(h.headless, 'Live side reply…')
    expect(h.session.seq).toBe(0)
    expect(h.agent.cancels).toEqual([])

    // 3. Concurrent /btw <another> shows busy notice
    await typeAndSubmit(h.headless, '/btw another question')
    await waitForScreen(h.headless, copy.btw.busy)

    // 4. Typing a prompt in the composer while /btw is visible submits to the main Agent without dismissing /btw
    await typeAndSubmit(h.headless, 'follow up for main agent')
    await vi.waitFor(() => { expect(h.agent.followups).toEqual(['follow up for main agent']) })
    expect((await screenLines(h.headless)).join('\n')).toContain('Live side reply…')

    // 5. Esc cancels and dismisses /btw first WITHOUT interrupting the running main turn!
    h.headless.press('\u001b')
    firstGate.resolve()
    await vi.waitFor(async () => {
      expect((await screenLines(h.headless)).join('\n')).not.toContain('Live side reply…')
    })
    expect(h.agent.cancels).toEqual([])

    // Pressing Esc a second time now interrupts the running main turn
    h.headless.press('\u001b')
    expect(h.agent.cancels).toEqual(['user'])
    h.agent.setStatus('idle')

    // 6. Ctrl+C while /btw is running cancels /btw instead of exiting the terminal
    await typeAndSubmit(h.headless, '/btw test ctrl-c')
    await waitForScreen(h.headless, 'Ctrl+C target…')
    h.headless.press('\u0003')
    secondGate.resolve()
    await vi.waitFor(async () => {
      expect((await screenLines(h.headless)).join('\n')).not.toContain('Ctrl+C target…')
    })
    expect(h.exit.codes).toEqual([])

    // 7. Ask a settled long /btw answer, toggle Tab expand/collapse in inline mode, dismiss with Enter, reopen with bare /btw
    await typeAndSubmit(h.headless, '/btw list twelve items')
    await waitForScreen(h.headless, 'Item 1')
    h.headless.press('\t') // Expand
    await waitForScreen(h.headless, 'Item 7')
    h.headless.press('\t') // Collapse (triggers reanchorInline)
    await waitForScreen(h.headless, copy.btw.hintExpand)
    h.headless.press('\r') // Empty-composer Enter dismisses
    await vi.waitFor(async () => {
      expect((await screenLines(h.headless)).join('\n')).not.toContain('list twelve items')
    })
    await typeAndSubmit(h.headless, '/btw') // Reopen latest
    await waitForScreen(h.headless, 'list twelve items')

    // 8. Session rebind on agent/created resets /btw state
    const replacement = agentDouble({ session: h.session })
    h.ctx.emit('agent/created', { agent: replacement.agent, source: 'clear' })
    await vi.waitFor(async () => {
      expect((await screenLines(h.headless)).join('\n')).not.toContain('list twelve items')
    })
  })

  it('intercepts PageUp and PageDown for an expanded overflowing /btw card in fullscreen mode', async () => {
    const h = await startBtwApp({
      screen: 'fullscreen',
      stream: () => streamOf([
        {
          type: 'text-delta',
          index: 0,
          text: Array.from({ length: 24 }, (_, idx) => `Row ${String(idx + 1)}`).join('\n\n'),
        },
        { type: 'finish', reason: { kind: 'stop' } },
      ]),
    })

    await typeAndSubmit(h.headless, '/btw big card')
    await waitForScreen(h.headless, 'Row 1')
    h.headless.press('\t') // Expand
    await waitForScreen(h.headless, copy.btw.hintScroll)
    h.headless.press('\u001b[6~') // PageDown routed via interceptDockInput
    await waitForScreen(h.headless, 'Row 15')
    h.headless.press('\u001b[5~') // PageUp routed via interceptDockInput
    await waitForScreen(h.headless, 'Row 1')
  })
})
