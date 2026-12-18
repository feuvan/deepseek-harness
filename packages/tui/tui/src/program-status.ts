/**
 * Program Status Protocol (OSC 7501, rev 0.4) encoder, feature-detection reply
 * parser, and multi-record controller for the terminal front door.
 *
 * The root record (`app=dsh`) reports the main terminal lifecycle (`idle`,
 * `working`, `blocked` with `permission` / `question` / `auth`, `done`,
 * `error`, `clear`), while contributed plugins claim `/`‑segmented child
 * records (`id`) that inherit `app=dsh` and unwind via `state=clear:id=<id>`.
 *
 * @module @deepseek-ai/dsh-tui/program-status
 */

import { TuiError } from './error.ts'

/** Configured emission policy for OSC 7501 sequences. */
export type ProgramStatusMode = 'auto' | 'always' | 'off'

/** Non-clear OSC 7501 record states. */
export type ProgramStatusState = 'idle' | 'working' | 'done' | 'blocked' | 'error'

/** User-action categories accepted when `state` is `'blocked'`. */
export type ProgramStatusBlockedKind = 'permission' | 'question' | 'auth'

/** Outcome of the startup `OSC 7501 ; ?` feature-detection query. */
export type ProgramStatusDetection = 'pending' | 'supported' | 'unsupported'

/** Fixed baseline `state` list defined by OSC 7501 rev 0.4 when a `?` reply omits `states`. */
export const ALL_PROGRAM_STATUS_STATES: readonly ProgramStatusState[] = [
  'idle',
  'working',
  'done',
  'blocked',
  'error',
]

/** Fixed baseline `kind` list defined by OSC 7501 rev 0.4 when a `?` reply omits `kinds`. */
export const ALL_PROGRAM_STATUS_KINDS: readonly ProgramStatusBlockedKind[] = [
  'permission',
  'question',
  'auth',
]

/** Sequence clearing the root record and every child record on the terminal. */
export const PROGRAM_STATUS_CLEAR_ALL = '\x1b]7501;state=clear\x1b\\'

/** Maximum bytes in one complete sequence from `OSC` through `ST`. */
const MAX_SEQUENCE_BYTES = 4096
/** Maximum key length in bytes. */
const MAX_KEY_BYTES = 16
/** Maximum decoded UTF-8 bytes in `msg` (encodes to at most 2732 base64 bytes). */
const MAX_MESSAGE_BYTES = 2048
/** Maximum decoded UTF-8 bytes in `title` (encodes to at most 256 base64 bytes). */
const MAX_TITLE_BYTES = 192
/** Maximum total bytes in `id`. */
const MAX_ID_BYTES = 128
/** Maximum `/`‑separated segments in `id`. */
const MAX_ID_DEPTH = 8
/** Maximum child records retained alongside the root record (64 total, matching the spec floor). */
const MAX_CHILD_RECORDS = 63

const APP_PATTERN = /^[A-Za-z0-9_.+-]{1,32}$/u
const ID_SEGMENT_PATTERN = /^[A-Za-z0-9_.+-]{1,32}$/u
const KEY_PATTERN = /^[a-z]+$/u
const VALUE_PATTERN = /^[A-Za-z0-9_.,+/=-]*$/u
// Matches C0 controls (0x00-0x1f), DEL (0x7f), and C1 controls (0x80-0x9f).
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f-\u009f]/gu
// Matches `OSC 7501 ; ? [: pairs] (BEL | ST)` without embedded BEL or ESC in the body.
const FEATURE_REPLY_PATTERN = /^\x1b\]7501;\s*\?\s*(?::([^\x07\x1b]*))?(?:\x07|\x1b\\)$/u

/** Root-record status report (`app` is included on every non-clear report). */
export type RootProgramStatusReport =
  | { readonly state: 'idle'; readonly app: string; readonly message?: string }
  | { readonly state: 'working'; readonly app: string; readonly message?: string; readonly progress?: number }
  | {
    readonly state: 'blocked'
    readonly app: string
    readonly kind?: ProgramStatusBlockedKind
    readonly message?: string
    readonly progress?: number
  }
  | { readonly state: 'done'; readonly app: string; readonly message?: string }
  | { readonly state: 'error'; readonly app: string; readonly message?: string }
  | { readonly state: 'clear' }

