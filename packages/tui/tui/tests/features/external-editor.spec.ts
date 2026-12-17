import { EventEmitter } from 'node:events'
import { access, readFile, stat } from 'node:fs/promises'
import { describe, expect, it, vi } from 'vitest'
import {
  openMarkdownInExternalEditor,
  parseEditorCommand,
  resolveEditorCommand,
} from '../../src/external-editor.ts'

/** Minimal child-process double supporting `on` and `kill`. */
class FakeChildProcess extends EventEmitter {
  readonly killedSignals: (NodeJS.Signals | number | undefined)[] = []

  kill(signal?: NodeJS.Signals | number): boolean {
    this.killedSignals.push(signal)
    this.emit('close', 0)
    return true
  }
}

describe('parseEditorCommand', () => {
  it('parses simple commands and arguments', () => {
    expect(parseEditorCommand('nvim -R')).toEqual({ command: 'nvim', args: ['-R'] })
    expect(parseEditorCommand('  code\t--wait  ')).toEqual({ command: 'code', args: ['--wait'] })
  })

  it('handles single quotes, double quotes, and escaped characters on POSIX', () => {
    expect(parseEditorCommand('\'/Applications/Sublime Text/subl\' -w', 'darwin')).toEqual({
      command: '/Applications/Sublime Text/subl',
      args: ['-w'],
    })
    expect(parseEditorCommand('"/opt/My \\"Editor\\"/bin/edit" --flag\\ one', 'linux')).toEqual({
      command: '/opt/My "Editor"/bin/edit',
      args: ['--flag one'],
    })
    expect(parseEditorCommand('"/opt/escape/\\x" -n', 'linux')).toEqual({
      command: '/opt/escape/x',
      args: ['-n'],
    })
  })

  it('preserves Windows path backslashes while unescaping quotes and doubled backslashes inside double quotes', () => {
    expect(parseEditorCommand('"C:\\Program Files\\Microsoft VS Code\\Code.exe" --wait', 'win32')).toEqual({
      command: 'C:\\Program Files\\Microsoft VS Code\\Code.exe',
      args: ['--wait'],
    })
    expect(parseEditorCommand('"C:\\Tools\\\\\\"ed\\""', 'win32')).toEqual({
      command: 'C:\\Tools\\"ed"',
      args: [],
    })
  })

  it('returns undefined for empty or blank specifications', () => {
    expect(parseEditorCommand('')).toBeUndefined()
    expect(parseEditorCommand('   \t  ')).toBeUndefined()
    expect(parseEditorCommand('""')).toBeUndefined()
  })
})

describe('resolveEditorCommand', () => {
  it('prefers VISUAL over EDITOR and falls back to platform defaults', () => {
    expect(resolveEditorCommand({ VISUAL: 'code --wait', EDITOR: 'vim' }, 'darwin')).toEqual({
      command: 'code',
      args: ['--wait'],
    })
    expect(resolveEditorCommand({ VISUAL: '   ', EDITOR: 'nano -v' }, 'linux')).toEqual({
      command: 'nano',
      args: ['-v'],
    })
    expect(resolveEditorCommand({ VISUAL: '""', EDITOR: '' }, 'linux')).toEqual({
      command: 'vi',
      args: [],
    })
    expect(resolveEditorCommand({}, 'win32')).toEqual({
      command: 'notepad',
      args: [],
    })
  })
})

describe('openMarkdownInExternalEditor', () => {
  it('writes a read-only temporary markdown file, suspends and resumes the terminal, and cleans up', async () => {
    const events: string[] = []
    let capturedPath = ''
    let capturedContent = ''
    let capturedMode = 0

    await openMarkdownInExternalEditor('# Plan title\n\n- step 1', {
      env: { VISUAL: 'nvim -R' },
      platform: 'darwin',
      suspend: () => { events.push('suspend') },
      resume: () => { events.push('resume') },
      spawnProcess: (command, args) => {
        events.push(`spawn:${command}:${args.slice(0, -1).join(',')}`)
        capturedPath = args.at(-1) ?? ''
        const child = new FakeChildProcess()
        void (async () => {
          capturedContent = await readFile(capturedPath, 'utf8')
          capturedMode = (await stat(capturedPath)).mode & 0o777
          child.emit('close', 0)
        })()
        return child
      },
    })

    expect(events).toEqual(['suspend', 'spawn:nvim:-R', 'resume'])
    expect(capturedContent).toBe('# Plan title\n\n- step 1\n')
    expect(capturedMode & 0o222).toBe(0)
    await expect(access(capturedPath)).rejects.toThrow()
  })

  it('preserves an existing trailing newline and works with default env, platform, and child_process.spawn', async () => {
    let capturedContent = ''
    await openMarkdownInExternalEditor('# Already terminated\n', {
      spawnProcess: (_command, args) => {
        const child = new FakeChildProcess()
        void (async () => {
          capturedContent = await readFile(args.at(-1) ?? '', 'utf8')
          child.emit('close', 0)
        })()
        return child
      },
    })
    expect(capturedContent).toBe('# Already terminated\n')

    // Exercise the real default `spawn` seam with a fast zero-exit Node invocation.
    await openMarkdownInExternalEditor('# Real spawn\n', {
      env: { VISUAL: `"${process.execPath}" -e "process.exit(0)"` },
    })
  })

  it('restores the terminal and removes the temporary file when spawning fails or exits non-zero', async () => {
    const resumeOnError = vi.fn()
    let failedPath = ''
    await expect(openMarkdownInExternalEditor('# Plan', {
      env: { EDITOR: 'missing-editor' },
      platform: 'linux',
      resume: resumeOnError,
      spawnProcess: (_command, args) => {
        failedPath = args.at(-1) ?? ''
        const child = new FakeChildProcess()
        queueMicrotask(() => {
          child.emit('error', new Error('spawn missing-editor ENOENT'))
          child.emit('close', 1)
        })
        return child
      },
    })).rejects.toThrow('spawn missing-editor ENOENT')
    expect(resumeOnError).toHaveBeenCalledOnce()
    await expect(access(failedPath)).rejects.toThrow()

    const resumeOnExit = vi.fn()
    await expect(openMarkdownInExternalEditor('# Plan', {
      env: { EDITOR: 'vi' },
      platform: 'linux',
      resume: resumeOnExit,
      spawnProcess: () => {
        const child = new FakeChildProcess()
        queueMicrotask(() => {
          child.emit('close', 2)
          child.emit('error', new Error('late error'))
        })
        return child
      },
    })).rejects.toThrow('vi exited with status 2')
    expect(resumeOnExit).toHaveBeenCalledOnce()
  })

  it('honours an already-aborted or in-flight abort signal', async () => {
    const preAborted = new AbortController()
    preAborted.abort()
    const spawnNever = vi.fn()
    await openMarkdownInExternalEditor('# Plan', { signal: preAborted.signal, spawnProcess: spawnNever })
    expect(spawnNever).not.toHaveBeenCalled()

    const liveAbort = new AbortController()
    const child = new FakeChildProcess()
    const running = openMarkdownInExternalEditor('# Plan', {
      env: { EDITOR: 'vi' },
      platform: 'linux',
      signal: liveAbort.signal,
      spawnProcess: () => {
        queueMicrotask(() => { liveAbort.abort() })
        return child
      },
    })
    await expect(running).resolves.toBeUndefined()
    expect(child.killedSignals).toEqual(['SIGTERM'])
  })
})
