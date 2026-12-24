/**
 * Detect the prebuilt `dsh-tui` installation channel so terminal exit hints
 * name the launcher the user actually installed.
 *
 * @module @deepseek-ai/dsh-tui/installation
 */

import { readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

/** One installer channel that owns an installed prebuilt runtime. */
export type TuiInstallChannel = 'homebrew' | 'github' | 'manual' | 'source' | 'unknown'

/** Installed runtime channel and the release version it came from. */
export interface TuiInstallation {
  /** Installer channel that produced the current executable. */
  readonly channel: TuiInstallChannel
  /** Release version recorded by the installer or Homebrew cellar, when known. */
  readonly version?: string
}

/** Injectable process and filesystem inputs for installation detection. */
export interface InstallationDeps {
  /** Executable path; defaults to the running process. */
  readonly execPath?: string
  /** Text-file reader used for the install stamp. */
  readonly readFile?: (path: string) => string
  /** Path canonicalizer used for the executable. */
  readonly realpath?: (path: string) => string
}

/** Release stamp written by the one-line installer. */
interface ReleaseStamp {
  readonly version?: unknown
  readonly channel?: unknown
}

/**
 * Read the installer stamp beside one executable.
 * @param executable - canonical executable path.
 * @param readFile - text reader.
 * @returns the recorded version, when the stamp is valid.
 */
function readStamp(executable: string, readFile: (path: string) => string): string | undefined {
  try {
    const parsed = JSON.parse(readFile(join(dirname(executable), 'release.json'))) as ReleaseStamp
    return typeof parsed.version === 'string' && parsed.version !== '' ? parsed.version : undefined
  } catch (error: unknown) {
    // A missing or malformed stamp only means the version cannot be compared.
    void error
    return undefined
  }
}

/**
 * Detect which installer owns the running executable and which release it came from.
 * @param deps - injectable executable and filesystem facts.
 * @returns installation channel and release version.
 */
export function detectTuiInstallation(deps: InstallationDeps = {}): TuiInstallation {
  const executable = deps.execPath ?? process.execPath
  if (!/^dsh-tui(?:\.exe)?$/u.test(basename(executable))) return { channel: 'source' }
  const realpath = deps.realpath ?? realpathSync
  let canonical = executable
  try {
    canonical = realpath(executable)
  } catch (error: unknown) {
    // A dangling launcher path still carries the channel name; use it as-is.
    void error
  }
  const celler = canonical.match(/[\\/]Cellar[\\/]dsh-tui[\\/]([^\\/]+)[\\/]/u)
  if (celler?.[1] !== undefined) return { channel: 'homebrew', version: celler[1] }
  const stamp = readStamp(canonical, deps.readFile ?? (path => readFileSync(path, 'utf8')))
  if (stamp !== undefined) return { channel: 'github', version: stamp }
  return { channel: 'manual' }
}

/**
 * Format the shell command that resumes one persisted Session in the terminal.
 * @param sessionId - Session identity to pass to `--resume`.
 * @param deps - injectable executable facts for installation-channel detection.
 * @returns `dsh-tui --resume <id>` for prebuilt installs, otherwise `dsh tui --resume <id>`.
 */
export function formatResumeCommand(sessionId: string, deps: InstallationDeps = {}): string {
  const launcher = detectTuiInstallation(deps).channel === 'source' ? 'dsh tui' : 'dsh-tui'
  return `${launcher} --resume ${sessionId}`
}