/** Child-record status report addressed by `id` (inherits `app` from the root record). */
export type ChildProgramStatusReport =
  | { readonly state: 'idle'; readonly title?: string; readonly message?: string }
  | { readonly state: 'working'; readonly title?: string; readonly message?: string; readonly progress?: number }
  | {
    readonly state: 'blocked'
    readonly kind?: ProgramStatusBlockedKind
    readonly title?: string
    readonly message?: string
    readonly progress?: number
  }
  | { readonly state: 'done'; readonly title?: string; readonly message?: string }
  | { readonly state: 'error'; readonly title?: string; readonly message?: string }

/** Any wire-level OSC 7501 report (root when `id` is omitted, child when `id` is present). */
export type Osc7501WireReport =
  | (Exclude<RootProgramStatusReport, { readonly state: 'clear' }> & { readonly id?: string; readonly title?: string })
  | (ChildProgramStatusReport & { readonly id: string; readonly app?: string })
  | { readonly state: 'clear'; readonly id?: string }

/** States and blocked kinds advertised by a terminal's `OSC 7501 ; ?` reply. */
export interface ProgramStatusCapabilities {
  /** Accepted non-clear `state` values. */
  readonly states: ReadonlySet<ProgramStatusState>
  /** Accepted `blocked` `kind` values. */
  readonly kinds: ReadonlySet<ProgramStatusBlockedKind>
}

/** Handle owning one claimed child record (`id`); disposing clears the record and releases its id. */
export interface ChildProgramStatusHandle {
  /** Validated `/`‑separated OSC 7501 record path. */
  readonly id: string
  /**
   * Replace the child record's current status.
   * @param status - next status for this child record.
   */
  update(status: ChildProgramStatusReport): void
  /** Emit `state=clear:id=<id>` if active and release the claimed id; safe to call more than once. */
  dispose(): void
}

/** Diagnostic snapshot surfaced by `/terminal`. */
export interface ProgramStatusDiagnostics {
  /** Configured emission mode (`auto`, `always`, or `off`). */
  readonly mode: ProgramStatusMode
  /** Feature-detection outcome on the underlying terminal. */
  readonly detection: ProgramStatusDetection
  /** Whether reports are actively written to the terminal. */
  readonly emitting: boolean
  /** Negotiated `state` values when `detection === 'supported'`. */
  readonly supportedStates: readonly ProgramStatusState[]
  /** Negotiated `kind` values when `detection === 'supported'`. */
  readonly supportedKinds: readonly ProgramStatusBlockedKind[]
  /** Current logical root state, when set. */
  readonly rootState: ProgramStatusState | undefined
  /** Number of active child records currently tracked. */
  readonly childCount: number
}

/**
 * Construct the default rev 0.4 capability set when a `?` reply omits `states` or `kinds`.
 * @returns baseline capabilities containing all rev 0.4 states and kinds.
 */
export function defaultProgramStatusCapabilities(): ProgramStatusCapabilities {
  return {
    states: new Set(ALL_PROGRAM_STATUS_STATES),
    kinds: new Set(ALL_PROGRAM_STATUS_KINDS),
  }
}

/**
 * Replace C0, DEL, and C1 control characters with spaces, collapse runs of
 * whitespace into single spaces, trim, and truncate cleanly on UTF-8 code-point
 * boundaries.
 * @param text - raw untrusted single-line or multi-line label.
 * @param maxUtf8Bytes - hard UTF-8 byte ceiling (`2048` for `msg`, `192` for `title`).
 * @returns sanitized single-line UTF-8 string within `maxUtf8Bytes`.
 */
export function sanitizeProgramStatusText(text: string, maxUtf8Bytes: number): string {
  const collapsed = text.replace(CONTROL_CHAR_PATTERN, ' ').replace(/\s+/gu, ' ').trim()
  if (collapsed === '' || Buffer.byteLength(collapsed, 'utf8') <= maxUtf8Bytes) return collapsed
  let bytes = 0
  let end = 0
  for (const char of collapsed) {
    const size = Buffer.byteLength(char, 'utf8')
    if (bytes + size > maxUtf8Bytes) break
    bytes += size
    end += char.length
  }
  return collapsed.slice(0, end).trimEnd()
}

