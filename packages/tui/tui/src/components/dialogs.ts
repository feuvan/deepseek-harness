/**
 * Modal panels for human interaction: the question flow, the one-shot approval
 * decision, a two-action confirmation, and read-only text panels used by help
 * and status.
 *
 * @module @deepseek-ai/dsh-tui/components/dialogs
 */

import {
  Input, Markdown, matchesKey, truncateToWidth, visibleWidth, wrapTextWithAnsi,
  type Component, type MarkdownTheme,
} from '@earendil-works/pi-tui'
import type {
  AskUserQuestionAnswer, AskUserQuestionItem, AskUserQuestionRequest,
} from '@deepseek-ai/dsh-user-questions'
import type { ApprovalOutcome } from '@deepseek-ai/dsh-user-approval'
import { copy } from '../copy.ts'
import { displayText } from '../display-text.ts'
import type { Palette } from '../palette.ts'

/**
 * Wrap plain text for one panel width.
 * @param text - untrusted text.
 * @param width - available columns.
 * @returns wrapped lines.
 */
function wrap(text: string, width: number): string[] {
  return wrapTextWithAnsi(displayText(text), Math.max(1, width))
}

/** Default row budget for a standalone question panel when the host supplies no dock reader. */
const DEFAULT_PANEL_MAX_ROWS = 28

/** Minimum rows reserved for a scrollable plan detail viewport inside its border rules. */
const MIN_PLAN_VIEWPORT_ROWS = 3

/** Option rows crossed by one PageUp/PageDown press in a question or plan action list. */
const QUESTION_PAGE_ROWS = 8

/** Optional terminal capabilities wired into a plan-review question panel. */
export interface QuestionPanelOptions {
  /**
   * Maximum rows available to the panel in the bottom dock; defaults to 28.
   * Plan review sizes its scrollable Markdown viewport so the header, action
   * rows, and shortcut bar always fit within this budget.
   */
  readonly maxRows?: number | (() => number)
  /**
   * Whether the current Session can switch to the `auto` permission preset upon
   * approving the plan.
   */
  readonly canApproveAndAuto?: () => boolean
  /** Switch the current Session to `auto` before emitting the approval answer. */
  readonly approveAndAuto?: () => void
  /** Open the reviewed plan Markdown in `$VISUAL` / `$EDITOR` on `e`. */
  readonly openInEditor?: (markdown: string) => Promise<void>
  /** Ask the host renderer to repaint after asynchronous `$EDITOR` completion or failure. */
  readonly requestRender?: () => void
  /** Invoked with the zero-based question index when a multi-question batch advances. */
  readonly onStepChange?: (index: number) => void
}

/** One synthesized action row of a plan-review panel. */
type PlanReviewRow
  = | {
    readonly kind: 'approve-auto'
    readonly label: string
    readonly description: string
    readonly approveLabel: string
  }
  | {
    readonly kind: 'approve'
    readonly label: string
    readonly description: string
    readonly approveLabel: string
  }
  | {
    readonly kind: 'revise'
    readonly label: string
    readonly description: string
    readonly declineLabel: string | undefined
  }
  | {
    readonly kind: 'discuss'
    readonly label: string
    readonly description: string
  }

/** One entry of the question panel's answer accumulator. */
interface AnswerState {
  selected: string[]
  custom?: string | undefined
}

/** Slice a rendered plan detail to fit `innerBudget` rows with `↑` / `↓` overflow indicators. */
function slicePlanDetailViewport(
  allLines: readonly string[],
  rawOffset: number,
  innerBudget: number,
  palette: Palette,
  width: number,
): { readonly lines: string[]; readonly offset: number; readonly pageSize: number; readonly scrollable: boolean } {
  const budget = Math.max(MIN_PLAN_VIEWPORT_ROWS, innerBudget)
  const total = allLines.length
  if (total <= budget) {
    return {
      lines: allLines.map(line => truncateToWidth(line, width)),
      offset: 0,
      pageSize: budget,
      scrollable: false,
    }
  }
  let offset = Math.max(0, rawOffset)
  let hasUp = offset > 0
  let provisionalRows = Math.max(1, budget - (hasUp ? 1 : 0))
  let hasDown = offset + provisionalRows < total
  let contentRows = Math.max(1, provisionalRows - (hasDown ? 1 : 0))
  offset = Math.min(offset, Math.max(0, total - contentRows))
  hasUp = offset > 0
  provisionalRows = Math.max(1, budget - (hasUp ? 1 : 0))
  hasDown = offset + provisionalRows < total
  contentRows = Math.max(1, provisionalRows - (hasDown ? 1 : 0))
  offset = Math.min(offset, Math.max(0, total - contentRows))

  const visible: string[] = []
  if (hasUp) visible.push(palette.dim(truncateToWidth(`  ↑ ${copy.moreRows(offset)}`, width)))
  for (let index = 0; index < contentRows; index += 1) {
    const row = allLines[offset + index]
    /* v8 ignore next -- offset + contentRows is clamped to total */
    if (row !== undefined) visible.push(truncateToWidth(row, width))
  }
  const remaining = total - (offset + contentRows)
  if (remaining > 0) visible.push(palette.dim(truncateToWidth(`  ↓ ${copy.moreRows(remaining)}`, width)))
  return { lines: visible, offset, pageSize: contentRows, scrollable: true }
}

