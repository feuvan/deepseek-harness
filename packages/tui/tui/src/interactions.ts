/**
 * Human-interaction providers for the terminal: the question answerer, the
 * one-shot approval answerer, and the single modal queue they share.
 *
 * @module @deepseek-ai/dsh-tui/interactions
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Component, MarkdownTheme } from '@earendil-works/pi-tui'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ApprovalOutcome } from '@deepseek-ai/dsh-user-approval'
import type {} from '@deepseek-ai/dsh-user-approval'
import { UserQuestionError, type AskUserQuestionAnswer, type AskUserQuestionRequest } from '@deepseek-ai/dsh-user-questions'
import type {} from '@deepseek-ai/dsh-user-questions'
import { ApprovalPanel, QuestionPanel } from './components/dialogs.ts'
import { copy } from './copy.ts'
import type { Locale } from './locale.ts'
import type { Palette } from './palette.ts'

/** Metadata describing the currently open modal interaction for OSC 7501 status reporting. */
export interface ActiveModal {
  /** Blocked reason category (`permission` for approvals, `question` for user questions). */
  readonly kind: 'permission' | 'question'
  /** Single-line human-readable description of what the panel waits for. */
  readonly message: string
  /** Optional integer percentage (`0..100`) for multi-step question batches. */
  readonly progress?: number
}

/** The bottom dock the interaction panels render into. */
export interface InteractionDock {
  /**
   * Present one panel and let it own keyboard input.
   * @param panel - the panel component to show.
   */
  present(panel: Component & { handleInput(data: string): void }): void
  /** Remove the presented panel and release the dock. */
  dismiss(): void
}

/** Values the interaction providers need from the terminal application. */
export interface InteractionDeps {
  /** Host context carrying the two interaction seams. */
  readonly ctx: Context
  /** The bottom dock that presents the panels. */
  readonly dock: InteractionDock
  /** Terminal style table. */
  readonly palette: Palette
  /** Markdown theme for question detail. */
  readonly markdown: MarkdownTheme
  /** @returns the presented Agent. */
  readonly agent: () => Agent | undefined
  /** Ask for a frame after a panel mutation. */
  readonly requestRender: () => void
  /** Optional active UI locale resolver for localized approval reasons. */
  readonly locale?: () => Locale
  /** Maximum rows available to a dock panel; defaults to 28. */
  readonly maxDockRows?: () => number
  /** Whether `agent`'s Session can switch to the `auto` permission preset on plan approval. */
  readonly canApprovePlanWithAuto?: (agent: Agent) => boolean
  /** Switch `agent`'s Session to the `auto` permission preset when chosen in plan review. */
  readonly approvePlanWithAuto?: (agent: Agent) => void
  /** Open a reviewed plan's Markdown in `$VISUAL` / `$EDITOR`. */
  readonly openPlanInEditor?: (markdown: string, signal?: AbortSignal) => Promise<void>
}

/**
 * Serialize modal presentation: one panel owns focus at a time, later requests
 * wait, and cancellation closes the active panel before the next one opens.
 */
export class ModalHost {
  private tail: Promise<void> = Promise.resolve()
  private cancelActive: (() => void) | undefined
  private activeDescriptor: ActiveModal | undefined
  /** Receives every modal open, step-update, and close transition. */
  onChange: ((active: boolean) => void) | undefined

  /**
   * Queue one modal operation.
   * @param cancel - closes the panel and settles the operation.
   * @param open - presents the panel and settles when it closes.
   * @param descriptor - optional OSC 7501 metadata describing the blocked interaction.
   * @returns the operation's settled value.
   */
  run<T>(cancel: () => void, open: () => Promise<T>, descriptor?: ActiveModal): Promise<T> {
    const result = this.tail.then(() => new Promise<T>((resolve, reject) => {
      this.cancelActive = cancel
      this.activeDescriptor = descriptor ?? { kind: 'question', message: copy.activity.blocked }
      this.onChange?.(true)
      open().then(resolve, reject).finally(() => {
        this.cancelActive = undefined
        this.activeDescriptor = undefined
        this.onChange?.(false)
      })
    }))
    this.tail = result.then(() => undefined, () => undefined)
    return result
  }

  /**
   * Whether a modal is currently open.
   * @returns whether a modal owns focus.
   */
  hasActive(): boolean {
    return this.cancelActive !== undefined
  }

  /**
   * Metadata of the currently open modal, when one owns focus.
   * @returns the active modal's blocked kind, message, and optional batch progress.
   */
  active(): ActiveModal | undefined {
    return this.activeDescriptor
  }

  /**
   * Replace the active modal's status metadata (for example when advancing
   * through a multi-question batch) and notify {@link onChange}.
   * @param descriptor - updated modal metadata.
   */
  updateActive(descriptor: ActiveModal): void {
    if (this.cancelActive === undefined) return
    this.activeDescriptor = descriptor
    this.onChange?.(true)
  }

  /**
   * Cancel the active modal, if any.
   * @returns whether a modal was cancelled.
   */
  cancelCurrent(): boolean {
    const cancel = this.cancelActive
    if (cancel === undefined) return false
    cancel()
    return true
  }
}