/**
 * Check whether `id` satisfies the OSC 7501 record-id grammar and size limits
 * (`1..8` `/`‑separated segments of `[A-Za-z0-9_.+-]{1,32}`, at most `128` bytes).
 * @param id - candidate record path.
 * @returns whether `id` is a legal non-root OSC 7501 record id.
 */
export function isValidProgramStatusId(id: string): boolean {
  if (id === '' || Buffer.byteLength(id, 'utf8') > MAX_ID_BYTES) return false
  const segments = id.split('/')
  if (segments.length === 0 || segments.length > MAX_ID_DEPTH) return false
  return segments.every(segment => ID_SEGMENT_PATTERN.test(segment))
}

/**
 * Coerce an arbitrary identifier or display name into one legal OSC 7501 `id`
 * segment (`[A-Za-z0-9_.+-]{1,32}`).
 * @param raw - arbitrary input string.
 * @param fallback - fallback segment when `raw` contains no legal characters; defaults to `'item'`.
 * @returns valid single segment of 1 to 32 ASCII bytes.
 */
export function sanitizeProgramStatusIdSegment(raw: string, fallback = 'item'): string {
  const cleaned = raw
    .replace(/[^A-Za-z0-9_.+-]+/gu, '-')
    .replace(/-+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 32)
    .replace(/-+$/gu, '')
  if (cleaned !== '' && ID_SEGMENT_PATTERN.test(cleaned)) return cleaned
  return ID_SEGMENT_PATTERN.test(fallback) ? fallback : 'item'
}

function isProgramStatusState(value: string): value is ProgramStatusState {
  return (ALL_PROGRAM_STATUS_STATES as readonly string[]).includes(value)
}

function isProgramStatusKind(value: string): value is ProgramStatusBlockedKind {
  return (ALL_PROGRAM_STATUS_KINDS as readonly string[]).includes(value)
}

/**
 * Parse a terminal's `OSC 7501 ; ?` feature-detection reply.
 *
 * Unknown keys and malformed pairs are skipped; repeated keys use last-wins;
 * omitted `states` or `kinds` default to the fixed rev 0.4 baseline sets.
 * @param sequence - complete control string received from the terminal.
 * @returns negotiated capabilities, or `undefined` when `sequence` is not an OSC 7501 `?` reply.
 */
export function parseProgramStatusReply(sequence: string): ProgramStatusCapabilities | undefined {
  const match = FEATURE_REPLY_PATTERN.exec(sequence)
  if (match === null) return undefined
  const body = match[1]
  if (body === undefined || body.trim() === '') return defaultProgramStatusCapabilities()

  const values = new Map<string, string>()
  for (const rawPair of body.split(':')) {
    const eq = rawPair.indexOf('=')
    if (eq < 0) continue
    const key = rawPair.slice(0, eq).trim()
    const value = rawPair.slice(eq + 1).trim()
    if (key === '' || key.length > MAX_KEY_BYTES || !KEY_PATTERN.test(key)) continue
    if (!VALUE_PATTERN.test(value)) continue
    values.set(key, value)
  }

  const rawStates = values.get('states')
  const states = rawStates === undefined
    ? new Set<ProgramStatusState>(ALL_PROGRAM_STATUS_STATES)
    : new Set<ProgramStatusState>(
      rawStates.split(',').map(item => item.trim()).filter(isProgramStatusState),
    )

  const rawKinds = values.get('kinds')
  const kinds = rawKinds === undefined
    ? new Set<ProgramStatusBlockedKind>(ALL_PROGRAM_STATUS_KINDS)
    : new Set<ProgramStatusBlockedKind>(
      rawKinds.split(',').map(item => item.trim()).filter(isProgramStatusKind),
    )

  return { states, kinds }
}

