/**
 * Durable `<user-bash-command>` envelope protocol shared by the terminal
 * Bash plugin, transcript replay, and rewind checkpoint extraction.
 *
 * @module @deepseek-ai/dsh-tui/bash-context
 */


/**
 * Composer Bash sub-modes:
 * - `'context'` (`!`): runs on the host and queues the outcome into Agent context.
 * - `'local'` (`!!`): runs on the host and stays terminal-local only.
 */
export type BashMode = 'context' | 'local'

/** Parsed leading `!` or `!!` command prefix from a raw submitted line. */
export interface ParsedBashPrefix {
  /** Selected Bash sub-mode. */
  readonly mode: BashMode
  /** Command body after stripping the leading `!` or `!!` marker. */
  readonly command: string
}

/** Settled outcome of one user-invoked `!` or `!!` shell command. */
export interface SettledUserBash {
  /** Mode the command ran under. */
  readonly mode: BashMode
  /** Executed shell command text. */
  readonly command: string
  /** Combined stdout and stderr text. */
  readonly output: string
  /** Process exit code, or null when terminated by signal or cancelled. */
  readonly exitCode: number | null
  /** Terminating signal when killed externally. */
  readonly signal: NodeJS.Signals | null
  /** Whether the user cancelled the running command (Esc or Ctrl+C). */
  readonly cancelled: boolean
  /** Disk spill file path when output exceeded the executor's capture budget. */
  readonly spillPath?: string
}

/** Live transcript sink updated while a user shell command runs. */
export interface UserBashCardSink {
  /**
   * Push incremental combined output while the process is running.
   * @param output - accumulated live output text.
   */
  setOutput(output: string): void
  /**
   * Finalize the block with its settled exit status and output.
   * @param settled - settled command facts.
   */
  settle(settled: SettledUserBash): void
}

/** Maximum characters injected into the LLM context per `!` command. */
const MAX_INJECTED_OUTPUT_CHARS = 16_384

const ENVELOPE_PREFIX = '<user-bash-command'
const ENVELOPE_SUFFIX = '\n</user-bash-command>'

/**
 * Parse a leading `!` or `!!` command prefix when a line is submitted from
 * normal mode (for example recalled from `↑` history or pasted directly).
 * @param line - submitted composer text.
 * @returns the mode and command body, or undefined when the line has no `!` prefix.
 */
export function parseLeadingBashCommand(line: string): ParsedBashPrefix | undefined {
  if (line.startsWith('!!')) {
    return { mode: 'local', command: line.slice(2).trim() }
  }
  if (line.startsWith('!')) {
    return { mode: 'context', command: line.slice(1).trim() }
  }
  return undefined
}

/**
 * Format a settled `'context'`-mode Bash execution as a `<user-bash-command>`
 * envelope suitable for `agent.inject(...)` and lossless Session replay.
 * @param settled - settled command facts.
 * @returns formatted envelope text.
 */
export function formatBashContextMessage(settled: SettledUserBash): string {
  const attrs: string[] = []
  if (settled.cancelled) {
    attrs.push('status="cancelled"')
  } else if (settled.exitCode !== null) {
    attrs.push(`exit="${String(settled.exitCode)}"`)
  } else if (settled.signal !== null) {
    attrs.push(`signal="${escapeAttr(settled.signal)}"`)
  }
  const commandLines = settled.command.split('\n')
  if (commandLines.length > 1) {
    attrs.push(`cmd-lines="${String(commandLines.length)}"`)
  }
  if (settled.spillPath !== undefined) {
    attrs.push(`spill="${escapeAttr(settled.spillPath)}"`)
  }
  const boundedOutput = boundInjectedOutput(settled.output, settled.spillPath)
  const attrSuffix = attrs.length === 0 ? '' : ` ${attrs.join(' ')}`
  const bodyLines = [`$ ${settled.command}`]
  if (boundedOutput !== '') bodyLines.push(boundedOutput)
  return `<user-bash-command${attrSuffix}>\n${bodyLines.join('\n')}\n</user-bash-command>`
}

