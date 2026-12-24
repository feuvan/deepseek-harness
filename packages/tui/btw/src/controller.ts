/**
 * Terminal `/btw` side-question plugin: registers the command, the card above
 * the composer, its read-only question loop, and the activity/keyboard hooks
 * over `ctx.terminalUi`.
 *
 * @module @deepseek-ai/dsh-tui-btw
 */

import type { Context } from '@deepseek-ai/cordis'
import { matchesKey } from '@earendil-works/pi-tui'
import { copy } from '@deepseek-ai/dsh-tui/copy'
import { createMarkdownTheme } from '@deepseek-ai/dsh-tui/markdown'
import { type TerminalActivityStatus, type TerminalUi } from '@deepseek-ai/dsh-tui'
import { BtwController } from './btw.ts'
import { BtwCard } from './components/btw-card.ts'

/** Owns the `/btw` command, card, and side-question activity. */
export class BtwTuiController {
  private readonly controller = new BtwController(() => { this.sync() })
  private card: BtwCard | undefined
  private visible = false
  private expanded = false

  /**
   * @param ctx - host context carrying LLM, tools, and Session services.
   * @param ui - terminal contribution seam.
   */
  constructor(private readonly ctx: Context, private readonly ui: TerminalUi) {}

  /**
   * Register the command, card, input hooks, and activity source.
   * @returns disposer removing every registration and clearing side-question state.
   */
  install(): () => void {
    const card = new BtwCard({
      controller: this.controller,
      palette: this.ui.palette,
      markdown: createMarkdownTheme(this.ui.palette),
      requestRender: () => { this.sync() },
    })
    this.card = card
    const disposers = [
      this.ui.registerCommand({
        name: 'btw',
        description: copy.commands.btw,
        argumentHint: '<question>',
        run: (argument) => { this.command(argument) },
      }),
      this.ui.registerComposerCard(card),
      this.ui.registerInputHandler((data, context) => {
        if (context.modalActive) return false
        const composerEmpty = context.composerEmpty && !context.composerModeActive
        return card.handleKey(data, composerEmpty)
      }),
      this.ui.registerInputInterceptor((data) => {
        if (matchesKey(data, 'pageUp') || matchesKey(data, 'pageDown')) {
          return card.handleKey(data, false)
        }
        return false
      }),
      this.ui.registerInterruptHandler(() => {
        if (!this.controller.isRunning()) return false
        this.controller.dismissOrCancel()
        return true
      }),
      this.ui.registerActivitySource({ status: () => this.activity() }),
      this.ui.onAgentChange(() => { this.reset() }),
      this.ui.onDispose(() => {
        this.reset()
      }),
    ]
    return () => {
      this.reset()
      for (const dispose of disposers.splice(0)) dispose()
      this.card = undefined
    }
  }

  /** Reset side-question state on Session switch or teardown. */
  private reset(): void {
    this.controller.reset()
    this.sync()
  }

  /** Re-anchor inline layout when the card shrinks, then repaint activity. */
  private sync(): void {
    const visible = this.controller.isVisible()
    const expanded = visible && this.card?.isExpanded === true
    const shrank = (this.visible && !visible) || (this.expanded && !expanded)
    this.visible = visible
    this.expanded = expanded
    if (shrank) this.ui.reanchor()
    this.ui.refreshActivity()
    this.ui.requestRender()
  }

  /** @returns side-question activity while a question streams. */
  private activity(): TerminalActivityStatus | undefined {
    if (!this.controller.isRunning()) return undefined
    const question = this.controller.current()?.question ?? ''
    const message = question === '' ? copy.btw.thinking : `${copy.btw.title}: ${question}`
    return { state: 'working', message }
  }

  /**
   * Start an ephemeral side question, or reopen the latest answer.
   * @param argument - question text, or empty to reopen.
   */
  private command(argument: string | undefined): void {
    const query = argument?.trim() ?? ''
    if (query === '') {
      if (!this.controller.reopen()) this.ui.notice(copy.btw.usage)
      return
    }
    if (this.controller.isRunning()) {
      this.ui.notice(copy.btw.busy)
      return
    }
    const agent = this.ui.agent()
    const selection = this.ui.currentSelection()
    if (agent === undefined || selection === undefined) {
      this.ui.notice(copy.btw.noRoute)
      return
    }
    void this.controller.ask({
      ctx: this.ctx,
      agent,
      selection,
      question: query,
    })
  }
}
