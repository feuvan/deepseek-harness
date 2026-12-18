/**
 * Durable and live transcript assembly: append-origin Session events fold into
 * ordered blocks, and transient assistant frames update the block a later
 * settlement replaces.
 *
 * @module @deepseek-ai/dsh-tui/transcript
 */

import { Container, type MarkdownTheme } from '@earendil-works/pi-tui'
import type { Agent, AssistantStreamFrame } from '@deepseek-ai/dsh-agent'
import { joinAssistantStreamText } from '@deepseek-ai/dsh-llm'
import type { ContentBlock, MessageId, UserMessage } from '@deepseek-ai/dsh-llm'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { SessionEvent, TurnEndReason } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-commands'
import type {} from '@deepseek-ai/dsh-compaction'
import type {} from '@deepseek-ai/dsh-user-questions'
import type { ToolCallView, ToolDefinition } from '@deepseek-ai/dsh-tools'
import { parseBashContextMessage, type BashMode, type UserBashCardSink } from './bash-mode.ts'
import { copy } from './copy.ts'
import { reasoningPreviewLines, type ReasoningVisibility } from './reasoning.ts'
import { nextCardMode, type CardMode } from './cards.ts'
import { AssistantBlock, CommandBlock, NoticeBlock, ToolCardBlock, UserBashBlock, UserMessageBlock, type BlockContext } from './components/blocks.ts'
import type { Palette } from './palette.ts'

/** Values the transcript needs from the terminal application. */
export interface TerminalTranscriptDeps {
  /** Terminal style table. */
  readonly palette: Palette
  /** Markdown theme. */
  readonly markdown: MarkdownTheme
  /** Collapsed tool-card body budget. */
  previewLines: number
  /** Maximum blocks kept rendered. */
  windowBlocks: number
  /** Ask the renderer for a frame. */
  readonly requestRender: () => void
  /**
   * Resolve the tool definition that executed, scoped to the presented Agent.
   * @param name - registered tool name.
   * @returns the definition, or undefined when the tool is gone.
   */
  readonly findTool: (name: string) => ToolDefinition | undefined
}

/**
 * Parse one `tool/call` argument string the way the executor does.
 * @param raw - the raw JSON string recorded in the log.
 * @returns the parsed value, `{}` for an empty string, or the raw string when it
 * is not valid JSON.
 */
export function parseToolArguments(raw: string): unknown {
  if (raw.trim() === '') return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    return parsed
  } catch {
    return raw
  }
}

/** One pending assistant block keyed by its attempt. */
interface PendingAssistant {
  readonly block: AssistantBlock
  readonly turn: number
  readonly step: number
  text: string
  reasoning: string
}

/** A tool card awaiting its result, keyed by call id. */
interface PendingTool {
  readonly block: ToolCardBlock
  readonly args: unknown
  readonly name: string
  readonly view: ToolCallView | undefined
}

/** Any block component hosted directly in the ordered transcript container. */
type TranscriptBlock = UserMessageBlock | AssistantBlock | NoticeBlock | CommandBlock | ToolCardBlock | UserBashBlock

/** Ordered transcript blocks with durable-event folding and windowing. */
export class TerminalTranscript {
  /** The component the scroll view hosts. */
  readonly component = new Container()
  private readonly deps: TerminalTranscriptDeps
  private readonly context: BlockContext
  private readonly blocks: TranscriptBlock[] = []
  private windowStart = 0
  private renderWidth = 80
  private readonly pendingAssistants = new Map<string, PendingAssistant>()
  private readonly attemptByStep = new Map<string, string>()
  private readonly pendingTools = new Map<string, PendingTool>()
  private readonly injectedBashMessages = new Set<MessageId>()
  private agent: Agent | undefined
  private mode: CardMode = 'collapsed'
  private level: ReasoningVisibility = 'standard'
  private turnStart: number | undefined
  private compacting = false
  private lastTurnAssistantText: string | undefined
  private batchDepth = 0
  private batchRenderPending = false

