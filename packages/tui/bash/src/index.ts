/**
 * Terminal Bash-mode plugin: registers the `!` / `!!` composer modes, runs
 * commands through `ctx.shell`, streams output into core transcript Bash
 * blocks, and injects `<user-bash-command>` context in `!` mode.
 *
 * @module @deepseek-ai/dsh-tui-bash
 */

import type { Context } from '@deepseek-ai/cordis'
import { BashTuiController } from './controller.ts'

export const name = 'tui-bash'

/**
 * Install the interactive Bash mode when the terminal contribution seam exists.
 * @param ctx - plugin context that may carry `terminalUi`.
 */
export function apply(ctx: Context): void {
  ctx.inject(['terminalUi'], (child) => {
    child.effect(() => {
      const ui = child.get('terminalUi')
      /* v8 ignore next -- the injected service is present inside the inject callback */
      if (ui === undefined) return () => {}
      return new BashTuiController(child, ui).install()
    }, 'tui-bash: contribution')
  })
}
