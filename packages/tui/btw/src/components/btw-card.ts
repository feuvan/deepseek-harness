/**
 * Ephemeral `/btw` side-question card rendered above the prompt composer.
 *
 * Displays the active or selected `/btw` question, live read-only tool activity
 * (collapsing into a one-line summary once settled), streamed Markdown answer
 * prose, `[i/total]` history navigation, `Tab` expand/collapse, and vertical
 * scrolling for long expanded responses while leaving the composer editable.
 *
 * @module @deepseek-ai/dsh-tui/components/btw-card
 */

import {
  Markdown,
  matchesKey,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
  type Component,
  type MarkdownTheme,
} from '@earendil-works/pi-tui'
import type { BtwController, BtwEntry, BtwToolEntry } from '../btw.ts'
import { copy } from '@deepseek-ai/dsh-tui/copy'
import { displayInline, displayText } from '@deepseek-ai/dsh-tui/display-text'
import { type Palette } from '@deepseek-ai/dsh-tui'

/** Maximum body rows shown while the `/btw` card is collapsed. */
export const BTW_COLLAPSED_LINES = 6

/** Maximum body rows shown at once while the `/btw` card is expanded. */
export const BTW_EXPANDED_LINES = 16

/** Maximum live tool rows shown at once while a `/btw` turn is running. */
const LIVE_TOOL_WINDOW = 4

/** Minimum terminal width required to draw box borders around the card. */
const MIN_FRAMED_WIDTH = 8

/** Dependencies for {@link BtwCard}. */
export interface BtwCardOptions {
  /** Session-local `/btw` controller owning entries and visibility. */
  readonly controller: BtwController
  /** Terminal style table. */
  readonly palette: Palette
  /** Markdown theme derived from {@link palette}. */
  readonly markdown: MarkdownTheme
  /** Request a renderer frame after local expand/scroll changes. */
  readonly requestRender: () => void
}

/**
 * Framed ephemeral card mounted above the composer for `/btw` side questions.
 */
export class BtwCard implements Component {
  private readonly controller: BtwController
  private readonly palette: Palette
  private readonly markdown: Markdown
  private readonly requestRender: () => void
  private markdownSource = ''
  private expanded = false
  private scrollOffset = 0
  private lastEntryId: number | undefined
  private lastInnerWidth = 76

  /**
   * @param options - controller, palette, Markdown theme, and render callback.
   */
  constructor(options: BtwCardOptions) {
    this.controller = options.controller
    this.palette = options.palette
    this.markdown = new Markdown('', 0, 0, options.markdown)
    this.requestRender = options.requestRender
  }

  /** Whether the card is currently expanded. */
  get isExpanded(): boolean {
    return this.expanded
  }

  /**
   * Handle keyboard shortcuts targeted at the visible `/btw` card while leaving
   * normal typing and cursor editing to the composer below.
   * @param data - raw terminal input sequence.
   * @param composerEmpty - whether the composer buffer is currently empty.
   * @returns `true` when the card consumed the input sequence.
   */
  handleKey(data: string, composerEmpty: boolean): boolean {
    if (!this.controller.isVisible()) return false
    const entry = this.controller.current()
    /* v8 ignore next -- isVisible() guarantees at least one selectable entry */
    if (entry === undefined) return false
    this.syncEntry(entry)

    if (matchesKey(data, 'escape')) {
      this.controller.dismissOrCancel()
      return true
    }
    if (composerEmpty && matchesKey(data, 'enter')) {
      this.controller.dismissOrCancel()
      return true
    }
    if (matchesKey(data, 'tab')) {
      this.expanded = !this.expanded
      if (!this.expanded) this.scrollOffset = 0
      this.requestRender()
      return true
    }
    if (composerEmpty && this.controller.count() > 1 && matchesKey(data, 'left')) {
      this.controller.selectPrevious()
      this.syncSelectedEntry()
      return true
    }
    if (composerEmpty && this.controller.count() > 1 && matchesKey(data, 'right')) {
      this.controller.selectNext()
      this.syncSelectedEntry()
      return true
    }
    if (!this.expanded) return false

    const maxOffset = this.maxOffsetFor(entry, this.lastInnerWidth)
    if (maxOffset <= 0) return false
    const currentOffset = Math.min(this.scrollOffset, maxOffset)
    if (matchesKey(data, 'up')) {
      this.scrollOffset = Math.max(0, currentOffset - 1)
      this.requestRender()
      return true
    }
    if (matchesKey(data, 'down')) {
      this.scrollOffset = Math.min(maxOffset, currentOffset + 1)
      this.requestRender()
      return true
    }
    if (matchesKey(data, 'pageUp')) {
      this.scrollOffset = Math.max(0, currentOffset - BTW_EXPANDED_LINES)
      this.requestRender()
      return true
    }
    if (matchesKey(data, 'pageDown')) {
      this.scrollOffset = Math.min(maxOffset, currentOffset + BTW_EXPANDED_LINES)
      this.requestRender()
      return true
    }
    return false
  }

