/**
 * Work-details presentation preferences for the terminal transcript. The
 * modes, collapse timing, folded-reply choice, and process categories mirror
 * the Desktop/Web Chat preferences so the terminal groups and folds a Turn the
 * same way.
 *
 * @module @deepseek-ai/dsh-tui/presentation
 */

import { copy } from './copy.ts'

/** Ordered work-details modes, from least to most detail. */
export const TRANSCRIPT_VIEW_MODES = ['compact', 'standard', 'detailed', 'verbose'] as const

/** One work-details presentation mode. */
export type TranscriptViewMode = typeof TRANSCRIPT_VIEW_MODES[number]

/** Ordered points when a completed Turn folds its work details. */
export const COLLAPSE_TIMINGS = ['completion', 'next-input'] as const

/** When a completed Turn returns to its historical presentation. */
export type CollapseTiming = typeof COLLAPSE_TIMINGS[number]

/** Ordered choices for which Assistant replies stay visible after a Turn folds. */
export const FOLDED_REPLIES = ['all', 'final'] as const

/** Which Assistant replies stay visible while a completed Turn folds its process. */
export type FoldedReplies = typeof FOLDED_REPLIES[number]

/** Default work-details mode, matching Desktop. */
export const DEFAULT_TRANSCRIPT_VIEW: TranscriptViewMode = 'standard'

/** Preserve completion-time folding when no timing preference is saved. */
export const DEFAULT_COLLAPSE_TIMING: CollapseTiming = 'completion'

/** Keep every Assistant reply visible when no folded-reply preference is saved. */
export const DEFAULT_FOLDED_REPLIES: FoldedReplies = 'all'

/** The cycle successor of each work-details mode. */
const NEXT_VIEW: Readonly<Record<TranscriptViewMode, TranscriptViewMode>> = {
  compact: 'standard',
  standard: 'detailed',
  detailed: 'verbose',
  verbose: 'compact',
}

/** Capabilities one resolved presentation choice enables. */
export interface PresentationPolicy {
  /** Active work-details mode. */
  readonly view: TranscriptViewMode
  /** Active collapse timing. */
  readonly collapseTiming: CollapseTiming
  /** Active folded-reply choice. */
  readonly foldedReplies: FoldedReplies
  /** Whether a completed Turn folds its process behind the Turn control. */
  readonly foldCompletedTurns: boolean
  /** Whether historical process groups render collapsed headers, only historical turns, or never. */
  readonly stepGrouping: 'collapsed' | 'history' | 'none'
  /** Whether a running group header appends live tool or reasoning detail. */
  readonly liveProcessDetail: boolean
  /** Whether a settled reasoning block previews its first line. */
  readonly settledReasoningPreview: boolean
  /** Whether program-call rows stay open without a collapse action. */
  readonly programCallsOpen: boolean
}

const POLICIES: Readonly<Record<TranscriptViewMode, Omit<PresentationPolicy, 'collapseTiming' | 'foldedReplies'>>> = {
  compact: {
    view: 'compact',
    foldCompletedTurns: true,
    stepGrouping: 'collapsed',
    liveProcessDetail: false,
    settledReasoningPreview: false,
    programCallsOpen: false,
  },
  standard: {
    view: 'standard',
    foldCompletedTurns: true,
    stepGrouping: 'collapsed',
    liveProcessDetail: true,
    settledReasoningPreview: true,
    programCallsOpen: false,
  },
  detailed: {
    view: 'detailed',
    foldCompletedTurns: true,
    stepGrouping: 'history',
    liveProcessDetail: true,
    settledReasoningPreview: true,
    programCallsOpen: false,
  },
  verbose: {
    view: 'verbose',
    foldCompletedTurns: false,
    stepGrouping: 'none',
    liveProcessDetail: false,
    settledReasoningPreview: true,
    programCallsOpen: true,
  },
}

/**
 * Resolve the presentation policy for one work-details choice.
 * @param view - work-details mode.
 * @param collapseTiming - collapse timing; defaults to completion.
 * @param foldedReplies - folded-reply choice; defaults to every reply.
 * @returns the resolved presentation policy.
 */
export function presentationPolicyFor(
  view: TranscriptViewMode,
  collapseTiming: CollapseTiming = DEFAULT_COLLAPSE_TIMING,
  foldedReplies: FoldedReplies = DEFAULT_FOLDED_REPLIES,
): PresentationPolicy {
  return { ...POLICIES[view], collapseTiming, foldedReplies }
}

/**
 * Read a work-details mode from a mode id or localized mode name.
 * @param raw - raw configuration value or command argument.
 * @returns the matching mode, or undefined for an unknown value.
 */
export function parseTranscriptView(raw: string | undefined): TranscriptViewMode | undefined {
  const value = raw?.trim().toLowerCase()
  if (value === undefined || value === '') return undefined
  for (const mode of TRANSCRIPT_VIEW_MODES) {
    if (mode === value) return mode
    if (copy.workDetails.levels[mode].toLowerCase() === value) return mode
  }
  return undefined
}

/**
 * Advance one work-details mode through the cycle.
 * @param mode - the current mode.
 * @returns the next mode, wrapping after `verbose`.
 */
