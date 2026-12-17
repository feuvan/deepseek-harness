/**
 * External `$VISUAL` / `$EDITOR` viewer for long Markdown documents (such as a
 * pending plan review): writes the Markdown to a private temporary `.md` file,
 * suspends terminal raw mode while the editor runs with inherited stdio, and
 * restores the terminal and deletes the temporary directory on exit.
 *
 * @module @deepseek-ai/dsh-tui/external-editor
 */

import { spawn } from 'node:child_process'
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TuiError } from './error.ts'

/** Parsed editor executable and fixed flags before the target file path. */
export interface ParsedEditorCommand {
  /** Executable name or path. */
  readonly command: string
  /** Fixed flags parsed from `$VISUAL` or `$EDITOR`. */
  readonly args: readonly string[]
}

/** Minimal child-process contract needed to await or terminate an external editor. */
export interface EditorChildProcess {
  /** Subscribe to a process spawn error. */
  on(event: 'error', listener: (error: Error) => void): unknown
  /** Subscribe to process termination. */
  on(event: 'close', listener: (code: number | null) => void): unknown
  /** Send a signal to terminate the running editor. */
  kill(signal?: NodeJS.Signals | number): boolean
}

/** Injectable seams for {@link openMarkdownInExternalEditor}. */
export interface ExternalEditorOptions {
  /** Environment dictionary searched for `VISUAL` then `EDITOR`. */
  readonly env?: Readonly<Record<string, string | undefined>>
  /** Host platform used to choose the fallback editor (`notepad` on `win32`, `vi` elsewhere). */
  readonly platform?: NodeJS.Platform
  /** Release terminal raw mode and alternate-screen ownership before spawning the editor. */
  readonly suspend?: () => void
  /** Reclaim terminal ownership and repaint after the editor exits. */
  readonly resume?: () => void
  /** Optional cancellation signal that terminates an open editor subprocess. */
  readonly signal?: AbortSignal
  /** Process spawner override used by unit tests; defaults to `node:child_process.spawn`. */
  readonly spawnProcess?: (command: string, args: readonly string[]) => EditorChildProcess
}

/**
 * Split a `$VISUAL` / `$EDITOR` specification (for example `code --wait` or
 * `"/Applications/Sublime Text.app/Contents/SharedSupport/bin/subl" -w`) into
 * an executable and argument vector without invoking a shell.
 *
 * @param spec - raw editor command string.
 * @param platform - target platform; backslash escapes apply outside Windows paths unless inside double quotes before `"` or `\`.
 * @returns parsed command and arguments, or `undefined` when `spec` has no tokens.
 */
export function parseEditorCommand(
  spec: string,
  platform: NodeJS.Platform = process.platform,
): ParsedEditorCommand | undefined {
  const tokens: string[] = []
  let current = ''
  let inToken = false
  let quote: '\'' | '"' | null = null

  for (let index = 0; index < spec.length; index += 1) {
    const ch = spec.charAt(index)
    if (quote === '\'') {
      if (ch === '\'') quote = null
      else current += ch
      continue
    }
    if (quote === '"') {
      if (ch === '"') {
        quote = null
      } else if (ch === '\\' && index + 1 < spec.length) {
        const next = spec.charAt(index + 1)
        if (next === '"' || next === '\\' || platform !== 'win32') {
          current += next
          index += 1
        } else {
          current += ch
        }
      } else {
        current += ch
      }
      continue
    }
    if (ch === '\'' || ch === '"') {
      quote = ch
      inToken = true
      continue
    }
    if (ch === '\\' && platform !== 'win32' && index + 1 < spec.length) {
      current += spec.charAt(index + 1)
      inToken = true
      index += 1
      continue
    }
    if (ch === ' ' || ch === '\t') {
      if (inToken) {
        tokens.push(current)
        current = ''
        inToken = false
      }
      continue
    }
    current += ch
    inToken = true
  }
  if (inToken) tokens.push(current)
  const first = tokens[0]
  if (first === undefined || first === '') return undefined
  return { command: first, args: tokens.slice(1) }
}

/**
 * Resolve the effective editor command from `VISUAL`, `EDITOR`, or the platform fallback.
 *
 * @param env - environment variables to consult.
 * @param platform - host platform.
 * @returns parsed executable and arguments.
 */
export function resolveEditorCommand(
  env: Readonly<Record<string, string | undefined>> = process.env,
  platform: NodeJS.Platform = process.platform,
): ParsedEditorCommand {
  const configured = env.VISUAL?.trim() || env.EDITOR?.trim() || ''
  const parsed = configured === '' ? undefined : parseEditorCommand(configured, platform)
  if (parsed !== undefined) return parsed
  return { command: platform === 'win32' ? 'notepad' : 'vi', args: [] }
}

/**
 * Write `markdown` to a private temporary file, open it in `$VISUAL` / `$EDITOR`
 * with inherited terminal stdio, and restore the TUI afterwards.
 *
 * @param markdown - Markdown document to display.
 * @param options - terminal suspend/resume hooks, signal, and process seams.
 * @throws Error when spawning fails or the editor exits with a non-zero status.
 */
export async function openMarkdownInExternalEditor(
  markdown: string,
  options: ExternalEditorOptions = {},
): Promise<void> {
  if (options.signal?.aborted === true) return
  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  const { command, args } = resolveEditorCommand(env, platform)
  const spawnProcess = options.spawnProcess ?? ((cmd: string, argv: readonly string[]) =>
    spawn(cmd, [...argv], { stdio: 'inherit' }))

  const directory = await mkdtemp(join(tmpdir(), 'dsh-tui-plan-'))
  const filePath = join(directory, 'plan.md')
  try {
    await writeFile(filePath, markdown.endsWith('\n') ? markdown : `${markdown}\n`, { encoding: 'utf8', mode: 0o600 })
    // Enforce read-only permissions so accidental edits inside the viewer are flagged by the editor.
    await chmod(filePath, 0o400)
    options.suspend?.()
    try {
      await new Promise<void>((resolve, reject) => {
        let settled = false
        const child = spawnProcess(command, [...args, filePath])
        const onAbort = (): void => {
          child.kill('SIGTERM')
        }
        const cleanup = (): void => {
          options.signal?.removeEventListener('abort', onAbort)
        }
        options.signal?.addEventListener('abort', onAbort, { once: true })
        child.on('error', (error: Error) => {
          if (settled) return
          settled = true
          cleanup()
          reject(error)
        })
        child.on('close', (code: number | null) => {
          if (settled) return
          settled = true
          cleanup()
          if (code !== null && code !== 0 && options.signal?.aborted !== true) {
            reject(new TuiError('TUI_EXTERNAL_EDITOR_FAILED', `${command} exited with status ${String(code)}`))
            return
          }
          resolve()
        })
      })
    } finally {
      options.resume?.()
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}