function resolveSupportedState(
  desired: ProgramStatusState,
  capabilities: ProgramStatusCapabilities | undefined,
): ProgramStatusState | undefined {
  if (capabilities === undefined || capabilities.states.has(desired)) return desired
  if (desired === 'done' || desired === 'error') {
    if (capabilities.states.has('idle')) return 'idle'
  }
  if (desired === 'blocked') {
    if (capabilities.states.has('working')) return 'working'
    if (capabilities.states.has('idle')) return 'idle'
  }
  if (desired === 'working' && capabilities.states.has('idle')) return 'idle'
  return undefined
}

/**
 * Encode one OSC 7501 status report as a complete escape sequence (`ESC ] 7501 ; ... ESC \`).
 *
 * Invalid `id` values return `undefined` instead of falling back to the root record.
 * @param report - root or child status report.
 * @param capabilities - optional negotiated terminal capabilities for forward-compatible fallback.
 * @returns complete escape sequence, or `undefined` when `id` is invalid, no fallback state exists, or the sequence exceeds `4096` bytes.
 */
export function formatOsc7501Report(
  report: Osc7501WireReport,
  capabilities?: ProgramStatusCapabilities,
): string | undefined {
  if (report.id !== undefined && !isValidProgramStatusId(report.id)) return undefined
  if (report.state === 'clear') {
    const pairs = ['state=clear']
    if (report.id !== undefined) pairs.push(`id=${report.id}`)
    return `\x1b]7501;${pairs.join(':')}\x1b\\`
  }

  const effectiveState = resolveSupportedState(report.state, capabilities)
  if (effectiveState === undefined) return undefined

  const pairs = [`state=${effectiveState}`]
  if (report.id !== undefined) pairs.push(`id=${report.id}`)
  if (report.app !== undefined && APP_PATTERN.test(report.app)) {
    pairs.push(`app=${report.app}`)
  }
  if (
    effectiveState === 'blocked'
    && report.state === 'blocked'
    && report.kind !== undefined
    && (capabilities === undefined || capabilities.kinds.has(report.kind))
  ) {
    pairs.push(`kind=${report.kind}`)
  }
  if (
    (effectiveState === 'working' || effectiveState === 'blocked')
    && 'progress' in report
    && Number.isFinite(report.progress)
  ) {
    const rounded = Math.round(report.progress)
    if (rounded >= 0 && rounded <= 100) {
      pairs.push(`progress=${String(rounded)}`)
    }
  }
  if ('title' in report) {
    const title = sanitizeProgramStatusText(report.title, MAX_TITLE_BYTES)
    if (title !== '') {
      pairs.push(`title=${Buffer.from(title, 'utf8').toString('base64')}`)
    }
  }
  if (report.message !== undefined) {
    const message = sanitizeProgramStatusText(report.message, MAX_MESSAGE_BYTES)
    if (message !== '') {
      pairs.push(`msg=${Buffer.from(message, 'utf8').toString('base64')}`)
    }
  }

  const sequence = `\x1b]7501;${pairs.join(':')}\x1b\\`
  /* v8 ignore next -- field byte caps bound the encoded sequence to at most 3214 bytes, below the 4096-byte wire ceiling */
  if (Buffer.byteLength(sequence, 'utf8') > MAX_SEQUENCE_BYTES) return undefined
  return sequence
}

/**
 * Stateful OSC 7501 record coordinator for one terminal lifetime: deduplicates
 * consecutive reports per record id, gates emission on `mode` and feature
 * detection, bounds active child records with LRU eviction, and handles clean
 * vs. fatal-error exit semantics.
 */
export class ProgramStatusController {
  private readonly write: (sequence: string) => void
  private modeValue: ProgramStatusMode
  private detectionValue: ProgramStatusDetection = 'pending'
  private capabilities: ProgramStatusCapabilities | undefined
  private root: Exclude<RootProgramStatusReport, { readonly state: 'clear' }> | undefined
  private readonly children = new Map<string, ChildProgramStatusReport>()
  private readonly claimedIds = new Set<string>()
  private readonly emitted = new Map<string, string>()

  /**
   * @param write - writes one encoded OSC 7501 escape sequence to the underlying terminal.
   * @param initialMode - initial emission mode; defaults to `'auto'`.
   */
  constructor(write: (sequence: string) => void, initialMode: ProgramStatusMode = 'auto') {
    this.write = write
    this.modeValue = initialMode
  }

