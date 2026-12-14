/**
 * Conversation rewind checkpoints and the app-shell rewind contract.
 *
 * The terminal extracts user-turn checkpoints from the presented Session's
 * durable event log and delegates Agent replacement to the app shell's
 * {@link SessionRewind} service so the presentation layer never owns Agent
 * construction or disposal directly.
 *
 * @module @deepseek-ai/dsh-tui/rewind
 */

import type { Agent, ModelSelection } from '@deepseek-ai/dsh-agent'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { SessionEvent, SessionId, SessionOrigin, SessionSeq, TurnEndReason } from '@deepseek-ai/dsh-session'
import { parseBashContextMessage } from './bash-mode.ts'

/** Stable service key the app shell provides and the terminal consumes for `/rewind`. */
export const SESSION_REWIND_SERVICE = 'terminalSessionRewind'

/** Parameters describing one conversation rewind transition. */
export interface SessionRewindRequest {
  /** Exact persisted identity of the presented Session being rewound. */
  readonly sourceSessionId: SessionId
  /**
   * Inclusive source event `seq` the rewind child inherits through, or `null`
   * when rewinding the first user turn back to an empty Session.
   */
  readonly boundarySeq: SessionSeq | null
  /** Active model route and reasoning effort to carry over to the new Agent. */
  readonly selection?: Readonly<ModelSelection>
}

/**
 * App-owned service that forks or recreates a `rewind` child Session in place
 * and replaces the owned root Agent handle without restarting the process.
 */
export interface SessionRewind {
  /**
   * Create a `rewind` child Session (`origin: 'rewind'`,
   * `parentSession: sourceSessionId`) at `boundarySeq`, dispose the previous
   * root Agent handle once the replacement succeeds, and return the new Agent.
   * @param request - source Session, cut boundary, and model selection.
   * @returns the newly bound root Agent.
   */
  rewind(request: SessionRewindRequest): Promise<Agent>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** App-shell rewind service used by `/rewind`; absent when the host cannot replace the Agent. */
    terminalSessionRewind?: SessionRewind
  }
}

/** Header fields that determine whether a Session is a non-top-level child. */
export interface SessionOriginHeader {
  /** Durable Session classification, when created from another Session. */
  readonly origin?: SessionOrigin | undefined
  /** Creator or source Session identity, when recorded. */
  readonly parentSession?: SessionId | undefined
}

/**
 * Check whether a Session header belongs to a subagent, side conversation, or
 * legacy fork that the terminal front door must not drive as a top-level Session.
 *
 * A `rewind` child (`origin: 'rewind'`) names its archived or prior source in
 * `parentSession` for lineage, yet acts as an ordinary top-level conversation.
 * @param header - Session header metadata.
 * @returns `true` when the terminal must refuse to adopt the Session directly.
 */
export function isUnadoptableSessionHeader(header: SessionOriginHeader): boolean {
  if (header.origin === 'rewind') return false
  return header.origin === 'subagent' || header.origin === 'side' || header.parentSession !== undefined
}

/** Localized strings used to format rewind chooser rows. */
export interface RewindRowLabels {
  /** Placeholder when a user turn carried only non-text attachments. */
  readonly nonTextPrompt: string
  /** Format a positive tool-call count for the row description. */
  readonly tools: (count: number) => string
  /** Outcome badge for a user-aborted turn without assistant text. */
  readonly aborted: string
  /** Outcome badge for a failed turn without assistant text. */
  readonly failed: string
  /** Outcome badge for a crash-interrupted turn without assistant text. */
  readonly interrupted: string
}

/** One rewindable user-turn checkpoint in chronological order. */
export interface RewindCheckpoint {
  /** Host-assigned turn number from `turn/start`. */
  readonly turn: number
  /** Inclusive source event `seq` before this turn, or `null` before the first completed turn. */
  readonly boundarySeq: SessionSeq | null
  /** Full human prompt text sent in this turn, prefilled into the composer after rewinding. */
  readonly promptText: string
  /** Chooser primary label (`#<turn>  <prompt preview>`). */
  readonly label: string
  /** Supporting summary of tool calls, assistant response preview, or turn ending. */
  readonly description?: string
}

/** Parsed `/rewind` command argument outcome. */
export type RewindArgumentResolution =
  | { readonly kind: 'choose' }
  | { readonly kind: 'select'; readonly checkpoint: RewindCheckpoint }
  | { readonly kind: 'not-found'; readonly turn: number }
  | { readonly kind: 'invalid' }

const PROMPT_PREVIEW_LIMIT = 64
const RESPONSE_PREVIEW_LIMIT = 48

/** Concatenate text blocks from a message content array. */
function joinTextBlocks(content: readonly ContentBlock[]): string {
  return content.flatMap(block => (block.type === 'text' ? [block.text] : [])).join('')
}

const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/** Collapse whitespace and clip to `maxChars` graphemes with a trailing ellipsis. */
function collapsePreview(raw: string, maxChars: number): string {
  const normalized = raw.replace(/\s+/gu, ' ').trim()
  if (normalized === '') return ''
  const chars = Array.from(graphemeSegmenter.segment(normalized), item => item.segment)
  if (chars.length <= maxChars) return normalized
  return `${chars.slice(0, maxChars - 1).join('')}…`
}

/**
 * Compute the inclusive event `seq` before the turn starting at `turnStartIndex`,
 * or `null` when no earlier `turn/end` exists.
 */
