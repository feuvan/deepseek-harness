/**
 * Receiver-side Program Status Protocol (OSC 7501, rev 0.4) parser and record
 * store for headless and PTY terminal harnesses.
 *
 * Enforces the terminal-emulator limits, strict base64 UTF-8 decoding, control
 * character rejection, `app` ancestor inheritance, LRU record eviction, and
 * `state=clear` subtree removal so tests validate actual wire output against
 * the specification.
 *
 * @module @deepseek-ai/dsh-terminal-snapshot/osc-7501
 */

/** Non-clear OSC 7501 states stored on a terminal record. */
export type Osc7501State = 'idle' | 'working' | 'done' | 'blocked' | 'error'

/** Blocked reason categories recognized by OSC 7501 rev 0.4. */
export type Osc7501BlockedKind = 'permission' | 'question' | 'auth'

/** One stored OSC 7501 record on the simulated terminal (with inherited `app` resolved on read). */
export interface StoredOsc7501Record {
  /** Current state of the record. */
  readonly state: Osc7501State
  /** Record path; absent on the root record. */
  readonly id?: string
  /** Program identifier, either reported directly on this record or inherited from its nearest ancestor. */
  readonly app?: string
  /** Blocked reason category (`blocked` state only). */
  readonly kind?: Osc7501BlockedKind
  /** Integer percentage `0..100` (`working` and `blocked` states only). */
  readonly progress?: number
  /** Decoded single-line UTF-8 label. */
  readonly title?: string
  /** Decoded single-line UTF-8 status message. */
  readonly message?: string
}

/** One accepted OSC 7501 report event observed on the wire, in arrival order. */
export type ParsedOsc7501Event =
  | ({ readonly state: 'clear'; readonly id?: string })
  | StoredOsc7501Record

/** Result of parsing one OSC 7501 body (`7501 ; <body>`). */
export type Osc7501ParseResult =
  | { readonly type: 'query' }
  | { readonly type: 'report'; readonly event: ParsedOsc7501Event }

const MAX_SEQUENCE_BYTES = 4096
const MAX_KEY_BYTES = 16
const MAX_MSG_ENCODED_BYTES = 2732
const MAX_MSG_DECODED_BYTES = 2048
const MAX_TITLE_ENCODED_BYTES = 256
const MAX_TITLE_DECODED_BYTES = 192
const MAX_APP_BYTES = 32
const MAX_ID_BYTES = 128
const MAX_ID_DEPTH = 8
const DEFAULT_MAX_RECORDS = 256

const KEY_PATTERN = /^[a-z]+$/u
const VALUE_PATTERN = /^[A-Za-z0-9_.,+/=-]*$/u
const APP_PATTERN = /^[A-Za-z0-9_.+-]{1,32}$/u
const ID_SEGMENT_PATTERN = /^[A-Za-z0-9_.+-]{1,32}$/u
const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/u
const FORBIDDEN_CONTROL_PATTERN = /[\u0000-\u001f\u007f-\u009f]/u

const VALID_STATES = new Set<string>(['idle', 'working', 'done', 'blocked', 'error', 'clear'])
const VALID_KINDS = new Set<string>(['permission', 'question', 'auth'])

function isValidRecordId(id: string): boolean {
  if (id === '' || Buffer.byteLength(id, 'utf8') > MAX_ID_BYTES) return false
  const segments = id.split('/')
  if (segments.length > MAX_ID_DEPTH) return false
  return segments.every(segment => ID_SEGMENT_PATTERN.test(segment))
}

function decodeStrictBase64Utf8(encoded: string, maxDecodedBytes: number): string | undefined {
  const unpaddedLength = encoded.replace(/=+$/u, '').length
  if (unpaddedLength % 4 === 1) return undefined
  const padNeeded = (4 - (unpaddedLength % 4)) % 4
  const normalized = `${encoded.replace(/=+$/u, '')}${'='.repeat(padNeeded)}`
  const bytes = Buffer.from(normalized, 'base64')
  if (bytes.byteLength > maxDecodedBytes) return undefined
  let decoded: string
  try {
    decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return undefined
  }
  if (FORBIDDEN_CONTROL_PATTERN.test(decoded)) return undefined
  return decoded
}

/**
 * Parse the body of one `OSC 7501 ; <body> ST` sequence according to the
 * receiver rules in OSC 7501 rev 0.4.
 * @param payload - raw string between `7501;` and `ST` / `BEL`.
 * @param sequenceBytes - total wire byte length from `OSC` through `ST`; defaults to `payload` plus framing bytes.
 * @returns parsed query or report, or `undefined` when the sequence must be discarded whole.
 */
