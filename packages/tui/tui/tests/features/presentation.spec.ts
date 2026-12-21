import { afterEach, describe, expect, it } from 'vitest'
import { chinese, copy, setCopyLocale } from '../../src/copy.ts'
import {
  DEFAULT_COLLAPSE_TIMING, DEFAULT_FOLDED_REPLIES, DEFAULT_TRANSCRIPT_VIEW,
  COLLAPSE_TIMINGS, FOLDED_REPLIES, TRANSCRIPT_VIEW_MODES,
  nextCollapseTiming, nextFoldedReplies, nextTranscriptView,
  parseCollapseTiming, parseFoldedReplies, parseTranscriptView,
  presentationPolicyFor, processTitle, reasoningPreviewLines, thinkingTitle, toolActivity,
} from '../../src/presentation.ts'

afterEach(() => {
  setCopyLocale('en')
})

describe('work-details presentation preferences', () => {
  it('lists modes and defaults matching Desktop', () => {
    expect(TRANSCRIPT_VIEW_MODES).toEqual(['compact', 'standard', 'detailed', 'verbose'])
    expect(COLLAPSE_TIMINGS).toEqual(['completion', 'next-input'])
    expect(FOLDED_REPLIES).toEqual(['all', 'final'])
    expect(DEFAULT_TRANSCRIPT_VIEW).toBe('standard')
    expect(DEFAULT_COLLAPSE_TIMING).toBe('completion')
    expect(DEFAULT_FOLDED_REPLIES).toBe('all')
  })

  it.each([
    ['compact', 'compact'],
    ['standard', 'standard'],
    ['detailed', 'detailed'],
    ['verbose', 'verbose'],
    ['  DETAILED ', 'detailed'],
    ['unknown', undefined],
    ['', undefined],
    [undefined, undefined],
  ] as const)('parses transcript view %j as %s', (raw, expected) => {
    expect(parseTranscriptView(raw)).toBe(expected)
  })

  it('parses localized mode names and all preference labels', () => {
    expect(parseTranscriptView(copy.workDetails.levels.compact)).toBe('compact')
    expect(parseCollapseTiming('completion')).toBe('completion')
    expect(parseCollapseTiming('On completion')).toBe('completion')
    expect(parseFoldedReplies('all')).toBe('all')
    expect(parseFoldedReplies('Final answer only')).toBe('final')
    setCopyLocale('zh')
    expect(parseTranscriptView('简洁')).toBe('compact')
    expect(parseTranscriptView('标准')).toBe('standard')
    expect(parseTranscriptView('详细')).toBe('detailed')
    expect(parseTranscriptView('完全展开')).toBe('verbose')
    expect(parseTranscriptView('standard')).toBe('standard')
    expect(parseTranscriptView('未知')).toBeUndefined()

    expect(parseCollapseTiming('下次有新消息时')).toBe('next-input')
    expect(parseCollapseTiming('never')).toBeUndefined()

    expect(parseFoldedReplies('仅最终回答')).toBe('final')
    expect(parseFoldedReplies('none')).toBeUndefined()
    expect(parseCollapseTiming('')).toBeUndefined()
    expect(parseFoldedReplies(undefined)).toBeUndefined()
  })

  it('cycles every preference through all ordered values', () => {
    expect(nextTranscriptView('compact')).toBe('standard')
    expect(nextTranscriptView('standard')).toBe('detailed')
    expect(nextTranscriptView('detailed')).toBe('verbose')
    expect(nextTranscriptView('verbose')).toBe('compact')
    expect(nextCollapseTiming('completion')).toBe('next-input')
    expect(nextCollapseTiming('next-input')).toBe('completion')
    expect(nextFoldedReplies('all')).toBe('final')
    expect(nextFoldedReplies('final')).toBe('all')
  })

  it('previews reasoning per mode', () => {
    expect(reasoningPreviewLines('compact')).toBe(0)
    expect(reasoningPreviewLines('standard')).toBe(1)
    expect(reasoningPreviewLines('detailed')).toBe(1)
    expect(reasoningPreviewLines('verbose')).toBe(Number.POSITIVE_INFINITY)
  })

  it('resolves Desktop work-details policies and carries timing and folded replies', () => {
    expect(presentationPolicyFor('compact')).toMatchObject({
      foldCompletedTurns: true, stepGrouping: 'collapsed', liveProcessDetail: false,
      settledReasoningPreview: false, programCallsOpen: false,
      collapseTiming: 'completion', foldedReplies: 'all',
    })
    expect(presentationPolicyFor('standard')).toMatchObject({
      foldCompletedTurns: true, stepGrouping: 'collapsed', liveProcessDetail: true,
      settledReasoningPreview: true, programCallsOpen: false,
    })
    expect(presentationPolicyFor('detailed')).toMatchObject({
      foldCompletedTurns: true, stepGrouping: 'history', liveProcessDetail: true,
      settledReasoningPreview: true, programCallsOpen: false,
    })
    expect(presentationPolicyFor('verbose', 'next-input', 'final')).toMatchObject({
      foldCompletedTurns: false, stepGrouping: 'none', liveProcessDetail: false,
      settledReasoningPreview: true, programCallsOpen: true,
      collapseTiming: 'next-input', foldedReplies: 'final',
    })
  })
})

