/**
 * Transcript block components: user and assistant messages, notices, command
 * results, and tool cards. Every block renders plain terminal lines; the
 * transcript container owns ordering and windowing.
 *
 * @module @deepseek-ai/dsh-tui/components/blocks
 */

import { Markdown, truncateToWidth, visibleWidth, wrapTextWithAnsi, type Component, type MarkdownTheme } from '@earendil-works/pi-tui'
import { diffLines } from 'diff'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { FileDiff, ToolCallView, ToolResultView } from '@deepseek-ai/dsh-tools'
import type { BashMode, SettledUserBash } from '../bash-context.ts'
import { copy } from '../copy.ts'
import type { CardMode } from '../cards.ts'
import { displayText } from '../display-text.ts'
import type { Palette } from '../palette.ts'

/** How tool-card bodies are shown for the whole transcript. */
export type { CardMode } from '../cards.ts'

/** Values every transcript block needs at render time. */
export interface BlockContext {
  /** Terminal style table. */
  readonly palette: Palette
  /** Markdown theme derived from {@link palette}. */
  readonly markdown: MarkdownTheme
  /** Collapsed body line budget for tool cards. */
  previewLines: number
  /** Current global card mode, read on every render. */
  readonly cardMode: () => CardMode
}

/** A hard body bound that keeps one pathological result from exhausting the renderer. */
const MAX_BODY_LINES = 4000

/**
 * Wrap escaped text to the available width.
 * @param text - untrusted text.
 * @param width - available terminal columns.
 * @returns wrapped lines without trailing padding.
 */
function wrapPlain(text: string, width: number): string[] {
  return wrapTextWithAnsi(displayText(text), Math.max(1, width))
}

/** Whether every character is single-column printable ASCII (`0x20..0x7e`). */
function isPrintableAscii(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    if (code < 0x20 || code > 0x7e) return false
  }
  return true
}

/** Bounded line accumulator retaining visible preview rows while counting total rows up to `maxCount`. */
interface BodyCollector {
  readonly visible: string[]
  readonly visibleLimit: number
  readonly maxCount: number
  count: number
}

/** Append one rendered line to `collector` while respecting `visibleLimit` and `maxCount`. */
function pushBodyLine(collector: BodyCollector, line: string): void {
  if (collector.count >= collector.maxCount) return
  if (collector.visible.length < collector.visibleLimit) collector.visible.push(line)
  collector.count += 1
}

/**
 * Wrap untrusted plain text into `collector`, skipping string allocation on
 * hidden lines once `visibleLimit` is satisfied.
 */
function collectWrappedPlain(text: string, width: number, collector: BodyCollector): void {
  const clamped = Math.max(1, width)
  let start = 0
  while (collector.count < collector.maxCount) {
    const newline = text.indexOf('\n', start)
    const rawLine = newline === -1 ? text.slice(start) : text.slice(start, newline)
    const escaped = displayText(rawLine)
    if (collector.visible.length < collector.visibleLimit) {
      const wrapped = escaped === '' ? [''] : wrapTextWithAnsi(escaped, clamped)
      for (const line of wrapped) pushBodyLine(collector, line)
    } else if (escaped.length <= clamped && isPrintableAscii(escaped)) {
      collector.count += 1
    } else {
      const wrappedCount = wrapTextWithAnsi(escaped, clamped).length
      collector.count = Math.min(collector.maxCount, collector.count + wrappedCount)
    }
    if (newline === -1) break
    start = newline + 1
  }
}

/**
 * Collect non-wrapping `\n`-delimited lines into `collector`, counting hidden
 * lines past `visibleLimit` without slicing or truncating them.
 */
function collectTruncatedLines(
  text: string,
  collector: BodyCollector,
  renderLine: (rawLine: string) => string,
): void {
  let start = 0
  while (collector.count < collector.maxCount) {
    const newline = text.indexOf('\n', start)
    if (collector.visible.length < collector.visibleLimit) {
      const rawLine = newline === -1 ? text.slice(start) : text.slice(start, newline)
      pushBodyLine(collector, renderLine(rawLine))
    } else {
      collector.count += 1
    }
    if (newline === -1) break
    start = newline + 1
  }
}

