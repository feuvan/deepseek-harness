/**
 * Ephemeral `/btw` side-question runner and session-local answer history.
 *
 * A `/btw` request snapshots the presented Session's derived message surface
 * (closing any in-flight tool calls in the snapshot only), streams a read-only
 * side-question turn over `ctx.llm` and `ctx.tools` without `log` metadata,
 * denies mutating tools and interactive approval asks automatically, and never
 * writes to the Session log or persisted Session storage.
 *
 * @module @deepseek-ai/dsh-tui/btw
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent, ModelSelection } from '@deepseek-ai/dsh-agent'
import {
  BlockAssembler,
  LlmError,
  createAssistantMessage,
  createSystemMessage,
  createToolResultMessage,
  createUserMessage,
  type ContentBlock,
  type GenerateOptions,
  type LlmCallConfig,
  type Message,
  type PreparedLlmCall,
  type StreamChunk,
  type ToolCallBlock,
  type ToolCallId,
  type ToolSchema,
} from '@deepseek-ai/dsh-llm'
import type { Session } from '@deepseek-ai/dsh-session'
import {
  projectToolSchema,
  type PreToolDecision,
  type ToolBatchInput,
  type ToolBatchResult,
  type ToolDefinition,
  type ToolExecution,
} from '@deepseek-ai/dsh-tools'

/** Read-only inspection tools exposed to `/btw` side questions. */
export const READ_ONLY_BTW_TOOLS: ReadonlySet<string> = new Set([
  'read',
  'read_image',
  'glob',
  'grep',
  'web_search',
  'web_fetch',
  'cordis_inspect',
  'list_mcp_resources',
  'list_mcp_resource_templates',
  'read_mcp_resource',
])

/** Default step ceiling for one `/btw` side question. */
const DEFAULT_MAX_BTW_STEPS = 8

const DEFAULT_BTW_SYSTEM_PROMPT =
  'You are answering an ephemeral side question in a terminal coding assistant. Be concise, accurate, and read-only.'

const IN_FLIGHT_TOOL_NOTE =
  'This tool call is still running in the main conversation; its result is not yet available in this /btw snapshot.'

const BTW_QUESTION_HEADER = [
  '<btw-side-question>',
  'The user asked an ephemeral side question via `/btw` alongside the main conversation above.',
  'Your response appears only in a temporary card and will NOT enter the main conversation history.',
  'Answer concisely and directly using read-only inspection only; do not attempt workspace edits or mutating commands.',
  '</btw-side-question>',
].join('\n')

/** Execution state of one read-only tool call inside a `/btw` turn. */
export type BtwToolStatus = 'running' | 'done' | 'error'

/** One read-only tool invocation tracked for a `/btw` entry. */
export interface BtwToolEntry {
  /** Provider-assigned tool-call identifier. */
  readonly callId: ToolCallId
  /** Registered tool name. */
  readonly name: string
  /** Single-line presentation label derived from `presentCall` or the tool name. */
  readonly label: string
  /** Current execution state. */
  status: BtwToolStatus
}

/** Lifecycle state of one `/btw` question entry. */
export type BtwEntryStatus = 'running' | 'done' | 'cancelled' | 'error'

/** One session-local `/btw` question and its streamed or settled answer. */
export interface BtwEntry {
  /** Monotonic session-local entry identifier. */
  readonly id: number
  /** Original question text submitted after `/btw`. */
  readonly question: string
  /** Current lifecycle status. */
  status: BtwEntryStatus
  /** Streamed or settled Markdown answer text. */
  text: string
  /** Streamed or settled reasoning text. */
  reasoning: string
  /** Read-only tool calls executed while answering this question. */
  readonly tools: BtwToolEntry[]
  /** Terminal error message when `status === 'error'`. */
  errorMessage?: string
}

/** Inputs required to run one `/btw` side question. */
export interface StartBtwOptions {
  /** Host context providing `llm` and `tools`. */
  readonly ctx: Context
  /** Presented root Agent supplying Session history and scoped tool lookups. */
  readonly agent: Agent
  /** Current model route selected in the terminal. */
  readonly selection: ModelSelection
  /** Trimmed side-question text. */
  readonly question: string
  /** Optional step limit override (default `8`). */
  readonly maxSteps?: number
}

/** Structural subset of `ctx.llm` consumed by `/btw`, tolerant of lightweight test doubles. */
interface BtwLlmSource {
  prepareCall?(config: LlmCallConfig, signal?: AbortSignal): Promise<PreparedLlmCall>
  stream(options: GenerateOptions): AsyncIterable<StreamChunk>
}

/** Structural subset of `ctx.tools` consumed by `/btw`, tolerant of lightweight test doubles. */
interface BtwToolsSource {
  getAll?(scope?: Agent): readonly ToolDefinition[]
  execute?(input: ToolBatchInput): Promise<ToolBatchResult>
}

