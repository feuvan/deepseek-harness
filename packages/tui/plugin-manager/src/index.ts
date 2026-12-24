/**
 * Terminal plugin-management plugin: registers `/plugin`, presents the
 * Session/Global plugin dock, and drives profile bundle operations through
 * `ctx.pluginManager` over the `ctx.terminalUi` contribution seam.
 *
 * @module @deepseek-ai/dsh-tui-plugin-manager
 */

import type { Context } from '@deepseek-ai/cordis'
import { PluginManagerController } from './controller.ts'

export const name = 'tui-plugin-manager'

/**
 * Install the plugin-management surface when the terminal contribution seam exists.
 * @param ctx - plugin context that may carry `terminalUi`.
 */
export function apply(ctx: Context): void {
  ctx.inject(['terminalUi'], (child) => {
    child.effect(() => {
      const ui = child.get('terminalUi')
      /* v8 ignore next -- the injected service is present inside the inject callback */
      if (ui === undefined) return () => {}
      return new PluginManagerController(child, ui).install()
    }, 'tui-plugin-manager: contribution')
  })
}