export function nextTranscriptView(mode: TranscriptViewMode): TranscriptViewMode {
  return NEXT_VIEW[mode]
}

/**
 * Read a collapse timing from its id or localized name.
 * @param raw - raw configuration value or command argument.
 * @returns the matching timing, or undefined for an unknown value.
 */
export function parseCollapseTiming(raw: string | undefined): CollapseTiming | undefined {
  const value = raw?.trim().toLowerCase()
  if (value === undefined || value === '') return undefined
  for (const timing of COLLAPSE_TIMINGS) {
    if (timing === value) return timing
    if (copy.workDetails.collapse.levels[timing].toLowerCase() === value) return timing
  }
  return undefined
}

/**
 * Advance one collapse timing through its cycle.
 * @param timing - the current timing.
 * @returns the other timing.
 */
export function nextCollapseTiming(timing: CollapseTiming): CollapseTiming {
  return timing === 'completion' ? 'next-input' : 'completion'
}

/**
 * Read a folded-reply choice from its id or localized name.
 * @param raw - raw configuration value or command argument.
 * @returns the matching choice, or undefined for an unknown value.
 */
export function parseFoldedReplies(raw: string | undefined): FoldedReplies | undefined {
  const value = raw?.trim().toLowerCase()
  if (value === undefined || value === '') return undefined
  for (const replies of FOLDED_REPLIES) {
    if (replies === value) return replies
    if (copy.workDetails.foldedReplies.levels[replies].toLowerCase() === value) return replies
  }
  return undefined
}

/**
 * Advance one folded-reply choice through its cycle.
 * @param replies - the current choice.
 * @returns the other choice.
 */
export function nextFoldedReplies(replies: FoldedReplies): FoldedReplies {
  return replies === 'all' ? 'final' : 'all'
}

/**
 * The reasoning preview line budget for one work-details mode.
 * Compact hides the settled preview; Standard and Detailed show its first
 * line; Verbose shows the complete block because the terminal has no
 * individual reasoning disclosure.
 * @param view - the work-details mode.
 * @returns the line budget, or `Infinity` for the complete block.
 */
export function reasoningPreviewLines(view: TranscriptViewMode): number {
  switch (view) {
    case 'compact': return 0
    case 'standard':
    case 'detailed': return 1
    case 'verbose': return Number.POSITIVE_INFINITY
  }
}

/** Tool activity categories shared by process group titles. */
export const PROCESS_ACTIVITIES = [
  'read', 'readImage', 'search', 'write', 'edit', 'commands', 'code',
  'webSearch', 'webFetch', 'subagents', 'plan', 'questions', 'tools', 'context',
] as const

/** One tool activity category. */
export type ProcessActivity = typeof PROCESS_ACTIVITIES[number]

/**
 * Classify one tool name into the process activity its group summary counts.
 * @param name - registered tool name.
 * @returns the matching activity category.
 */
export function toolActivity(name: string): ProcessActivity {
  if (name === 'read') return 'read'
  if (name === 'read_image') return 'readImage'
  if (name === 'grep' || name === 'glob' || name.endsWith('_inspect')) return 'search'
  if (name === 'write') return 'write'
  if (name === 'edit' || name === 'apply_patch') return 'edit'
  if (['bash', 'pwsh', 'exec_command', 'write_stdin'].includes(name) || name.startsWith('terminal_')) return 'commands'
  if (name === 'run_code' || name === 'cua_run_code') return 'code'
  if (name === 'web_search') return 'webSearch'
  if (name === 'web_fetch') return 'webFetch'
  if (name === 'subagent' || name.startsWith('subagent_')) return 'subagents'
  if (['todo_write', 'create_goal', 'update_goal', 'get_goal'].includes(name)) return 'plan'
  if (name === 'ask_user_question' || name === 'request_user_input') return 'questions'
  return 'tools'
}

/** One ranked category count used to compose a closed group title. */
export interface ProcessCategoryCount {
  /** Activity category. */
  readonly kind: ProcessActivity
  /** Number of calls in the category. */
  readonly count: number
}

/**
 * Compose a closed group title from its ranked category counts, following the
 * Desktop grouping summary rules.
 * @param counts - ranked category counts.
 * @returns the localized group title.
 */
export function processTitle(counts: readonly ProcessCategoryCount[]): string {
  const labels = counts.slice(0, 3).map(({ kind }) => copy.transcript.done[kind])
  const first = labels[0]
  if (first === undefined) return copy.transcript.done.thinking
  const continuation = (label: string): string => copy.transcript.continuation(label)
  const second = labels[1]
  if (second === undefined) return first
  if (labels.length === 2) return copy.transcript.joinTwo(first, continuation(second))
  const title = [first, ...labels.slice(1).map(continuation)].join(copy.transcript.comma)
  return counts.length > 3 ? copy.transcript.more(title) : title
}

/**
 * Compose an open group's title while no tool is running.
 * @param counts - ranked category counts.
 * @returns the localized next-step title.
 */
export function thinkingTitle(counts: readonly ProcessCategoryCount[]): string {
  const first = counts[0]
  if (first === undefined || first.kind === 'context') return copy.transcript.thinking
  return copy.transcript.thinkingNext(processTitle(counts))
}
