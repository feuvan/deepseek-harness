/**
 * Durable and live transcript assembly: append-origin Session events fold into
 * ordered blocks, and transient assistant frames update the block a later
 * settlement replaces. Completed Turns render process groups and folding
 * according to the Desktop-aligned work-details preferences.
 *
 * @module @deepseek-ai/dsh-tui/transcript
 */

import { Container, type Component, type MarkdownTheme } from '@earendil-works/pi-tui'
import type { Agent, AssistantStreamFrame } from '@deepseek-ai/dsh-agent'
import { joinAssistantStreamText } from '@deepseek-ai/dsh-llm'
import type { ContentBlock, MessageId, UserMessage } from '@deepseek-ai/dsh-llm'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { SessionEvent, TurnEndReason } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-commands'
import type {} from '@deepseek-ai/dsh-compaction'
import type {} from '@deepseek-ai/dsh-user-questions'
import type { ToolCallView, ToolDefinition } from '@deepseek-ai/dsh-tools'
import { parseBashContextMessage, type BashMode, type UserBashCardSink } from './bash-context.ts'
import { copy } from './copy.ts'
import { nextCardMode, type CardMode } from './cards.ts'
import {
  DEFAULT_COLLAPSE_TIMING, DEFAULT_FOLDED_REPLIES, DEFAULT_TRANSCRIPT_VIEW,
  presentationPolicyFor, processTitle, reasoningPreviewLines, thinkingTitle, toolActivity,
  type CollapseTiming, type FoldedReplies, type PresentationPolicy, type ProcessActivity,
  type TranscriptViewMode,
} from './presentation.ts'
import {
  AssistantBlock, CommandBlock, NoticeBlock, ProcessGroupHeaderBlock, ReasoningBlock,
  ToolCardBlock, TurnControlBlock, UserBashBlock, UserMessageBlock, type BlockContext,
} from './components/blocks.ts'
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
  readonly attemptId: string
  readonly turn: number
  readonly step: number
  readonly stepKey: string
  text: string
  reasoning: string
  reply?: { readonly entry: TranscriptEntry; readonly block: AssistantBlock }
  reasoningBlock?: { readonly entry: TranscriptEntry; readonly block: ReasoningBlock }
}

/** A tool card awaiting its result, keyed by call id. */
interface PendingTool {
  readonly block: ToolCardBlock
  readonly args: unknown
  readonly name: string
  readonly view: ToolCallView | undefined
  readonly entry: TranscriptEntry
}

/** Any block component hosted directly in the ordered transcript container. */
type TranscriptBlock =
  | UserMessageBlock
  | ReasoningBlock
  | AssistantBlock
  | NoticeBlock
  | CommandBlock
  | ToolCardBlock
  | UserBashBlock

/** How one transcript entry participates in grouping and Turn folding. */
type EntryKind = 'input' | 'reply' | 'process' | 'process-separator' | 'notice' | 'command' | 'bash'

/** One durable or live transcript entry. */
interface TranscriptEntry {
  readonly block: TranscriptBlock
  readonly kind: EntryKind
  readonly turn: number | undefined
  readonly step: number | undefined
  readonly activity: ProcessActivity | undefined
  readonly detail: string | undefined
  readonly interleaved: boolean
  readonly hasToolCall: boolean | undefined
  running: boolean
  settled: boolean
}

/** Mutable Turn lifecycle facts for grouping and the completed-Turn control. */
interface TurnState {
  readonly turn: number
  readonly startedTime: number | undefined
  endedTime: number | undefined
  endReason: TurnEndReason | undefined
  closed: boolean
  latestStep: number | undefined
  hasHumanInput: boolean
  readonly entries: TranscriptEntry[]
}

/** One rendered component and the first entry index that produced it. */
interface ViewItem {
  readonly component: Component
  readonly firstEntryIndex: number
}

/** Resolved presentation facts for one observed Turn. */
interface TurnRenderInfo {
  readonly label: string
  readonly controlExpanded: boolean | undefined
  readonly folded: boolean
  readonly grouped: boolean
  readonly finalAnswer: TranscriptEntry | undefined
}

/** Options recorded with one transcript entry. */
interface EntryOptions {
  readonly turn?: number | undefined
  readonly step?: number | undefined
  readonly activity?: ProcessActivity | undefined
  readonly detail?: string | undefined
  readonly interleaved?: boolean
  readonly hasToolCall?: boolean
  readonly running?: boolean
  readonly settled?: boolean
}