/**
 * Snapshot the main Session's derived messages for `/btw`, synthesizing local
 * placeholder tool results for any tool calls still in flight on the main turn
 * without modifying the Session itself.
 * @param session - presented root Session.
 * @returns detached message array ready to receive the `/btw` prompt.
 */
export function snapshotMessagesForBtw(session: Session): Message[] {
  const source = session.deriveMessages()
  const repaired: Message[] = []
  let pending: ToolCallId[] = []

  const flushPending = (): void => {
    if (pending.length === 0) return
    for (const callId of pending) {
      repaired.push(createToolResultMessage({
        callId,
        isError: true,
        content: [{ type: 'text', text: IN_FLIGHT_TOOL_NOTE }],
      }))
    }
    pending = []
  }

  for (const message of source) {
    if (message.role === 'tool') {
      pending = pending.filter(id => id !== message.source.callId)
      repaired.push(message)
      continue
    }
    flushPending()
    repaired.push(message)
    if (message.role === 'assistant') {
      for (const block of message.content) {
        if (block.type === 'tool-call') pending.push(block.id)
      }
    }
  }
  flushPending()

  if (!repaired.some(message => message.role === 'system')) {
    repaired.unshift(createSystemMessage(DEFAULT_BTW_SYSTEM_PROMPT))
  }
  return repaired
}

/**
 * Wrap the user's side question with ephemeral read-only framing.
 * @param question - trimmed question text.
 * @returns model-facing user message text.
 */
export function formatBtwQuestion(question: string): string {
  return `${BTW_QUESTION_HEADER}\n\n${question}`
}

/**
 * Derive a concise display label for one tool call in the `/btw` card.
 * @param call - model-emitted tool call block.
 * @param definition - resolved tool definition, when available.
 * @returns human-readable single-line label.
 */
export function formatBtwToolLabel(call: ToolCallBlock, definition: ToolDefinition | undefined): string {
  if (definition?.presentCall === undefined) return call.name
  let parsed: unknown = {}
  if (call.arguments !== '') {
    try {
      parsed = JSON.parse(call.arguments)
    } catch (_error) {
      // Malformed tool JSON falls back to the raw tool name.
      return call.name
    }
  }
  const view = definition.presentCall(parsed)
  return view?.title ?? call.name
}

/**
 * Collect the read-only tool definitions and projected schemas visible to `agent`.
 * @param ctx - host context carrying `tools`.
 * @param agent - presented root Agent.
 * @returns visible read-only definitions keyed by name plus their model schemas.
 */
function resolveBtwTools(
  ctx: Context,
  agent: Agent,
): { definitions: ReadonlyMap<string, ToolDefinition>; schemas: ToolSchema[] } {
  const tools = ctx.get('tools') as BtwToolsSource | undefined
  if (tools === undefined || typeof tools.getAll !== 'function') {
    return { definitions: new Map(), schemas: [] }
  }
  let all: readonly ToolDefinition[]
  try {
    all = tools.getAll(agent)
  } catch (_error) {
    // A composition without an installed root tool registry runs `/btw` without tools.
    return { definitions: new Map(), schemas: [] }
  }
  const definitions = new Map<string, ToolDefinition>()
  const schemas: ToolSchema[] = []
  for (const definition of all) {
    if (!READ_ONLY_BTW_TOOLS.has(definition.name) || definition.deferLoading === true) continue
    definitions.set(definition.name, definition)
    schemas.push(projectToolSchema(definition, true))
  }
  return { definitions, schemas }
}

/**
 * Extract concatenated text and reasoning strings from assembled content blocks.
 * @param blocks - partial or completed assistant content blocks.
 * @returns joined visible text and reasoning text.
 */
function extractBlockTexts(blocks: readonly ContentBlock[]): { text: string; reasoning: string } {
  const textParts: string[] = []
  const reasoningParts: string[] = []
  for (const block of blocks) {
    if (block.type === 'text' && block.text !== '') textParts.push(block.text)
    else if (block.type === 'reasoning' && block.text !== '') reasoningParts.push(block.text)
  }
  return {
    text: textParts.join(''),
    reasoning: reasoningParts.join(''),
  }
}

/**
 * Join accumulated multi-step prose without adding blank separators for empty parts.
 * @param prior - text from completed earlier steps.
 * @param current - text from the current step.
 * @returns combined text.
 */
function joinStepText(prior: string, current: string): string {
  if (prior === '') return current
  if (current === '') return prior
  return `${prior}\n\n${current}`
}

/**
 * Mark any still-running tool entries on an interrupted or failed `/btw` entry as `'error'`.
 * @param tools - mutable tool entries of the settling `/btw` entry.
 */
function settlePendingTools(tools: readonly BtwToolEntry[]): void {
  for (const item of tools) {
    if (item.status === 'running') item.status = 'error'
  }
}