function boundaryBeforeTurnStart(events: readonly SessionEvent[], turnStartIndex: number): SessionSeq | null {
  const prevEndIndex = events.findLastIndex((event, index) => index < turnStartIndex && event.type === 'turn/end')
  if (prevEndIndex < 0) return null
  let cutIndex = prevEndIndex
  for (let index = prevEndIndex + 1; index < turnStartIndex; index += 1) {
    const next = events[index]
    /* v8 ignore next -- index stays within events.length */
    if (next === undefined) break
    if ((next.type === 'user/message' && next.surfaceOp === 'append') || next.type === 'agent/inbox/spliced') {
      break
    }
    cutIndex = index
  }
  /* v8 ignore next -- cutIndex starts at a valid prevEndIndex and only advances within bounds */
  return events[cutIndex]?.seq ?? null
}

/** Summarize a turn's outcome when no assistant reply preview is present. */
function outcomeBadge(reason: TurnEndReason | undefined, labels: RewindRowLabels): string | undefined {
  if (reason === undefined) return undefined
  switch (reason.kind) {
    case 'aborted':
      return labels.aborted
    case 'error':
      return labels.failed
    case 'interrupted':
      return labels.interrupted
    default:
      return undefined
  }
}

/**
 * Extract ordered rewind checkpoints from a Session's durable event log.
 *
 * Every turn carrying at least one human `user/message` (excluding `!` Bash
 * `<user-bash-command>` context envelopes) produces one checkpoint whose cut
 * precedes that turn and whose `promptText` joins the human prompts sent in it.
 * @param events - Session events in ascending sequence order.
 * @param labels - localized formatting strings for chooser rows.
 * @returns chronological checkpoints, oldest first and newest last.
 */
export function collectRewindCheckpoints(
  events: readonly SessionEvent[],
  labels: RewindRowLabels,
): readonly RewindCheckpoint[] {
  const checkpoints: RewindCheckpoint[] = []
  for (let index = 0; index < events.length; index += 1) {
    const startEvent = events[index]
    if (startEvent?.type !== 'turn/start') continue
    const turn = startEvent.data.turn
    let endIndex = events.length - 1
    let endReason: TurnEndReason | undefined
    for (let cursor = index + 1; cursor < events.length; cursor += 1) {
      const candidate = events[cursor]
      if (candidate?.type === 'turn/start') {
        endIndex = cursor - 1
        break
      }
      if (candidate?.type === 'turn/end') {
        endIndex = cursor
        endReason = candidate.data.reason
        break
      }
    }

    const userTexts: string[] = []
    let sawHumanPrompt = false
    let toolCalls = 0
    let lastAssistantText = ''

    for (let cursor = index + 1; cursor <= endIndex; cursor += 1) {
      const event = events[cursor]
      /* v8 ignore next -- cursor stays within [index + 1, endIndex] */
      if (event === undefined) continue
      if (event.type === 'user/message' && event.data.source.kind === 'user') {
        const text = joinTextBlocks(event.data.content)
        if (parseBashContextMessage(text) !== undefined) continue
        const hasNonText = event.data.content.some(block => block.type !== 'text')
        if (text.trim() === '' && !hasNonText) continue
        sawHumanPrompt = true
        if (text !== '') userTexts.push(text)
      } else if (event.type === 'tool/call') {
        toolCalls += 1
      } else if (event.type === 'assistant/message') {
        const text = joinTextBlocks(event.data.message.content)
        if (text.trim() !== '') lastAssistantText = text
      }
    }

    if (sawHumanPrompt) {
      const promptText = userTexts.join('\n')
      const promptPreview = collapsePreview(promptText, PROMPT_PREVIEW_LIMIT)
      const labelText = promptPreview === '' ? labels.nonTextPrompt : promptPreview
      const parts: string[] = []
      if (toolCalls > 0) parts.push(labels.tools(toolCalls))
      const replyPreview = collapsePreview(lastAssistantText, RESPONSE_PREVIEW_LIMIT)
      if (replyPreview !== '') {
        parts.push(replyPreview)
      } else {
        const badge = outcomeBadge(endReason, labels)
        if (badge !== undefined) parts.push(badge)
      }
      checkpoints.push({
        turn,
        boundarySeq: boundaryBeforeTurnStart(events, index),
        promptText,
        label: `#${String(turn)}  ${labelText}`,
        ...(parts.length === 0 ? {} : { description: parts.join(' · ') }),
      })
    }

    index = endIndex
  }
  return checkpoints
}

/**
 * Resolve an optional `/rewind` command argument against non-empty checkpoints.
 *
 * Empty arguments open the interactive chooser; `last` selects the newest
 * checkpoint; `#<turn>` or `<turn>` selects the matching turn number.
 * @param checkpoints - non-empty checkpoints from {@link collectRewindCheckpoints}.
 * @param argument - raw `/rewind` argument string, if any.
 * @returns chooser request, matched checkpoint, missing-turn report, or invalid-syntax report.
 */
export function resolveRewindArgument(
  checkpoints: readonly RewindCheckpoint[],
  argument: string | undefined,
): RewindArgumentResolution {
  const trimmed = argument?.trim() ?? ''
  if (trimmed === '') return { kind: 'choose' }
  if (trimmed.toLowerCase() === 'last') {
    const latest = checkpoints.at(-1)
    /* v8 ignore next -- callers pass a non-empty checkpoint list */
    if (latest === undefined) return { kind: 'invalid' }
    return { kind: 'select', checkpoint: latest }
  }
  const match = /^#?([1-9]\d*)$/u.exec(trimmed)
  if (match === null) return { kind: 'invalid' }
  const turn = Number(match[1])
  const found = checkpoints.find(item => item.turn === turn)
  if (found === undefined) return { kind: 'not-found', turn }
  return { kind: 'select', checkpoint: found }
}