/**
 * Render harness content blocks into `collector` as plain terminal lines.
 * @param content - model or tool content blocks.
 * @param width - available terminal columns.
 * @param collector - bounded visible-line and count accumulator.
 */
function collectContentLines(content: readonly ContentBlock[], width: number, collector: BodyCollector): void {
  for (const block of content) {
    switch (block.type) {
      case 'text':
        collectWrappedPlain(block.text, width, collector)
        break
      case 'image':
        pushBodyLine(collector, `[image ${block.attachment.mediaType}]`)
        break
      case 'file':
        pushBodyLine(collector, `[file ${block.attachment.name}]`)
        break
      default:
        // Merge-extensible content kinds unknown to this terminal are omitted
        // rather than printed as opaque data.
        break
    }
  }
}

/** One user-authored prompt line block. */
export class UserMessageBlock implements Component {
  private readonly text: string
  private readonly context: BlockContext
  private linesCache: { width: number; lines: string[] } | undefined

  /**
   * @param text - the user message text.
   * @param context - render values.
   */
  constructor(text: string, context: BlockContext) {
    this.text = text
    this.context = context
  }

  /**
   * Render the message with a prompt marker.
   * @param width - available terminal columns.
   * @returns the styled lines.
   */
  render(width: number): string[] {
    const cached = this.linesCache
    if (cached !== undefined && cached.width === width) return cached.lines
    const marker = `${this.context.palette.prompt(copy.notice.user)} `
    const indent = ' '.repeat(visibleWidth(marker))
    const body = wrapPlain(this.text, Math.max(1, width - visibleWidth(marker)))
    /* v8 ignore next -- wrapTextWithAnsi always returns at least one line for a string body */
    const lines = body.length === 0 ? [marker] : body.map((line, index) => (index === 0 ? marker : indent) + line)
    this.linesCache = { width, lines }
    return lines
  }

  /** Drop cached lines when layout or style state changes. */
  invalidate(): void {
    this.linesCache = undefined
  }
}

/** One streamed or settled assistant reasoning block. */
export class ReasoningBlock implements Component {
  private text = ''
  private previewLines = 1
  private linesCache: { width: number; lines: string[] } | undefined
  private readonly context: BlockContext

  /**
   * @param context - render values.
   */
  constructor(context: BlockContext) {
    this.context = context
  }

  /**
   * Replace the reasoning text.
   * @param text - complete current reasoning.
   */
  setText(text: string): void {
    this.text = text
    this.linesCache = undefined
  }

  /**
   * Set how many reasoning lines this block previews.
   * @param lines - line budget; zero hides the block and `Infinity` shows the complete text.
   */
  setPreviewLines(lines: number): void {
    this.previewLines = lines
    this.linesCache = undefined
  }

  /**
   * Whether this block currently holds any reasoning text.
   * @returns whether text exists.
   */
  isEmpty(): boolean {
    return this.text === ''
  }

  /**
   * First non-empty reasoning line for a live group title.
   * @returns normalized first line, or undefined when blank.
   */
  firstLine(): string | undefined {
    for (const raw of this.text.split('\n')) {
      const line = raw.replace(/\s+/g, ' ').trim()
      if (line !== '') return line
    }
    return undefined
  }

  /**
   * Render the dim reasoning preview.
   * @param width - available terminal columns.
   * @returns the styled lines; empty when hidden or blank.
   */
  render(width: number): string[] {
    const cached = this.linesCache
    if (cached !== undefined && cached.width === width) return cached.lines
    if (this.previewLines <= 0 || this.text === '') {
      this.linesCache = { width, lines: [] }
      return []
    }
    const palette = this.context.palette
    const reasoningWidth = Math.max(1, width - 2)
    const collector: BodyCollector = {
      visible: [],
      visibleLimit: this.previewLines,
      maxCount: Number.MAX_SAFE_INTEGER,
      count: 0,
    }
    collectWrappedPlain(this.text, reasoningWidth, collector)
    const lines: string[] = []
    for (const line of collector.visible) lines.push(`  ${palette.dim(palette.italic(line))}`)
    if (collector.visible.length < collector.count) {
      lines.push(palette.dim(`  ${copy.notice.hiddenLines(collector.count - collector.visible.length)}`))
    }
    this.linesCache = { width, lines }
    return lines
  }

