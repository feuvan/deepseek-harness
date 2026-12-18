/**
 * Terminal acquisition and ownership for the terminal front door: the process
 * terminal is claimed only after an interactive TTY is proven, and every exit
 * path restores it through one idempotent stop.
 *
 * @module @deepseek-ai/dsh-tui/terminal
 */

import {
  ProcessTerminal,
  StdinBuffer,
  TuiAltScreen,
  TuiMainScreen,
  isKeyRelease,
  type ProgramStatus,
  type Terminal,
  type TUI,
} from '@earendil-works/pi-tui'
import { copy } from './copy.ts'
import { TuiError } from './error.ts'
import {
  PROGRAM_STATUS_CLEAR_ALL,
  ProgramStatusController,
  parseProgramStatusReply,
  type ProgramStatusMode,
} from './program-status.ts'

/**
 * DECSET 1007 turns wheel input into arrow keys in the alternate screen.
 * iTerm2 applies that conversion even while mouse reporting is active, so the
 * wheel reaches the composer as Up/Down instead of the transcript as mouse
 * events. Keep it off whenever the alternate screen and mouse capture are
 * enabled; mouse reporting is the authoritative wheel channel there.
 */
const DISABLE_ALT_SCROLL = '\x1b[?1007l'

// Primary Device Attributes (DA1) reply (`CSI ? ... c`) sent after `OSC 7501 ; ?`.
const DEVICE_ATTRIBUTES_REPLY = /^\x1b\[\?[\d;]*c$/u

/** Which renderer the terminal front door owns. */
export type ScreenMode = 'inline' | 'fullscreen'

/** Options accepted when constructing a {@link TerminalSession}. */
export interface CreateTerminalSessionOptions {
  /** Renderer selection; `'inline'` keeps history in the terminal's scrollback. */
  readonly screen?: ScreenMode
  /** Initial OSC 7501 program-status reporting mode; defaults to `'auto'`. */
  readonly programStatus?: ProgramStatusMode
}

/** The terminal surface this plugin owns for one application lifetime. */
export interface TerminalSession {
  /** The renderer the application composes components into. */
  readonly tui: TUI
  /** The underlying terminal the renderer writes to. */
  readonly terminal: Terminal
  /** Multi-record OSC 7501 program-status coordinator for this terminal; optional on lightweight test mocks. */
  readonly programStatus?: ProgramStatusController
  /**
   * Synchronize the terminal's OSC 9;4 progress indicator with active work,
   * suppressing redundant OSC 9;4 keepalive timers once OSC 7501 support is
   * confirmed by the terminal.
   * @param working - whether active non-blocked work is running.
   */
  syncProgress?(working: boolean): void
  /**
   * Install a pre-dispatch input hook for dock surfaces. The hook runs before
   * the renderer's viewport handling, so page keys reach the active dock panel
   * instead of scrolling the transcript behind it.
   * @param interceptor - returns true when the sequence was consumed.
   */
  setInputInterceptor?(interceptor: ((data: string) => boolean) | undefined): void
  /** @returns the primary transcript scroll offset in lines. */
  scrollTop(): number
  /** Scroll the primary transcript viewport by lines. */
  scrollBy(lines: number): void
  /** Scroll the primary transcript viewport to the end. */
  scrollToBottom(): void
  /** @returns whether the transcript follows new output at its end. */
  isFollowingEnd(): boolean
  /** Restore the terminal and retain the final document; safe to call more than once. */
  stop(): void
}

/** Minimal readable stream methods required to observe startup terminal replies. */
export interface HandshakeInputStream {
  on(event: 'data', listener: (chunk: Buffer | string) => void): unknown
  removeListener(event: 'data', listener: (chunk: Buffer | string) => void): unknown
}

/**
 * Observe an input stream during `ProcessTerminal`'s startup `OSC 7501 ; ?` +
 * `DA1` query so `dsh-tui` captures the negotiated `states` and `kinds` before
 * `ProcessTerminal` consumes the reply, detaching immediately once `DA1` or
 * `stop()` settles the handshake.
 * @param controller - OSC 7501 controller receiving the capability decision.
 * @param env - process environment inspected for `PI_PROGRAM_STATUS` and `PI_TUI_ESCAPE_TIMEOUT_MS`.
 * @param inputStream - raw terminal input stream; defaults to `process.stdin`.
 * @returns idempotent disposer detaching the temporary `StdinBuffer` observer.
 */
export function attachProcessProgramStatusHandshake(
  controller: ProgramStatusController,
  env: NodeJS.ProcessEnv = process.env,
  inputStream: HandshakeInputStream = process.stdin,
): () => void {
  const override = env.PI_PROGRAM_STATUS
  if (override === '1') {
    controller.confirmSupported()
    return () => {}
  }
  if (override === '0') {
    controller.confirmUnsupported()
    return () => {}
  }

  let detached = false
  const buffer = new StdinBuffer()
  const onData = (chunk: Buffer | string): void => {
    /* v8 ignore next -- inputStream removes onData synchronously inside detach() */
    if (detached) return
    buffer.process(typeof chunk === 'string' ? chunk : chunk.toString('utf8'))
  }
  const detach = (): void => {
    if (detached) return
    detached = true
    inputStream.removeListener('data', onData)
    buffer.destroy()
  }
  buffer.on('data', (sequence: string) => {
    /* v8 ignore next -- buffer.destroy() stops emitting synchronously inside detach() */
    if (detached) return
    const capabilities = parseProgramStatusReply(sequence)
    if (capabilities !== undefined) {
      controller.confirmSupported(capabilities)
      return
    }
    if (DEVICE_ATTRIBUTES_REPLY.test(sequence)) {
      if (!controller.isConfirmedSupported()) controller.confirmUnsupported()
      detach()
    }
  })
  inputStream.on('data', onData)
  return detach
}

/** Delegating terminal that lets the application intercept input before the renderer sees it. */
class InterceptingTerminal implements Terminal {
  private readonly inner: Terminal
  private readonly interceptor: () => ((data: string) => boolean) | undefined
  private readonly observeHandshake: (() => () => void) | undefined
  private readonly shouldClearStatusOnExit: () => boolean
  private detachHandshake: (() => void) | undefined

  /**
   * @param inner - the terminal the renderer writes to.
   * @param interceptor - reads the current pre-dispatch hook.
   * @param options - optional OSC 7501 startup handshake and exit-restore hooks.
   */
  constructor(
    inner: Terminal,
    interceptor: () => ((data: string) => boolean) | undefined,
    options: {
      readonly observeHandshake?: () => () => void
      readonly shouldClearStatusOnExit: () => boolean
    },
  ) {
    this.inner = inner
    this.interceptor = interceptor
    this.observeHandshake = options.observeHandshake
    this.shouldClearStatusOnExit = options.shouldClearStatusOnExit
  }

  start(onInput: (data: string) => void, onResize: () => void): void {
    this.detachHandshake?.()
    this.detachHandshake = this.observeHandshake?.()
    this.inner.start((data) => {
      // Kitty reports a release after every press. Releases carry the same key
      // identity as the press, so drop them at the input boundary: no dock,
      // shortcut, or editor receives one physical key twice.
      if (isKeyRelease(data)) return
      const intercept = this.interceptor()
      if (intercept?.(data) === true) return
      onInput(data)
    }, onResize)
  }

  stop(): void {
    this.detachHandshake?.()
    this.detachHandshake = undefined
    this.inner.stop()
  }

  restoreOnExit(before: string, after: string): void {
    const clearPrefix = this.shouldClearStatusOnExit() ? PROGRAM_STATUS_CLEAR_ALL : ''
    this.inner.restoreOnExit?.(`${clearPrefix}${before}`, after)
  }

  drainInput(maxMs?: number, idleMs?: number): Promise<void> { return this.inner.drainInput(maxMs, idleMs) }
  write(data: string): void {
    this.inner.write(data)
    // TuiAltScreen enables the alternate screen and mouse reporting in one
    // write. Follow it immediately so iTerm2 cannot keep converting the wheel
    // into arrow keys while mouse capture is active.
    if (data.includes('\x1b[?1049h') || data.includes('\x1b[?1000h')) this.inner.write(DISABLE_ALT_SCROLL)
  }
  get columns(): number { return this.inner.columns }
  get rows(): number { return this.inner.rows }
  get kittyProtocolActive(): boolean { return this.inner.kittyProtocolActive }
  moveBy(lines: number): void { this.inner.moveBy(lines) }
  hideCursor(): void { this.inner.hideCursor() }
  showCursor(): void { this.inner.showCursor() }
  clearLine(): void { this.inner.clearLine() }
  clearFromCursor(): void { this.inner.clearFromCursor() }
  clearScreen(): void { this.inner.clearScreen() }
  setTitle(title: string): void { this.inner.setTitle(title) }
  setProgress(active: boolean): void { this.inner.setProgress(active) }
  setProgramStatus(status: ProgramStatus): void { this.inner.setProgramStatus(status) }
}

/**
 * Prove the process owns an interactive terminal before any screen takeover.
 * @param stdinIsTty - whether stdin is a TTY.
 * @param stdoutIsTty - whether stdout is a TTY.
 * @throws when either stream is not a TTY; the message names the non-interactive alternative.
 */
export function assertInteractiveTerminal(stdinIsTty: boolean | undefined, stdoutIsTty: boolean | undefined): void {
  if (stdinIsTty && stdoutIsTty) return
  throw new TuiError(
    'TUI_NOT_INTERACTIVE',
    'terminal-ui requires an interactive terminal: stdin and stdout must both be TTYs. '
    + 'For non-interactive runs use `dsh --profile headless "<task>"`.',
  )
}

/**
 * Create the renderer over one terminal.
 * @param terminal - the terminal to own; defaults to the process terminal.
 * @param options - renderer and OSC 7501 mode selection; inline keeps history in the terminal's scrollback.
 * @returns the renderer/terminal pair with an idempotent stop.
 */
export function createTerminalSession(
  terminal: Terminal = new ProcessTerminal(),
  options: CreateTerminalSessionOptions = {},
): TerminalSession {
  let interceptor: ((data: string) => boolean) | undefined
  const isProcess = terminal instanceof ProcessTerminal
  const programStatus = new ProgramStatusController((sequence) => {
    wrapped.write(sequence)
  }, options.programStatus ?? 'auto')
  const wrapped = new InterceptingTerminal(terminal, () => interceptor, {
    ...(isProcess ? { observeHandshake: () => attachProcessProgramStatusHandshake(programStatus) } : {}),
    shouldClearStatusOnExit: () => programStatus.hasActiveNonTerminalEmission(),
  })
  if (!isProcess) {
    programStatus.confirmSupported()
  }

  const screen = options.screen ?? 'inline'
  const tui: TUI = screen === 'inline'
    ? new TuiMainScreen(wrapped, false)
    : new TuiAltScreen(wrapped, false, undefined, {
      mouse: true,
      copyOnSelect: true,
      scrollToEndIndicator: () => copy.composer.scrollToEnd,
    })
  let progressActive = false
  let progressInitialized = false
  let stopped = false
  return {
    tui,
    terminal: wrapped,
    programStatus,
    syncProgress: (working) => {
      if (isProcess && programStatus.isConfirmedSupported() && programStatus.mode() !== 'off') {
        if (progressActive) {
          progressActive = false
          wrapped.setProgress(false)
        }
        return
      }
      if (!progressInitialized || working !== progressActive) {
        progressInitialized = true
        progressActive = working
        wrapped.setProgress(working)
      }
    },
    scrollTop: () => tui.mode === 'fullscreen' ? (tui as TuiAltScreen).viewportTop : 0,
    scrollBy: (lines) => { if (tui.mode === 'fullscreen') (tui as TuiAltScreen).scrollBy(lines) },
    scrollToBottom: () => { if (tui.mode === 'fullscreen') (tui as TuiAltScreen).scrollToBottom() },
    isFollowingEnd: () => tui.mode === 'fullscreen' ? (tui as TuiAltScreen).isFollowingOutput : true,
    stop: () => {
      if (stopped) return
      stopped = true
      tui.stop()
    },
    setInputInterceptor: (next) => { interceptor = next },
  }
}
