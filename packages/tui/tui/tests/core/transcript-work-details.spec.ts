/**
 * Desktop-aligned work-details grouping, Turn folding, collapse timing, and
 * folded-reply behavior over the terminal transcript.
 *
 * @module tests/core/transcript-work-details
 */

import { describe, expect, it, vi } from 'vitest'
import { LlmAttemptId } from '@deepseek-ai/dsh-llm'
import type { AssistantStreamFrame } from '@deepseek-ai/dsh-agent'
import { TerminalTranscript } from '../../src/transcript.ts'
import { setCopyLocale } from '../../src/copy.ts'
import {
  assistantMessage, toolCall, toolResult, turnEnd, turnStart, userMessage,
} from '../support/events.ts'
import { agentDouble, transcriptDeps } from './harness.ts'
import { detachedSession } from '../support/fakes.ts'
import { SessionId } from '@deepseek-ai/dsh-session'

/** Build a transcript with plain dependencies and defaults. */
function transcriptHarness(): TerminalTranscript {
  return new TerminalTranscript(transcriptDeps({ requestRender: vi.fn() }))
}

/** @returns rendered transcript text at 100 columns. */
function rendered(transcript: TerminalTranscript): string {
  return transcript.component.render(100).join('\n')
}

/** Append one simple completed turn with reasoning, a read tool, and two replies. */
function appendTurn(transcript: TerminalTranscript, turn = 1, withTool = true): void {
  transcript.append(turnStart(0, turn))
  transcript.append(userMessage(1, `prompt ${String(turn)}`))
  transcript.append(assistantMessage(2, turn, 1, [
    { type: 'reasoning', text: 'thinking about the task' },
    { type: 'text', text: 'Working...' },
  ]))
  if (withTool) {
    transcript.append(toolCall(3, turn, 1, `call-${String(turn)}`, 'read', '{}'))
    transcript.append(toolResult(4, turn, 1, `call-${String(turn)}`, [{ type: 'text', text: 'file body' }]))
  }
  transcript.append(assistantMessage(5, turn, 2, [{ type: 'text', text: 'Done.' }]))
  transcript.append(turnEnd(6, turn, { kind: 'completed' }))
}

describe('work-details modes', () => {
  it('folds a completed Standard turn behind its control and keeps all replies', () => {
    const transcript = transcriptHarness()
    appendTurn(transcript)

    const text = rendered(transcript)
    expect(text).toContain('prompt 1')
    expect(text).toContain('Working...')
    expect(text).toContain('Done.')
    expect(text).toContain('▸ Completed in 1s')
    expect(text).not.toContain('Read files')
    expect(text).not.toContain('Tool / read')
    expect(text).not.toContain('thinking about the task')
  })

  it('opens every group and tool body when cards expand', () => {
    const transcript = transcriptHarness()
    appendTurn(transcript)

    transcript.setCardsMode('expanded')
    const text = rendered(transcript)
    expect(text).toContain('▾ Completed in 1s')
    expect(text).toContain('▾ Read files')
    expect(text).toContain('Tool / read')
    expect(text).toContain('thinking about the task')
    expect(text).toContain('Done.')
  })

  it('keeps Detailed running Turns flat and folds their historical presentation', () => {
    const transcript = transcriptHarness()
    transcript.setTranscriptView('detailed')
    transcript.append(turnStart(0, 1))
    transcript.append(userMessage(1, 'prompt'))
    transcript.append(assistantMessage(2, 1, 1, [{ type: 'reasoning', text: 'thinking' }]))
    transcript.append(toolCall(3, 1, 1, 'call-1', 'read', '{}'))
    transcript.append(toolResult(4, 1, 1, 'call-1', [{ type: 'text', text: 'file body' }]))

    let text = rendered(transcript)
    expect(text).toContain('Tool / read')
    expect(text).toContain('thinking')
    expect(text).not.toContain('▸ Read files')

    transcript.append(assistantMessage(5, 1, 2, [{ type: 'text', text: 'Done.' }]))
    transcript.append(turnEnd(6, 1, { kind: 'completed' }))
    text = rendered(transcript)
    expect(text).toContain('▸ Completed in 1s')
    expect(text).not.toContain('Read files')
    expect(text).not.toContain('Tool / read')

    transcript.setCardsMode('expanded')
    text = rendered(transcript)
    expect(text).toContain('▾ Read files')
    expect(text).toContain('Tool / read')
  })

  it('shows Verbose Turns flat without group headers or folding', () => {
    const transcript = transcriptHarness()
    transcript.setTranscriptView('verbose')
    appendTurn(transcript)

    const text = rendered(transcript)
    expect(text).toContain('  Completed in 1s')
    expect(text).not.toContain('Read files')
    expect(text).toContain('Tool / read')
    expect(text).toContain('thinking about the task')
    expect(text).toContain('Working...')
    expect(text).toContain('Done.')
  })

  it('shows a non-collapsible control for a reply-only completed Turn', () => {
    const transcript = transcriptHarness()
    transcript.append(turnStart(0, 1))
    transcript.append(userMessage(1, 'hello'))
    transcript.append(assistantMessage(2, 1, 1, [{ type: 'text', text: 'Only reply' }]))
    transcript.append(turnEnd(3, 1, { kind: 'completed' }))

    const text = rendered(transcript)
    expect(text).toContain('  Completed in 1s')
    expect(text).toContain('Only reply')
  })
})