/** Serialized question flow shown while the agent waits for an answer. */
export class QuestionPanel implements Component {
  private readonly request: AskUserQuestionRequest
  private readonly palette: Palette
  private readonly markdown: MarkdownTheme
  private readonly onAnswer: (answer: AskUserQuestionAnswer) => void
  private readonly onCancel: () => void
  private readonly options: QuestionPanelOptions
  private readonly answers = new Map<string, AnswerState>()
  private readonly customInput: Input
  private index = 0
  private cursor = 0
  private customMode = false
  private editorBusy = false
  private error: string | undefined
  private remainingMs: number | undefined
  private detail: Markdown | undefined
  private detailIndex = -1
  private detailCache: { index: number; width: number; lines: string[] } | undefined
  private detailOffset = 0
  private detailPageSize = 10
  private detailTotalLines = 0

  /**
   * @param request - the pending question request.
   * @param palette - terminal style table.
   * @param markdown - markdown theme for question detail.
   * @param onAnswer - receives the complete answer batch.
   * @param onCancel - receives a user cancellation.
   * @param options - optional dock row budget and plan-review action hooks.
   */
  constructor(
    request: AskUserQuestionRequest,
    palette: Palette,
    markdown: MarkdownTheme,
    onAnswer: (answer: AskUserQuestionAnswer) => void,
    onCancel: () => void,
    options: QuestionPanelOptions = {},
  ) {
    this.request = request
    this.palette = palette
    this.markdown = markdown
    this.onAnswer = onAnswer
    this.onCancel = onCancel
    this.options = options
    this.customInput = new Input()
    this.customInput.focused = true
    this.customInput.onSubmit = (value) => { this.commitCustom(value) }
    this.customInput.onEscape = () => { this.customMode = false; this.error = undefined; this.customInput.setValue('') }
  }

  /**
   * Update the visible countdown of a timed wait.
   * @param remainingMs - host-computed remaining milliseconds.
   */
  setRemaining(remainingMs: number): void {
    this.remainingMs = remainingMs
  }

  /** @returns the current question. */
  private current(): AskUserQuestionItem {
    const question = this.request.questions[this.index]
    if (question === undefined) throw /* plain-error: QuestionPanel bounds this.index to request.questions. */ new Error('question panel: index out of bounds')
    return question
  }

  /** @returns how many selectable rows the current question has (including the custom row). */
  private rowCount(): number {
    return (this.current().options?.length ?? 0) + 1
  }

  /** @returns the plan-review intent of the current question, when it declares one. */
  private planReview(): { approve: string } | undefined {
    const intent = this.current().intent
    return intent?.kind === 'plan-review' ? intent : undefined
  }

  /** Build the ordered action rows presented for a `plan-review` question. */
  private planRows(question: AskUserQuestionItem, planReview: { approve: string }): PlanReviewRow[] {
    const options = question.options ?? []
    const approveOption = options.find(option => option.label === planReview.approve)
    const declineOption = options.find(option => option.label !== planReview.approve)
    const rows: PlanReviewRow[] = []
    if (this.options.canApproveAndAuto?.() === true && this.options.approveAndAuto !== undefined) {
      rows.push({
        kind: 'approve-auto',
        label: copy.prompt.planApproveAuto,
        description: copy.prompt.planApproveAutoDescription,
        approveLabel: planReview.approve,
      })
    }
    const isStandardApprove = approveOption === undefined || approveOption.label === 'Approve'
    rows.push({
      kind: 'approve',
      label: isStandardApprove ? copy.prompt.planApprove : approveOption.label,
      description: approveOption?.description !== undefined && !isStandardApprove
        ? approveOption.description
        : copy.prompt.planApproveDescription,
      approveLabel: planReview.approve,
    })
    rows.push({
      kind: 'revise',
      label: copy.prompt.planRevise,
      description: copy.prompt.planReviseDescription,
      declineLabel: declineOption?.label,
    })
    rows.push({
      kind: 'discuss',
      label: copy.prompt.planDiscuss,
      description: copy.prompt.planDiscussDescription,
    })
    return rows
  }