  /**
   * Render the `/btw` card, or zero lines while dismissed.
   * @param width - available terminal columns.
   * @returns framed card lines, each bounded to `width`.
   */
  render(width: number): string[] {
    if (!this.controller.isVisible()) return []
    const entry = this.controller.current()
    /* v8 ignore next -- isVisible() guarantees a selected entry */
    if (entry === undefined) return []
    this.syncEntry(entry)

    const safeWidth = Math.max(1, width)
    if (safeWidth < MIN_FRAMED_WIDTH) {
      const compactHeader = `${copy.btw.title}: ${displayInline(entry.question)}`
      const compactBody = this.buildBodyLines(entry, safeWidth)
      return [compactHeader, ...compactBody].map(line => truncateToWidth(line, safeWidth))
    }

    const innerWidth = safeWidth - 4
    this.lastInnerWidth = innerWidth
    const allLines = this.buildBodyLines(entry, innerWidth)
    const { rows, overflows, truncated } = this.windowBody(entry, allLines)
    const header = this.formatHeader(entry)
    const footer = this.formatFooter(entry, truncated, overflows)

    const out: string[] = [this.frameRule('╭─', '╮', header, safeWidth)]
    for (const line of rows) {
      out.push(this.frameRow(line, innerWidth))
    }
    out.push(this.frameRule('╰─', '╯', footer, safeWidth))
    return out
  }

  /** Drop cached Markdown render lines on theme or width invalidation. */
  invalidate(): void {
    this.markdown.invalidate()
  }

  private syncSelectedEntry(): void {
    const selected = this.controller.current()
    /* v8 ignore next -- called only while isVisible() holds */
    if (selected !== undefined) this.syncEntry(selected)
  }

  private syncEntry(entry: BtwEntry): void {
    if (this.lastEntryId === entry.id) return
    this.lastEntryId = entry.id
    this.expanded = false
    this.scrollOffset = 0
  }

  private maxOffsetFor(entry: BtwEntry, innerWidth: number): number {
    const lines = this.buildBodyLines(entry, innerWidth)
    return Math.max(0, lines.length - BTW_EXPANDED_LINES)
  }

  private buildBodyLines(entry: BtwEntry, innerWidth: number): string[] {
    const lines: string[] = []
    this.appendToolLines(lines, entry)
    this.appendAnswerLines(lines, entry, innerWidth)
    return lines
  }

  private appendToolLines(lines: string[], entry: BtwEntry): void {
    if (entry.tools.length === 0) return
    if (entry.status === 'running') {
      const hidden = entry.tools.length - LIVE_TOOL_WINDOW
      if (hidden > 0) {
        lines.push(this.palette.dim(copy.btw.earlierTools(hidden)))
      }
      for (const tool of entry.tools.slice(-LIVE_TOOL_WINDOW)) {
        lines.push(`${this.toolStatusMark(tool)} ${this.palette.dim(displayInline(tool.label))}`)
      }
      return
    }
    const uniqueNames = [...new Set(entry.tools.map(item => item.name))].join(', ')
    lines.push(this.palette.dim(copy.btw.calledTools(entry.tools.length, uniqueNames)))
  }

  private toolStatusMark(tool: BtwToolEntry): string {
    if (tool.status === 'running') return this.palette.warning('⋯')
    if (tool.status === 'done') return this.palette.success('✓')
    return this.palette.error('✗')
  }