/**
 * Parse a `<user-bash-command>` envelope back into settled Bash facts when
 * replaying a stored Session log.
 * @param text - user message text content.
 * @returns settled Bash facts, or undefined when the message is an ordinary prompt.
 */
export function parseBashContextMessage(text: string): SettledUserBash | undefined {
  if (!text.startsWith(ENVELOPE_PREFIX) || !text.endsWith(ENVELOPE_SUFFIX)) return undefined
  const headerEnd = text.indexOf('>\n', ENVELOPE_PREFIX.length)
  if (headerEnd < 0 || headerEnd + 2 > text.length - ENVELOPE_SUFFIX.length) return undefined
  const rawAttrs = text.slice(ENVELOPE_PREFIX.length, headerEnd)
  if (rawAttrs.includes('\n')) return undefined
  const rawBody = text.slice(headerEnd + 2, text.length - ENVELOPE_SUFFIX.length)
  const attrs = parseEnvelopeAttributes(rawAttrs)
  const lines = rawBody.split('\n')
  const first = lines[0]
  if (first === undefined || !first.startsWith('$ ')) return undefined
  const parsedCount = Number(attrs.get('cmd-lines') ?? '1')
  const cmdLineCount = Number.isSafeInteger(parsedCount) && parsedCount >= 1 ? parsedCount : 1
  if (lines.length < cmdLineCount) return undefined
  const commandHead = first.slice(2)
  const commandRest = lines.slice(1, cmdLineCount)
  const command = [commandHead, ...commandRest].join('\n')
  const output = lines.slice(cmdLineCount).join('\n')
  const cancelled = attrs.get('status') === 'cancelled'
  const exitAttr = attrs.get('exit')
  let exitCode: number | null = null
  if (exitAttr !== undefined && exitAttr !== '') {
    const parsedExit = Number(exitAttr)
    if (Number.isInteger(parsedExit)) exitCode = parsedExit
  }
  const signalAttr = attrs.get('signal')
  const signal = signalAttr !== undefined && signalAttr !== '' ? (signalAttr as NodeJS.Signals) : null
  const spillPath = attrs.get('spill')
  return {
    mode: 'context',
    command,
    output,
    exitCode,
    signal,
    cancelled,
    ...(spillPath === undefined || spillPath === '' ? {} : { spillPath }),
  }
}

/**
 * Bound injected user Bash output and name the spill file when truncated.
 * @param output - combined command output.
 * @param spillPath - disk spill file path, when the executor spilled output.
 * @returns bounded output text.
 */
function boundInjectedOutput(output: string, spillPath: string | undefined): string {
  if (output.length <= MAX_INJECTED_OUTPUT_CHARS) return output
  const head = output.slice(0, MAX_INJECTED_OUTPUT_CHARS)
  const suffix = spillPath === undefined
    ? '\n… [output truncated]'
    : `\n… [output truncated; full output: ${spillPath}]`
  return `${head}${suffix}`
}

function parseEnvelopeAttributes(rawAttrs: string): Map<string, string> {
  const attrs = new Map<string, string>()
  let cursor = 0
  while (cursor < rawAttrs.length) {
    while (cursor < rawAttrs.length && rawAttrs[cursor] === ' ') cursor += 1
    const eq = rawAttrs.indexOf('="', cursor)
    if (eq < 0) break
    const key = rawAttrs.slice(cursor, eq)
    const close = rawAttrs.indexOf('"', eq + 2)
    if (close < 0) break
    attrs.set(key, unescapeAttr(rawAttrs.slice(eq + 2, close)))
    cursor = close + 1
  }
  return attrs
}

function escapeAttr(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;')
}

function unescapeAttr(value: string): string {
  return value.replaceAll('&quot;', '"').replaceAll('&amp;', '&')
}
