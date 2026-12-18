/**
 * Spawn a real process under a PTY and read its parsed screen, so an assembled
 * terminal application can be accepted at the process boundary.
 *
 * @module @deepseek-ai/dsh-terminal-snapshot/pty-driver
 */

import type * as NodePty from 'node-pty'
import type { IPty } from 'node-pty'
import type { Terminal as Emulator } from '@xterm/headless'
import { createLazyRequire } from '@deepseek-ai/dsh-lazy-require'
import {
  Osc7501RecordStore,
  type ParsedOsc7501Event,
  type StoredOsc7501Record,
} from './osc-7501.ts'
import { projectTerminalState, type TerminalState } from './project.ts'

const requirePty = createLazyRequire<typeof NodePty>('node-pty', import.meta.url)
const requireHeadless = createLazyRequire<typeof import('@xterm/headless')>('@xterm/headless', import.meta.url)

/** Simulated terminal OSC 7501 support configuration for {@link PtyProcess}. */
export type PtyProgramStatusSupport =
  | boolean
  | {
    /** Advertised `states` list in the `OSC 7501 ; ?` reply; omitted uses the rev 0.4 baseline. */
    readonly states?: readonly string[]
    /** Advertised `kinds` list in the `OSC 7501 ; ?` reply; omitted uses the rev 0.4 baseline. */
    readonly kinds?: readonly string[]
  }

/** How to start one PTY process. */
export interface PtyProcessOptions {
  /** Executable to run. */
  readonly file: string
  /** Arguments passed verbatim. */
  readonly args?: readonly string[]
  /** Working directory. */
  readonly cwd: string
  /** Initial columns; default 100. */
  readonly columns?: number
  /** Initial rows; default 30. */
  readonly rows?: number
  /** Environment overrides merged over the current environment. */
  readonly env?: NodeJS.ProcessEnv
  /** Retained scrollback lines; default 0. */
  readonly scrollback?: number
  /**
   * Whether the simulated terminal replies to `OSC 7501 ; ?` feature detection
   * (and primary Device Attributes `CSI c`); defaults to `true`.
   */
  readonly programStatus?: PtyProgramStatusSupport
}

function formatFeatureReply(support: Exclude<PtyProgramStatusSupport, false>): string {
  if (support === true) {
    return '\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\'
  }
  const pairs = ['?']
  if (support.states !== undefined) pairs.push(`states=${support.states.join(',')}`)
  if (support.kinds !== undefined) pairs.push(`kinds=${support.kinds.join(',')}`)
  return `\x1b]7501;${pairs.join(':')}\x1b\\`
}

/** One child process observed through a PTY and a headless emulator. */
export class PtyProcess {
  private readonly pty: IPty
  private readonly emulator: Emulator
  private readonly osc7501: Osc7501RecordStore
  private readonly done: Promise<{ code: number | null; signal: number | undefined }>
  private disposed = false
  private exitedFlag = false

  private constructor(
    pty: IPty,
    emulator: Emulator,
    osc7501: Osc7501RecordStore,
    done: Promise<{ code: number | null; signal: number | undefined }>,
  ) {
    this.pty = pty
    this.emulator = emulator
    this.osc7501 = osc7501
    this.done = done
    const markExited = (): void => { this.exitedFlag = true }
    /* v8 ignore next -- the exit promise resolves from onExit and never rejects; the rejection handler only keeps the flag conservative. */
    void done.then(markExited, markExited)
  }

  /**
   * Start a process and begin parsing its output.
   * @param options - executable, arguments, cwd, geometry, and simulated OSC 7501 support.
   * @returns the running process handle.
   */
  static start(options: PtyProcessOptions): PtyProcess {
    const { spawn } = requirePty()
    const { Terminal: EmulatorTerminal } = requireHeadless()
    const columns = options.columns ?? 100
    const rows = options.rows ?? 30
    const pty = spawn(options.file, [...(options.args ?? [])], {
      name: 'xterm-256color',
      cols: columns,
      rows,
      cwd: options.cwd,
      env: { ...process.env, ...options.env },
    })
    const emulator = new EmulatorTerminal({ cols: columns, rows, scrollback: options.scrollback ?? 0, allowProposedApi: true })
    const osc7501 = new Osc7501RecordStore()
    const support = options.programStatus ?? true
    const done = new Promise<{ code: number | null; signal: number | undefined }>((resolve) => {
      pty.onExit(({ exitCode, signal }) => { resolve({ code: exitCode, signal }) })
    })
    const instance = new PtyProcess(pty, emulator, osc7501, done)

    emulator.parser.registerOscHandler(7501, (payload) => {
      const parsed = osc7501.applyPayload(payload)
      if (parsed?.type === 'query' && support !== false) {
        instance.replyToChild(formatFeatureReply(support))
      }
      return true
    })
    emulator.parser.registerCsiHandler({ final: 'c' }, (params) => {
      const isPrimaryDa = params.length === 0 || (params.length === 1 && params[0] === 0)
      if (isPrimaryDa && support !== false) {
        instance.replyToChild('\x1b[?62;c')
      }
      return false
    })

    pty.onData((data: string) => { emulator.write(data) })
    return instance
  }