  /** Drop cached renderer state after a theme change. */
  invalidate(): void {
    this.linesCache = undefined
  }
}

/** One streamed or settled assistant response block. */
export class AssistantBlock implements Component {
  private text = ''
  private markdownDirty = false
  private linesCache: { width: number; lines: string[] } | undefined
  private readonly markdown: Markdown

  /**
   * @param context - render values.
   */
  constructor(context: BlockContext) {
    this.markdown = new Markdown('', 1, 0, context.markdown)
  }

  /**
   * Replace the visible text.
   * @param text - complete current text.
   */
  setText(text: string): void {
    this.text = text
    this.markdownDirty = true
    this.linesCache = undefined
  }

  /**
   * Whether this block currently holds any visible or hidden content.
   * @returns whether any content exists.
   */
  isEmpty(): boolean {
    return this.text === ''
  }

  /**
   * Render response content.
   * @param width - available terminal columns.
   * @returns the styled lines.
   */
  render(width: number): string[] {
    const cached = this.linesCache
    if (cached !== undefined && cached.width === width) return cached.lines
    if (this.markdownDirty) {
      this.markdown.setText(displayText(this.text))
      this.markdownDirty = false
    }
    const lines = [...this.markdown.render(width)]
    this.linesCache = { width, lines }
    return lines
  }

  /** Drop cached renderer state after a theme change. */
  invalidate(): void {
    this.markdown.invalidate()
    this.linesCache = undefined
  }
}

/** One dim or colored notice line. */
export class NoticeBlock implements Component {
  private readonly text: string
  private readonly context: BlockContext
  private readonly tone: 'dim' | 'warning' | 'error' | 'success'
  private linesCache: { width: number; lines: string[] } | undefined

  /**
   * @param text - the notice text, already plain.
   * @param context - render values.
   * @param tone - semantic style of the notice.
   */
  constructor(text: string, context: BlockContext, tone: 'dim' | 'warning' | 'error' | 'success' = 'dim') {
    this.text = text
    this.context = context
    this.tone = tone
  }

  /**
   * Render the notice.
   * @param width - available terminal columns.
   * @returns the styled lines.
   */
  render(width: number): string[] {
    const cached = this.linesCache
    if (cached !== undefined && cached.width === width) return cached.lines
    const lines = wrapPlain(this.text, width).map(line => this.context.palette[this.tone](line))
    this.linesCache = { width, lines }
    return lines
  }

  /** Drop cached lines when layout or style state changes. */
  invalidate(): void {
    this.linesCache = undefined
  }
}

/** One command invocation and its recorded outcome. */
export class CommandBlock implements Component {
  private readonly header: readonly string[]
  private result: { kind: 'success' | 'error'; text: string | undefined } | undefined
  private readonly context: BlockContext
  private linesCache: { width: number; lines: string[] } | undefined

  /**
   * @param name - the command name without its slash.
   * @param args - the command's raw input, when recorded.
   * @param context - render values.
   */
  constructor(name: string, args: string | undefined, context: BlockContext) {
    this.context = context
    const line = `${copy.notice.command} /${name}${args === undefined || args === '' ? '' : ` ${args}`}`
    this.header = [context.palette.accent(displayText(line))]
  }

  /**
   * Record the paired outcome.
   * @param kind - success or error.
   * @param text - optional rendered outcome text.
   */
  setResult(kind: 'success' | 'error', text: string | undefined): void {
    this.result = { kind, text }
    this.linesCache = undefined
  }

  /**
   * Render the invocation and any outcome text.
   * @param width - available terminal columns.
   * @returns the styled lines.
   */
  render(width: number): string[] {
    const cached = this.linesCache
    if (cached !== undefined && cached.width === width) return cached.lines
    const lines = this.header.map(line => truncateToWidth(line, width))
    if (this.result?.text !== undefined && this.result.text.trim() !== '') {
      const tone = this.result.kind === 'error' ? 'error' : 'dim'
      for (const line of wrapPlain(this.result.text, Math.max(1, width - 2))) {
        lines.push(`  ${this.context.palette[tone](line)}`)
      }
    }
    this.linesCache = { width, lines }
    return lines
  }