  /** @returns the row index of the free-text answer. */
  private customRow(): number {
    return this.current().options?.length ?? 0
  }

  /** @returns whether the current question accepts multiple selections. */
  private isMulti(): boolean {
    return this.current().multiSelect === true
  }

  /**
   * Handle one input sequence while the panel has focus.
   * @param data - raw terminal input.
   */
  handleInput(data: string): void {
    if (this.editorBusy) return
    if (this.customMode) {
      this.customInput.handleInput(data)
      return
    }
    const planReview = this.planReview()
    if (planReview !== undefined) {
      this.handlePlanReviewInput(data, planReview)
      return
    }
    if (matchesKey(data, 'up') || data === 'k') {
      this.cursor = (this.cursor + this.rowCount() - 1) % this.rowCount()
      this.error = undefined
      return
    }
    if (matchesKey(data, 'down') || data === 'j') {
      this.cursor = (this.cursor + 1) % this.rowCount()
      this.error = undefined
      return
    }
    if (matchesKey(data, 'pageUp')) {
      this.cursor = Math.max(0, this.cursor - QUESTION_PAGE_ROWS)
      this.error = undefined
      return
    }
    if (matchesKey(data, 'pageDown')) {
      this.cursor = Math.min(this.rowCount() - 1, this.cursor + QUESTION_PAGE_ROWS)
      this.error = undefined
      return
    }
    if (matchesKey(data, 'escape')) {
      this.onCancel()
      return
    }
    if (this.isMulti() && matchesKey(data, 'space')) {
      this.toggleSelection()
      return
    }
    if (/^[1-9]$/u.test(data)) {
      const target = Number(data) - 1
      if (target < this.customRow()) {
        this.cursor = target
        if (this.isMulti()) this.toggleSelection()
        else this.selectCurrent()
      }
      return
    }
    if (this.cursor === this.customRow()) {
      if (matchesKey(data, 'enter') || data === 'c') {
        this.customMode = true
        this.error = undefined
      }
      return
    }
    if (matchesKey(data, 'enter')) this.selectCurrent()
  }

  /** Route keyboard and wheel input while a `plan-review` decision owns focus. */
  private handlePlanReviewInput(data: string, planReview: { approve: string }): void {
    const question = this.current()
    const rows = this.planRows(question, planReview)
    if (matchesKey(data, 'up') || data === 'k') {
      this.cursor = (this.cursor + rows.length - 1) % rows.length
      this.error = undefined
      return
    }
    if (matchesKey(data, 'down') || data === 'j') {
      this.cursor = (this.cursor + 1) % rows.length
      this.error = undefined
      return
    }
    if (matchesKey(data, 'escape')) {
      this.onCancel()
      return
    }
    if (question.detail !== undefined && this.scrollPlanDetail(data)) {
      return
    }
    if (data === 'r' || data === 'c') {
      const reviseIndex = rows.findIndex(row => row.kind === 'revise')
      /* v8 ignore next -- planRows always includes a revise entry */
      if (reviseIndex >= 0) this.cursor = reviseIndex
      this.customMode = true
      this.error = undefined
      return
    }
    if (data === 'e' && question.detail !== undefined && this.options.openInEditor !== undefined) {
      this.openDetailInEditor(question.detail)
      return
    }
    if (/^[1-9]$/u.test(data)) {
      const target = Number(data) - 1
      const chosen = rows[target]
      if (chosen !== undefined) {
        this.cursor = target
        this.activatePlanRow(question, chosen)
      }
      return
    }
    if (matchesKey(data, 'enter')) {
      /* v8 ignore next -- this.cursor is bounded by rows.length and planRows has >= 3 rows */
      const chosen = rows[this.cursor] ?? rows[0]
      /* v8 ignore next -- planRows always produces at least three entries */
      if (chosen !== undefined) this.activatePlanRow(question, chosen)
    }
  }

