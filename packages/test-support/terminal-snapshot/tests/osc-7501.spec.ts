/** Receiver-side OSC 7501 rev 0.4 parser and record-store conformance tests. */

import { describe, expect, it } from 'vitest'
import { Osc7501RecordStore, parseOsc7501Payload } from '../src/osc-7501.ts'

const b64 = (text: string): string => Buffer.from(text, 'utf8').toString('base64')

describe('parseOsc7501Payload', () => {
  it('enforces wire ceilings, grammar rules, base64 UTF-8 decoding, and state-specific fields', () => {
    expect(parseOsc7501Payload('?')).toEqual({ type: 'query' })
    expect(parseOsc7501Payload(' ? : states=idle ')).toBeUndefined()
    expect(parseOsc7501Payload('state=idle', 4097)).toBeUndefined()

    // Malformed pairs without `=` or with empty/invalid keys or values are skipped; oversize keys discard whole.
    expect(parseOsc7501Payload('bare:=skip:BAD=1:bad=val ue:state=idle')).toEqual({
      type: 'report',
      event: { state: 'idle' },
    })
    expect(parseOsc7501Payload(`${'k'.repeat(17)}=1:state=idle`)).toBeUndefined()

    // Oversize encoded fields and invalid record ids discard the whole sequence.
    expect(parseOsc7501Payload(`state=idle:msg=${'A'.repeat(2733)}`)).toBeUndefined()
    expect(parseOsc7501Payload(`state=idle:title=${'A'.repeat(257)}`)).toBeUndefined()
    expect(parseOsc7501Payload(`state=idle:app=${'a'.repeat(33)}`)).toBeUndefined()
    expect(parseOsc7501Payload('state=idle:id=')).toBeUndefined()
    expect(parseOsc7501Payload(`state=idle:id=${'a/'.repeat(64)}b`)).toBeUndefined()
    expect(parseOsc7501Payload('state=idle:id=a/b/c/d/e/f/g/h/i')).toBeUndefined()

    // Strict base64 and UTF-8 checks on `msg` and `title`.
    expect(parseOsc7501Payload('state=idle:msg=bad!char')).toBeUndefined()
    expect(parseOsc7501Payload('state=idle:title=bad.char')).toBeUndefined()
    expect(parseOsc7501Payload('state=idle:msg=A')).toBeUndefined()
    expect(parseOsc7501Payload(`state=idle:msg=${b64('x'.repeat(2049))}`)).toBeUndefined()
    expect(parseOsc7501Payload(`state=idle:title=${b64('x'.repeat(193))}`)).toBeUndefined()
    const invalidUtf8 = Buffer.from([0xff, 0xfe]).toString('base64')
    expect(parseOsc7501Payload(`state=idle:msg=${invalidUtf8}`)).toBeUndefined()
    expect(parseOsc7501Payload(`state=idle:title=${invalidUtf8}`)).toBeUndefined()

    // Out-of-range progress (> 100) and invalid app characters are omitted without crashing.
    expect(parseOsc7501Payload('state=working:progress=150:app=bad/app')).toEqual({
      type: 'report',
      event: { state: 'working' },
    })
    expect(parseOsc7501Payload(`state=done:title=${b64('')}:msg=${b64('')}`)).toEqual({
      type: 'report',
      event: { state: 'done' },
    })
  })
})

describe('Osc7501RecordStore', () => {
  it('handles streaming OSC framing, CAN/SUB/ESC aborts, ancestor app inheritance, LRU eviction, and reset', () => {
    const store = new Osc7501RecordStore(2)

    expect(store.applyPayload(' ? ')).toEqual({ type: 'query' })
    expect(store.applyPayload('state=unknown')).toBeUndefined()
    expect(store.consumeChunk('plain text')).toEqual([])

    // Trailing bare ESC carries across chunks; non-7501 OSC, CAN (\x18), SUB (\x1a), and aborting ESC are skipped.
    expect(store.consumeChunk('prefix\x1b')).toEqual([])
    expect(store.consumeChunk('[2J\x1b]0;window title\x07')).toEqual([])
    expect(store.consumeChunk('\x1b]7501;state=idle\x18')).toEqual([])
    expect(store.consumeChunk('\x1b]7501;state=idle\x1a')).toEqual([])
    expect(store.consumeChunk('\x1b]7501;state=idle\x1b[0m')).toEqual([])

    // Split ST (`\x1b` at the end of one chunk, `\\` at the start of the next).
    expect(store.consumeChunk('\x1b]7501;state=working:id=parent:app=parent-app\x1b')).toEqual([])
    expect(store.consumeChunk('\\')).toHaveLength(1)

    // Child without `app` inherits from its nearest ancestor (`parent`), while an orphan without root `app` stays undefined.
    store.applyPayload('state=working:id=parent/child')
    expect(store.get('parent/child')).toEqual({
      state: 'working',
      id: 'parent/child',
      app: 'parent-app',
    })

    // LRU cap of 2 evicts `parent` when `orphan` arrives; `parent/child` then has no ancestor `app`.
    store.applyPayload('state=done:id=orphan')
    expect(store.get('parent')).toBeUndefined()
    expect(store.get('parent/child')).toEqual({
      state: 'working',
      id: 'parent/child',
    })
    expect(store.history()).toHaveLength(3)

    store.reset()
    expect(store.records().size).toBe(0)
  })
})