  /** Drop cached lines when layout or style state changes. */
  invalidate(): void {
    this.linesCache = undefined
  }
}

/** One completed-Turn duration or status control line. */
export class TurnControlBlock implements Component {
  private readonly label: string
  private readonly expanded: boolean | undefined
  private readonly context: BlockContext
  private linesCache: { width: number; lines: string[] } | undefined

  /**
   * @param label - localized duration or status label.
   * @param expanded - current disclosure state, or undefined when the Turn cannot fold.
   * @param context - render values.
   */
  constructor(label: string, expanded: boolean | undefined, context: BlockContext) {
    this.label = label
    this.expanded = expanded
    this.context = context
  }

  /**
   * Render the Turn control line.
   * @param width - available terminal columns.
   * @returns the styled line.
   */
  render(width: number): string[] {
    const cached = this.linesCache
    if (cached !== undefined && cached.width === width) return cached.lines
    let marker = '▸ '
    if (this.expanded === undefined) marker = '  '
    else if (this.expanded) marker = '▾ '
    const lines = [this.context.palette.dim(truncateToWidth(`${marker}${displayText(this.label)}`, width))]
    this.linesCache = { width, lines }
    return lines
  }

  /** Drop cached lines when layout or style state changes. */
  invalidate(): void {
    this.linesCache = undefined
  }
}

/** One process-group summary header line. */
export class ProcessGroupHeaderBlock extends TurnControlBlock {}

/** One user-initiated `!` or `!!` shell command and its live or settled output. */
export class UserBashBlock implements Component {
  private readonly command: string
  private readonly mode: BashMode
  private readonly context: BlockContext
  private liveOutput = ''
  private settled: SettledUserBash | undefined
  private linesCache: { width: number; cardMode: CardMode; lines: string[] } | undefined

  /**
   * @param command - executed shell command text.
   * @param mode - `'context'` (`!`) or `'local'` (`!!`).
   * @param context - render values.
   */
  constructor(command: string, mode: BashMode, context: BlockContext) {
    this.command = command
    this.mode = mode
    this.context = context
  }

  /**
   * Update incremental live output while the command runs.
   * @param output - accumulated combined stdout/stderr text.
   */
  setOutput(output: string): void {
    this.liveOutput = output
    this.linesCache = undefined
  }

  /**
   * Finalize the block with settled command facts.
   * @param settled - exit status, output, cancellation, and spill facts.
   */
  settle(settled: SettledUserBash): void {
    this.settled = settled
    this.liveOutput = settled.output
    this.linesCache = undefined
  }

  /** Drop cached lines when terminal width or card visibility mode changes. */
  invalidate(): void {
    this.linesCache = undefined
  }

  /**
   * Render the command header, bounded output body, and status lines.
   * @param width - available terminal columns.
   * @returns styled lines.
   */
  render(width: number): string[] {
    const cardMode = this.context.cardMode()
    const cached = this.linesCache
    if (cached !== undefined && cached.width === width && cached.cardMode === cardMode) return cached.lines
    const lines = this.buildLines(width, cardMode)
    this.linesCache = { width, cardMode, lines }
    return lines
  }

