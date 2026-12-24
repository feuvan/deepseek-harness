/**
 * Terminal stderr-notice plugin: while the terminal owns the screen, capture
 * direct `process.stderr.write` lines into transcript notices and restore the
 * original stream on teardown.
 *
 * @module @deepseek-ai/dsh-tui-stderr
 */

import type { TerminalUi } from '@deepseek-ai/dsh-tui'
import { StderrCapture } from './stderr-capture.ts'

/** Owns one terminal screen's stderr redirect. */
export class StderrTuiController {
  private readonly capture: StderrCapture

  /** @param ui - terminal contribution seam. */
  constructor(private readonly ui: TerminalUi) {
    this.capture = new StderrCapture((line) => { this.ui.notice(line) })
  }

  /**
   * Install capture once the interface is ready and restore it on teardown.
   * @returns disposer restoring the stderr stream.
   */
  install(): () => void {
    let active = false
    const stopReady = this.ui.whenReady(() => {
      if (active) return
      active = true
      this.capture.install()
    })
    const stopDispose = this.ui.onDispose(() => {
      if (!active) return
      active = false
      this.capture.uninstall()
    })
    return () => {
      stopDispose()
      stopReady()
      if (active) {
        active = false
        this.capture.uninstall()
      }
    }
  }
}
