/**
 * Terminal configuration plugin: registers `/config` and presents the tabbed
 * configuration dock over `ctx.terminalUi` controls.
 *
 * @module @deepseek-ai/dsh-tui-config
 */

import type { Context } from '@deepseek-ai/cordis'
import { ConfigTuiController } from './controller.ts'

export const name = 'tui-config'

/**
 * Install the configuration surface when the terminal contribution seam exists.
 * @param ctx - plugin context that may carry `terminalUi`.
 */
export function apply(ctx: Context): void {
  ctx.inject(['terminalUi'], (child) => {
    child.effect(() => {
      const ui = child.get('terminalUi')
      /* v8 ignore next -- the injected service is present inside the inject callback */
      if (ui === undefined) return () => {}
      return new ConfigTuiController(ui).install()
    }, 'tui-config: contribution')
  })
}
