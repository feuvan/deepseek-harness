/**
 * Terminal `/btw` side-question plugin: registers the command, the card above
 * the composer, its read-only question loop, and the activity/keyboard hooks
 * over `ctx.terminalUi`.
 *
 * @module @deepseek-ai/dsh-tui-btw
 */

import type { Context } from '@deepseek-ai/cordis'
import { BtwTuiController } from './controller.ts'

export const name = 'tui-btw'

/**
 * Install `/btw` when the terminal contribution seam exists.
 * @param ctx - plugin context that may carry `terminalUi`.
 */
export function apply(ctx: Context): void {
  ctx.inject(['terminalUi'], (child) => {
    child.effect(() => {
      const ui = child.get('terminalUi')
      /* v8 ignore next -- the injected service is present inside the inject callback */
      if (ui === undefined) return () => {}
      return new BtwTuiController(child, ui).install()
    }, 'tui-btw: contribution')
  })
}