  private buildLines(width: number, cardMode: CardMode): string[] {
    const palette = this.context.palette
    const settled = this.settled
    const glyph = settled === undefined ? '○' : '●'
    let tone: 'warning' | 'success' | 'error' = 'warning'
    if (settled !== undefined && !settled.cancelled) {
      const ok = settled.exitCode === 0 && settled.signal === null
      tone = ok ? 'success' : 'error'
    }
    const newlineIndex = this.command.indexOf('\n')
    const firstCommandLine = newlineIndex < 0 ? this.command : this.command.slice(0, newlineIndex)
    const suffix = newlineIndex < 0 ? '' : ' …'
    const badge = this.mode === 'local' ? ` · ${copy.bash.localBadge}` : ''
    const header = `${glyph} ${copy.card.command} ${displayText(firstCommandLine)}${suffix}${badge}`
    const lines = [palette[tone](truncateToWidth(header, width))]

    const inner = Math.max(1, width - 2)
    const statusLines: string[] = []
    if (settled !== undefined) {
      if (settled.cancelled) {
        statusLines.push(`  ${palette.warning(truncateToWidth(copy.bash.cancelled, inner))}`)
      } else if (settled.exitCode !== null && settled.exitCode !== 0) {
        statusLines.push(`  ${palette.warning(truncateToWidth(`[exit ${String(settled.exitCode)}]`, inner))}`)
      } else if (settled.signal !== null) {
        statusLines.push(`  ${palette.warning(truncateToWidth(`[${settled.signal}]`, inner))}`)
      }
      if (settled.spillPath !== undefined) {
        statusLines.push(`  ${palette.dim(truncateToWidth(copy.bash.fullOutput(displayText(settled.spillPath)), inner))}`)
      }
    }

    if (cardMode === 'hidden') {
      lines.push(...statusLines)
      return lines
    }

    const rawSource = settled === undefined ? this.liveOutput : settled.output
    const rawText = rawSource.endsWith('\n') ? rawSource.slice(0, -1) : rawSource
    if (rawText !== '') {
      const outputLines: string[] = []
      for (const rawLine of displayText(rawText).split('\n')) {
        if (outputLines.length >= MAX_BODY_LINES) break
        outputLines.push(truncateToWidth(rawLine, inner))
      }
      if (cardMode === 'expanded' || outputLines.length <= this.context.previewLines) {
        for (const line of outputLines) lines.push(`  ${palette.dim(line)}`)
      } else if (settled === undefined) {
        const hidden = outputLines.length - this.context.previewLines
        lines.push(`  ${palette.dim(copy.notice.hiddenCardLines(hidden))}`)
        for (const line of outputLines.slice(-this.context.previewLines)) {
          lines.push(`  ${palette.dim(line)}`)
        }
      } else {
        for (const line of outputLines.slice(0, this.context.previewLines)) {
          lines.push(`  ${palette.dim(line)}`)
        }
        const hidden = outputLines.length - this.context.previewLines
        lines.push(`  ${palette.dim(copy.notice.hiddenCardLines(hidden))}`)
      }
    }

    lines.push(...statusLines)
    return lines
  }
}

/** One tool card with a status header and a recessed body. */
export class ToolCardBlock implements Component {
  private readonly name: string
  private readonly context: BlockContext
  private call: ToolCallView | undefined
  private result: ToolResultView | undefined
  private rawResult: readonly ContentBlock[] = []
  private failed = false
  private settled = false
  private errorText: string | undefined
  private linesCache: { width: number; mode: CardMode; lines: string[] } | undefined

  /**
   * @param name - the registered tool name.
   * @param call - the call-time presentation, when the tool declares one.
   * @param context - render values.
   */
  constructor(name: string, call: ToolCallView | undefined, context: BlockContext) {
    this.name = name
    this.call = call
    this.context = context
  }

  /**
   * Record the settled result and its raw fallback content.
   * @param result - the result-time presentation, when the tool declares one.
   * @param raw - the model-facing result content.
   * @param failed - whether the result is an error.
   * @param error - optional failure identity text.
   */
  setResult(result: ToolResultView | undefined, raw: readonly ContentBlock[], failed: boolean, error: string | undefined): void {
    this.result = result
    this.rawResult = raw
    this.failed = failed
    this.errorText = error
    this.settled = true
    this.linesCache = undefined
  }

  /** Drop the cached render after a global mode change. */
  invalidate(): void {
    this.linesCache = undefined
  }

  /**
   * One-line presentation detail for a process group header while the call runs.
   * @returns the view description, title, or undefined.
   */
  detailLabel(): string | undefined {
    if (this.call?.card === 'terminal') {
      const description = this.call.description?.trim()
      if (description !== undefined && description !== '') return description
    }
    const title = this.call?.title.trim()
    return title === undefined || title === '' ? undefined : title
  }

  /**
   * Whether the call already settled its result.
   * @returns whether a result was recorded.
   */
  isSettled(): boolean {
    return this.settled
  }

  /**
   * Render the card.
   * @param width - available terminal columns.
   * @returns the styled lines; empty when cards are hidden.
   */
  render(width: number): string[] {
    const mode = this.context.cardMode()
    const cached = this.linesCache
    if (cached !== undefined && cached.width === width && cached.mode === mode) return cached.lines
    const lines = this.buildLines(width, mode)
    this.linesCache = { width, mode, lines }
    return lines
  }

