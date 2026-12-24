/**
 * Terminal stderr-notice plugin: while the terminal owns the screen, capture
 * direct `process.stderr.write` lines into transcript notices and restore the
 * original stream on teardown.
 *
 * @module @deepseek-ai/dsh-tui-stderr
 */

import type { Context } from '@deepseek-ai/cordis'
import { StderrTuiController } from './controller.ts'

export const name = 'tui-stderr'

/**
 * Install stderr capture when the terminal contribution seam exists.
 * @param ctx - plugin context that may carry `terminalUi`.
 */
export function apply(ctx: Context): void {
  ctx.inject(['terminalUi'], (child) => {
    child.effect(() => {
      const ui = child.get('terminalUi')
      /* v8 ignore next -- the injected service is present inside the inject callback */
      if (ui === undefined) return () => {}
      return new StderrTuiController(ui).install()
    }, 'tui-stderr: contribution')
  })
}