  /**
   * Current configured emission mode.
   * @returns `'auto'`, `'always'`, or `'off'`.
   */
  mode(): ProgramStatusMode {
    return this.modeValue
  }

  /**
   * Whether the terminal explicitly confirmed OSC 7501 support via `OSC 7501 ; ?`
   * (or headless/environment confirmation).
   * @returns `true` once support is confirmed.
   */
  isConfirmedSupported(): boolean {
    return this.detectionValue === 'supported'
  }

  /**
   * Whether OSC 7501 sequences should currently be written to the terminal.
   * @returns `true` in `'always'` mode or in `'auto'` mode after support is confirmed.
   */
  isEmitting(): boolean {
    if (this.modeValue === 'off') return false
    if (this.modeValue === 'always') return true
    return this.detectionValue === 'supported'
  }

  /**
   * Whether non-terminal records (`idle`, `working`, `blocked`, or any child
   * records) are currently live on the terminal and must be cleared on abrupt
   * process exit (`restoreOnExit`). `done` and `error` root records without
   * active children deliberately survive process exit per the specification.
   * @returns whether `restoreOnExit` should emit `state=clear`.
   */
  hasActiveNonTerminalEmission(): boolean {
    if (this.emitted.size === 0) return false
    if (this.emitted.size > 1 || !this.emitted.has('')) return true
    return this.root?.state !== 'done' && this.root?.state !== 'error'
  }

  /**
   * Update the configured emission mode live.
   *
   * Switching from an emitting state to `'off'` clears any previously emitted
   * records on the terminal; switching into an emitting state immediately
   * flushes the current root and child records.
   * @param next - new emission mode.
   */
  setMode(next: ProgramStatusMode): void {
    if (next === this.modeValue) return
    const wasEmitting = this.isEmitting()
    this.modeValue = next
    const nowEmitting = this.isEmitting()
    if (wasEmitting && !nowEmitting) {
      if (this.emitted.size > 0) {
        this.emitted.clear()
        this.write(PROGRAM_STATUS_CLEAR_ALL)
      }
      return
    }
    if (!wasEmitting && nowEmitting) {
      this.flushAll()
    }
  }

  /**
   * Mark the terminal as supporting OSC 7501 and flush any buffered records.
   * @param capabilities - capabilities parsed from the terminal's `?` reply; defaults to the rev 0.4 baseline.
   */
  confirmSupported(capabilities: ProgramStatusCapabilities = defaultProgramStatusCapabilities()): void {
    this.detectionValue = 'supported'
    this.capabilities = capabilities
    if (this.isEmitting()) this.flushAll()
  }

  /** Mark the terminal as not having replied to `OSC 7501 ; ?` before `DA1`. */
  confirmUnsupported(): void {
    if (this.detectionValue === 'supported') return
    this.detectionValue = 'unsupported'
  }

  /**
   * Update the root record (`id` omitted). Passing `{ state: 'clear' }` clears
   * the root record and all child records.
   * @param report - next root record report.
   */
  setRoot(report: RootProgramStatusReport): void {
    if (report.state === 'clear') {
      this.clearAll()
      return
    }
    this.root = report
    if (!this.isEmitting()) return
    this.emitRecord('', report)
  }

  /**
   * Claim one child record (`id`) beneath the root record.
   * @param id - `/`‑separated record path (`1..8` segments of `[A-Za-z0-9_.+-]{1,32}`, max `128` bytes).
   * @param initial - optional initial child report emitted immediately.
   * @returns handle updating the child record and clearing it on disposal.
   * @throws {TuiError} when `id` violates the OSC 7501 grammar or is already claimed.
   */
  registerChild(id: string, initial?: ChildProgramStatusReport): ChildProgramStatusHandle {
    if (!isValidProgramStatusId(id)) {
      throw new TuiError(
        'TUI_INVALID_PROGRAM_STATUS_ID',
        `terminal-ui: invalid OSC 7501 record id "${id}" (expected 1..8 "/" segments of [A-Za-z0-9_.+-]{1,32} within 128 bytes)`,
      )
    }
    if (this.claimedIds.has(id)) {
      throw new TuiError(
        'TUI_PROGRAM_STATUS_ID_EXISTS',
        `terminal-ui: OSC 7501 record id "${id}" is already registered`,
      )
    }
    this.claimedIds.add(id)
    if (initial !== undefined) this.updateChild(id, initial)
    let disposed = false
    return {
      id,
      update: (status) => {
        if (disposed || !this.claimedIds.has(id)) return
        this.updateChild(id, status)
      },
      dispose: () => {
        if (disposed) return
        disposed = true
        this.claimedIds.delete(id)
        this.removeChild(id)
      },
    }
  }