  /**
   * @param deps - terminal values and tool lookup.
   */
  constructor(deps: TerminalTranscriptDeps) {
    this.deps = deps
    this.context = {
      palette: deps.palette,
      markdown: deps.markdown,
      previewLines: deps.previewLines,
      cardMode: () => this.mode,
    }
  }

  /**
   * Bind the Agent whose tools present calls and results.
   * @param agent - the presented live root Agent.
   */
  setAgent(agent: Agent): void {
    this.injectedBashMessages.clear()
    this.agent = agent
  }

  /**
   * The wall-clock time the current turn started.
   * @returns epoch milliseconds while a turn runs, otherwise undefined.
   */
  turnStartedAt(): number | undefined {
    return this.turnStart
  }

  /**
   * Coalesce render requests emitted inside `run` into at most one request when
   * the outermost batch completes.
   * @param run - synchronous transcript update sequence.
   */
  batch(run: () => void): void {
    this.batchDepth += 1
    try {
      run()
    } finally {
      this.batchDepth -= 1
      if (this.batchDepth === 0 && this.batchRenderPending) {
        this.batchRenderPending = false
        this.deps.requestRender()
      }
    }
  }

  private requestRender(): void {
    if (this.batchDepth > 0) {
      this.batchRenderPending = true
      return
    }
    this.deps.requestRender()
  }

  /**
   * Describe the presented Agent's current in-flight compaction or tool call
   * for OSC 7501 `working` reports.
   * @returns single-line activity description, or `undefined` when no compaction or tool call is pending.
   */
  activeActivityMessage(): string | undefined {
    if (this.compacting) return copy.activity.compacting
    if (this.pendingTools.size === 0) return undefined
    let latest: PendingTool | undefined
    for (const item of this.pendingTools.values()) latest = item
    /* v8 ignore next -- pendingTools.size > 0 guarantees at least one item */
    if (latest === undefined) return undefined
    const label = formatPendingToolLabel(latest)
    return this.pendingTools.size > 1 ? `${label} (+${String(this.pendingTools.size - 1)})` : label
  }

  /**
   * First non-empty line of the latest settled assistant response in the active
   * or most recently closed turn.
   * @returns single-line summary, or `undefined` when the turn produced no prose.
   */
  lastAssistantSummary(): string | undefined {
    if (this.lastTurnAssistantText === undefined) return undefined
    for (const rawLine of this.lastTurnAssistantText.split('\n')) {
      const trimmed = rawLine.trim()
      if (trimmed !== '') return trimmed
    }
    return undefined
  }

  /** Remove every rendered block and pending pairing. */
  clear(): void {
    this.blocks.length = 0
    this.windowStart = 0
    this.pendingAssistants.clear()
    this.attemptByStep.clear()
    this.pendingTools.clear()
    this.turnStart = undefined
    this.compacting = false
    this.lastTurnAssistantText = undefined
    this.component.clear()
    this.requestRender()
  }

  /**
   * Update the collapsed tool-card body budget and repaint existing cards.
   * @param lines - new body line budget.
   */
  setPreviewLines(lines: number): void {
    this.deps.previewLines = lines
    this.context.previewLines = lines
    for (const block of this.blocks) block.invalidate()
    this.requestRender()
  }

  /**
   * Update the maximum block window and trim the active view.
   * @param blocks - new maximum rendered block count.
   */
  setWindowBlocks(blocks: number): void {
    this.deps.windowBlocks = blocks
    while (this.blocks.length - this.windowStart > blocks) {
      const removed = this.blocks[this.windowStart]
      /* v8 ignore next -- the loop condition proves the indexed block exists */
      if (removed !== undefined) this.component.removeChild(removed)
      this.windowStart += 1
    }
    this.requestRender()
  }

  /** Cycle the global card mode: collapsed → expanded → hidden. */
  toggleCards(): void {
    this.setCardsMode(nextCardMode(this.mode))
  }

