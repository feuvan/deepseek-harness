/**
 * Terminal presentation configuration for the TUI plugin and the resolved
 * values its runtime uses.
 *
 * @module @deepseek-ai/dsh-tui/config
 */

import z from '@deepseek-ai/schemastery'
import type { Volatile } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { LocaleConfig } from './locale.ts'
import type { ProgramStatusMode } from './program-status.ts'
import type { ScreenMode } from './terminal.ts'
import {
  DEFAULT_COLLAPSE_TIMING, DEFAULT_FOLDED_REPLIES, DEFAULT_TRANSCRIPT_VIEW,
  type CollapseTiming, type FoldedReplies, type TranscriptViewMode,
} from './presentation.ts'
import { TuiError } from './error.ts'

/** Delivery mode plain Enter uses while the presented Agent is running. */
export type BusyEnter = 'queue' | 'steer'

/**
 * Cordis row configuration for the terminal front door. Every deployment-varying
 * presentation choice is a field here; interaction keys and layout constants
 * are part of the terminal contract rather than configuration.
 */
export interface Config {
  /**
   * Exact Session identity of the live root Agent this terminal presents. The
   * application composition creates that Agent before the terminal takes the
   * screen over.
   */
  sessionId: string
  /** Whether rendered text carries ANSI styling. */
  color: boolean
  /** Whether the running footer animates its status sweep and elapsed clock. */
  animation: boolean
  /** Maximum body lines shown for a collapsed tool card. */
  previewLines: number
  /** Transcript blocks kept attached before older history pages back in at the top. */
  windowBlocks: number
  /** How much work detail the transcript shows for tool calls and reasoning. */
  transcriptView: TranscriptViewMode
  /** When a completed Turn folds its work details. */
  collapseTiming: CollapseTiming
  /** Which Assistant replies remain visible when a completed Turn folds. */
  foldedReplies: FoldedReplies
  /** Prefix for the terminal title; the Session title is shown before it. */
  title: string
  /**
   * Interface language: an explicit `en` or `zh`, or `auto` to follow
   * `DSH_LOCALE`, `LC_ALL`, `LC_MESSAGES`, then `LANG`.
   */
  locale: LocaleConfig
  /** Delivery mode plain Enter uses while the presented Agent is running. */
  busyEnter: BusyEnter
  /**
   * OSC 7501 program-status reporting: `auto` emits after the terminal confirms
   * `OSC 7501 ; ?`, `always` emits unconditionally (for example through `tmux`
   * passthrough), and `off` disables emission.
   */
  programStatus: ProgramStatusMode
  /** Renderer ownership: inline keeps history in the terminal scrollback. */
  screen: ScreenMode
}

/**
 * Runtime configuration received by the plugin: live display fields arrive as
 * volatile references, while tests and direct callers may pass plain values.
 */
export interface ConfigInput {
  /** Opaque Session identity the terminal follows. */
  readonly sessionId: string | Volatile<string>
  /** Whether rendered text carries ANSI styling. */
  readonly color: boolean | Volatile<boolean>
  /** Whether the running footer animates its status sweep and elapsed clock. */
  readonly animation: boolean | Volatile<boolean>
  /** Maximum body lines shown for a collapsed tool card. */
  readonly previewLines: number | Volatile<number>
  /** Transcript blocks kept attached before older history pages back in at the top. */
  readonly windowBlocks: number | Volatile<number>
  /** How much work detail the transcript shows for tool calls and reasoning. */
  readonly transcriptView: TranscriptViewMode | Volatile<TranscriptViewMode>
  /** When a completed Turn folds its work details. */
  readonly collapseTiming: CollapseTiming | Volatile<CollapseTiming>
  /** Which Assistant replies remain visible when a completed Turn folds. */
  readonly foldedReplies: FoldedReplies | Volatile<FoldedReplies>
  /** Prefix for the terminal title. */
  readonly title: string | Volatile<string>
  /** Configured interface language, with `auto` still unresolved. */
  readonly locale: LocaleConfig | Volatile<LocaleConfig>
  /** Delivery mode plain Enter uses while the presented Agent is running. */
  readonly busyEnter: BusyEnter | Volatile<BusyEnter>
  /** OSC 7501 program-status reporting mode; optional for direct test callers. */
  readonly programStatus?: ProgramStatusMode | Volatile<ProgramStatusMode> | undefined
  /** Renderer ownership; a committed change remounts the terminal surface. */
  readonly screen: ScreenMode | Volatile<ScreenMode>
}