/**
 * Session-local state and background runner for `/btw` side questions.
 *
 * Holds at most one active request at a time alongside the ordered history of
 * `/btw` entries asked during the current presented Session.
 */
export class BtwController {
  private readonly onUpdate: () => void
  private readonly entries: BtwEntry[] = []
  private selectedIndex = 0
  private visible = false
  private activeAbort: AbortController | undefined
  private nextId = 1

  /**
   * @param onUpdate - invoked whenever card visibility, selection, or entry content changes.
   */
  constructor(onUpdate: () => void) {
    this.onUpdate = onUpdate
  }

  /**
   * Whether the `/btw` card should currently render above the composer.
   * @returns true when visible and at least one entry exists.
   */
  isVisible(): boolean {
    return this.visible && this.entries.length > 0
  }

  /**
   * Whether a `/btw` question is currently in flight.
   * @returns true while an active request has not settled.
   */
  isRunning(): boolean {
    return this.activeAbort !== undefined
  }

  /**
   * Number of `/btw` entries recorded for the current presented Session.
   * @returns entry count.
   */
  count(): number {
    return this.entries.length
  }

  /**
   * Zero-based index of the currently selected `/btw` entry.
   * @returns selected entry position.
   */
  index(): number {
    return this.selectedIndex
  }

  /**
   * Currently selected `/btw` entry, if any.
   * @returns the selected entry, or `undefined` when history is empty.
   */
  current(): BtwEntry | undefined {
    return this.entries[this.selectedIndex]
  }

  /**
   * Reopen the card on the latest `/btw` entry in this Session.
   * @returns `true` when an entry existed to show, or `false` when history is empty.
   */
  reopen(): boolean {
    if (this.entries.length === 0) return false
    this.selectedIndex = this.entries.length - 1
    this.visible = true
    this.onUpdate()
    return true
  }

  /**
   * Dismiss the `/btw` card and cancel any running `/btw` request.
   */
  dismissOrCancel(): void {
    this.cancelActive()
    if (!this.visible) return
    this.visible = false
    this.onUpdate()
  }

  /**
   * Abort the in-flight `/btw` request, if one is running.
   */
  cancelActive(): void {
    const controller = this.activeAbort
    if (controller === undefined) return
    this.activeAbort = undefined
    controller.abort()
  }

  /**
   * Cancel any active request and clear all `/btw` entries (on Session switch or teardown).
   */
  reset(): void {
    this.cancelActive()
    const hadState = this.entries.length > 0 || this.visible
    this.entries.length = 0
    this.selectedIndex = 0
    this.visible = false
    if (hadState) this.onUpdate()
  }

  /**
   * Move to the previous `/btw` entry in this Session when visible.
   * @returns whether the selected entry changed.
   */
  selectPrevious(): boolean {
    if (!this.isVisible() || this.selectedIndex <= 0) return false
    this.selectedIndex -= 1
    this.onUpdate()
    return true
  }

  /**
   * Move to the next `/btw` entry in this Session when visible.
   * @returns whether the selected entry changed.
   */
  selectNext(): boolean {
    if (!this.isVisible() || this.selectedIndex >= this.entries.length - 1) return false
    this.selectedIndex += 1
    this.onUpdate()
    return true
  }

  /**
   * Start a new `/btw` side question and stream updates into a fresh entry.
   * @param options - host services, root Agent, model route, and question text.
   * @returns a promise that resolves once the side question settles.
   */
  async ask(options: StartBtwOptions): Promise<void> {
    const entry: BtwEntry = {
      id: this.nextId,
      question: options.question,
      status: 'running',
      text: '',
      reasoning: '',
      tools: [],
    }
    this.nextId += 1
    this.entries.push(entry)
    this.selectedIndex = this.entries.length - 1
    this.visible = true
    const controller = new AbortController()
    this.activeAbort = controller
    this.onUpdate()

    try {
      await this.runLoop(entry, options, controller.signal)
    } finally {
      if (this.activeAbort === controller) {
        this.activeAbort = undefined
      }
      this.onUpdate()
    }
  }

