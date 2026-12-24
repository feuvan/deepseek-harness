/**
 * Interactive `!` and `!!` Bash execution: unconfined host shell runs with
 * incremental output streaming and `<user-bash-command>` context injection.
 *
 * @module @deepseek-ai/dsh-tui-bash/bash-mode
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { createUserMessage, type MessageId } from '@deepseek-ai/dsh-llm'
import type { ShellExecution, ShellExecutor } from '@deepseek-ai/dsh-shell'
import type {} from '@deepseek-ai/dsh-working-directory'
import { formatBashContextMessage } from '@deepseek-ai/dsh-tui/bash-context'
import { type BashMode, type SettledUserBash, type UserBashCardSink } from '@deepseek-ai/dsh-tui'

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

/** Maximum tail characters retained in the live streaming buffer before settlement. */
const MAX_LIVE_STREAM_CHARS = 65_536

/** Default interval for draining incremental subprocess output into the TUI card. */
const DEFAULT_POLL_INTERVAL_MS = 60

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
