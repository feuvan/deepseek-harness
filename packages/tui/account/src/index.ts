/**
 * Terminal account plugin: first-run credential setup, browser account
 * sign-in, and the `/account` dock over `ctx.terminalUi`. It owns the
 * DeepSeek account and credential interactions that the presentation core
 * deliberately does not depend on.
 *
 * @module @deepseek-ai/dsh-tui-account
 */

import type { Context } from '@deepseek-ai/cordis'
import { AccountTuiController } from './controller.ts'

export { AccountLoginError } from './account-login.ts'
export type {
  AccountLoginErrorCode,
  AccountLoginOptions,
  AccountLoginPhase,
  AccountLoginResult,
  AccountLoginUpdate,
} from './account-login.ts'

export const name = 'tui-account'

/**
 * Install the account surface when the terminal contribution seam exists.
 * @param ctx - plugin context that may carry `terminalUi`.
 */
export function apply(ctx: Context): void {
  ctx.inject(['terminalUi'], (child) => {
    child.effect(() => {
      const ui = child.get('terminalUi')
      /* v8 ignore next -- the injected service is present inside the inject callback */
      if (ui === undefined) return () => {}
      return new AccountTuiController(child, ui).install()
    }, 'tui-account: contribution')
  })
}