  private async runLoop(entry: BtwEntry, options: StartBtwOptions, signal: AbortSignal): Promise<void> {
    const { ctx, agent, selection } = options
    const maxSteps = Math.max(1, options.maxSteps ?? DEFAULT_MAX_BTW_STEPS)
    const llm = ctx.llm as BtwLlmSource
    const toolsService = ctx.get('tools') as BtwToolsSource | undefined
    const messages = snapshotMessagesForBtw(agent.session)
    messages.push(createUserMessage({
      content: [{ type: 'text', text: formatBtwQuestion(options.question) }],
      source: { kind: 'user' },
    }))
    const { definitions, schemas } = resolveBtwTools(ctx, agent)

    const detachGuard = ctx.on(
      'tools/pre-execute',
      async (exec: ToolExecution, next: () => Promise<PreToolDecision>): Promise<PreToolDecision> => {
        if (exec.signal !== signal) return await next()
        if (!READ_ONLY_BTW_TOOLS.has(exec.name)) {
          return {
            kind: 'deny',
            reason: `Tool "${exec.name}" is not available in /btw (read-only side questions only).`,
          }
        }
        const decision = await next()
        if (decision.kind === 'ask') {
          return {
            kind: 'deny',
            reason: `Tool "${exec.name}" requires interactive approval and cannot run in /btw.`,
          }
        }
        return decision
      },
      { prepend: true },
    )

    let completedText = ''
    let completedReasoning = ''

    try {
      for (let step = 0; step < maxSteps; step += 1) {
        signal.throwIfAborted()
        const callConfig: LlmCallConfig = {
          provider: selection.provider,
          model: selection.model,
          ...(selection.reasoningEffort === undefined ? {} : { reasoningEffort: selection.reasoningEffort }),
        }
        let prepared: PreparedLlmCall | undefined
        if (typeof llm.prepareCall === 'function') {
          try {
            prepared = await llm.prepareCall(callConfig, signal)
          } catch (error: unknown) {
            if (!(error instanceof LlmError) || error.code !== 'NO_ADAPTER') throw error
          }
        }
        signal.throwIfAborted()

        const request: GenerateOptions = {
          ...(prepared === undefined ? callConfig : prepared.config),
          messages: [...messages],
          toolHistory: agent.session.toolHistory(),
          ...(schemas.length > 0 ? { tools: schemas } : {}),
          signal,
        }
        const assembler = new BlockAssembler()
        const stream = prepared === undefined ? llm.stream(request) : prepared.stream(request)

        for await (const chunk of stream) {
          signal.throwIfAborted()
          assembler.push(chunk)
          if (chunk.type === 'text-delta' || chunk.type === 'reasoning-delta' || chunk.type === 'block-end') {
            const live = extractBlockTexts(assembler.interruptedBlocks())
            entry.text = joinStepText(completedText, live.text)
            entry.reasoning = joinStepText(completedReasoning, live.reasoning)
            this.onUpdate()
          }
        }
        signal.throwIfAborted()

        const finish = assembler.finish
        if (finish.kind === 'error') {
          throw LlmError.fromFailure(finish.failure)
        }
        if (finish.kind === 'aborted') {
          entry.status = 'cancelled'
          return
        }

        const blocks = assembler.blocks()
        const settled = extractBlockTexts(blocks)
        completedText = joinStepText(completedText, settled.text)
        completedReasoning = joinStepText(completedReasoning, settled.reasoning)
        entry.text = completedText
        entry.reasoning = completedReasoning

        const toolCalls = blocks.filter((block): block is ToolCallBlock => block.type === 'tool-call')
        if (toolCalls.length === 0 || finish.kind === 'max-tokens' || step + 1 >= maxSteps) {
          entry.status = 'done'
          return
        }

        const replayState = assembler.replayState
        messages.push(createAssistantMessage({
          content: blocks,
          source: {
            provider: request.provider,
            model: request.model,
            ...(replayState === undefined ? {} : { replayState }),
          },
        }))

        const stepTools: BtwToolEntry[] = toolCalls.map(call => ({
          callId: call.id,
          name: call.name,
          label: formatBtwToolLabel(call, definitions.get(call.name)),
          status: 'running',
        }))
        entry.tools.push(...stepTools)
        this.onUpdate()

        if (toolsService === undefined || typeof toolsService.execute !== 'function') {
          for (const item of stepTools) {
            item.status = 'error'
            messages.push(createToolResultMessage({
              callId: item.callId,
              isError: true,
              content: [{ type: 'text', text: 'Tool execution is unavailable in this composition.' }],
            }))
          }
          this.onUpdate()
          continue
        }

        const batch = await toolsService.execute({
          calls: toolCalls,
          signal,
          agent,
        })
        for (let index = 0; index < batch.results.length; index += 1) {
          const outcome = batch.results[index]
          const tracked = stepTools[index]
          /* v8 ignore next -- execute() returns one result per input call in order */
          if (outcome === undefined || tracked === undefined) continue
          tracked.status = outcome.result.isError ? 'error' : 'done'
          messages.push(createToolResultMessage({
            callId: outcome.callId,
            isError: outcome.result.isError,
            content: outcome.result.content,
          }))
        }
        this.onUpdate()
      }
    } catch (error: unknown) {
      settlePendingTools(entry.tools)
      if (signal.aborted) {
        entry.status = 'cancelled'
        return
      }
      entry.status = 'error'
      entry.errorMessage = error instanceof Error ? error.message : String(error)
    } finally {
      detachGuard()
    }
  }
}