  /** Scroll the reviewed plan viewport when `data` is a page, half-page, home/end, or wheel key. */
  private scrollPlanDetail(data: string): boolean {
    const page = Math.max(1, this.detailPageSize - 1)
    const halfPage = Math.max(1, Math.floor(this.detailPageSize / 2))
    const maxOffset = Math.max(0, this.detailTotalLines - this.detailPageSize)
    const moveUp = (step: number): void => {
      const next = Math.max(0, this.detailOffset - step)
      this.detailOffset = next <= 1 ? 0 : next
    }
    if (matchesKey(data, 'pageUp')) {
      moveUp(page)
      return true
    }
    if (matchesKey(data, 'pageDown')) {
      this.detailOffset = Math.min(maxOffset, this.detailOffset + page)
      return true
    }
    if (matchesKey(data, 'ctrl+u')) {
      moveUp(halfPage)
      return true
    }
    if (matchesKey(data, 'ctrl+d')) {
      this.detailOffset = Math.min(maxOffset, this.detailOffset + halfPage)
      return true
    }
    if (matchesKey(data, 'home') || data === 'g') {
      this.detailOffset = 0
      return true
    }
    if (matchesKey(data, 'end') || data === 'G') {
      this.detailOffset = maxOffset
      return true
    }
    if (/^\x1b\[<64;\d+;\d+[Mm]$/u.test(data)) {
      moveUp(3)
      return true
    }
    if (/^\x1b\[<65;\d+;\d+[Mm]$/u.test(data)) {
      this.detailOffset = Math.min(maxOffset, this.detailOffset + 3)
      return true
    }
    return false
  }

  /** Execute one chosen plan-review action row. */
  private activatePlanRow(question: AskUserQuestionItem, row: PlanReviewRow): void {
    switch (row.kind) {
      case 'approve-auto':
        this.options.approveAndAuto?.()
        this.answers.set(question.id, { selected: [row.approveLabel] })
        this.advance()
        return
      case 'approve':
        this.answers.set(question.id, { selected: [row.approveLabel] })
        this.advance()
        return
      case 'revise':
        this.customMode = true
        this.error = undefined
        return
      case 'discuss':
        this.onCancel()
    }
  }

  /** Launch `$VISUAL` / `$EDITOR` on `markdown` and report any failure inside the panel. */
  private openDetailInEditor(markdown: string): void {
    const open = this.options.openInEditor
    /* v8 ignore next -- callers check openInEditor before invoking openDetailInEditor */
    if (open === undefined) return
    this.editorBusy = true
    this.error = undefined
    void open(markdown).then(
      () => {
        this.editorBusy = false
        this.options.requestRender?.()
      },
      (cause: unknown) => {
        this.editorBusy = false
        const message = cause instanceof Error ? cause.message : String(cause)
        this.error = copy.prompt.planEditorFailed(message)
        this.options.requestRender?.()
      },
    )
  }

  /** Toggle one row for a multi-select question. */
  private toggleSelection(): void {
    const option = this.current().options?.[this.cursor]
    if (option === undefined) return
    const state = this.answers.get(this.current().id) ?? { selected: [] }
    state.selected = state.selected.includes(option.label)
      ? state.selected.filter(label => label !== option.label)
      : [...state.selected, option.label]
    this.answers.set(this.current().id, state)
  }

  /** Select the highlighted row and advance or submit. */
  private selectCurrent(): void {
    const question = this.current()
    /* v8 ignore start -- selectCurrent is entered only for an option row; the custom row is resolved before it */
    if (this.cursor === this.customRow()) {
      this.customMode = true
      this.error = undefined
      return
    }
    const option = question.options?.[this.cursor]
    if (option === undefined) return
    /* v8 ignore stop */
    if (this.isMulti()) {
      // Enter on a multi-select question confirms the current selection set.
      this.advance()
      return
    }
    const state = this.answers.get(question.id) ?? { selected: [] }
    state.selected = [option.label]
    state.custom = undefined
    this.answers.set(question.id, state)
    this.advance()
  }

  /**
   * Commit the free-text answer and advance or submit.
   * @param value - the typed answer.
   */
  private commitCustom(value: string): void {
    const custom = value.trim()
    const planReview = this.planReview()
    if (custom === '') {
      if (planReview !== undefined) {
        this.error = copy.prompt.planReviseRequired
        return
      }
      this.customMode = false
      this.customInput.setValue('')
      this.error = 'An answer is required.'
      return
    }
    this.customMode = false
    this.customInput.setValue('')
    const question = this.current()
    if (planReview !== undefined) {
      const declineOption = (question.options ?? []).find(option => option.label !== planReview.approve)
      this.answers.set(question.id, {
        selected: declineOption === undefined ? [] : [declineOption.label],
        custom,
      })
      this.advance()
      return
    }
    const state = this.answers.get(question.id) ?? { selected: [] }
    state.custom = custom
    if (!this.isMulti()) state.selected = []
    this.answers.set(question.id, state)
    this.advance()
  }

  /** Move to the next question or submit the batch after validation. */
  private advance(): void {
    const question = this.current()
    const state = this.answers.get(question.id)
    if (question.options !== undefined && question.options.length > 0) {
      if (state === undefined || (state.selected.length === 0 && state.custom === undefined)) {
        this.error = 'Select at least one option.'
        return
      }
    /* v8 ignore start -- a no-option question advances only from commitCustom, which always sets a custom answer */
    } else if (state?.custom === undefined) {
      this.error = 'An answer is required.'
      return
    }
    /* v8 ignore stop */
    if (this.index + 1 < this.request.questions.length) {
      this.index += 1
      this.cursor = 0
      this.detailOffset = 0
      this.error = undefined
      this.options.onStepChange?.(this.index)
      return
    }
    this.onAnswer({
      answers: this.request.questions.map((item) => {
        const answer = this.answers.get(item.id)
        return {
          id: item.id,
          /* v8 ignore next -- every question in the batch holds an answer before it is emitted */
          selected: answer?.selected ?? [],
          ...(answer?.custom === undefined ? {} : { custom: answer.custom }),
        }
      }),
    })
  }

  /**
   * Render the current question.
   * @param width - available terminal columns.
   * @returns the panel lines.
   */
  render(width: number): string[] {
    const planReview = this.planReview()
    if (planReview !== undefined) {
      return this.renderPlanReview(width, planReview)
    }
    const palette = this.palette
    const question = this.current()
    const lines: string[] = []
    const progress = this.request.questions.length > 1
      ? ` ${palette.dim(copy.prompt.progress(this.index + 1, this.request.questions.length))}`
      : ''
    const title = copy.prompt.question
    const heading = question.header === undefined
      ? palette.heading(title)
      : `${palette.heading(title)} · ${displayText(question.header)}`
    lines.push(truncateToWidth(`${heading}${progress}`, width))
    for (const line of wrap(question.question, width)) lines.push(palette.bold(line))
    if (question.detail !== undefined) {
      for (const line of this.allDetailLines(question, width)) lines.push(line)
    }
    lines.push('')
    const options = question.options ?? []
    for (const [index, option] of options.entries()) {
      const cursor = index === this.cursor && !this.customMode
      const state = this.answers.get(question.id)
      const checked = state?.selected.includes(option.label) === true
      let marker: string
      if (this.isMulti()) marker = checked ? '[x]' : '[ ]'
      else marker = cursor ? '❯' : ' '
      const label = `${cursor && !this.isMulti() ? palette.accent('❯') : marker} ${displayText(option.label)}`
      lines.push(truncateToWidth(` ${label}`, width))
      if (option.description !== undefined) {
        for (const line of wrap(option.description, Math.max(1, width - 6))) {
          lines.push(`   ${palette.dim(line)}`)
        }
      }
    }
    if (this.customMode) {
      const prompt = this.palette.accent('› ')
      const rendered = this.customInput.render(Math.max(1, width - visibleWidth(prompt) - 1))
      /* v8 ignore next -- pi-tui's Input always renders a row */
      lines.push(`  ${prompt}${truncateToWidth(rendered[0] ?? '', Math.max(1, width - 3))}`)
    } else {
      const cursor = this.cursor === this.customRow()
      const marker = cursor ? palette.accent('❯') : ' '
      lines.push(truncateToWidth(` ${marker} ${displayText(copy.prompt.custom)}`, width))
    }
    if (this.error !== undefined) lines.push(palette.error(truncateToWidth(` ${this.error}`, width)))
    lines.push('')
    let hint: string
    if (this.customMode) hint = copy.prompt.customHint
    else hint = this.isMulti() ? copy.prompt.multiHint : copy.prompt.selectHint
    lines.push(palette.dim(truncateToWidth(` ${hint}`, width)))
    if (this.remainingMs !== undefined) {
      lines.push(palette.warning(truncateToWidth(` ${Math.max(0, Math.ceil(this.remainingMs / 1000))}s left`, width)))
    }
    return lines
  }

  /**
   * Render a `plan-review` decision with a fixed heading, a height-bounded
   * scrollable Markdown plan viewport, and an always-visible action footer.
   */
  private renderPlanReview(width: number, planReview: { approve: string }): string[] {
    const palette = this.palette
    const question = this.current()
    const rows = this.planRows(question, planReview)
    if (this.cursor >= rows.length) this.cursor = 0

    const topLines: string[] = []
    const progress = this.request.questions.length > 1
      ? ` ${palette.dim(copy.prompt.progress(this.index + 1, this.request.questions.length))}`
      : ''
    const title = copy.prompt.planReview
    const rawHeader = question.header?.trim()
    const redundantHeader = rawHeader === undefined
      || rawHeader === ''
      || rawHeader.toLowerCase() === 'plan review'
      || rawHeader.toLowerCase() === title.toLowerCase()
    const heading = redundantHeader
      ? palette.heading(title)
      : `${palette.heading(title)} · ${displayText(rawHeader)}`
    topLines.push(truncateToWidth(`${heading}${progress}`, width))
    for (const line of wrap(question.question, width)) topLines.push(palette.bold(line))

    const actionLines: string[] = ['']
    for (const [index, row] of rows.entries()) {
      const active = index === this.cursor && !this.customMode
      const pointer = active ? palette.accent('❯') : ' '
      let mark: string
      switch (row.kind) {
        case 'approve-auto':
        case 'approve':
          mark = palette.success(copy.prompt.approveMark)
          break
        case 'revise':
          mark = palette.warning(copy.prompt.reviseMark)
          break
        case 'discuss':
          mark = palette.info(copy.prompt.discussMark)
          break
      }
      const prefix = `${String(index + 1)}.`
      const text = active ? palette.bold(displayText(row.label)) : displayText(row.label)
      actionLines.push(truncateToWidth(` ${pointer} ${palette.dim(prefix)} ${mark} ${text}`, width))
      if (active) {
        for (const descLine of wrap(row.description, Math.max(1, width - 7))) {
          actionLines.push(`      ${palette.dim(descLine)}`)
        }
      }
    }
    if (this.customMode) {
      const prompt = palette.accent('› ')
      const rendered = this.customInput.render(Math.max(1, width - visibleWidth(prompt) - 3))
      /* v8 ignore next -- pi-tui's Input always renders a row */
      actionLines.push(`   ${prompt}${truncateToWidth(rendered[0] ?? '', Math.max(1, width - 4))}`)
    }
    if (this.error !== undefined) {
      actionLines.push(palette.error(truncateToWidth(` ${this.error}`, width)))
    }

    const rawBudget = typeof this.options.maxRows === 'function'
      ? this.options.maxRows()
      : (this.options.maxRows ?? DEFAULT_PANEL_MAX_ROWS)
    const budget = Math.max(12, rawBudget)
    const trailingRows = 2 + (this.remainingMs === undefined ? 0 : 1)

    const detailSection: string[] = []
    let scrollable = false
    if (question.detail !== undefined) {
      const allDetail = this.allDetailLines(question, width)
      this.detailTotalLines = allDetail.length
      const innerBudget = budget - topLines.length - actionLines.length - trailingRows - 2
      const viewport = slicePlanDetailViewport(allDetail, this.detailOffset, innerBudget, palette, width)
      this.detailOffset = viewport.offset
      this.detailPageSize = viewport.pageSize
      scrollable = viewport.scrollable
      const rule = palette.border('─'.repeat(Math.max(1, width)))
      detailSection.push(rule, ...viewport.lines, rule)
    } else {
      this.detailTotalLines = 0
    }

    let hint: string
    if (this.customMode) {
      hint = copy.prompt.planReviseHint
    } else {
      const tokens = [copy.prompt.planHintSelect]
      if (scrollable) tokens.push(copy.prompt.planHintScroll)
      tokens.push(copy.prompt.planHintRevise)
      if (question.detail !== undefined && this.options.openInEditor !== undefined) {
        tokens.push(copy.prompt.planHintEditor)
      }
      tokens.push(copy.prompt.planHintDiscuss)
      hint = tokens.join(' · ')
    }

    const lines = [...topLines, ...detailSection, ...actionLines, '', palette.dim(truncateToWidth(` ${hint}`, width))]
    if (this.remainingMs !== undefined) {
      lines.push(palette.warning(truncateToWidth(` ${Math.max(0, Math.ceil(this.remainingMs / 1000))}s left`, width)))
    }
    return lines
  }

  /**
   * Render and cache the full Markdown detail lines for `(this.index, width)`.
   * @param question - the current question.
   * @param width - available columns.
   * @returns indented Markdown lines.
   */
  private allDetailLines(question: AskUserQuestionItem, width: number): string[] {
    if (this.detail === undefined || this.detailIndex !== this.index) {
      /* v8 ignore next -- allDetailLines is called only when the question carries a detail */
      this.detail = new Markdown(displayText(question.detail ?? ''), 0, 0, this.markdown)
      this.detailIndex = this.index
      this.detailCache = undefined
    }
    if (this.detailCache !== undefined && this.detailCache.index === this.index && this.detailCache.width === width) {
      return this.detailCache.lines
    }
    const lines = this.detail.render(Math.max(1, width - 2)).map(line => `  ${line}`)
    this.detailCache = { index: this.index, width, lines }
    return lines
  }

  /** Drop cached Markdown width lines when the terminal theme or width changes. */
  invalidate(): void {
    this.detailCache = undefined
  }
}

/** One allow-once/reject decision panel for a pending approval request. */
export class ApprovalPanel implements Component {
  private readonly palette: Palette
  private readonly toolName: string
  private readonly reason: string | undefined
  private readonly onDecision: (outcome: ApprovalOutcome) => void

  /**
   * @param toolName - the tool whose action requires a decision.
   * @param reason - the asker's reason, already localized when available.
   * @param palette - terminal style table.
   * @param onDecision - receives the decision; Esc settles as cancelled.
   */
  constructor(toolName: string, reason: string | undefined, palette: Palette, onDecision: (outcome: ApprovalOutcome) => void) {
    this.toolName = toolName
    this.reason = reason
    this.palette = palette
    this.onDecision = onDecision
  }

  /**
   * Handle one input sequence while the panel has focus.
   * @param data - raw terminal input.
   */
  handleInput(data: string): void {
    if (matchesKey(data, 'escape')) {
      this.onDecision('cancelled')
      return
    }
    if (matchesKey(data, 'enter') || data === 'y' || data === 'a') {
      this.onDecision('allowed-once')
      return
    }
    if (data === 'n' || data === 'r') this.onDecision('rejected')
  }

  /**
   * Render the decision.
   * @param width - available terminal columns.
   * @returns the panel lines.
   */
  render(width: number): string[] {
    const palette = this.palette
    const lines = [
      palette.warning(truncateToWidth(copy.prompt.approval, width)),
      truncateToWidth(` ${copy.card.tool} / ${displayText(this.toolName)}`, width),
    ]
    if (this.reason !== undefined && this.reason !== '') {
      for (const line of wrap(this.reason, Math.max(1, width - 2))) lines.push(` ${palette.dim(line)}`)
    }
    lines.push('')
    lines.push(truncateToWidth(` ${palette.success('[a]')} ${displayText(copy.prompt.allow)}   ${palette.error('[r]')} ${displayText(copy.prompt.reject)}`, width))
    return lines
  }

  /** No cached state exists, so nothing must be invalidated. */
  invalidate(): void {}
}

/** Values of one two-action dock confirmation. */
export interface ConfirmPanelOptions {
  /** Heading line. */
  readonly title: string
  /** Explanatory sentences, wrapped to the panel width. */
  readonly lines: readonly string[]
  /** Label of the action that confirms the change. */
  readonly confirmLabel: string
  /** Label of the action that keeps the current state. */
  readonly cancelLabel: string
  /** Terminal style table. */
  readonly palette: Palette
  /** Receives the settled decision. */
  readonly onDecision: (confirmed: boolean) => void
}

/**
 * A two-action dock confirmation whose cancellation keeps the current state.
 * Cancel starts selected, so Enter alone changes nothing.
 */
export class ConfirmPanel implements Component {
  private readonly options: ConfirmPanelOptions
  private confirm = false

  /**
   * @param options - panel copy, palette, and the settled decision.
   */
  constructor(options: ConfirmPanelOptions) {
    this.options = options
  }

  /**
   * Handle one input sequence while the panel has focus.
   * @param data - raw terminal input.
   */
  handleInput(data: string): void {
    if (matchesKey(data, 'escape')) {
      this.options.onDecision(false)
      return
    }
    if (matchesKey(data, 'left') || matchesKey(data, 'right') || matchesKey(data, 'tab')) {
      this.confirm = !this.confirm
      return
    }
    if (matchesKey(data, 'enter')) this.options.onDecision(this.confirm)
  }

  /**
   * Render the confirmation.
   * @param width - available terminal columns.
   * @returns the panel lines.
   */
  render(width: number): string[] {
    const { palette } = this.options
    const lines = [palette.warning(truncateToWidth(this.options.title, width))]
    for (const paragraph of this.options.lines) {
      for (const line of wrap(paragraph, Math.max(1, width - 2))) lines.push(` ${palette.dim(line)}`)
    }
    lines.push('')
    const cancelMark = this.confirm ? ' ' : palette.accent('❯')
    const confirmMark = this.confirm ? palette.accent('❯') : ' '
    lines.push(truncateToWidth(
      ` ${cancelMark} ${displayText(this.options.cancelLabel)}   ${confirmMark} ${displayText(this.options.confirmLabel)}`,
      width,
    ))
    lines.push('', palette.dim(truncateToWidth(` ${copy.panel.confirmHint}`, width)))
    return lines
  }

  /** No cached state exists beyond the selected action. */
  invalidate(): void {}
}

/** A read-only dock panel that closes on Esc or Enter and scrolls long bodies. */
export class TextPanel implements Component {
  private readonly title: string
  private readonly body: readonly string[]
  private readonly palette: Palette
  private readonly onClose: () => void
  private readonly maxVisible: number
  private offset = 0

  /**
   * @param title - panel heading.
   * @param lines - already-styled body lines; newlines split into rows.
   * @param palette - terminal style table.
   * @param onClose - closes the panel.
   * @param maxVisible - body rows shown at once before scrolling.
   */
  constructor(title: string, lines: readonly string[], palette: Palette, onClose: () => void, maxVisible = 12) {
    this.title = title
    this.palette = palette
    this.onClose = onClose
    this.maxVisible = Math.max(1, maxVisible)
    this.body = lines.flatMap(line => line.split('\n'))
  }

  /**
   * Handle one input sequence while the panel has focus.
   * @param data - raw terminal input.
   */
  handleInput(data: string): void {
    if (matchesKey(data, 'escape') || matchesKey(data, 'enter') || data === 'q') {
      this.onClose()
      return
    }
    if (matchesKey(data, 'up')) {
      this.offset = Math.max(0, this.offset - 1)
      return
    }
    if (matchesKey(data, 'down')) {
      this.offset = Math.min(Math.max(0, this.body.length - this.maxVisible), this.offset + 1)
      return
    }
    if (matchesKey(data, 'pageUp')) {
      this.offset = Math.max(0, this.offset - this.maxVisible)
      return
    }
    if (matchesKey(data, 'pageDown')) {
      this.offset = Math.min(Math.max(0, this.body.length - this.maxVisible), this.offset + this.maxVisible)
    }
  }

  /**
   * Render the titled, scrollable panel.
   * @param width - available terminal columns.
   * @returns the panel lines, truncated to the panel width.
   */
  render(width: number): string[] {
    const palette = this.palette
    const lines = [palette.heading(truncateToWidth(this.title, width))]
    const visible = Math.min(this.maxVisible, this.body.length)
    if (this.offset > 0) lines.push(palette.dim(`  ↑ ${copy.moreRows(this.offset)}`))
    for (let index = 0; index < visible; index += 1) {
      const line = this.body[this.offset + index]
      /* v8 ignore next -- the window is clamped to the body length */
      if (line === undefined) continue
      lines.push(truncateToWidth(line, width))
    }
    const remaining = this.body.length - (this.offset + visible)
    if (remaining > 0) lines.push(palette.dim(`  ↓ ${copy.moreRows(remaining)}`))
    lines.push('', palette.dim(truncateToWidth(copy.panel.scrollHint, width)))
    return lines
  }

  /** No cached renderer state exists beyond the scroll offset. */
  invalidate(): void {}
}