export function parseOsc7501Payload(
  payload: string,
  sequenceBytes = Buffer.byteLength(payload, 'utf8') + 9,
): Osc7501ParseResult | undefined {
  if (sequenceBytes > MAX_SEQUENCE_BYTES) return undefined
  if (payload.trim() === '?') return { type: 'query' }
  // Ignore terminal-to-program `? : ...` replies if echoed into a parser.
  if (/^\s*\?\s*:/u.test(payload)) return undefined

  const pairs = new Map<string, string>()
  for (const rawPair of payload.split(':')) {
    const eq = rawPair.indexOf('=')
    if (eq < 0) continue
    const key = rawPair.slice(0, eq).trim()
    const value = rawPair.slice(eq + 1).trim()
    if (key === '') continue
    if (Buffer.byteLength(key, 'utf8') > MAX_KEY_BYTES) return undefined
    if (!KEY_PATTERN.test(key)) continue
    if ((key === 'msg' || key === 'title') && !BASE64_PATTERN.test(value)) return undefined
    if (!VALUE_PATTERN.test(value)) continue
    if (key === 'msg' && Buffer.byteLength(value, 'utf8') > MAX_MSG_ENCODED_BYTES) return undefined
    if (key === 'title' && Buffer.byteLength(value, 'utf8') > MAX_TITLE_ENCODED_BYTES) return undefined
    if (key === 'app' && Buffer.byteLength(value, 'utf8') > MAX_APP_BYTES) return undefined
    if (key === 'id' && !isValidRecordId(value)) return undefined
    pairs.set(key, value)
  }

  const rawState = pairs.get('state')
  if (rawState === undefined || !VALID_STATES.has(rawState)) return undefined
  const id = pairs.get('id')

  const rawMsg = pairs.get('msg')
  let message: string | undefined
  if (rawMsg !== undefined) {
    message = decodeStrictBase64Utf8(rawMsg, MAX_MSG_DECODED_BYTES)
    if (message === undefined) return undefined
  }

  const rawTitle = pairs.get('title')
  let title: string | undefined
  if (rawTitle !== undefined) {
    title = decodeStrictBase64Utf8(rawTitle, MAX_TITLE_DECODED_BYTES)
    if (title === undefined) return undefined
  }

  if (rawState === 'clear') {
    return {
      type: 'report',
      event: {
        state: 'clear',
        ...(id === undefined ? {} : { id }),
      },
    }
  }

  const state = rawState as Osc7501State
  const rawApp = pairs.get('app')
  const app = rawApp !== undefined && APP_PATTERN.test(rawApp) ? rawApp : undefined

  const rawKind = pairs.get('kind')
  const kind = state === 'blocked' && rawKind !== undefined && VALID_KINDS.has(rawKind)
    ? (rawKind as Osc7501BlockedKind)
    : undefined

  const rawProgress = pairs.get('progress')
  let progress: number | undefined
  if ((state === 'working' || state === 'blocked') && rawProgress !== undefined && /^\d{1,3}$/u.test(rawProgress)) {
    const numeric = Number(rawProgress)
    if (numeric >= 0 && numeric <= 100) progress = numeric
  }

  return {
    type: 'report',
    event: {
      state,
      ...(id === undefined ? {} : { id }),
      ...(app === undefined ? {} : { app }),
      ...(kind === undefined ? {} : { kind }),
      ...(progress === undefined ? {} : { progress }),
      ...(title === undefined || title === '' ? {} : { title }),
      ...(message === undefined || message === '' ? {} : { message }),
    },
  }
}

/**
 * Receiver-side OSC 7501 record table supporting streaming byte chunks, direct
 * xterm OSC payloads, `app` ancestor inheritance, LRU eviction, and `clear`
 * subtree deletion.
 */
export class Osc7501RecordStore {
  private readonly maxRecords: number
  private readonly rawRecords = new Map<string, StoredOsc7501Record>()
  private readonly events: ParsedOsc7501Event[] = []
  private carry = ''

  /**
   * @param maxRecords - hard record ceiling before least-recently-updated eviction; defaults to `256`.
   */
  constructor(maxRecords = DEFAULT_MAX_RECORDS) {
    this.maxRecords = maxRecords
  }

  /**
   * Every accepted OSC 7501 report observed so far, in arrival order.
   * @returns immutable view of accepted events.
   */
  history(): readonly ParsedOsc7501Event[] {
    return this.events
  }

  /**
   * Read one stored record (`''` for root) with ancestor `app` inheritance applied.
   * @param id - record path, or `''` for the root record.
   * @returns resolved record, or `undefined` when absent.
   */
  get(id = ''): StoredOsc7501Record | undefined {
    const record = this.rawRecords.get(id)
    if (record === undefined) return undefined
    if (record.app !== undefined || id === '') return record
    const inheritedApp = this.resolveInheritedApp(id)
    return inheritedApp === undefined ? record : { ...record, app: inheritedApp }
  }

