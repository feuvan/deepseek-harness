/**
 * Interactive `!` and `!!` Bash mode for the terminal composer: command-prefix
 * parsing, unconfined host shell execution with incremental output streaming,
 * and `<user-bash-command>` context injection and Session-replay parsing.
 *
 * @module @deepseek-ai/dsh-tui/bash-mode
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { createUserMessage, type MessageId } from '@deepseek-ai/dsh-llm'
import type { ShellExecution, ShellExecutor } from '@deepseek-ai/dsh-shell'
import type {} from '@deepseek-ai/dsh-working-directory'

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

/** Handle to an in-flight user shell execution. */
export interface ActiveBashRun {
  /** Mode of the running command. */
  readonly mode: BashMode
  /** Running command text. */
  readonly command: string
  /** Resolves after the card settles and any context injection completes. */
  readonly done: Promise<void>
  /** Abort and kill the running subprocess; idempotent. */
  cancel(): void
}

/** Inputs required to launch one user shell command. */
export interface StartUserBashOptions {
  /** Host context carrying optional `workingDirectory` state. */
  readonly ctx: Context
  /** Composed host shell executor. */
  readonly shell: ShellExecutor
  /** Presented root Agent receiving context injections in `'context'` mode. */
  readonly agent: Agent | undefined
  /** Whether to inject the settled outcome into Agent context. */
  readonly mode: BashMode
  /** Command text to execute. */
  readonly command: string
  /** Transcript block sink receiving streaming updates and settlement. */
  readonly card: UserBashCardSink
  /** Register an injected `UserMessage` id so live log commit does not duplicate the card. */
  readonly recordInjectedMessage: (id: MessageId) => void
  /** Called once when the run finishes with its settled facts. */
  readonly onDone: (settled: SettledUserBash) => void
  /** Optional output-poll interval in milliseconds (default `60`). */
  readonly pollIntervalMs?: number
}

/** Maximum characters injected into the LLM context per `!` command. */
const MAX_INJECTED_OUTPUT_CHARS = 16_384

/** Maximum tail characters retained in the live streaming buffer before settlement. */
const MAX_LIVE_STREAM_CHARS = 65_536

/** Default interval for draining incremental subprocess output into the TUI card. */
const DEFAULT_POLL_INTERVAL_MS = 60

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
 * Resolve the working directory for a user Bash command, tracking the
 * Session's current working directory before falling back to the Session header
 * or the host process directory.
 * @param ctx - host context carrying the optional `workingDirectory` service.
 * @param agent - presented root Agent, when ready.
 * @returns absolute working directory path.
 */
export function resolveBashWorkdir(ctx: Context, agent: Agent | undefined): string {
  if (agent === undefined) return process.cwd()
  const tracked = ctx.get('workingDirectory')?.get(agent.session)
  if (tracked !== undefined) return tracked
  return agent.session.header.cwd ?? process.cwd()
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
 * Execute one user-initiated `!` or `!!` shell command under full host access,
 * streaming live output to the transcript block and queuing context in `'context'` mode.
 * @param options - execution dependencies and callbacks.
 * @returns active run handle supporting immediate user cancellation.
 */
export function startUserBashCommand(options: StartUserBashOptions): ActiveBashRun {
  const controller = new AbortController()
  let execution: ShellExecution | undefined
  let liveOutput = ''

  const cancel = (): void => {
    if (controller.signal.aborted) return
    controller.abort()
    execution?.kill()
  }

  const drainLive = (active: ShellExecution): void => {
    const chunk = active.readOutput()
    if (chunk.delta === '') return
    liveOutput = appendBoundedTail(liveOutput, chunk.delta, MAX_LIVE_STREAM_CHARS)
    options.card.setOutput(liveOutput)
  }

  const done = (async () => {
    let timer: ReturnType<typeof setInterval> | undefined
    let settled: SettledUserBash
    try {
      const workdir = resolveBashWorkdir(options.ctx, options.agent)
      const spec = options.shell.resolve({
        command: options.command,
        workdir,
        onExpiry: 'none',
        signal: controller.signal,
        sandboxPolicy: { mode: 'danger-full-access', workspaceRoot: workdir },
      })
      const active = await options.shell.execute(spec)
      execution = active
      drainLive(active)
      if (active.status === 'running') {
        timer = setInterval(() => { drainLive(active) }, options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS)
        timer.unref()
      }
      const result = await active.result()
      const output = combineStreams(result.stdout.text, result.stderr.text)
      const spillPath = result.stdout.spillPath ?? result.stderr.spillPath
      settled = {
        mode: options.mode,
        command: options.command,
        output,
        exitCode: result.exitCode,
        signal: result.signal,
        cancelled: controller.signal.aborted || result.aborted,
        ...(spillPath === undefined ? {} : { spillPath }),
      }
    } catch (error: unknown) {
      if (controller.signal.aborted) {
        settled = {
          mode: options.mode,
          command: options.command,
          output: liveOutput,
          exitCode: null,
          signal: null,
          cancelled: true,
        }
      } else {
        const failure = error instanceof Error ? error.message : String(error)
        settled = {
          mode: options.mode,
          command: options.command,
          output: combineStreams(liveOutput, failure),
          exitCode: 1,
          signal: null,
          cancelled: false,
        }
      }
    } finally {
      if (timer !== undefined) clearInterval(timer)
    }

    options.card.settle(settled)
    if (options.mode === 'context' && options.agent !== undefined) {
      const message = createUserMessage({
        content: [{ type: 'text', text: formatBashContextMessage(settled) }],
        source: { kind: 'user' },
      })
      options.recordInjectedMessage(message.id)
      options.agent.inject(message)
    }
    options.onDone(settled)
  })()

  return {
    mode: options.mode,
    command: options.command,
    done,
    cancel,
  }
}

function combineStreams(stdout: string, stderr: string): string {
  const cleanOut = trimTrailingNewline(stdout)
  const cleanErr = trimTrailingNewline(stderr)
  if (cleanOut === '') return cleanErr
  if (cleanErr === '') return cleanOut
  return `${cleanOut}\n${cleanErr}`
}

function trimTrailingNewline(text: string): string {
  return text.endsWith('\n') ? text.slice(0, -1) : text
}

function appendBoundedTail(current: string, delta: string, limit: number): string {
  const combined = current + delta
  if (combined.length <= limit) return combined
  return combined.slice(combined.length - limit)
}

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
