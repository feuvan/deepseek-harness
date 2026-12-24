/**
 * Local contracts for the terminal contribution seam and the palette subset the
 * Agent Teams surface renders with. The package defines them structurally so it
 * needs no dependency on the terminal package or its internals.
 *
 * @module @deepseek-ai/dsh-tui-agent-team/types
 */

import type { Component } from '@earendil-works/pi-tui'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Palette as CorePalette } from '@deepseek-ai/dsh-tui'
/** The terminal palette methods this surface uses. */
export type Palette = Pick<CorePalette, 'heading' | 'accent' | 'inverse' | 'dim' | 'warning' | 'success'>

/** One slash command registered through the seam. */
export interface TeamCommand {
  readonly name: string
  readonly description: string
  run(argument: string | undefined): void | Promise<void>
}

/** A component that owns dock input. */
export interface DockComponent extends Component {
  handleInput(data: string): boolean | void
}

/** Child-record OSC 7501 status payload published for a subagent. */
export type ChildProgramStatus =
  | { readonly state: 'idle'; readonly title?: string; readonly message?: string }
  | { readonly state: 'working'; readonly title?: string; readonly message?: string; readonly progress?: number }
  | {
    readonly state: 'blocked'
    readonly kind?: 'permission' | 'question' | 'auth'
    readonly title?: string
    readonly message?: string
    readonly progress?: number
  }
  | { readonly state: 'done'; readonly title?: string; readonly message?: string }
  | { readonly state: 'error'; readonly title?: string; readonly message?: string }

/** Handle owning one OSC 7501 child status record (`id`). */
export interface ProgramStatusHandle {
  readonly id: string
  update(status: ChildProgramStatus): void
  dispose(): void
}

/** The `ctx.terminalUi` surface this package consumes. */
export interface TerminalUiLike {
  readonly palette: Palette
  readonly locale: 'en' | 'zh'
  /** Subscribe to live locale changes when the seam publishes them. */
  onLocaleChange?(listener: (locale: 'en' | 'zh') => void): () => void
  agent(): Agent | undefined
  requestRender(): void
  registerStrip(component: Component): () => void
  registerCommand(command: TeamCommand): () => void
  registerProgramStatus?(id: string, initial?: ChildProgramStatus): ProgramStatusHandle
  openDock(component: DockComponent, close: () => void): void
  closeDock(): void
  setEditorText(text: string): void
  notice(text: string): void
}