  /**
   * The active tool-card visibility mode.
   * @returns the current mode.
   */
  cardsMode(): CardMode {
    return this.mode
  }

  /**
   * Set the global card mode and repaint the transcript.
   * @param mode - the mode to apply.
   */
  setCardsMode(mode: CardMode): void {
    this.mode = mode
    for (const block of this.blocks) block.invalidate()
    this.requestRender()
  }

  /**
   * Append a terminal-only notice that is never written to the Session log.
   * @param text - the notice text.
   * @param tone - semantic style of the notice.
   */
  notice(text: string, tone: 'dim' | 'warning' | 'error' | 'success' = 'dim'): void {
    this.appendBlock(new NoticeBlock(text, this.context, tone))
  }

  /**
   * Append a live user-initiated `!` or `!!` Bash command block.
   * @param command - shell command text.
   * @param mode - `'context'` (`!`) or `'local'` (`!!`).
   * @returns sink for streaming output updates and final settlement.
   */
  appendUserBash(command: string, mode: BashMode): UserBashCardSink {
    const block = new UserBashBlock(command, mode, this.context)
    this.appendBlock(block)
    return {
      setOutput: (output) => {
        block.setOutput(output)
        this.requestRender()
      },
      settle: (settled) => {
        block.settle(settled)
        this.requestRender()
      },
    }
  }

  /**
   * Remember an injected `!` Bash `UserMessage` id so the later durable
   * `user/message` commit does not duplicate the already-rendered Bash block.
   * @param id - injected message identity.
   */
  recordInjectedBashMessage(id: MessageId): void {
    this.injectedBashMessages.add(id)
  }

  /**
   * The current reasoning-visibility level.
   * @returns the active level.
   */
  reasoningLevel(): ReasoningVisibility {
    return this.level
  }

  /**
   * Set the reasoning-visibility level for every assistant block.
   * @param level - the new level.
   */
  setReasoningLevel(level: ReasoningVisibility): void {
    this.level = level
    for (const block of this.blocks) {
      if (block instanceof AssistantBlock) block.setReasoningPreview(reasoningPreviewLines(this.level))
    }
    this.requestRender()
  }

  /**
   * Append one committed Session event.
   * @param event - the durable event in log order.
   */
  append(event: SessionEvent): void {
    switch (event.type) {
      case 'user/message':
        this.appendUserMessage(event.data)
        break
      case 'assistant/message':
        this.appendAssistantMessage(event.data)
        break
      case 'assistant/attempt':
        this.appendAttempt(event.data)
        break
      case 'tool/call':
        this.appendToolCall(event.data)
        break
      case 'tool/result':
        this.appendToolResult(event.data)
        break
      case 'command/run':
        this.appendBlock(new CommandBlock(event.data.name, event.data.args, this.context))
        break
      case 'command/done': {
        const block = this.blocks.findLast(item => item instanceof CommandBlock)
        block?.setResult(event.data.kind, event.data.text)
        this.requestRender()
        break
      }
      case 'turn/start':
        this.turnStart = Date.now()
        this.compacting = false
        this.lastTurnAssistantText = undefined
        this.requestRender()
        break
      case 'turn/end':
        this.turnStart = undefined
        this.compacting = false
        this.appendTurnEnd(event.data.reason)
        break
      case 'compaction/start':
        this.compacting = true
        break
      case 'compaction/summary': {
        this.compacting = false
        const tokens = event.data.shadowedTokenCount
        this.appendBlock(new NoticeBlock(`${copy.notice.compacted} (${String(tokens)} tokens)`, this.context))
        break
      }
      case 'compaction/end':
        this.compacting = false
        if (event.data.error !== undefined) {
          this.appendBlock(new NoticeBlock(`${copy.notice.compactionFailed}: ${event.data.error}`, this.context, 'warning'))
        }
        break
      default:
        break
    }
  }

