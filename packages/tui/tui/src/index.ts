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
import { TERMINAL_UI_SERVICE } from './contribution.ts'
import { assertInteractiveTerminal } from './terminal.ts'
import { TuiError } from './error.ts'

export { Config } from './config.ts'
export type { BusyEnter } from './config.ts'
export type { TuiModelCatalog, TuiModelRow } from './model-selector.ts'
export type { Palette } from './palette.ts'
export type { CollapseTiming, FoldedReplies, TranscriptViewMode } from './presentation.ts'
export type { LocaleConfig } from './locale.ts'
export { TuiError, type TuiErrorCode } from './error.ts'
export type { InstallationDeps, TuiInstallChannel, TuiInstallation } from './installation.ts'
export type {
  TerminalActivitySource,
  TerminalActivityStatus,
  TerminalComposerAppearance,
  TerminalInputContext,
  TerminalListRow,
  TerminalOutcome,
  TerminalPresentAgentOptions,
  TerminalChildProgramStatus,
  TerminalCommand,
  TerminalDockComponent,
  TerminalOverlayComponent,
  TerminalProgramStatusHandle,
  TerminalUi,
} from './contribution.ts'
export type { ProgramStatusMode } from './program-status.ts'
export type { SessionHandoff } from './handoff.ts'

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
  const contribution = app.createContribution()
  ctx.provide(TERMINAL_UI_SERVICE, contribution)
  ctx.on('loader/volatile-update', () => { app.applyConfig(resolveConfig(config)) })
  ctx.effect(() => () => { app.dispose() }, 'terminal-ui: terminal lifecycle')
  app.start()
}
export type {
  BashMode,
  ParsedBashPrefix,
  SettledUserBash,
  UserBashCardSink,
} from './bash-context.ts'