  private buildLines(width: number, mode: CardMode): string[] {
    if (this.name === 'exit_plan_mode') {
      return this.buildPlanCardLines(width)
    }
    if (mode === 'hidden') return []
    const palette = this.context.palette
    const glyph = this.settled ? '●' : '○'
    let tone: 'error' | 'success' | 'warning' = 'warning'
    if (this.failed) tone = 'error'
    else if (this.settled) tone = 'success'
    const title = this.title()
    const header = `${glyph} ${copy.card.tool} / ${displayText(this.name)}${title === undefined ? '' : ` · ${displayText(title)}`}`
    const lines = [palette[tone](truncateToWidth(header, width))]
    const collector = this.body(width, mode === 'expanded' ? MAX_BODY_LINES : this.context.previewLines)
    if (collector.count === 0) return lines
    for (const line of collector.visible) lines.push(`  ${palette.dim(line)}`)
    if (collector.visible.length < collector.count) {
      lines.push(`  ${palette.dim(copy.notice.hiddenCardLines(collector.count - collector.visible.length))}`)
    }
    return lines
  }

  /**
   * Render an `exit_plan_mode` deliverable in full Markdown regardless of the
   * tool-card collapse/hide setting so submitted plans remain readable in the
   * transcript alongside or after plan review.
   */
  private buildPlanCardLines(width: number): string[] {
    const palette = this.context.palette
    const glyph = this.settled ? '●' : '○'
    let tone: 'error' | 'success' | 'warning' = 'warning'
    if (this.failed) tone = 'error'
    else if (this.settled) tone = 'success'
    const planText = this.extractPlanMarkdown()
    const rawTitle = this.call?.title
    const callTitle = rawTitle !== undefined && rawTitle !== '' && rawTitle !== 'exit_plan_mode'
      ? rawTitle
      : undefined
    const heading = callTitle ?? firstPlanHeading(planText) ?? this.result?.title
    const header = `${glyph} ${copy.plan.cardHeader}${heading === undefined ? '' : ` · ${displayText(heading)}`}`
    const lines = [palette[tone](truncateToWidth(header, width))]
    const inner = Math.max(1, width - 2)
    if (planText !== '') {
      const rendered = new Markdown(displayText(planText), 0, 0, this.context.markdown).render(inner)
      for (const line of rendered.slice(0, MAX_BODY_LINES)) {
        lines.push(`  ${line}`)
      }
    }
    if (this.settled) {
      const outcomeCollector: BodyCollector = {
        visible: [],
        visibleLimit: MAX_BODY_LINES,
        maxCount: MAX_BODY_LINES,
        count: 0,
      }
      if (this.result?.card === 'generic') {
        collectContentLines(this.result.content ?? this.rawResult, inner, outcomeCollector)
      } else {
        collectContentLines(this.rawResult, inner, outcomeCollector)
      }
      if (this.errorText !== undefined) collectWrappedPlain(displayText(this.errorText), inner, outcomeCollector)
      if (outcomeCollector.visible.length > 0) {
        if (planText !== '') lines.push('')
        for (const line of outcomeCollector.visible) lines.push(`  ${palette.dim(line)}`)
      }
    }
    return lines
  }

  /** Extract the submitted plan Markdown from either a presented call view or raw fallback arguments. */
  private extractPlanMarkdown(): string {
    if (this.call?.card !== 'generic') return ''
    if (this.call.content !== undefined) {
      const parts: string[] = []
      for (const block of this.call.content) {
        if (block.type === 'text' && block.text !== '') parts.push(block.text)
      }
      if (parts.length > 0) return parts.join('\n')
    }
    const raw = this.call.rawInput
    if (typeof raw === 'object' && raw !== null && 'plan' in raw) {
      const plan = (raw as { readonly plan?: unknown }).plan
      if (typeof plan === 'string') return plan
    }
    return ''
  }

  private title(): string | undefined {
    if (this.result !== undefined && this.result.title !== undefined) return this.result.title
    return this.call?.title
  }