  private appendAnswerLines(lines: string[], entry: BtwEntry, innerWidth: number): void {
    if (entry.text !== '') {
      if (this.markdownSource !== entry.text) {
        this.markdownSource = entry.text
        this.markdown.setText(displayText(entry.text))
      }
      lines.push(...this.markdown.render(innerWidth))
    } else if (entry.status === 'running') {
      if (entry.reasoning !== '') {
        const wrapped = wrapTextWithAnsi(displayText(entry.reasoning), innerWidth)
        for (const line of wrapped.slice(-2)) {
          lines.push(this.palette.dim(this.palette.italic(line)))
        }
      } else if (entry.tools.length === 0) {
        lines.push(this.palette.dim(copy.btw.thinking))
      }
    }

    if (entry.status === 'cancelled') {
      lines.push(this.palette.dim(copy.btw.cancelled))
    }
    if (entry.status === 'error' && entry.errorMessage !== undefined) {
      for (const line of wrapTextWithAnsi(displayText(entry.errorMessage), innerWidth)) {
        lines.push(this.palette.error(line))
      }
    }
  }

  private windowBody(
    entry: BtwEntry,
    allLines: readonly string[],
  ): { rows: string[]; truncated: boolean; overflows: boolean } {
    if (!this.expanded) {
      if (allLines.length <= BTW_COLLAPSED_LINES) {
        return { rows: [...allLines], truncated: false, overflows: false }
      }
      const hidden = allLines.length - BTW_COLLAPSED_LINES
      const slice = entry.status === 'running'
        ? allLines.slice(-BTW_COLLAPSED_LINES)
        : allLines.slice(0, BTW_COLLAPSED_LINES)
      return {
        rows: [...slice, this.palette.dim(copy.btw.moreLines(hidden))],
        truncated: true,
        overflows: false,
      }
    }

    const maxOffset = Math.max(0, allLines.length - BTW_EXPANDED_LINES)
    const offset = Math.min(this.scrollOffset, maxOffset)
    this.scrollOffset = offset
    const visibleCount = Math.min(BTW_EXPANDED_LINES, allLines.length - offset)
    const rows: string[] = []
    if (offset > 0) {
      rows.push(this.palette.dim(`↑ ${copy.moreRows(offset)}`))
    }
    rows.push(...allLines.slice(offset, offset + visibleCount))
    const remaining = allLines.length - (offset + visibleCount)
    if (remaining > 0) {
      rows.push(this.palette.dim(`↓ ${copy.moreRows(remaining)}`))
    }
    return { rows, truncated: false, overflows: maxOffset > 0 }
  }

  private formatHeader(entry: BtwEntry): string {
    const total = this.controller.count()
    const indexBadge = total > 1 ? ` [${String(this.controller.index() + 1)}/${String(total)}]` : ''
    const title = this.palette.accent(this.palette.bold(`${copy.btw.title}${indexBadge}`))
    return `${title} ${this.palette.dim('·')} ${displayInline(entry.question)}`
  }

  private formatFooter(entry: BtwEntry, truncated: boolean, overflows: boolean): string {
    const hints: string[] = []
    if (this.expanded) {
      hints.push(copy.btw.hintCollapse)
      if (overflows) hints.push(copy.btw.hintScroll)
    } else if (truncated) {
      hints.push(copy.btw.hintExpand)
    }
    if (this.controller.count() > 1) {
      hints.push(copy.btw.hintHistory)
    }
    const dismissHint = entry.status === 'running' ? copy.btw.hintCancel : copy.btw.hintDismiss
    hints.push(dismissHint)
    return this.palette.dim(hints.join(' · '))
  }

  private frameRule(leftCorner: string, rightCorner: string, label: string, width: number): string {
    const maxLabel = Math.max(1, width - 5)
    const clipped = truncateToWidth(label, maxLabel)
    const fill = Math.max(0, width - 5 - visibleWidth(clipped))
    return `${this.palette.border(leftCorner)} ${clipped} ${this.palette.border(`${'─'.repeat(fill)}${rightCorner}`)}`
  }

  private frameRow(line: string, innerWidth: number): string {
    const clipped = truncateToWidth(line, innerWidth)
    const pad = Math.max(0, innerWidth - visibleWidth(clipped))
    return `${this.palette.border('│')} ${clipped}${' '.repeat(pad)} ${this.palette.border('│')}`
  }
}