describe('process activity and titles', () => {
  it('classifies tool names into Desktop categories', () => {
    expect(toolActivity('read')).toBe('read')
    expect(toolActivity('read_image')).toBe('readImage')
    expect(toolActivity('grep')).toBe('search')
    expect(toolActivity('ls_inspect')).toBe('search')
    expect(toolActivity('write')).toBe('write')
    expect(toolActivity('apply_patch')).toBe('edit')
    expect(toolActivity('bash')).toBe('commands')
    expect(toolActivity('terminal_run')).toBe('commands')
    expect(toolActivity('run_code')).toBe('code')
    expect(toolActivity('web_search')).toBe('webSearch')
    expect(toolActivity('web_fetch')).toBe('webFetch')
    expect(toolActivity('subagent_fork')).toBe('subagents')
    expect(toolActivity('todo_write')).toBe('plan')
    expect(toolActivity('ask_user_question')).toBe('questions')
    expect(toolActivity('custom')).toBe('tools')
  })

  it('composes closed titles in English and Chinese', () => {
    expect(processTitle([])).toBe('Analysis completed')
    expect(processTitle([{ kind: 'read', count: 2 }])).toBe('Read files')
    expect(processTitle([{ kind: 'read', count: 2 }, { kind: 'commands', count: 1 }])).toBe('Read files and ran commands')
    expect(processTitle([{ kind: 'read', count: 2 }, { kind: 'commands', count: 1 }, { kind: 'edit', count: 1 }]))
      .toBe('Read files, ran commands, edited files')
    expect(processTitle([
      { kind: 'read', count: 3 }, { kind: 'commands', count: 2 }, { kind: 'edit', count: 1 }, { kind: 'search', count: 1 },
    ])).toBe('Read files, ran commands, edited files, etc.')

    setCopyLocale('zh')
    expect(processTitle([])).toBe('已完成分析')
    expect(processTitle([{ kind: 'read', count: 2 }, { kind: 'write', count: 1 }])).toBe('已读取文件并写入文件')
    expect(processTitle([{ kind: 'read', count: 2 }, { kind: 'edit', count: 1 }])).toBe('已读取文件并修改了文件')
    expect(processTitle([{ kind: 'read', count: 2 }, { kind: 'commands', count: 1 }, { kind: 'edit', count: 1 }]))
      .toBe('已读取文件，执行了命令，修改了文件')
    expect(processTitle([
      { kind: 'read', count: 3 }, { kind: 'commands', count: 2 }, { kind: 'edit', count: 1 }, { kind: 'search', count: 1 },
    ])).toBe('已读取文件，执行了命令，修改了文件等')
  })

  it('composes open group titles', () => {
    expect(thinkingTitle([])).toBe('Analyzing the request')
    expect(thinkingTitle([{ kind: 'context', count: 1 }])).toBe('Analyzing the request')
    expect(thinkingTitle([{ kind: 'read', count: 1 }])).toBe('Read files, thinking about the next step')
    setCopyLocale('zh')
    expect(copy.workDetails.levels).toEqual(chinese.workDetails.levels)
    expect(thinkingTitle([{ kind: 'read', count: 1 }])).toBe('已读取文件，正在思考下一步')
  })
})
