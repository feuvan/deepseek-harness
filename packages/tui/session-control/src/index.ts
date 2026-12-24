/**
 * Terminal Session-control plugin: `/new`, `/sessions`, `/resume`, and
 * `/rewind` over `ctx.terminalUi` and the app-shell Session services.
 *
 * @module @deepseek-ai/dsh-tui-session-control
 */

import type { Context } from '@deepseek-ai/cordis'
import { SessionControlController } from './controller.ts'

export type { SessionNew, SessionNewRequest } from './new-session.ts'
export type {
  RewindArgumentResolution,
  RewindCheckpoint,
  RewindRowLabels,
  SessionRewind,
  SessionRewindRequest,
} from './rewind.ts'
export type { SessionOriginHeader } from '@deepseek-ai/dsh-session-lifecycle'

export const name = 'tui-session-control'

/**
 * Install the Session-control commands when the terminal contribution seam exists.
 * @param ctx - plugin context that may carry `terminalUi`.
 */
export function apply(ctx: Context): void {
  ctx.inject(['terminalUi'], (child) => {
    child.effect(() => {
      const ui = child.get('terminalUi')
      /* v8 ignore next -- the injected service is present inside the inject callback */
      if (ui === undefined) return () => {}
      return new SessionControlController(child, ui).install()
    }, 'tui-session-control: contribution')
  })
}
