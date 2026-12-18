import { describe, expect, it } from 'vitest'
import { parseOsc7501Payload, Osc7501RecordStore } from '@deepseek-ai/dsh-terminal-snapshot'
import {
  ALL_PROGRAM_STATUS_KINDS,
  ALL_PROGRAM_STATUS_STATES,
  PROGRAM_STATUS_CLEAR_ALL,
  ProgramStatusController,
  formatOsc7501Report,
  isValidProgramStatusId,
  parseProgramStatusReply,
  sanitizeProgramStatusIdSegment,
  sanitizeProgramStatusText,
} from '../../src/program-status.ts'

describe('OSC 7501 codec and reply parser', () => {
  it('parses bare and parameterized OSC 7501 feature-detection replies', () => {
    expect(parseProgramStatusReply('not-an-osc')).toBeUndefined()
    expect(parseProgramStatusReply('\x1b]0;title\x07')).toBeUndefined()

    const baseline = parseProgramStatusReply('\x1b]7501;?\x1b\\')
    expect([...(baseline?.states ?? [])]).toEqual(ALL_PROGRAM_STATUS_STATES)
    expect([...(baseline?.kinds ?? [])]).toEqual(ALL_PROGRAM_STATUS_KINDS)

    const belReply = parseProgramStatusReply(
      '\x1b]7501; ? : states = idle,working,blocked,future : malformed : =empty : BAD=1 : bad=val ue : kinds = permission,auth : unknown = 1 \x07',
    )
    expect([...(belReply?.states ?? [])]).toEqual(['idle', 'working', 'blocked'])
    expect([...(belReply?.kinds ?? [])]).toEqual(['permission', 'auth'])

    const statesOnly = parseProgramStatusReply('\x1b]7501;?:states=idle\x1b\\')
    expect([...(statesOnly?.states ?? [])]).toEqual(['idle'])
    expect([...(statesOnly?.kinds ?? [])]).toEqual(ALL_PROGRAM_STATUS_KINDS)

    const kindsOnly = parseProgramStatusReply('\x1b]7501;?:kinds=auth\x1b\\')
    expect([...(kindsOnly?.states ?? [])]).toEqual(ALL_PROGRAM_STATUS_STATES)
    expect([...(kindsOnly?.kinds ?? [])]).toEqual(['auth'])
  })

  it('sanitizes C0/DEL/C1 controls and truncates multi-byte UTF-8 on code-point boundaries', () => {
    expect(sanitizeProgramStatusText('hello\nworld\t\x07\u009bnext', 2048)).toBe('hello world next')
    // Each '中' is 3 UTF-8 bytes; a 7-byte cap fits exactly 2 characters (6 bytes) without splitting code points.
    const truncated = sanitizeProgramStatusText('中文测试', 7)
    expect(truncated).toBe('中文')
    expect(Buffer.byteLength(truncated, 'utf8')).toBeLessThanOrEqual(7)
  })

  it('validates record ids and sanitizes arbitrary segments', () => {
    expect(isValidProgramStatusId('subagent/researcher_1.v2+ok')).toBe(true)
    expect(isValidProgramStatusId('a/b/c/d/e/f/g/h')).toBe(true)
    expect(isValidProgramStatusId('')).toBe(false)
    expect(isValidProgramStatusId('/leading')).toBe(false)
    expect(isValidProgramStatusId('trailing/')).toBe(false)
    expect(isValidProgramStatusId('empty//segment')).toBe(false)
    expect(isValidProgramStatusId('a/b/c/d/e/f/g/h/i')).toBe(false)
    expect(isValidProgramStatusId('x'.repeat(33))).toBe(false)

    expect(sanitizeProgramStatusIdSegment('Lead / Reviewer #1!')).toBe('Lead-Reviewer-1')
    expect(sanitizeProgramStatusIdSegment('***', 'worker')).toBe('worker')
    expect(sanitizeProgramStatusIdSegment('***', 'bad/fallback')).toBe('item')
  })

  it('encodes root and child reports accepted by the strict receiver parser and degrades unsupported states/kinds', () => {
    const store = new Osc7501RecordStore()
    const working = formatOsc7501Report({
      state: 'working',
      app: 'dsh',
      progress: 33.4,
      message: 'Running tests\nand lint',
    })
    expect(working).toBeDefined()
    store.consumeChunk(working!)
    expect(store.get('')).toEqual({
      state: 'working',
      app: 'dsh',
      progress: 33,
      message: 'Running tests and lint',
    })

    // Malformed id never falls back to overwriting the root record; root, child clears, and supported blocked kinds encode cleanly.
    expect(formatOsc7501Report({ state: 'idle', id: 'bad//id' })).toBeUndefined()
    expect(formatOsc7501Report({ state: 'clear' })).toBe('\x1b]7501;state=clear\x1b\\')
    expect(formatOsc7501Report({ state: 'clear', id: 'subagent/a' })).toBe('\x1b]7501;state=clear:id=subagent/a\x1b\\')
    expect(formatOsc7501Report({ state: 'blocked', app: 'dsh', kind: 'permission' })).toBe('\x1b]7501;state=blocked:app=dsh:kind=permission\x1b\\')

    // Out-of-range progress and empty/control-only titles or messages are omitted.
    expect(formatOsc7501Report({
      state: 'working',
      id: 'subagent/a',
      title: ' \n\t ',
      message: ' \r\n ',
      progress: 140,
    })).toBe('\x1b]7501;state=working:id=subagent/a\x1b\\')

    // Forward-compatibility fallback across all narrowed capability combinations.
    const narrowCaps = {
      states: new Set(['idle', 'working', 'blocked'] as const),
      kinds: new Set(['question'] as const),
    }
    const degradedDone = formatOsc7501Report({ state: 'done', app: 'dsh', message: 'Finished' }, narrowCaps)
    expect(parseOsc7501Payload(degradedDone!.slice(7, -2))).toMatchObject({
      type: 'report',
      event: { state: 'idle', app: 'dsh', message: 'Finished' },
    })
    const degradedBlocked = formatOsc7501Report(
      { state: 'blocked', app: 'dsh', kind: 'permission', message: 'Allow bash?' },
      narrowCaps,
    )
    const parsedBlocked = parseOsc7501Payload(degradedBlocked!.slice(7, -2))
    expect(parsedBlocked).toEqual({
      type: 'report',
      event: { state: 'blocked', app: 'dsh', message: 'Allow bash?' },
    })

    const workingOnlyCaps = { states: new Set(['working'] as const), kinds: new Set([] as const) }
    expect(formatOsc7501Report({ state: 'blocked', app: 'dsh' }, workingOnlyCaps)).toBe('\x1b]7501;state=working:app=dsh\x1b\\')
    expect(formatOsc7501Report({ state: 'done', app: 'dsh' }, workingOnlyCaps)).toBeUndefined()

    const idleOnlyCaps = { states: new Set(['idle'] as const), kinds: new Set([] as const) }
    expect(formatOsc7501Report({ state: 'blocked', app: 'dsh' }, idleOnlyCaps)).toBe('\x1b]7501;state=idle:app=dsh\x1b\\')
    expect(formatOsc7501Report({ state: 'working', app: 'dsh' }, idleOnlyCaps)).toBe('\x1b]7501;state=idle:app=dsh\x1b\\')

    const emptyCaps = { states: new Set([] as const), kinds: new Set([] as const) }
    expect(formatOsc7501Report({ state: 'blocked', app: 'dsh' }, emptyCaps)).toBeUndefined()
    expect(formatOsc7501Report({ state: 'working', app: 'dsh' }, emptyCaps)).toBeUndefined()
  })
})