function describeQuestionModal(request: AskUserQuestionRequest, index: number): ActiveModal {
  const total = request.questions.length
  const item = request.questions[index]
  let message = copy.prompt.question
  if (item?.intent?.kind === 'plan-review') {
    message = copy.prompt.planReview
  } else if (item !== undefined && item.question.trim() !== '') {
    message = item.question
  }
  if (total <= 1) {
    return { kind: 'question', message }
  }
  return {
    kind: 'question',
    message,
    progress: Math.round((index / total) * 100),
  }
}

/**
 * Register the terminal answerer for agent-initiated questions.
 * @param deps - interaction values.
 * @param sessionId - the Session this terminal presents, or a getter when replaced in place.
 * @param modal - the shared modal queue.
 * @returns the listener disposer.
 */
export function registerQuestionAnswerer(
  deps: InteractionDeps,
  sessionId: string | (() => string),
  modal: ModalHost,
): () => void {
  return deps.ctx.on('user-questions/request', (request: AskUserQuestionRequest, next: () => Promise<AskUserQuestionAnswer>) => {
    const agent = request.agent
    const targetId = typeof sessionId === 'function' ? sessionId() : sessionId
    if (agent === undefined || agent.session.id !== targetId) return next()
    /* v8 ignore next -- the queue stores this closure before the panel assigns the real cancel */
    let cancel = (): void => {}
    return modal.run(() => { cancel() }, () => new Promise<AskUserQuestionAnswer>((resolve, reject) => {
      const state = { settled: false }
      const signal = request.signal
      const claim = new AbortController()
      const finish = (settle: () => void): void => {
        if (state.settled) return
        state.settled = true
        claim.abort()
        signal?.removeEventListener('abort', onAbort)
        deps.dock.dismiss()
        settle()
      }
      const onAbort = (): void => {
        finish(() => { reject(new UserQuestionError('The question was cancelled before the user answered.', 'ASK_ABORTED')) })
      }
      const canApprovePlanWithAuto = deps.canApprovePlanWithAuto
      const approvePlanWithAuto = deps.approvePlanWithAuto
      const openPlanInEditor = deps.openPlanInEditor
      const panel = new QuestionPanel(
        request,
        deps.palette,
        deps.markdown,
        (answer) => { finish(() => { resolve(answer) }) },
        () => { finish(() => { reject(new UserQuestionError('The user cancelled the question.', 'ASK_CANCELLED')) }) },
        {
          ...(deps.maxDockRows === undefined ? {} : { maxRows: deps.maxDockRows }),
          ...(canApprovePlanWithAuto === undefined ? {} : { canApproveAndAuto: () => canApprovePlanWithAuto(agent) }),
          ...(approvePlanWithAuto === undefined ? {} : { approveAndAuto: () => { approvePlanWithAuto(agent) } }),
          ...(openPlanInEditor === undefined
            ? {}
            : { openInEditor: (markdown: string) => openPlanInEditor(markdown, claim.signal) }),
          requestRender: deps.requestRender,
          onStepChange: (nextIndex) => { modal.updateActive(describeQuestionModal(request, nextIndex)) },
        },
      )
      deps.dock.present(panel)
      cancel = () => {
        finish(() => { reject(new UserQuestionError('The user cancelled the question.', 'ASK_CANCELLED')) })
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      const wait = request.wait
      if (wait?.timed === true) {
        void (async () => {
          try {
            for await (const frame of deps.ctx.userQuestions.attachWait(agent, wait.callId, claim.signal)) {
              panel.setRemaining(frame.remainingMs)
              deps.requestRender()
            }
          } catch (error: unknown) {
            // A cancelled or settled timed wait ends the countdown; the panel
            // stays answerable until the user or the signal settles it.
            void error
          }
        })()
      }
    }), describeQuestionModal(request, 0))
  })
}

/**
 * Register the terminal answerer for one-shot approvals.
 * @param deps - interaction values.
 * @param sessionId - the Session this terminal presents, or a getter when replaced in place.
 * @param modal - the shared modal queue.
 * @returns the listener disposer.
 */
export function registerApprovalAnswerer(
  deps: InteractionDeps,
  sessionId: string | (() => string),
  modal: ModalHost,
): () => void {
  return deps.ctx.on('approval/request', (request, next) => {
    const targetId = typeof sessionId === 'function' ? sessionId() : sessionId
    if (request.agent.session.id !== targetId) return next()
    /* v8 ignore next -- the queue stores this closure before the panel assigns the real cancel */
    let cancel = (): void => {}
    const activeLocale = deps.locale?.() ?? 'en'
    const localizedReason = (activeLocale === 'zh' ? request.displayReason?.zh : undefined)
      ?? request.displayReason?.en
      ?? request.reason
    const trimmedReason = localizedReason?.trim() ?? ''
    const statusMessage = trimmedReason === ''
      ? request.toolName
      : `${request.toolName}: ${trimmedReason}`
    return modal.run(() => { cancel() }, () => new Promise<ApprovalOutcome>((resolve) => {
      const state = { settled: false }
      const finish = (outcome: ApprovalOutcome): void => {
        if (state.settled) return
        state.settled = true
        request.signal?.removeEventListener('abort', onAbort)
        deps.dock.dismiss()
        resolve(outcome)
      }
      const onAbort = (): void => { finish('cancelled') }
      const panel = new ApprovalPanel(request.toolName, localizedReason, deps.palette, finish)
      deps.dock.present(panel)
      cancel = () => { finish('cancelled') }
      request.signal?.addEventListener('abort', onAbort, { once: true })
    }), { kind: 'permission', message: statusMessage })
  })
}