/** Ordered transcript blocks with durable-event folding and windowing. */
export class TerminalTranscript {
  /** The component the scroll view hosts. */
  readonly component = new Container()
  private readonly deps: TerminalTranscriptDeps
  private readonly context: BlockContext
  private readonly entries: TranscriptEntry[] = []
  private viewItems: ViewItem[] = []
  private windowStart = 0
  private renderWidth = 80
  private readonly pendingAssistants = new Map<string, PendingAssistant>()
  private readonly attemptByStep = new Map<string, string>()
  private readonly pendingTools = new Map<string, PendingTool>()
  private readonly injectedBashMessages = new Set<MessageId>()
  private readonly turnStates = new Map<number, TurnState>()
  private agent: Agent | undefined
  private mode: CardMode = 'collapsed'
  private view: TranscriptViewMode = DEFAULT_TRANSCRIPT_VIEW
  private collapse: CollapseTiming = DEFAULT_COLLAPSE_TIMING
  private foldedReplyChoice: FoldedReplies = DEFAULT_FOLDED_REPLIES
  private activeTurn: number | undefined
  private exchangeOpeningTurn: number | undefined
  private turnStart: number | undefined
  private compacting = false
  private lastTurnAssistantText: string | undefined
  private batchDepth = 0
  private batchRenderPending = false
  private viewDirty = false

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
      if (this.batchDepth === 0) {
        if (this.viewDirty) this.renderView()
        if (this.batchRenderPending) {
          this.batchRenderPending = false
          this.deps.requestRender()
        }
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

  private rebuildView(): void {
    if (this.batchDepth > 0) {
      this.viewDirty = true
      return
    }
    this.renderView()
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
    this.entries.length = 0
    this.viewItems = []
    this.windowStart = 0
    this.pendingAssistants.clear()
    this.attemptByStep.clear()
    this.pendingTools.clear()
    this.turnStates.clear()
    this.activeTurn = undefined
    this.exchangeOpeningTurn = undefined
    this.turnStart = undefined
    this.compacting = false
    this.lastTurnAssistantText = undefined
    this.viewDirty = false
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
    for (const entry of this.entries) entry.block.invalidate()
    this.requestRender()
  }

  /**
   * Update the maximum block window and trim the active view.
   * @param blocks - new maximum rendered block count.
   */
  setWindowBlocks(blocks: number): void {
    this.deps.windowBlocks = blocks
    while (this.entries.length - this.windowStart > blocks) this.windowStart += 1
    this.rebuildView()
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
    for (const entry of this.entries) entry.block.invalidate()
    this.rebuildView()
    this.requestRender()
  }

  /**
   * The active work-details presentation mode.
   * @returns the current mode.
   */
  transcriptView(): TranscriptViewMode {
    return this.view
  }

  /**
   * Set the work-details mode and update reasoning previews and grouping.
   * @param view - the mode to apply.
   */
  setTranscriptView(view: TranscriptViewMode): void {
    this.view = view
    this.updateReasoningPreviews()
    this.rebuildView()
    this.requestRender()
  }

  /**
   * The active collapse timing.
   * @returns the current timing.
   */
  collapseTiming(): CollapseTiming {
    return this.collapse
  }

  /**
   * Set when a completed Turn folds its process.
   * @param timing - the timing to apply.
   */
  setCollapseTiming(timing: CollapseTiming): void {
    this.collapse = timing
    this.rebuildView()
    this.requestRender()
  }

  /**
   * Which Assistant replies stay visible after a Turn folds.
   * @returns the current choice.
   */
  foldedReplies(): FoldedReplies {
    return this.foldedReplyChoice
  }

  /**
   * Set which Assistant replies stay visible after a Turn folds.
   * @param replies - the choice to apply.
   */
  setFoldedReplies(replies: FoldedReplies): void {
    this.foldedReplyChoice = replies
    this.rebuildView()
    this.requestRender()
  }

  /** Fold the latest exchange immediately, as when the next message is submitted. */
  endDeferredFold(): void {
    if (this.exchangeOpeningTurn === undefined) return
    this.exchangeOpeningTurn = undefined
    this.rebuildView()
    this.requestRender()
  }

  private updateReasoningPreviews(): void {
    const lines = reasoningPreviewLines(this.view)
    for (const entry of this.entries) {
      if (entry.block instanceof ReasoningBlock) entry.block.setPreviewLines(lines)
    }
  }

  private policy(): PresentationPolicy {
    return presentationPolicyFor(this.view, this.collapse, this.foldedReplyChoice)
  }

  /**
   * Append a terminal-only notice that is never written to the Session log.
   * @param text - the notice text.
   * @param tone - semantic style of the notice.
   */
  notice(text: string, tone: 'dim' | 'warning' | 'error' | 'success' = 'dim'): void {
    this.appendEntry('notice', new NoticeBlock(text, this.context, tone), { turn: this.activeTurn })
  }

  /**
   * Append a live user-initiated `!` or `!!` Bash command block.
   * @param command - shell command text.
   * @param mode - `'context'` (`!`) or `'local'` (`!!`).
   * @returns sink for streaming output updates and final settlement.
   */
  appendUserBash(command: string, mode: BashMode): UserBashCardSink {
    const block = new UserBashBlock(command, mode, this.context)
    this.appendEntry('bash', block, { turn: this.activeTurn, interleaved: true })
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
        this.appendEntry('command', new CommandBlock(event.data.name, event.data.args, this.context), {
          turn: this.activeTurn,
          interleaved: true,
        })
        break
      case 'command/done': {
        for (let index = this.entries.length - 1; index >= 0; index -= 1) {
          const entry = this.entries[index]
          if (entry?.block instanceof CommandBlock) {
            entry.block.setResult(event.data.kind, event.data.text)
            break
          }
        }
        this.requestRender()
        break
      }
      case 'step/start': {
        const state = this.turnStates.get(event.data.turn)
        if (state !== undefined) state.latestStep = event.data.step
        break
      }
      case 'turn/start':
        this.appendTurnStart(event.data.turn, event.time)
        break
      case 'turn/end':
        this.appendTurnEnd(event.data.turn, event.data.reason, event.time)
        break
      case 'compaction/start':
        this.compacting = true
        break
      case 'compaction/summary': {
        this.compacting = false
        const tokens = event.data.shadowedTokenCount
        this.appendEntry('notice', new NoticeBlock(`${copy.notice.compacted} (${String(tokens)} tokens)`, this.context), {
          turn: this.activeTurn,
        })
        break
      }
      case 'compaction/end':
        this.compacting = false
        if (event.data.error !== undefined) {
          this.appendEntry('notice', new NoticeBlock(`${copy.notice.compactionFailed}: ${event.data.error}`, this.context, 'warning'), {
            turn: this.activeTurn,
          })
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
      const attemptId = String(frame.attemptId)
      const pending: PendingAssistant = {
        attemptId,
        turn: frame.turn,
        step: frame.step,
        stepKey,
        text: '',
        reasoning: '',
      }
      this.pendingAssistants.set(attemptId, pending)
      this.attemptByStep.set(stepKey, attemptId)
      return
    }
    const attemptId = String(frame.attemptId)
    const pending = this.pendingAssistants.get(attemptId)
    if (pending === undefined) return
    if (frame.type === 'chunk') {
      if (frame.chunk.type === 'text-delta') {
        pending.text += frame.chunk.text
        if (pending.text === '') return
        if (pending.reply === undefined) {
          const block = new AssistantBlock(this.context)
          block.setText(pending.text)
          const entry = this.appendEntry('reply', block, {
            turn: pending.turn,
            step: pending.step,
            settled: false,
          })
          pending.reply = { entry, block }
        } else {
          pending.reply.block.setText(pending.text)
          this.requestRender()
        }
      } else if (frame.chunk.type === 'reasoning-delta') {
        pending.reasoning += frame.chunk.text
        if (pending.reasoning === '') return
        if (pending.reasoningBlock === undefined) {
          const block = new ReasoningBlock(this.context)
          block.setPreviewLines(reasoningPreviewLines(this.view))
          block.setText(pending.reasoning)
          const entry = this.appendEntry('process', block, {
            turn: pending.turn,
            step: pending.step,
            settled: false,
          }, pending.reply?.entry)
          pending.reasoningBlock = { entry, block }
        } else {
          pending.reasoningBlock.block.setText(pending.reasoning)
          this.requestRender()
        }
      }
      return
    }
    if (frame.outcome.kind === 'abandoned') this.dropPendingAttempt(attemptId)
  }

  /**
   * The ordered logical block components, for tests and diagnostics.
   * @returns one constructor name per retained entry.
   */
  renderedBlocks(): readonly string[] {
    return this.entries.map(entry => entry.block.constructor.name)
  }

  private appendEntry(
    kind: EntryKind,
    block: TranscriptBlock,
    options: EntryOptions = {},
    before?: TranscriptEntry,
  ): TranscriptEntry {
    const entry: TranscriptEntry = {
      block,
      kind,
      turn: options.turn,
      step: options.step,
      activity: options.activity,
      detail: options.detail,
      interleaved: options.interleaved === true,
      hasToolCall: options.hasToolCall,
      running: options.running === true,
      settled: options.settled === true,
    }
    let index = this.entries.length
    if (before !== undefined) {
      const beforeIndex = this.entries.indexOf(before)
      if (beforeIndex !== -1) index = beforeIndex
    }
    this.entries.splice(index, 0, entry)
    if (index < this.windowStart) this.windowStart += 1
    const state = entry.turn === undefined ? undefined : this.turnStates.get(entry.turn)
    if (state !== undefined) {
      let stateIndex = state.entries.length
      if (before !== undefined) {
        const beforeIndex = state.entries.indexOf(before)
        if (beforeIndex !== -1) stateIndex = beforeIndex
      }
      state.entries.splice(stateIndex, 0, entry)
    }
    while (this.entries.length - this.windowStart > this.deps.windowBlocks) this.windowStart += 1
    this.rebuildView()
    this.requestRender()
    return entry
  }

  private removeEntry(entry: TranscriptEntry): void {
    const index = this.entries.indexOf(entry)
    if (index === -1) return
    this.entries.splice(index, 1)
    if (index < this.windowStart) this.windowStart -= 1
    if (entry.turn !== undefined) {
      const state = this.turnStates.get(entry.turn)
      if (state !== undefined) {
        const stateIndex = state.entries.indexOf(entry)
        if (stateIndex !== -1) state.entries.splice(stateIndex, 1)
      }
    }
    this.rebuildView()
    this.requestRender()
  }

  private removeBlock(block: TranscriptBlock): void {
    const entry = this.entries.find(item => item.block === block)
    if (entry !== undefined) this.removeEntry(entry)
  }

  private appendTurnStart(turn: number, time: number): void {
    if (!this.turnStates.has(turn)) {
      this.turnStates.set(turn, {
        turn,
        startedTime: time,
        endedTime: undefined,
        endReason: undefined,
        closed: false,
        latestStep: undefined,
        hasHumanInput: false,
        entries: [],
      })
    }
    this.activeTurn = turn
    this.turnStart = Date.now()
    this.compacting = false
    this.lastTurnAssistantText = undefined
    this.requestRender()
  }

  private appendTurnEnd(turn: number, reason: TurnEndReason, time: number): void {
    const state = this.turnStates.get(turn)
    if (state !== undefined) {
      state.closed = true
      state.endReason = reason
      state.endedTime = time
    }
    if (this.activeTurn === turn) this.activeTurn = undefined
    this.turnStart = undefined
    this.compacting = false
    if (reason.kind === 'completed') {
      this.rebuildView()
      this.requestRender()
      return
    }
    this.appendTurnEndNotice(reason, turn)
  }

  private appendTurnEndNotice(reason: TurnEndReason, turn: number): void {
    let text: string
    let tone: 'dim' | 'warning' | 'error' = 'warning'
    switch (reason.kind) {
      case 'completed':
        this.requestRender()
        return
      case 'aborted':
        text = `Turn ended: aborted (${reason.reason.kind}).`
        break
      case 'blocked':
        text = 'Turn ended: blocked.'
        break
      case 'error':
        text = `Turn failed: ${reason.error.code}: ${reason.error.message}`
        tone = 'error'
        break
      case 'max-tokens':
        text = 'Turn ended: output token ceiling reached.'
        break
      case 'interrupted':
        text = 'Turn ended: interrupted.'
        break
      case 'forked':
        text = 'Turn ended: fork seed boundary.'
        tone = 'dim'
        break
      default:
        text = `Turn ended: ${(reason as { kind: string }).kind}.`
        break
    }
    this.appendEntry('notice', new NoticeBlock(text, this.context, tone), { turn, settled: true })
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
      if (text !== '') {
        this.appendEntry('notice', new NoticeBlock(text, this.context), { turn: this.activeTurn })
      }
      return
    }
    if (source.kind !== 'user' && source.kind !== 'user-question-reply') return
    const text = textOf(message.content)
    if (text === '') return
    const replayedBash = source.kind === 'user' ? parseBashContextMessage(text) : undefined
    if (replayedBash !== undefined) {
      const block = new UserBashBlock(replayedBash.command, replayedBash.mode, this.context)
      block.settle(replayedBash)
      this.appendEntry('bash', block, { turn: this.activeTurn, interleaved: true })
      return
    }
    const human = source.kind === 'user'
    if (human && this.activeTurn !== undefined) {
      const state = this.turnStates.get(this.activeTurn)
      if (state !== undefined && !state.hasHumanInput) {
        state.hasHumanInput = true
        this.exchangeOpeningTurn = state.turn
      }
    }
    this.appendEntry('input', new UserMessageBlock(text, this.context), {
      turn: this.activeTurn,
      interleaved: human,
    })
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
    if (reasoning !== '') {
      const block = new ReasoningBlock(this.context)
      block.setPreviewLines(reasoningPreviewLines(this.view))
      block.setText(reasoning)
      this.appendEntry('process', block, { turn: data.turn, step: data.step, settled: true })
    }
    if (text !== '') {
      const block = new AssistantBlock(this.context)
      block.setText(text)
      const hasToolCall = data.message.content.some(item => item.type === 'tool-call')
      this.appendEntry('reply', block, {
        turn: data.turn,
        step: data.step,
        hasToolCall,
        settled: true,
      })
    }
    if (data.interrupted === true) {
      this.appendEntry('notice', new NoticeBlock(copy.notice.interrupted, this.context, 'warning'), {
        turn: data.turn,
        step: data.step,
        settled: true,
      })
    }
  }