describe('ProgramStatusController', () => {
  it('buffers in auto mode until confirmed, deduplicates identical reports, and clears on off', () => {
    const written: string[] = []
    const store = new Osc7501RecordStore()
    const controller = new ProgramStatusController((seq) => {
      written.push(seq)
      store.consumeChunk(seq)
    }, 'auto')

    controller.setRoot({ state: 'idle', app: 'dsh' })
    const child = controller.registerChild('subagent/researcher', {
      state: 'working',
      title: 'researcher',
      message: 'Inspecting files',
    })
    expect(written).toEqual([])
    expect(controller.diagnostics().detection).toBe('pending')

    // Confirming support flushes both root and child once.
    controller.confirmSupported()
    expect(written).toHaveLength(2)
    expect(store.get('')).toEqual({ state: 'idle', app: 'dsh' })
    expect(store.get('subagent/researcher')).toEqual({
      state: 'working',
      id: 'subagent/researcher',
      app: 'dsh',
      title: 'researcher',
      message: 'Inspecting files',
    })

    // Duplicate updates do not emit redundant escape sequences.
    controller.setRoot({ state: 'idle', app: 'dsh' })
    child.update({ state: 'working', title: 'researcher', message: 'Inspecting files' })
    expect(written).toHaveLength(2)

    // Disposing a child emits `state=clear:id=...` once.
    child.dispose()
    child.dispose()
    expect(store.get('subagent/researcher')).toBeUndefined()
    expect(store.get('')).toEqual({ state: 'idle', app: 'dsh' })

    // Switching mode to `off` emits `state=clear` and suppresses further writes; switching to `always` flushes again.
    controller.setMode('off')
    expect(written.at(-1)).toBe(PROGRAM_STATUS_CLEAR_ALL)
    expect(store.records().size).toBe(0)

    controller.setRoot({ state: 'working', app: 'dsh', message: 'Silent while off' })
    const offCount = written.length
    expect(store.records().size).toBe(0)

    controller.setMode('always')
    expect(written.length).toBe(offCount + 1)
    expect(store.get('')).toEqual({ state: 'working', app: 'dsh', message: 'Silent while off' })
  })

  it('evicts the least-recently-updated child past 63 children and rejects invalid or duplicate ids', () => {
    const store = new Osc7501RecordStore()
    const controller = new ProgramStatusController((seq) => { store.consumeChunk(seq) }, 'always')
    controller.setRoot({ state: 'working', app: 'dsh' })

    expect(() => controller.registerChild('bad//id')).toThrow(/invalid OSC 7501 record id/u)
    const first = controller.registerChild('subagent/w-0', { state: 'working', title: 'w-0' })
    expect(() => controller.registerChild('subagent/w-0')).toThrow(/already registered/u)

    for (let index = 1; index < 63; index += 1) {
      controller.registerChild(`subagent/w-${String(index)}`, { state: 'working', title: `w-${String(index)}` })
    }
    // Touch w-0 so w-1 becomes the least-recently-updated child.
    first.update({ state: 'working', title: 'w-0', message: 'refreshed' })
    controller.registerChild('subagent/w-63', { state: 'working', title: 'w-63' })

    expect(store.get('subagent/w-0')).toBeDefined()
    expect(store.get('subagent/w-1')).toBeUndefined()
    expect(store.get('subagent/w-63')).toBeDefined()
    // Root + 63 children = 64 active records on the terminal.
    expect(store.records().size).toBe(64)
  })

  it('clears child records and leaves a surviving root error record on emitFatalError', () => {
    const store = new Osc7501RecordStore()
    const controller = new ProgramStatusController((seq) => { store.consumeChunk(seq) }, 'always')
    controller.setRoot({ state: 'working', app: 'dsh' })
    controller.registerChild('subagent/worker', { state: 'working', title: 'worker' })

    controller.emitFatalError('history unavailable')

    expect(store.records().size).toBe(1)
    expect(store.get('')).toEqual({
      state: 'error',
      app: 'dsh',
      message: 'history unavailable',
    })
    expect(controller.hasActiveNonTerminalEmission()).toBe(false)
  })

  it('handles unsupported detection, mode edge transitions, uninitialized child handles, and unencodable capabilities', () => {
    const written: string[] = []
    const controller = new ProgramStatusController((seq) => { written.push(seq) })
    expect(controller.mode()).toBe('auto')
    expect(controller.isConfirmedSupported()).toBe(false)

    // Unsupported confirmation before support is confirmed; setMode to same value is a no-op.
    controller.confirmUnsupported()
    expect(controller.diagnostics().detection).toBe('unsupported')
    controller.setMode('auto')

    // Child registered without initial report and disposed before ever emitting writes nothing.
    const uninit = controller.registerChild('subagent/uninit')
    uninit.dispose()
    uninit.update({ state: 'working', title: 'ignored-after-dispose' })
    expect(written).toEqual([])

    // Switching `always -> off` before any emission writes nothing; `off -> auto` while unsupported stays silent.
    controller.setMode('always')
    controller.setMode('off')
    controller.clearAll()
    controller.emitFatalError('ignored while off')
    expect(written).toEqual([])
    controller.setMode('auto')
    expect(written).toEqual([])

    // Confirming support while `off` stores capabilities without emitting; confirmUnsupported afterwards does not downgrade.
    controller.setMode('off')
    controller.confirmSupported({ states: new Set([]), kinds: new Set([]) })
    expect(controller.isConfirmedSupported()).toBe(true)
    controller.confirmUnsupported()
    expect(controller.isConfirmedSupported()).toBe(true)

    // Empty negotiated `states` drops unencodable reports cleanly; valid child + root `state=clear` clears all.
    controller.setMode('always')
    controller.setRoot({ state: 'idle', app: 'dsh' })
    expect(written).toEqual([])

    controller.confirmSupported()
    const child = controller.registerChild('subagent/live', { state: 'working', title: 'live' })
    // Child emitted alone makes hasActiveNonTerminalEmission true (`!emitted.has('')`).
    const childOnly = new ProgramStatusController((seq) => { written.push(seq) }, 'always')
    const loneChild = childOnly.registerChild('subagent/lone', { state: 'working', title: 'lone' })
    expect(childOnly.hasActiveNonTerminalEmission()).toBe(true)
    childOnly.setMode('off')
    loneChild.dispose()

    expect(controller.hasActiveNonTerminalEmission()).toBe(true)
    controller.setRoot({ state: 'clear' })
    expect(controller.hasActiveNonTerminalEmission()).toBe(false)
    child.dispose()

    // Fatal error with no active children emits only the surviving root error record.
    const noChildren = new ProgramStatusController((seq) => { written.push(seq) }, 'always')
    noChildren.emitFatalError('boom')
    expect(noChildren.hasActiveNonTerminalEmission()).toBe(false)
  })
})