/** Validated schema for {@link Config}; every field except the fixed Session identity and `screen` is live. */
export const Config = z.object({
  sessionId: z.string().min(1),
  color: z.boolean().default(true).volatile(),
  animation: z.boolean().default(true).volatile(),
  previewLines: z.number().step(1).min(1).max(200).default(10).volatile(),
  windowBlocks: z.number().step(1).min(20).max(5000).default(200).volatile(),
  transcriptView: z.union([z.const('compact'), z.const('standard'), z.const('detailed'), z.const('verbose')]).default(DEFAULT_TRANSCRIPT_VIEW).volatile(),
  collapseTiming: z.union([z.const('completion'), z.const('next-input')]).default(DEFAULT_COLLAPSE_TIMING).volatile(),
  foldedReplies: z.union([z.const('all'), z.const('final')]).default(DEFAULT_FOLDED_REPLIES).volatile(),
  title: z.string().default('DeepSeek Harness').volatile(),
  locale: z.union([z.const('en'), z.const('zh'), z.const('auto')]).default('auto').volatile(),
  busyEnter: z.union([z.const('queue'), z.const('steer')]).default('queue').volatile(),
  programStatus: z.union([z.const('auto'), z.const('always'), z.const('off')]).default('auto').volatile(),
  screen: z.union([z.const('inline'), z.const('fullscreen')]).default('inline'),
})

/** Immutable runtime values resolved once when the plugin activates. */
export interface ResolvedConfig {
  /** Opaque Session identity the terminal follows. */
  readonly sessionId: SessionId
  /** Whether rendered text carries ANSI styling. */
  readonly color: boolean
  /** Whether the running footer animates its status sweep and elapsed clock. */
  readonly animation: boolean
  /** Maximum body lines shown for a collapsed tool card. */
  readonly previewLines: number
  /** Transcript blocks kept attached before older history pages back in at the top. */
  readonly windowBlocks: number
  /** How much work detail the transcript shows for tool calls and reasoning. */
  readonly transcriptView: TranscriptViewMode
  /** When a completed Turn folds its work details. */
  readonly collapseTiming: CollapseTiming
  /** Which Assistant replies remain visible when a completed Turn folds. */
  readonly foldedReplies: FoldedReplies
  /** Prefix for the terminal title. */
  readonly title: string
  /** Configured interface language, with `auto` still unresolved. */
  readonly locale: LocaleConfig
  /** Delivery mode plain Enter uses while the presented Agent is running. */
  readonly busyEnter: BusyEnter
  /** OSC 7501 program-status reporting mode. */
  readonly programStatus: ProgramStatusMode
  /** Renderer ownership: inline keeps history in the terminal scrollback. */
  readonly screen: ScreenMode
}

/**
 * Read one configuration value, whether plain or a volatile reference.
 * @param value - configured value.
 * @returns the current plain value.
 */
function readValue<T>(value: T | Volatile<T>): T {
  if (typeof value === 'object' && value !== null && 'get' in value) return value.get() as T
  return value
}

/**
 * Validate and freeze the runtime view of one row configuration.
 * @param config - validated plugin configuration, with live fields possibly volatile.
 * @returns the immutable runtime configuration.
 * @throws when `sessionId` is empty after trimming, which no composition can present.
 */
export function resolveConfig(config: ConfigInput): ResolvedConfig {
  const sessionId = readValue(config.sessionId).trim()
  if (sessionId === '') throw new TuiError('TUI_INVALID_CONFIG', 'terminal-ui: sessionId must not be blank')
  return Object.freeze({
    sessionId: brandString<SessionId>(sessionId),
    color: readValue(config.color),
    animation: readValue(config.animation),
    previewLines: readValue(config.previewLines),
    windowBlocks: readValue(config.windowBlocks),
    transcriptView: readValue(config.transcriptView),
    collapseTiming: readValue(config.collapseTiming),
    foldedReplies: readValue(config.foldedReplies),
    title: readValue(config.title),
    locale: readValue(config.locale),
    busyEnter: readValue(config.busyEnter),
    programStatus: config.programStatus === undefined ? 'auto' : readValue(config.programStatus),
    screen: readValue(config.screen),
  })
}