  private body(width: number, visibleLimit: number): BodyCollector {
    const palette = this.context.palette
    const inner = Math.max(1, width - 2)
    const collector: BodyCollector = {
      visible: [],
      visibleLimit,
      maxCount: MAX_BODY_LINES,
      count: 0,
    }
    const push = (text: string): void => {
      collectWrappedPlain(text, inner, collector)
    }

    if (this.call?.card === 'terminal') {
      push(`${copy.card.command} ${displayText(this.call.title)}`)
      if (this.call.description !== undefined) push(displayText(this.call.description))
      if (this.call.cwd !== undefined) push(displayText(this.call.cwd))
    } else if (this.call?.card === 'diff') {
      this.collectDiffLines(this.call.diffs, inner, collector)
    } else if (this.call?.card === 'generic') {
      if (this.call.rawInput !== undefined) push(formatValue(this.call.rawInput))
      if (this.call.content !== undefined) collectContentLines(this.call.content, inner, collector)
    }

    if (this.result === undefined) {
      if (this.errorText !== undefined) push(displayText(this.errorText))
      return collector
    }

    switch (this.result.card) {
      case 'terminal':
        if (this.result.output !== undefined && this.result.output !== '') {
          collectTruncatedLines(this.result.output, collector, line => truncateToWidth(displayText(line), inner))
        }
        if (this.result.exitCode !== undefined && this.result.exitCode !== 0) {
          pushBodyLine(collector, palette.warning(`[exit ${this.result.exitCode}]`))
        } else if (this.result.signal !== undefined) {
          pushBodyLine(collector, palette.warning(`[${this.result.signal}]`))
        }
        break
      case 'diff':
        this.collectDiffLines(this.result.diffs, inner, collector)
        break
      case 'generic':
        collectContentLines(this.result.content ?? this.rawResult, inner, collector)
        break
      case 'search':
      case 'read':
      case 'web':
      default:
        // This terminal renders no specialized card for these views and falls
        // back to the model-facing result content.
        collectContentLines(this.rawResult, inner, collector)
        break
    }
    if (this.errorText !== undefined) push(displayText(this.errorText))
    return collector
  }

  private collectDiffLines(diffs: readonly FileDiff[], width: number, collector: BodyCollector): void {
    const palette = this.context.palette
    for (const diff of diffs) {
      pushBodyLine(collector, palette.bold(truncateToWidth(displayText(diff.path), width)))
      const changes = diff.oldText === null
        ? [{ added: true, removed: false, value: diff.newText }]
        : diffLines(diff.oldText, diff.newText)
      for (const change of changes) {
        if (collector.count >= collector.maxCount) break
        let prefix = ' '
        let tone: (text: string) => string = text => palette.dim(text)
        if (change.added) {
          prefix = '+'
          tone = text => palette.diffAdd(text)
        } else if (change.removed) {
          prefix = '-'
          tone = text => palette.diffRemove(text)
        }
        const body = change.value.endsWith('\n') ? change.value.slice(0, -1) : change.value
        collectTruncatedLines(body, collector, line => tone(truncateToWidth(`${prefix}${displayText(line)}`, width)))
      }
    }
  }
}

/** Return the first Markdown heading of `plan` when present. */
function firstPlanHeading(plan: string): string | undefined {
  for (const line of plan.split('\n')) {
    const match = /^#{1,6}\s+(.+?)\s*$/u.exec(line)
    if (match?.[1] !== undefined) return match[1]
  }
  return undefined
}

/**
 * Serialize one value as pretty JSON.
 * @param value - the value to serialize.
 * @returns the JSON text, or undefined when JSON cannot encode the value.
 */
function jsonText(value: unknown): string | undefined {
  return JSON.stringify(value, undefined, 2)
}

/**
 * Render one structured raw-input value for a card body.
 * @param value - the value a presenter nominated for display.
 * @returns pretty JSON for objects, or the plain string.
 */
function formatValue(value: unknown): string {
  if (typeof value === 'string') return value
  try {
    const serialized = jsonText(value)
    return serialized ?? String(value)
  } catch {
    // Presenters may nominate a value with a throwing `toJSON`; the card keeps
    // rendering with a printable fallback instead of failing the transcript.
    return '[unprintable value]'
  }
}