  /**
   * Apply one transient assistant frame.
   * @param frame - the process-local start, chunk, or end frame.
   */
  live(frame: AssistantStreamFrame): void {
    if (this.agent === undefined) return
    if (frame.type === 'start') {
      const stepKey = `${String(frame.turn)}:${String(frame.step)}`
      this.dropPendingStep(stepKey)
      const block = new AssistantBlock(this.context)
      block.setReasoningPreview(reasoningPreviewLines(this.level))
      const pending: PendingAssistant = { block, turn: frame.turn, step: frame.step, text: '', reasoning: '' }
      const attemptId = String(frame.attemptId)
      this.pendingAssistants.set(attemptId, pending)
      this.attemptByStep.set(stepKey, attemptId)
      this.appendBlock(block)
      return
    }
    const attemptId = String(frame.attemptId)
    const pending = this.pendingAssistants.get(attemptId)
    if (pending === undefined) return
    if (frame.type === 'chunk') {
      if (frame.chunk.type === 'text-delta') {
        pending.text += frame.chunk.text
        pending.block.setText(pending.text)
      } else if (frame.chunk.type === 'reasoning-delta') {
        pending.reasoning += frame.chunk.text
        pending.block.setReasoning(pending.reasoning)
      }
      this.requestRender()
      return
    }
    if (frame.outcome.kind === 'abandoned') this.dropPendingAttempt(attemptId)
  }

  /**
   * The ordered block components, for tests and diagnostics.
   * @returns one constructor name per rendered block.
   */
  renderedBlocks(): readonly string[] {
    return this.blocks.map(block => block.constructor.name)
  }

  /**
   * Append one user-role message when it belongs to the human transcript.
   * @param message - the durable user message.
   */
  private appendUserMessage(message: UserMessage): void {
    if (this.injectedBashMessages.delete(message.id)) return
    const source = message.source
    if (source.kind === 'model-selection') {
      const text = textOf(message.content)
      if (text !== '') this.appendBlock(new NoticeBlock(text, this.context))
      return
    }
    if (source.kind !== 'user' && source.kind !== 'user-question-reply') return
    const text = textOf(message.content)
    if (text === '') return
    const replayedBash = source.kind === 'user' ? parseBashContextMessage(text) : undefined
    if (replayedBash !== undefined) {
      const block = new UserBashBlock(replayedBash.command, replayedBash.mode, this.context)
      block.settle(replayedBash)
      this.appendBlock(block)
      return
    }
    this.appendBlock(new UserMessageBlock(text, this.context))
  }

  /**
   * Append a settled assistant message, replacing the live block of its step.
   * @param data - the durable message payload.
   */
  private appendAssistantMessage(data: {
    turn: number
    step: number
    message: { content: readonly ContentBlock[] }
    interrupted?: true
  }): void {
    this.dropPendingStep(`${String(data.turn)}:${String(data.step)}`)
    const text = textOf(data.message.content, 'text')
    const reasoning = textOf(data.message.content, 'reasoning')
    if (text.trim() !== '') this.lastTurnAssistantText = text
    if (text === '' && reasoning === '') return
    const block = new AssistantBlock(this.context)
    block.setReasoningPreview(reasoningPreviewLines(this.level))
    if (reasoning !== '') block.setReasoning(reasoning)
    block.setText(text)
    this.appendBlock(block)
    if (data.interrupted === true) {
      this.appendBlock(new NoticeBlock(copy.notice.interrupted, this.context, 'warning'))
    }
  }

  /**
   * Append a failed attempt's content as a dim notice.
   * @param data - the durable attempt payload.
   */
  private appendAttempt(data: { stream: readonly import('@deepseek-ai/dsh-llm').AssistantStreamRecord[] }): void {
    const text = joinAssistantStreamText(data.stream)
    if (text !== '') this.appendBlock(new NoticeBlock(text, this.context))
  }

