/**
 * The terminal front door: a full-screen Cordis plugin over the shared Agent,
 * Session, tool, command, and human-interaction services.
 *
 * @module @deepseek-ai/dsh-tui
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-cmdline'
import type {} from '@deepseek-ai/dsh-session-query'
import type {} from '@deepseek-ai/dsh-user-approval'
import type {} from '@deepseek-ai/dsh-user-questions'
import { resolveConfig, type Config } from './config.ts'
import { resolveLocale } from './locale.ts'
import { setCopyLocale } from './copy.ts'
import { TerminalApp } from './lifecycle.ts'
import { TERMINAL_UI_SERVICE, type TerminalUi } from './contribution.ts'
import { assertInteractiveTerminal } from './terminal.ts'
import { TuiError } from './error.ts'

export { Config } from './config.ts'
export type {
  TerminalChildProgramStatus,
  TerminalCommand,
  TerminalDockComponent,
  TerminalProgramStatusHandle,
  TerminalUi,
} from './contribution.ts'
export type { ProgramStatusMode } from './program-status.ts'
export type { SessionHandoff } from './handoff.ts'
export type { SessionNew, SessionNewRequest } from './new-session.ts'
export type { SessionRewind, SessionRewindRequest } from './rewind.ts'

/** Stable Cordis plugin name. */
export const name = 'terminal-ui'

/** Services the terminal consumes; activation waits for all of them. */
export const inject = [
  'agents',
  'approval',
  'commands',
  'llm',
  'sessionProjections',
  'sessionQuery',
  'sessions',
  'tools',
  'userQuestions',
]

/**
 * Mount the terminal front door. The launcher supplies `ctx.cmdlineArgs` and
 * `ctx.appExit`; the application composition creates the root Agent whose
 * Session identity this row names.
 * @param ctx - plugin context carrying the terminal's services.
 * @param config - validated row configuration.
 * @throws when the process is not attached to an interactive terminal, so the
 * failure is a startup diagnostic rather than a silent downgrade.
 */
export function apply(ctx: Context, config: Config): void {
  const resolved = resolveConfig(config)
  const locale = resolveLocale(resolved.locale)
  setCopyLocale(locale)
  assertInteractiveTerminal(process.stdin.isTTY, process.stdout.isTTY)
  const exit = ctx.get('appExit')
  if (exit === undefined) {
    throw new TuiError('TUI_COMPOSITION_MISSING', 'terminal-ui: the launcher must provide ctx.appExit before the tree mounts')
  }
  const app = new TerminalApp(ctx, resolved, exit)
  const contribution: TerminalUi = {
    palette: app.paletteTable,
    locale,
    agent: () => app.currentAgent(),
    requestRender: () => { app.requestRender() },
    registerStrip: component => app.registerStrip(component),
    registerCommand: command => app.registerCommand(command),
    registerProgramStatus: (id, initial) => app.registerProgramStatus(id, initial),
    openDock: (component, close) => { app.openDock(component, close) },
    closeDock: () => { app.closeDock() },
    setEditorText: (text) => { app.setEditorText(text) },
    notice: (text) => { app.notice(text) },
  }
  ctx.provide(TERMINAL_UI_SERVICE, contribution)
  ctx.on('loader/volatile-update', () => { app.applyConfig(resolveConfig(config)) })
  ctx.effect(() => () => { app.dispose() }, 'terminal-ui: terminal lifecycle')
  app.start()
}
