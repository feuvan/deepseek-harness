/**
 * Terminal update-notice plugin: checks the fork's prebuilt release feed in
 * the background after the interface starts, announces a newer release, and
 * presents `/update` details through `ctx.terminalUi`.
 *
 * @module @deepseek-ai/dsh-tui-update
 */

import type { Context } from '@deepseek-ai/cordis'
import { UpdateController } from './controller.ts'

export const name = 'tui-update'

/**
 * Install update reporting when the terminal contribution seam exists.
 * @param ctx - plugin context that may carry `terminalUi`.
 */
export function apply(ctx: Context): void {
  ctx.inject(['terminalUi'], (child) => {
    child.effect(() => {
      const ui = child.get('terminalUi')
      /* v8 ignore next -- the injected service is present inside the inject callback */
      if (ui === undefined) return () => {}
      return new UpdateController(ui).install()
    }, 'tui-update: contribution')
  })
}