  /**
   * Append a pending tool card and pair it with its call id.
   * @param data - the durable call payload.
   */
  private appendToolCall(data: { callId: string; name: string; arguments: string }): void {
    const args = parseToolArguments(data.arguments)
    const definition = this.deps.findTool(data.name)
    const view = presenterCall(definition, args)
      ?? (data.name === 'exit_plan_mode' ? { card: 'generic' as const, title: data.name, rawInput: args } : undefined)
    const block = new ToolCardBlock(data.name, view, this.context)
    this.pendingTools.set(data.callId, { block, args, name: data.name, view })
    this.appendBlock(block)
  }

  /**
   * Settle the card paired with a tool result.
   * @param data - the durable result payload.
   */
  private appendToolResult(data: {
    message: { content: readonly ContentBlock[]; toolCallId: string; isError?: boolean }
    error?: { name: string; code: string; reason?: string }
    meta?: JsonValue
  }): void {
    const callId = data.message.toolCallId
    const pending = this.pendingTools.get(callId)
    if (pending !== undefined) this.pendingTools.delete(callId)
    const name = pending?.name ?? 'tool'
    const args = pending?.args
    const definition = this.deps.findTool(name)
    const result = presenterResult(definition, args, [...data.message.content], data.message.isError === true, data.meta)
    const errorText = data.error === undefined
      ? undefined
      : `${data.error.code}: ${data.error.reason ?? data.error.name}`
    if (pending === undefined) {
      const block = new ToolCardBlock(name, undefined, this.context)
      block.setResult(result, data.message.content, data.message.isError === true, errorText)
      this.appendBlock(block)
      return
    }
    pending.block.setResult(result, data.message.content, data.message.isError === true, errorText)
    this.requestRender()
  }

  /**
   * Append a notice for a turn that did not complete normally.
   * @param reason - the recorded turn end reason.
   */
  private appendTurnEnd(reason: TurnEndReason): void {
    switch (reason.kind) {
      case 'completed':
        this.requestRender()
        return
      case 'aborted':
        this.appendBlock(new NoticeBlock(`Turn ended: aborted (${reason.reason.kind}).`, this.context, 'warning'))
        return
      case 'blocked':
        this.appendBlock(new NoticeBlock('Turn ended: blocked.', this.context, 'warning'))
        return
      case 'error':
        this.appendBlock(new NoticeBlock(`Turn failed: ${reason.error.code}: ${reason.error.message}`, this.context, 'error'))
        return
      case 'max-tokens':
        this.appendBlock(new NoticeBlock('Turn ended: output token ceiling reached.', this.context, 'warning'))
        return
      case 'interrupted':
        this.appendBlock(new NoticeBlock('Turn ended: interrupted.', this.context, 'warning'))
        return
      case 'forked':
        this.appendBlock(new NoticeBlock('Turn ended: fork seed boundary.', this.context))
        return
      default:
        this.appendBlock(new NoticeBlock(`Turn ended: ${(reason as { kind: string }).kind}.`, this.context, 'warning'))
    }
  }

  /**
   * Remove the pending live block recorded for one step.
   * @param stepKey - `turn:step` pairing key.
   */
  private dropPendingStep(stepKey: string): void {
    const attemptId = this.attemptByStep.get(stepKey)
    if (attemptId === undefined) return
    this.dropPendingAttempt(attemptId)
  }

  /**
   * Remove one pending live block by attempt.
   * @param attemptId - the attempt identity.
   */
  private dropPendingAttempt(attemptId: string): void {
    const pending = this.pendingAssistants.get(attemptId)
    /* v8 ignore next -- every attempt id reaching here came from the same pending map */
    if (pending === undefined) return
    this.pendingAssistants.delete(attemptId)
    this.attemptByStep.delete(`${String(pending.turn)}:${String(pending.step)}`)
    this.removeBlock(pending.block)
  }

  /**
   * Record the width the scroll view renders the transcript at.
   * @param width - content columns passed by the scroll view.
   */
  setRenderWidth(width: number): void {
    this.renderWidth = width
  }

