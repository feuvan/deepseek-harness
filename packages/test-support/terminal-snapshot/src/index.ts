/**
 * Shared harness for terminal front doors: a pi-tui-compatible headless
 * terminal, the semantic screen projection that snapshots compare, an OSC 7501
 * receiver record store, and a PTY driver for assembled process acceptance.
 *
 * @module @deepseek-ai/dsh-terminal-snapshot
 */

export { HeadlessTerminal, type HeadlessTerminalOptions } from './headless-terminal.ts'
export {
  Osc7501RecordStore,
  parseOsc7501Payload,
  type Osc7501BlockedKind,
  type Osc7501ParseResult,
  type Osc7501State,
  type ParsedOsc7501Event,
  type StoredOsc7501Record,
} from './osc-7501.ts'
export {
  formatTerminalState, projectTerminalState, terminalStyleViolations,
  type TerminalState, type TerminalStyleRun,
} from './project.ts'
export { PtyProcess, type PtyProcessOptions, type PtyProgramStatusSupport } from './pty-driver.ts'
