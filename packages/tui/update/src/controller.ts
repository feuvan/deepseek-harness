/**
 * Terminal update-notice plugin: checks the fork's prebuilt release feed in
 * the background after the interface starts, announces a newer release, and
 * presents `/update` details through `ctx.terminalUi`.
 *
 * @module @deepseek-ai/dsh-tui-update
 */

import { copy } from '@deepseek-ai/dsh-tui/copy'
import { type TerminalUi } from '@deepseek-ai/dsh-tui'
import { checkForTuiUpdate, updateDetailLines, type TuiUpdateCheck } from './update-check.ts'

/** Owns the `/update` command and its background startup check. */
export class UpdateController {
  private result: TuiUpdateCheck | undefined
  private pending: Promise<void> | undefined
  private disposed = false

  /** @param ui - terminal contribution seam. */
  constructor(private readonly ui: TerminalUi) {}

  /**
   * Register the command, schedule the startup check, and return teardown.
   * @returns disposer removing the command and suppressing late reports.
   */
  install(): () => void {
    const disposeCommand = this.ui.registerCommand({
      name: 'update',
      description: copy.commands.update,
      run: () => this.show(),
    })
    const stopReady = this.ui.whenReady(() => { void this.check() })
    return () => {
      this.disposed = true
      stopReady()
      disposeCommand()
    }
  }

  /** Check the release feed once without blocking startup. */
  private async check(): Promise<void> {
    if (this.result !== undefined || this.disposed) return
    if (this.pending !== undefined) return this.pending
    const pending = (async () => {
      const result = await checkForTuiUpdate({ env: process.env })
      if (this.disposed) return
      this.result = result
      if (result.status === 'available') {
        this.ui.notice(`${copy.update.available(result.update.release.version, result.update.command)} ${copy.update.detailsHint}`)
      }
    })().finally(() => { this.pending = undefined })
    this.pending = pending
    await pending
  }

  /** Show the newest release notes or the reason no update is available. */
  private async show(): Promise<void> {
    if (this.disposed) return
    if (this.result === undefined) {
      this.ui.notice(copy.update.checking)
      await this.check()
    }
    const result = this.result
    if (result?.status === 'available') {
      this.ui.showText(copy.update.title(result.update.release.version), updateDetailLines(result.update), 16)
      return
    }
    if (result?.status === 'current') {
      this.ui.notice(copy.update.upToDate)
      return
    }
    if (result?.status === 'unsupported') {
      this.ui.notice(copy.update.unsupported)
      return
    }
    this.ui.notice(copy.update.unavailable)
  }
}