  /**
   * Whether older blocks were trimmed from the active scroll window.
   * @returns whether archived blocks can be paged back in.
   */
  hasOlder(): boolean {
    return this.windowStart > 0
  }

  /**
   * Retained transcript sizes for diagnostics.
   * @returns total and archived block counts.
   */
  stats(): { readonly blocks: number; readonly archived: number } {
    return { blocks: this.blocks.length, archived: this.windowStart }
  }

  /**
   * Reattach older blocks above the active window.
   * @param all - load the whole archived history instead of one window.
   * @returns the number of lines added above the viewport.
   */
  showOlder(all = false): number {
    if (this.windowStart === 0) return 0
    const count = all ? this.windowStart : Math.min(this.deps.windowBlocks, this.windowStart)
    const start = this.windowStart - count
    const added = this.blocks.slice(start, this.windowStart)
    const lines = added.reduce((total, block) => total + block.render(this.renderWidth).length, 0)
    this.component.children.unshift(...added)
    this.windowStart = start
    this.requestRender()
    return lines
  }

  /**
   * Append one block and trim the active scroll window.
   * @param block - the block component.
   */
  private appendBlock(block: TranscriptBlock): void {
    this.blocks.push(block)
    this.component.addChild(block)
    while (this.blocks.length - this.windowStart > this.deps.windowBlocks) {
      const removed = this.blocks[this.windowStart]
      /* v8 ignore next -- the loop condition proves the indexed block exists */
      if (removed !== undefined) this.component.removeChild(removed)
      this.windowStart += 1
    }
    this.requestRender()
  }

  /**
   * Remove one block from the render tree and the ordered list.
   * @param block - the block to remove.
   */
  private removeBlock(block: TranscriptBlock): void {
    const index = this.blocks.indexOf(block)
    if (index === -1) return
    if (index >= this.windowStart) this.component.removeChild(block)
    else this.windowStart -= 1
    this.blocks.splice(index, 1)
    this.requestRender()
  }
}

function formatPendingToolLabel(pending: PendingTool): string {
  const view = pending.view
  if (view === undefined) return pending.name
  if (view.card === 'terminal') {
    if (view.description !== undefined && view.description.trim() !== '') return view.description
    return view.title.trim() === '' ? pending.name : `$ ${view.title}`
  }
  return view.title.trim() === '' ? pending.name : view.title
}

/**
 * Concatenate the text blocks of one content list.
 * @param content - message content blocks.
 * @param kind - block kind to read; defaults to text.
 * @returns the joined plain text.
 */
function textOf(content: readonly ContentBlock[], kind: 'text' | 'reasoning' = 'text'): string {
  const parts: string[] = []
  for (const block of content) {
    if (block.type === kind) parts.push(block.text)
  }
  return parts.join('\n')
}

/**
 * Run one call presenter without letting a malformed presenter break the transcript.
 * @param definition - the executed tool definition, when known.
 * @param args - parsed call arguments.
 * @returns the call presentation, when the tool declares one.
 */
function presenterCall(definition: ToolDefinition | undefined, args: unknown) {
  if (definition?.presentCall === undefined) return undefined
  try {
    return definition.presentCall(args)
  } catch {
    return undefined
  }
}

/**
 * Run one result presenter without letting a malformed presenter break the transcript.
 * @param definition - the executed tool definition, when known.
 * @param args - parsed call arguments.
 * @param content - model-facing result content.
 * @param isError - whether the result is an error.
 * @param meta - persisted presentation metadata.
 * @returns the result presentation, when the tool declares one.
 */
function presenterResult(
  definition: ToolDefinition | undefined,
  args: unknown,
  content: ContentBlock[],
  isError: boolean,
  meta: JsonValue | undefined,
) {
  if (definition?.presentResult === undefined) return undefined
  try {
    return definition.presentResult(args, {
      content,
      isError,
      ...(meta === undefined ? {} : { meta }),
    })
  } catch {
    return undefined
  }
}