  /**
   * Append a failed attempt's content as a dim process separator.
   * @param data - the durable attempt payload.
   */
  private appendAttempt(data: {
    turn: number
    step: number
    stream: readonly import('@deepseek-ai/dsh-llm').AssistantStreamRecord[]
  }): void {
    const text = joinAssistantStreamText(data.stream)
    if (text !== '') {
      this.appendEntry('process-separator', new NoticeBlock(text, this.context), {
        turn: data.turn,
        step: data.step,
        settled: true,
      })
    }
  }

  /**
   * Append a pending tool card and pair it with its call id.
   * @param data - the durable call payload.
   */
  private appendToolCall(data: { turn: number; step: number; callId: string; name: string; arguments: string }): void {
    const args = parseToolArguments(data.arguments)
    const definition = this.deps.findTool(data.name)
    const view = presenterCall(definition, args)
      ?? (data.name === 'exit_plan_mode' ? { card: 'generic' as const, title: data.name, rawInput: args } : undefined)
    const block = new ToolCardBlock(data.name, view, this.context)
    const plan = data.name === 'exit_plan_mode'
    const entry = this.appendEntry(plan ? 'notice' : 'process', block, {
      turn: data.turn,
      step: data.step,
      activity: plan ? undefined : toolActivity(data.name),
      detail: block.detailLabel(),
      running: true,
      settled: false,
    })
    this.pendingTools.set(data.callId, { block, args, name: data.name, view, entry })
  }

