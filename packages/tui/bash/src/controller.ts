/**
 * Terminal Bash-mode plugin: registers the `!` / `!!` composer modes, runs
 * commands through `ctx.shell`, streams output into core transcript Bash
 * blocks, and injects `<user-bash-command>` context in `!` mode.
 *
 * @module @deepseek-ai/dsh-tui-bash
 */

import type { Context } from '@deepseek-ai/cordis'
import { matchesKey } from '@earendil-works/pi-tui'
import { copy } from '@deepseek-ai/dsh-tui/copy'
import { parseLeadingBashCommand } from '@deepseek-ai/dsh-tui/bash-context'
import { type BashMode, type TerminalActivityStatus, type TerminalComposerAppearance, type TerminalUi } from '@deepseek-ai/dsh-tui'
import {
  startUserBashCommand,
  type ActiveBashRun,
} from './bash-mode.ts'

/** Owns the `!` / `!!` composer mode and the active user shell run. */
export class BashTuiController {
  private mode: BashMode | null = null
  private active: ActiveBashRun | undefined
  private disposed = false

  /**
   * @param ctx - host context carrying the shell and working-directory services.
   * @param ui - terminal contribution seam.
   */
  constructor(private readonly ctx: Context, private readonly ui: TerminalUi) {}

  /**
   * Register the input, submit, appearance, and activity hooks.
   * @returns disposer cancelling active work and removing every hook.
   */
  install(): () => void {
    const disposers = [
      this.ui.registerInputHandler((data, context) => this.handleInput(data, context)),
      this.ui.registerInterruptHandler(() => this.handleInterrupt()),
      this.ui.registerSubmitHandler(line => this.handleSubmit(line)),
      this.ui.registerComposerAppearance(() => this.appearance()),
      this.ui.registerActivitySource({ status: () => this.activity() }),
      this.ui.onAgentChange(() => { this.reset() }),
      this.ui.onDispose(() => {
        this.disposed = true
        this.reset()
      }),
    ]
    return () => {
      this.disposed = true
      this.reset()
      for (const dispose of disposers.splice(0)) dispose()
    }
  }

  /** Reset composer mode and cancel any active command on Agent replacement. */
  private reset(): void {
    this.mode = null
    this.active?.cancel()
    this.active = undefined
    this.ui.refreshComposerAppearance()
    this.ui.refreshActivity()
    this.ui.requestRender()
  }

  /**
   * Handle composer keys for Bash mode activation and navigation.
   * @param data - raw terminal input.
   * @param context - composer and modal state.
   * @returns whether the input was consumed.
   */
  private handleInput(
    data: string,
    context: { readonly composerEmpty: boolean; readonly modalActive: boolean },
  ): boolean {
    if (context.modalActive) return false
    if (context.composerEmpty) {
      if (data === '!' && this.mode === null) {
        this.setMode('context')
        return true
      }
      if (data === '!' && this.mode === 'context') {
        this.setMode('local')
        return true
      }
      if (matchesKey(data, 'backspace') && this.mode === 'local') {
        this.setMode('context')
        return true
      }
      if (matchesKey(data, 'backspace') && this.mode === 'context') {
        this.setMode(null)
        return true
      }
    }
    if (matchesKey(data, 'escape')) {
      if (this.active !== undefined) {
        this.active.cancel()
        return true
      }
      if (this.mode !== null) {
        this.cancelMode()
        return true
      }
    }
    return false
  }

  /** @returns whether Ctrl+C was consumed by an active command or composer mode. */
  private handleInterrupt(): boolean {
    if (this.active !== undefined) {
      this.active.cancel()
      return true
    }
    if (this.mode !== null) {
      this.cancelMode()
      return true
    }
    return false
  }

  /**
   * Intercept submissions in Bash mode or carrying a leading `!` prefix.
   * @param line - submitted composer line.
   * @returns whether the line was consumed.
   */
  private handleSubmit(line: string): boolean {
    if (this.mode !== null) {
      const mode = this.mode
      this.setMode(null)
      if (line.trim() !== '') {
        const prefix = mode === 'local' ? '!!' : '!'
        this.ui.addHistory(`${prefix}${line}`)
        this.run(mode, line)
      }
      return true
    }
    const prefixed = parseLeadingBashCommand(line)
    if (prefixed !== undefined) {
      this.ui.addHistory(line)
      this.run(prefixed.mode, prefixed.command)
      return true
    }
    return false
  }

  /** @returns composer chrome for the active Bash mode. */
  private appearance(): TerminalComposerAppearance | undefined {
    if (this.mode === 'context') {
      return {
        prompt: `${this.ui.palette.warning('!>')} `,
        borderColor: text => this.ui.palette.warning(text),
        hint: copy.composer.bashContext,
      }
    }
    if (this.mode === 'local') {
      return {
        prompt: `${this.ui.palette.secondary('!!>')} `,
        borderColor: text => this.ui.palette.secondary(text),
        hint: copy.composer.bashLocal,
      }
    }
    return undefined
  }

  /** @returns activity reported while one user command runs. */
  private activity(): TerminalActivityStatus | undefined {
    return this.active === undefined
      ? undefined
      : { state: 'working', message: `$ ${this.active.command}` }
  }

  /**
   * Switch the composer mode.
   * @param mode - next Bash mode, or null for normal mode.
   */
  private setMode(mode: BashMode | null): void {
    this.mode = mode
    this.ui.refreshComposerAppearance()
    this.ui.requestRender()
  }

  /** Clear the draft and leave Bash mode. */
  private cancelMode(): void {
    this.ui.setEditorText('')
    this.setMode(null)
  }

  /**
   * Run one user-initiated command against the host shell.
   * @param mode - `'context'` or `'local'`.
   * @param rawCommand - command text.
   */
  private run(mode: BashMode, rawCommand: string): void {
    const command = rawCommand.trim()
    if (command === '') return
    if (this.active !== undefined) {
      this.ui.notice(copy.bash.busy, 'warning')
      return
    }
    const shell = this.ctx.get('shell')
    if (shell === undefined) {
      this.ui.notice(copy.bash.unavailable, 'warning')
      return
    }
    const card = this.ui.appendUserBashCard(command, mode)
    const run = startUserBashCommand({
      ctx: this.ctx,
      shell,
      agent: this.ui.agent(),
      mode,
      command,
      card,
      recordInjectedMessage: (id) => { this.ui.recordInjectedBashMessage(id) },
      onDone: (settled) => {
        if (this.active === run) this.active = undefined
        if (this.disposed) return
        if (settled.cancelled) {
          this.ui.reportOutcome(undefined)
        } else if (this.ui.agent()?.status !== 'running' && !this.ui.isBusy()) {
          if (settled.exitCode === 0) {
            this.ui.reportOutcome({ state: 'done', message: `$ ${command}` })
          } else {
            const exitDetail = settled.exitCode === null ? '' : ` (exit ${String(settled.exitCode)})`
            this.ui.reportOutcome({ state: 'error', message: `$ ${command}${exitDetail}` })
          }
        }
        this.ui.refreshActivity()
        this.ui.requestRender()
      },
    })
    this.active = run
    this.ui.reportOutcome(undefined)
    this.ui.refreshActivity()
    this.ui.requestRender()
  }
}