  /**
   * Snapshot every currently active record (`''` for root, path for children)
   * with ancestor `app` inheritance resolved.
   * @returns map of active records keyed by `id` (`''` for root).
   */
  records(): ReadonlyMap<string, StoredOsc7501Record> {
    const out = new Map<string, StoredOsc7501Record>()
    for (const key of this.rawRecords.keys()) {
      const resolved = this.get(key)
      /* v8 ignore next -- key comes from rawRecords.keys() */
      if (resolved !== undefined) out.set(key, resolved)
    }
    return out
  }

  /** Remove all records (for example on terminal `RIS` full reset). */
  reset(): void {
    this.rawRecords.clear()
    this.carry = ''
  }

  /**
   * Apply one raw OSC 7501 body (`7501 ; <payload>`).
   * @param payload - raw payload string after `7501;`.
   * @param sequenceBytes - optional full sequence byte count.
   * @returns parsed query or accepted report, or `undefined` when discarded.
   */
  applyPayload(payload: string, sequenceBytes?: number): Osc7501ParseResult | undefined {
    const parsed = parseOsc7501Payload(payload, sequenceBytes)
    if (parsed === undefined) return undefined
    if (parsed.type === 'query') return parsed
    this.applyEvent(parsed.event)
    return parsed
  }

  /**
   * Scan an arbitrary terminal output chunk for complete `OSC 7501 ; ... ST`
   * sequences (carrying partial OSC sequences across chunk boundaries) and
   * apply each accepted report.
   * @param chunk - raw terminal write data.
   * @returns parsed queries and accepted reports found in `chunk`.
   */
  consumeChunk(chunk: string): readonly Osc7501ParseResult[] {
    if (this.carry === '' && !chunk.includes('\x1b')) return []
    const input = this.carry + chunk
    this.carry = ''
    const results: Osc7501ParseResult[] = []
    let index = 0
    while (index < input.length) {
      const oscStart = input.indexOf('\x1b]', index)
      if (oscStart < 0) {
        if (input.endsWith('\x1b')) this.carry = '\x1b'
        break
      }
      // Find BEL (\x07), ST (\x1b\\), CAN (\x18), SUB (\x1a), or an aborting ESC.
      let cursor = oscStart + 2
      let terminated = false
      while (cursor < input.length) {
        const ch = input[cursor]
        if (ch === '\x07') {
          this.handleOscBody(input.slice(oscStart + 2, cursor), Buffer.byteLength(input.slice(oscStart, cursor + 1), 'utf8'), results)
          index = cursor + 1
          terminated = true
          break
        }
        if (ch === '\x18' || ch === '\x1a') {
          index = cursor + 1
          terminated = true
          break
        }
        if (ch === '\x1b') {
          if (cursor + 1 >= input.length) {
            this.carry = input.slice(oscStart)
            return results
          }
          if (input[cursor + 1] === '\\') {
            this.handleOscBody(input.slice(oscStart + 2, cursor), Buffer.byteLength(input.slice(oscStart, cursor + 2), 'utf8'), results)
            index = cursor + 2
            terminated = true
            break
          }
          // Another escape sequence aborts the unterminated OSC string.
          index = cursor
          terminated = true
          break
        }
        cursor += 1
      }
      if (!terminated) {
        this.carry = input.slice(oscStart)
        return results
      }
    }
    return results
  }

  private handleOscBody(body: string, sequenceBytes: number, out: Osc7501ParseResult[]): void {
    if (!body.startsWith('7501;')) return
    const parsed = this.applyPayload(body.slice(5), sequenceBytes)
    if (parsed !== undefined) out.push(parsed)
  }

  private applyEvent(event: ParsedOsc7501Event): void {
    this.events.push(event)
    if (event.state === 'clear') {
      if (event.id === undefined) {
        this.rawRecords.clear()
        return
      }
      const prefix = `${event.id}/`
      for (const key of [...this.rawRecords.keys()]) {
        if (key === event.id || key.startsWith(prefix)) {
          this.rawRecords.delete(key)
        }
      }
      return
    }
    const key = event.id ?? ''
    if (!this.rawRecords.has(key) && this.rawRecords.size >= this.maxRecords) {
      const oldest = this.rawRecords.keys().next().value
      /* v8 ignore next -- maxRecords >= 1 guarantees a non-empty map */
      if (oldest !== undefined) this.rawRecords.delete(oldest)
    }
    this.rawRecords.delete(key)
    this.rawRecords.set(key, event)
  }

  private resolveInheritedApp(id: string): string | undefined {
    const segments = id.split('/')
    for (let length = segments.length - 1; length >= 1; length -= 1) {
      const ancestor = this.rawRecords.get(segments.slice(0, length).join('/'))
      if (ancestor?.app !== undefined) return ancestor.app
    }
    return this.rawRecords.get('')?.app
  }
}