  /**
   * Settle the card paired with a tool result.
   * @param data - the durable result payload.
   */
  private appendToolResult(data: {
    turn: number
    step: number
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
      this.appendEntry('process', block, {
        turn: data.turn,
        step: data.step,
        activity: toolActivity(name),
        running: false,
        settled: true,
      })
      return
    }
    pending.block.setResult(result, data.message.content, data.message.isError === true, errorText)
    pending.entry.running = false
    pending.entry.settled = true
    this.rebuildView()
    this.requestRender()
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
    this.attemptByStep.delete(pending.stepKey)
    if (pending.reasoningBlock !== undefined) this.removeBlock(pending.reasoningBlock.block)
    if (pending.reply !== undefined) this.removeBlock(pending.reply.block)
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
   * @returns total and archived entry counts.
   */
  stats(): { readonly blocks: number; readonly archived: number } {
    return { blocks: this.entries.length, archived: this.windowStart }
  }

  /**
   * Reattach older entries above the active window.
   * @param all - load the whole archived history instead of one window.
   * @returns the number of lines added above the viewport.
   */
  showOlder(all = false): number {
    if (this.windowStart === 0) return 0
    const oldStart = this.windowStart
    const count = all ? this.windowStart : Math.min(this.deps.windowBlocks, this.windowStart)
    this.windowStart = oldStart - count
    this.renderView()
    const lines = this.viewItems
      .filter(item => item.firstEntryIndex < oldStart)
      .reduce((total, item) => total + item.component.render(this.renderWidth).length, 0)
    this.requestRender()
    return lines
  }

  /** Rebuild the visible container from entries and the active presentation policy. */
  private renderView(): void {
    this.viewDirty = false
    const items: ViewItem[] = []
    const policy = this.policy()
    const infos = new Map<number, TurnRenderInfo>()
    const infoFor = (state: TurnState): TurnRenderInfo => {
      const cached = infos.get(state.turn)
      if (cached !== undefined) return cached
      const computed = this.turnRenderInfo(state, policy)
      infos.set(state.turn, computed)
      return computed
    }
    const visible = this.entries.slice(this.windowStart)
    const controlInserted = new Set<number>()
    interface PanelGroup {
      readonly turn: number
      readonly entries: { readonly entry: TranscriptEntry; readonly index: number }[]
      readonly startIndex: number
    }
    let group: PanelGroup | undefined
    const flushGroup = (closedHint: boolean): void => {
      const current = group
      group = undefined
      if (current === undefined) return
      const state = this.turnStates.get(current.turn)
      if (state === undefined) return
      const closed = closedHint || state.closed
      const label = this.groupTitle(current.entries.map(member => member.entry), closed, policy)
      const open = this.mode === 'expanded'
      items.push({
        component: new ProcessGroupHeaderBlock(label, open, this.context),
        firstEntryIndex: current.startIndex,
      })
      if (open) {
        for (const member of current.entries) {
          if (this.isRenderable(member.entry)) {
            items.push({ component: member.entry.block, firstEntryIndex: member.index })
          }
        }
      }
    }
    for (let offset = 0; offset < visible.length; offset += 1) {
      const globalIndex = this.windowStart + offset
      const entry = visible[offset]
      /* v8 ignore next -- offset is bounded by the visible slice length */
      if (entry === undefined) continue
      const state = entry.turn === undefined ? undefined : this.turnStates.get(entry.turn)
      if (state === undefined) {
        if (group !== undefined) flushGroup(true)
        if (this.isRenderable(entry)) items.push({ component: entry.block, firstEntryIndex: globalIndex })
        continue
      }
      if (group !== undefined && group.turn !== state.turn) flushGroup(true)
      const info = infoFor(state)
      if (state.closed && entry.kind !== 'input' && !controlInserted.has(state.turn)) {
        controlInserted.add(state.turn)
        items.push({
          component: new TurnControlBlock(info.label, info.controlExpanded, this.context),
          firstEntryIndex: globalIndex,
        })
      }
      if (entry.kind === 'process' || entry.kind === 'process-separator') {
        if (info.folded) {
          if (group !== undefined) flushGroup(true)
          continue
        }
        if (entry.kind === 'process-separator') {
          if (group !== undefined) flushGroup(true)
          if (this.isRenderable(entry)) items.push({ component: entry.block, firstEntryIndex: globalIndex })
          continue
        }
        if (info.grouped) {
          if (group === undefined) {
            group = { turn: state.turn, entries: [], startIndex: globalIndex }
          }
          group.entries.push({ entry, index: globalIndex })
        } else {
          if (group !== undefined) flushGroup(true)
          if (this.isRenderable(entry)) items.push({ component: entry.block, firstEntryIndex: globalIndex })
        }
        continue
      }
      if (group !== undefined) flushGroup(true)
      if (entry.kind === 'reply' && info.folded && policy.foldedReplies === 'final' && entry !== info.finalAnswer) {
        continue
      }
      if (this.isRenderable(entry)) items.push({ component: entry.block, firstEntryIndex: globalIndex })
    }
    if (group !== undefined) flushGroup(false)
    this.viewItems = items
    this.component.clear()
    for (const item of items) this.component.addChild(item.component)
  }

  private turnRenderInfo(state: TurnState, policy: PresentationPolicy): TurnRenderInfo {
    const entries = state.entries
    const processEntries = entries.filter(entry => entry.kind === 'process' || entry.kind === 'process-separator')
    const firstProcess = entries.findIndex(entry => entry.kind === 'process' || entry.kind === 'process-separator')
    const interleaved = firstProcess >= 0 && entries.some((entry, index) => index > firstProcess && entry.interleaved)
    const replies = entries.filter(entry => entry.kind === 'reply' && this.isRenderable(entry))
    let latestStep = state.latestStep
    if (latestStep === undefined) {
      for (const entry of entries) {
        if (entry.step !== undefined && (latestStep === undefined || entry.step > latestStep)) latestStep = entry.step
      }
    }
    let finalAnswer: TranscriptEntry | undefined
    if (latestStep !== undefined) {
      for (let index = entries.length - 1; index >= 0; index -= 1) {
        const entry = entries[index]
        if (entry?.kind === 'reply' && entry.step === latestStep && entry.hasToolCall !== true && this.isRenderable(entry)) {
          finalAnswer = entry
          break
        }
      }
    }
    const foldsIntermediateReplies = policy.foldedReplies === 'final' && replies.some(entry => entry !== finalAnswer)
    const hasFoldableContent = processEntries.length > 0 || foldsIntermediateReplies
    const eligible = state.closed && state.endReason?.kind === 'completed' && !interleaved && hasFoldableContent
    const canCollapse = eligible && policy.foldCompletedTurns
    const deferred = policy.collapseTiming === 'next-input'
      && this.exchangeOpeningTurn !== undefined
      && state.turn >= this.exchangeOpeningTurn
    const folded = canCollapse && !deferred && this.mode !== 'expanded'
    const grouped = policy.stepGrouping === 'collapsed'
      || (policy.stepGrouping === 'history' && state.closed && !deferred)
    return {
      label: this.turnLabel(state),
      controlExpanded: canCollapse ? !folded : undefined,
      folded,
      grouped,
      finalAnswer,
    }
  }

  private turnLabel(state: TurnState): string {
    const kind = state.endReason?.kind
    if (kind === 'aborted' || kind === 'interrupted') return copy.transcript.stopped
    if (kind === 'error') return copy.transcript.failed
    if (state.startedTime !== undefined && state.endedTime !== undefined) {
      const elapsed = Math.max(1000, state.endedTime - state.startedTime)
      const total = Math.floor(elapsed / 1000)
      const hours = Math.floor(total / 3600)
      const minutes = Math.floor(total / 60) % 60
      const seconds = total % 60
      return `${copy.transcript.took}${copy.transcript.duration(hours, minutes, seconds)}`
    }
    return copy.transcript.worked
  }

  private groupTitle(entries: readonly TranscriptEntry[], closed: boolean, policy: PresentationPolicy): string {
    const counts = new Map<ProcessActivity, number>()
    let runningEntry: TranscriptEntry | undefined
    for (const entry of entries) {
      if (entry.activity !== undefined) {
        counts.set(entry.activity, (counts.get(entry.activity) ?? 0) + 1)
      }
      if (entry.running && entry.activity !== undefined) runningEntry = entry
    }
    const ranked = [...counts].map(([kind, count]) => ({ kind, count })).sort((left, right) => right.count - left.count)
    if (closed) return processTitle(ranked)
    let label: string
    let detail = ''
    if (runningEntry !== undefined && runningEntry.activity !== undefined) {
      label = copy.transcript.running[runningEntry.activity]
      if (policy.liveProcessDetail && runningEntry.detail !== undefined && runningEntry.detail.trim() !== '') {
        detail = runningEntry.detail.trim()
      }
    } else {
      label = thinkingTitle(ranked)
      if (policy.liveProcessDetail) {
        for (let index = entries.length - 1; index >= 0; index -= 1) {
          const block = entries[index]?.block
          if (block instanceof ReasoningBlock) {
            const line = block.firstLine()
            if (line !== undefined) {
              detail = line
              break
            }
          }
        }
      }
    }
    return detail === '' ? label : `${label}${copy.transcript.separator}${detail}`
  }

  private isRenderable(entry: TranscriptEntry): boolean {
    if (entry.block instanceof AssistantBlock) return !entry.block.isEmpty()
    if (entry.block instanceof ReasoningBlock) return !entry.block.isEmpty()
    return true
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