describe('collapse timing and folded replies', () => {
  it('keeps the latest exchange open with next-input timing until a newer exchange', () => {
    const transcript = transcriptHarness()
    transcript.setCollapseTiming('next-input')
    appendTurn(transcript)

    let text = rendered(transcript)
    expect(text).toContain('▾ Completed in 1s')
    expect(text).toContain('Read files')

    transcript.append(turnStart(7, 2))
    transcript.append(userMessage(8, 'next prompt'))
    text = rendered(transcript)
    expect(text).toContain('▸ Completed in 1s')
    expect(text).not.toContain('Read files')
    expect(text).toContain('next prompt')
  })

  it('folds the deferred exchange immediately when the next message is submitted', () => {
    const transcript = transcriptHarness()
    transcript.setCollapseTiming('next-input')
    appendTurn(transcript)
    expect(rendered(transcript)).toContain('Read files')

    transcript.endDeferredFold()

    const text = rendered(transcript)
    expect(text).toContain('▸ Completed in 1s')
    expect(text).not.toContain('Read files')
  })

  it('hides intermediate replies when folded replies are Final answer only', () => {
    const transcript = transcriptHarness()
    appendTurn(transcript)
    expect(rendered(transcript)).toContain('Working...')

    transcript.setFoldedReplies('final')
    const text = rendered(transcript)
    expect(text).not.toContain('Working...')
    expect(text).not.toContain('Tool / read')
    expect(text).toContain('Done.')
    expect(text).toContain('▸ Completed in 1s')
  })

  it('folds multiple replies with next-input timing and keeps only the final answer after new input', () => {
    const transcript = transcriptHarness()
    transcript.setCollapseTiming('next-input')
    transcript.setFoldedReplies('final')
    appendTurn(transcript)
    let text = rendered(transcript)
    expect(text).toContain('Working...')
    expect(text).toContain('Done.')

    transcript.append(turnStart(7, 2))
    transcript.append(userMessage(8, 'new exchange'))
    text = rendered(transcript)
    expect(text).not.toContain('Working...')
    expect(text).toContain('Done.')
    expect(text).not.toContain('Read files')
  })
})

describe('process evidence and exceptions', () => {
  it('keeps interleaved Turns open but shows collapsed group headers', () => {
    const transcript = transcriptHarness()
    transcript.append(turnStart(0, 1))
    transcript.append(userMessage(1, 'prompt'))
    transcript.append(toolCall(2, 1, 1, 'call-1', 'read', '{}'))
    transcript.append(toolResult(3, 1, 1, 'call-1', [{ type: 'text', text: 'file body' }]))
    transcript.append(userMessage(4, 'steer'))
    transcript.append(assistantMessage(5, 1, 2, [{ type: 'text', text: 'Done.' }]))
    transcript.append(turnEnd(6, 1, { kind: 'completed' }))

    let text = rendered(transcript)
    expect(text).toContain('  Completed in 1s')
    expect(text).toContain('▸ Read files')
    expect(text).toContain('steer')
    expect(text).toContain('Done.')

    transcript.setCardsMode('expanded')
    text = rendered(transcript)
    expect(text).toContain('▾ Read files')
    expect(text).toContain('Tool / read')
  })

  it('keeps failed and stopped Turns open with their status labels', () => {
    const failed = transcriptHarness()
    failed.append(turnStart(0, 1))
    failed.append(toolCall(1, 1, 1, 'call-1', 'read', '{}'))
    failed.append(turnEnd(2, 1, { kind: 'error', error: { code: 'E_FAIL', message: 'boom' } }))
    expect(rendered(failed)).toContain('  Failed')
    expect(rendered(failed)).toContain('▸ Read files')
    expect(rendered(failed)).toContain('Turn failed: E_FAIL: boom')

    const stopped = transcriptHarness()
    stopped.append(turnStart(0, 1))
    stopped.append(toolCall(1, 1, 1, 'call-1', 'read', '{}'))
    stopped.append(turnEnd(2, 1, { kind: 'aborted', reason: { kind: 'user' } }))
    expect(rendered(stopped)).toContain('  Stopped')
    expect(rendered(stopped)).toContain('▸ Read files')
  })

  it('updates live group titles while running', () => {
    const transcript = transcriptHarness()
    transcript.setAgent(agentDouble({ session: detachedSession(SessionId('transcript-live')) }).agent)
    transcript.append(turnStart(0, 1))
    transcript.append(toolCall(1, 1, 1, 'call-1', 'read', '{}'))
    expect(rendered(transcript)).toContain('▸ Reading files')

    transcript.append(toolResult(2, 1, 1, 'call-1', [{ type: 'text', text: 'body' }]))
    expect(rendered(transcript)).toContain('▸ Read files, thinking about the next step')

    transcript.setTranscriptView('compact')
    const start: AssistantStreamFrame = {
      type: 'start', attemptId: LlmAttemptId('live'), revision: 1, turn: 1, step: 2,
    }
    transcript.live(start)
    transcript.live({
      type: 'chunk', attemptId: LlmAttemptId('live'), revision: 1, index: 0, time: 0,
      chunk: { type: 'reasoning-delta', index: 0, text: 'pondering deeply' },
    })
    expect(rendered(transcript)).not.toContain('pondering deeply')

    transcript.setTranscriptView('standard')
    expect(rendered(transcript)).toContain('pondering deeply')
  })

  it('shows the Chinese process and turn labels', () => {
    setCopyLocale('zh')
    try {
      const transcript = transcriptHarness()
      transcript.setCardsMode('expanded')
      appendTurn(transcript)
      const text = rendered(transcript)
      expect(text).toContain('已完成，用时 1秒')
      expect(text).toContain('已读取文件')
    } finally {
      setCopyLocale('en')
    }
  })
})