  /**
   * Clear every record (root and all children) on the terminal.
   */
  clearAll(): void {
    this.root = undefined
    this.children.clear()
    const shouldWrite = this.emitted.size > 0 || this.isEmitting()
    this.emitted.clear()
    if (shouldWrite && this.modeValue !== 'off' && (this.modeValue === 'always' || this.detectionValue === 'supported')) {
      this.write(PROGRAM_STATUS_CLEAR_ALL)
    }
  }

  /**
   * Clear all active child records and emit a surviving root `state=error`
   * report right before a fatal exit, per the OSC 7501 exit recommendation.
   * @param message - human-readable failure summary.
   */
  emitFatalError(message: string): void {
    this.children.clear()
    const errorReport: Exclude<RootProgramStatusReport, { readonly state: 'clear' }> = {
      state: 'error',
      app: 'dsh',
      message,
    }
    this.root = errorReport
    if (!this.isEmitting()) return
    const hadChildren = [...this.emitted.keys()].some(key => key !== '')
    if (hadChildren) {
      this.emitted.clear()
      this.write(PROGRAM_STATUS_CLEAR_ALL)
    }
    this.emitRecord('', errorReport)
  }

  /**
   * Snapshot current negotiation and record counts for `/terminal` diagnostics.
   * @returns diagnostic fields.
   */
  diagnostics(): ProgramStatusDiagnostics {
    const caps = this.capabilities ?? defaultProgramStatusCapabilities()
    return {
      mode: this.modeValue,
      detection: this.detectionValue,
      emitting: this.isEmitting(),
      supportedStates: [...caps.states],
      supportedKinds: [...caps.kinds],
      rootState: this.root?.state,
      childCount: this.children.size,
    }
  }

  private updateChild(id: string, status: ChildProgramStatusReport): void {
    if (!this.children.has(id) && this.children.size >= MAX_CHILD_RECORDS) {
      const oldestId = this.children.keys().next().value
      /* v8 ignore next 4 -- children.size >= MAX_CHILD_RECORDS guarantees a non-empty map */
      if (oldestId !== undefined) {
        this.children.delete(oldestId)
        this.emitClearChild(oldestId)
      }
    }
    // Re-insert at the tail so Map iteration order tracks least-recently-updated first.
    this.children.delete(id)
    this.children.set(id, status)
    if (!this.isEmitting()) return
    this.emitRecord(id, { ...status, id })
  }

  private removeChild(id: string): void {
    const existed = this.children.delete(id)
    const wasEmitted = this.emitted.has(id)
    if (!existed && !wasEmitted) return
    this.emitClearChild(id)
  }

  private emitClearChild(id: string): void {
    const wasEmitted = this.emitted.delete(id)
    if (!wasEmitted || !this.isEmitting()) return
    const sequence = formatOsc7501Report({ state: 'clear', id }, this.capabilities)
    /* v8 ignore next -- id was validated by registerChild */
    if (sequence !== undefined) this.write(sequence)
  }

  private emitRecord(key: string, report: Osc7501WireReport): void {
    const sequence = formatOsc7501Report(report, this.capabilities)
    if (sequence === undefined) return
    if (this.emitted.get(key) === sequence) return
    this.emitted.set(key, sequence)
    this.write(sequence)
  }

  private flushAll(): void {
    if (this.root !== undefined) {
      this.emitRecord('', this.root)
    }
    for (const [id, child] of this.children) {
      this.emitRecord(id, { ...child, id })
    }
  }
}