  /** The process exit promise. */
  get exited(): Promise<{ code: number | null; signal: number | undefined }> {
    return this.done
  }

  /**
   * Current root OSC 7501 record stored by the simulated terminal, if any.
   * @returns root status record, or `undefined` when cleared or never reported.
   */
  programStatus(): StoredOsc7501Record | undefined {
    return this.osc7501.get('')
  }

  /**
   * All active OSC 7501 records (`''` for root, path for children) with inherited `app` resolved.
   * @returns active record map.
   */
  programStatusRecords(): ReadonlyMap<string, StoredOsc7501Record> {
    return this.osc7501.records()
  }

  /**
   * Ordered log of every accepted OSC 7501 report received from the PTY child.
   * @returns accepted report history.
   */
  programStatusHistory(): readonly ParsedOsc7501Event[] {
    return this.osc7501.history()
  }

  /**
   * Write raw input into the PTY.
   * @param data - keystrokes or control sequences.
   */
  write(data: string): void {
    this.pty.write(data)
  }

  /**
   * Resize the PTY and its emulator.
   * @param columns - new columns.
   * @param rows - new rows.
   */
  resize(columns: number, rows: number): void {
    this.pty.resize(columns, rows)
    this.emulator.resize(columns, rows)
  }

  /**
   * Read the currently parsed screen.
   * @param options - `full` includes retained scrollback.
   * @returns the projected terminal state.
   */
  screen(options: { full?: boolean } = {}): TerminalState {
    const root = this.osc7501.get('')
    return {
      ...projectTerminalState(this.emulator, options),
      ...(root === undefined ? {} : { programStatus: root.state }),
    }
  }

  /**
   * Wait until a predicate accepts the parsed screen.
   * @param predicate - receives the current screen text.
   * @param timeoutMs - maximum wait before rejecting.
   * @returns the matching state.
   */
  async waitFor(predicate: (screen: string) => boolean, timeoutMs = 10_000): Promise<TerminalState> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const state = this.screen()
      if (predicate(state.lines.join('\n'))) return state
      if (this.exitedFlag) {
        await this.settle()
        const settled = this.screen()
        if (predicate(settled.lines.join('\n'))) return settled
        break
      }
      await new Promise<void>((resolve) => { setTimeout(resolve, 20) })
    }
    const state = this.screen()
    throw new Error(`pty: timed out waiting for screen condition; last screen:\n${state.lines.join('\n')}`)
  }

  /**
   * Wait until the parsed screen contains one text fragment.
   * @param text - fragment to find.
   * @param timeoutMs - maximum wait before rejecting.
   * @returns the matching state.
   */
  waitForText(text: string, timeoutMs = 10_000): Promise<TerminalState> {
    return this.waitFor(screen => screen.includes(text), timeoutMs)
  }

  /**
   * Wait until every retained emulator write parses.
   * @returns a promise resolved at parser quiescence.
   */
  async settle(): Promise<void> {
    await new Promise<void>((resolve) => { this.emulator.write('', () => { resolve() }) })
  }

  /** Terminate the child process and release the emulator. */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    try {
      this.pty.kill()
    /* v8 ignore start -- the child may exit concurrently between the disposed guard and kill() */
    } catch (error: unknown) {
      // The child may already have exited; disposal then only releases the emulator.
      void error
    }
    /* v8 ignore stop */
    this.emulator.dispose()
  }

  private replyToChild(sequence: string): void {
    /* v8 ignore next -- parser callbacks run before teardown or exit settles */
    if (this.disposed || this.exitedFlag) return
    try {
      this.pty.write(sequence)
    /* v8 ignore start -- the PTY master may close asynchronously between child exit and a parser callback */
    } catch (_ptyClosed) {
      // The PTY master may close between child exit and an emulator parser callback.
    }
    /* v8 ignore stop */
  }
}
