import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import {
  ShellExecutor,
  type ShellExecRequest,
  type ShellExecSpec,
  type ShellExecution,
  type ShellProcessRead,
  type ShellProgram,
  type ShellRunResult,
} from '@deepseek-ai/dsh-shell'
import { SessionId, SessionSeq } from '@deepseek-ai/dsh-session'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import {
  formatBashContextMessage,
  parseBashContextMessage,
  parseLeadingBashCommand,
  type SettledUserBash,
} from '../../src/bash-context.ts'
import { BashTuiController } from '@deepseek-ai/dsh-tui-bash/src/controller.ts'
import { resolveBashWorkdir, startUserBashCommand } from '@deepseek-ai/dsh-tui-bash/src/bash-mode.ts'
import type { CardMode } from '../../src/cards.ts'
import { UserBashBlock, type BlockContext } from '../../src/components/blocks.ts'
import { setCopyLocale } from '../../src/copy.ts'
import { TerminalApp } from '../../src/lifecycle.ts'
import { createMarkdownTheme } from '../../src/markdown.ts'
import { createPalette } from '../../src/palette.ts'
import { TerminalTranscript } from '../../src/transcript.ts'
import { userMessage } from '../support/events.ts'
import { createSession, mountSessions } from '../support/fakes.ts'
import {
  agentDouble,
  agentsDouble,
  appExitDouble,
  commandsDouble,
  freshContext,
  headlessSession,
  llmDouble,
  messageText,
  observation,
  projectionsDouble,
  screenLines,
  sessionQueryDouble,
  terminalConfig,
  toolsDouble,
  userQuestionsDouble,
  waitForScreen,
  type AgentDouble,
} from '../core/harness.ts'

/** Fake shell execution handle controlled synchronously by tests. */
interface ControlledShellRun {
  readonly spec: ShellExecSpec
  readonly killed: () => boolean
  pushDelta(delta: string): void
  finish(partial?: Partial<ShellRunResult>): void
  fail(error: unknown): void
}

/** Build a fake `ShellExecutor` capturing every resolved request and active handle. */
function fakeShellExecutor(options: {
  readonly immediateResult?: (spec: ShellExecSpec) => ShellRunResult
  readonly executeError?: unknown
} = {}): {
  readonly shell: ShellExecutor
  readonly requests: ShellExecRequest[]
  readonly runs: ControlledShellRun[]
} {
  const requests: ShellExecRequest[] = []
  const runs: ControlledShellRun[] = []

  class FakeShellExecutor extends ShellExecutor {
    override get program(): ShellProgram {
      return { dialect: 'bash', executable: '/bin/bash' }
    }

    resolve(request: ShellExecRequest): ShellExecSpec {
      requests.push(request)
      return {
        command: request.command,
        workdir: request.workdir ?? '/default-workdir',
        timeoutMs: request.timeoutMs ?? 60_000,
        onExpiry: request.onExpiry ?? 'kill',
        stdoutMaxBytes: request.stdoutMaxBytes ?? 65_536,
        signal: request.signal,
        stdin: request.stdin,
        env: request.env,
        dshEnv: request.dshEnv,
        sandboxPolicy: request.sandboxPolicy,
      }
    }

    async execute(spec: ShellExecSpec): Promise<ShellExecution> {
      if (options.executeError !== undefined) throw options.executeError
      const deltas: string[] = []
      let status: 'running' | 'completed' | 'killed' = 'running'
      let exitCode: number | null = null
      let termSignal: NodeJS.Signals | null = null
      let wasKilled = false
      let resolveResult!: (result: ShellRunResult) => void
      let rejectResult!: (error: unknown) => void
      let resolveDone!: () => void

      const done = new Promise<void>((resolve) => { resolveDone = resolve })
      const resultPromise = new Promise<ShellRunResult>((resolve, reject) => {
        resolveResult = resolve
        rejectResult = reject
      })

      const finish = (partial: Partial<ShellRunResult> = {}): void => {
        if (status !== 'running') return
        const finalResult: ShellRunResult = {
          exitCode: partial.exitCode === undefined ? 0 : partial.exitCode,
          signal: partial.signal ?? null,
          timedOut: partial.timedOut ?? false,
          aborted: partial.aborted ?? wasKilled,
          timeoutMs: spec.timeoutMs,
          stdout: partial.stdout ?? { text: '', truncated: false },
          stderr: partial.stderr ?? { text: '', truncated: false },
        }
        exitCode = finalResult.exitCode
        termSignal = finalResult.signal
        status = finalResult.aborted ? 'killed' : 'completed'
        resolveResult(finalResult)
        resolveDone()
      }

      const fail = (error: unknown): void => {
        if (status !== 'running') return
        status = 'killed'
        rejectResult(error)
        resolveDone()
      }

      const kill = (): boolean => {
        if (status !== 'running') return false
        wasKilled = true
        finish({ exitCode: null, aborted: true })
        return true
      }

      spec.signal?.addEventListener('abort', () => { kill() }, { once: true })

      const handle: ShellExecution = {
        get status() { return status },
        get exitCode() { return exitCode },
        get signal() { return termSignal },
        done,
        readOutput(): ShellProcessRead {
          const delta = deltas.splice(0).join('')
          return { delta, lossy: false }
        },
        observed: {
          stdout: { readFrom: () => ({ text: '', nextOffset: 0, lossy: false }) },
          stderr: { readFrom: () => ({ text: '', nextOffset: 0, lossy: false }) },
        },
        kill,
        result: () => resultPromise,
      }

      const controlled: ControlledShellRun = {
        spec,
        killed: () => wasKilled,
        pushDelta: (delta) => { deltas.push(delta) },
        finish,
        fail,
      }
      runs.push(controlled)

      if (options.immediateResult !== undefined) {
        finish(options.immediateResult(spec))
      }
      return handle
    }
  }

  const fakeCtx = new Context()
  onTestFinished(async () => { await fakeCtx.fiber.dispose() })
  const shell = new FakeShellExecutor(fakeCtx)

  return { shell, requests, runs }
}

/** Build a lightweight `TerminalApp` harness for Bash-mode interaction tests. */
async function bashAppHarness(options: {
  readonly shell?: ShellExecutor
  readonly workingDirectory?: string
  readonly sessionCwd?: string
  readonly seed?: readonly SessionEvent[]
  readonly color?: boolean
} = {}): Promise<{
  readonly app: TerminalApp
  readonly ctx: ReturnType<typeof freshContext>
  readonly agent: AgentDouble
  readonly headless: ReturnType<typeof headlessSession>['headless']
  readonly press: (data: string) => void
  readonly text: () => Promise<string>
  readonly transcript: () => TerminalTranscript
}> {
  const exit = appExitDouble()
  const agents = agentsDouble()
  const projections = projectionsDouble({})
  const seed = options.seed ?? []
  const query = sessionQueryDouble(async () => observation(seed))
  const commands = commandsDouble()
  const llm = llmDouble({
    providers: [{ id: 'alpha', name: 'Alpha' }],
    listModels: async () => [{ provider: 'alpha', id: 'm-1', name: 'Model One' }],
    resolveModelInfo: async (provider, model) => ({ provider, id: model, name: 'Model One' }),
  })
  const services: Record<string, unknown> = {
    agents: {
      ...agents.service,
      turnBoundaryOf: () => ({ openTurnStartSeq: null, lastStepStartSeq: null, lastStepBoundary: null, lastTurn: 0 }),
    },
    tools: toolsDouble(() => undefined),
    commands: commands.service,
    llm,
    sessionQuery: query.service,
    sessionProjections: projections.service,
    userQuestions: userQuestionsDouble(() => (async function* empty() {})()),
    appExit: exit.exit,
    ...(options.shell === undefined ? {} : { shell: options.shell }),
    ...(options.workingDirectory === undefined
      ? {}
      : { workingDirectory: { get: () => options.workingDirectory } }),
  }
  const ctx = freshContext(services)
  await mountSessions(ctx)
  const session = createSession(ctx, SessionId('session-test'), {
    ...(options.sessionCwd === undefined ? {} : { meta: { cwd: options.sessionCwd } }),
    ...(seed.length === 0 ? {} : { seed }),
  })
  const agent = agentDouble({ session })
  agents.bind(agent.agent)

  const owned = headlessSession({ screen: 'inline' })
  const startSpy = vi.spyOn(owned.session.tui, 'start')
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
  const config = terminalConfig({ color: options.color ?? false, screen: 'inline' })
  const app = new TerminalApp(ctx, config, exit.exit, () => owned.session)
  onTestFinished(() => { app.dispose() })
  const ui = app.createContribution()
  onTestFinished(new BashTuiController(ctx, ui).install())
  app.start()
  await vi.waitFor(() => { expect(startSpy).toHaveBeenCalled() })

  return {
    app,
    ctx,
    agent,
    headless: owned.headless,
    press: (data) => { owned.headless.press(data) },
    text: async () => (await screenLines(owned.headless)).join('\n'),
    transcript: () => Reflect.get(app, 'transcript') as TerminalTranscript,
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  setCopyLocale('en')
})

describe('bash-mode helpers', () => {
  it('parses leading ! and !! prefixes and ignores ordinary prompts', () => {
    expect(parseLeadingBashCommand('!git status')).toEqual({ mode: 'context', command: 'git status' })
    expect(parseLeadingBashCommand('!!  ls -la  ')).toEqual({ mode: 'local', command: 'ls -la' })
    expect(parseLeadingBashCommand('hello world')).toBeUndefined()
  })

  it('resolves working directory from workingDirectory service, session header, or process.cwd()', async () => {
    const plainCtx = freshContext()
    expect(resolveBashWorkdir(plainCtx, undefined)).toBe(process.cwd())

    await mountSessions(plainCtx)
    const bareSession = createSession(plainCtx, SessionId('s-bare'))
    const bareAgent = agentDouble({ session: bareSession })
    expect(resolveBashWorkdir(plainCtx, bareAgent.agent)).toBe(process.cwd())

    const headerSession = createSession(plainCtx, SessionId('s-header'), { meta: { cwd: '/header/cwd' } })
    const headerAgent = agentDouble({ session: headerSession })
    expect(resolveBashWorkdir(plainCtx, headerAgent.agent)).toBe('/header/cwd')

    const trackedCtx = freshContext({ workingDirectory: { get: () => '/tracked/cwd' } })
    expect(resolveBashWorkdir(trackedCtx, headerAgent.agent)).toBe('/tracked/cwd')
  })

  it('round-trips <user-bash-command> envelopes including multi-line commands, signals, cancellation, truncation, and spill attributes', () => {
    const success: SettledUserBash = {
      mode: 'context',
      command: 'echo "hello"\necho "world"',
      output: 'hello\nworld',
      exitCode: 0,
      signal: null,
      cancelled: false,
    }
    const encodedSuccess = formatBashContextMessage(success)
    expect(encodedSuccess).toContain('exit="0"')
    expect(encodedSuccess).toContain('cmd-lines="2"')
    expect(parseBashContextMessage(encodedSuccess)).toEqual(success)

    const cancelled: SettledUserBash = {
      mode: 'context',
      command: 'sleep 10',
      output: '',
      exitCode: null,
      signal: null,
      cancelled: true,
    }
    expect(parseBashContextMessage(formatBashContextMessage(cancelled))).toEqual(cancelled)

    const signaled: SettledUserBash = {
      mode: 'context',
      command: './server',
      output: 'booting',
      exitCode: null,
      signal: 'SIGTERM',
      cancelled: false,
      spillPath: '/tmp/spill-"1"&2.log',
    }
    expect(parseBashContextMessage(formatBashContextMessage(signaled))).toEqual(signaled)

    const bare: SettledUserBash = {
      mode: 'context',
      command: 'noop',
      output: '',
      exitCode: null,
      signal: null,
      cancelled: false,
    }
    expect(parseBashContextMessage(formatBashContextMessage(bare))).toEqual(bare)

    const hugeOutput = 'x'.repeat(17_000)
    const truncatedPlain = formatBashContextMessage({
      mode: 'context',
      command: 'big',
      output: hugeOutput,
      exitCode: 1,
      signal: null,
      cancelled: false,
    })
    expect(truncatedPlain).toContain('… [output truncated]')

    const truncatedSpill = formatBashContextMessage({
      mode: 'context',
      command: 'big',
      output: hugeOutput,
      exitCode: 1,
      signal: null,
      cancelled: false,
      spillPath: '/tmp/full.log',
    })
    expect(truncatedSpill).toContain('full output: /tmp/full.log')

    expect(parseBashContextMessage('ordinary user message')).toBeUndefined()
    expect(parseBashContextMessage('<user-bash-command unclosed\n</user-bash-command>')).toBeUndefined()
    expect(parseBashContextMessage('<user-bash-command\nbad="1">\n$ ls\n</user-bash-command>')).toBeUndefined()
    expect(parseBashContextMessage('<user-bash-command trailing   >\n$ ls\n</user-bash-command>'))
      .toEqual({ mode: 'context', command: 'ls', output: '', exitCode: null, signal: null, cancelled: false })
    expect(parseBashContextMessage('<user-bash-command broken="unterminated>\n$ ls\n</user-bash-command>'))
      .toEqual({ mode: 'context', command: 'ls', output: '', exitCode: null, signal: null, cancelled: false })
    expect(parseBashContextMessage('<user-bash-command>\nnot-a-prompt\n</user-bash-command>')).toBeUndefined()
    expect(parseBashContextMessage('<user-bash-command cmd-lines="5">\n$ only-one-line\n</user-bash-command>')).toBeUndefined()
    expect(parseBashContextMessage('<user-bash-command cmd-lines="0" exit="nan">\n$ echo ok\nhi\n</user-bash-command>')).toEqual({
      mode: 'context',
      command: 'echo ok',
      output: 'hi',
      exitCode: null,
      signal: null,
      cancelled: false,
    })
  })

  it('streams bounded live deltas and handles spawn errors and pre-spawn cancellation cleanly', async () => {
    const ctx = freshContext()
    const { shell, runs } = fakeShellExecutor()
    const outputs: string[] = []
    let settled: SettledUserBash | undefined
    let finished = false

    const run = startUserBashCommand({
      ctx,
      shell,
      agent: undefined,
      mode: 'local',
      command: 'stream-test',
      card: {
        setOutput: (out) => { outputs.push(out) },
        settle: (s) => { settled = s },
      },
      recordInjectedMessage: () => {},
      onDone: () => { finished = true },
      pollIntervalMs: 5,
    })

    await vi.waitFor(() => { expect(runs).toHaveLength(1) })
    runs[0]?.pushDelta('a'.repeat(40_000))
    await vi.waitFor(() => { expect(outputs.length).toBeGreaterThan(0) })
    runs[0]?.pushDelta('b'.repeat(40_000))
    await vi.waitFor(() => { expect(outputs.at(-1)?.length).toBe(65_536) })
    runs[0]?.finish({
      exitCode: 0,
      stdout: { text: 'out-line\n', truncated: false },
      stderr: { text: 'err-line\n', truncated: false, spillPath: '/tmp/stderr.log' },
    })
    await run.done
    expect(finished).toBe(true)
    expect(settled).toEqual({
      mode: 'local',
      command: 'stream-test',
      output: 'out-line\nerr-line',
      exitCode: 0,
      signal: null,
      cancelled: false,
      spillPath: '/tmp/stderr.log',
    })

    // Infrastructure failure (`execute` throws)
    const failing = fakeShellExecutor({ executeError: new Error('spawn ENOENT') })
    let failedSettled: SettledUserBash | undefined
    const failedRun = startUserBashCommand({
      ctx,
      shell: failing.shell,
      agent: undefined,
      mode: 'context',
      command: 'bad-bin',
      card: { setOutput: () => {}, settle: (s) => { failedSettled = s } },
      recordInjectedMessage: () => {},
      onDone: () => {},
    })
    await failedRun.done
    expect(failedSettled?.exitCode).toBe(1)
    expect(failedSettled?.output).toContain('spawn ENOENT')

    // Non-Error throw + user cancel before execute rejects
    const stringFail = fakeShellExecutor({ executeError: 'raw failure' })
    let stringSettled: SettledUserBash | undefined
    const stringRun = startUserBashCommand({
      ctx,
      shell: stringFail.shell,
      agent: undefined,
      mode: 'local',
      command: 'bad-str',
      card: { setOutput: () => {}, settle: (s) => { stringSettled = s } },
      recordInjectedMessage: () => {},
      onDone: () => {},
    })
    await stringRun.done
    expect(stringSettled?.output).toBe('raw failure')

    const cancelBeforeSpawn = fakeShellExecutor({ executeError: new Error('aborted') })
    let cancelledSettled: SettledUserBash | undefined
    const preCancelled = startUserBashCommand({
      ctx,
      shell: cancelBeforeSpawn.shell,
      agent: undefined,
      mode: 'local',
      command: 'pre-cancel',
      card: { setOutput: () => {}, settle: (s) => { cancelledSettled = s } },
      recordInjectedMessage: () => {},
      onDone: () => {},
    })
    preCancelled.cancel()
    preCancelled.cancel()
    await preCancelled.done
    expect(cancelledSettled?.cancelled).toBe(true)
  })
})

describe('UserBashBlock rendering across card modes', () => {
  it('renders live tail in collapsed mode, full lines in expanded mode, and header+status in hidden mode', () => {
    let mode: CardMode = 'collapsed'
    const palette = createPalette(false)
    const context: BlockContext = {
      palette,
      markdown: createMarkdownTheme(palette),
      previewLines: 2,
      cardMode: () => mode,
    }
    const block = new UserBashBlock('line1\nline2', 'local', context)
    block.setOutput('1\n2\n3\n4\n')

    const liveCollapsed = block.render(80)
    expect(liveCollapsed[0]).toBe('○ $ line1 … · local')
    expect(liveCollapsed).toContain('  … 2 more lines (Ctrl+O to expand)')
    expect(liveCollapsed).toContain('  3')
    expect(liveCollapsed).toContain('  4')
    // Cached repeat render
    expect(block.render(80)).toBe(liveCollapsed)

    block.settle({
      mode: 'local',
      command: 'line1\nline2',
      output: '1\n2\n3\n4\n',
      exitCode: 2,
      signal: null,
      cancelled: false,
      spillPath: '/tmp/spill.txt',
    })
    const settledCollapsed = block.render(80)
    expect(settledCollapsed[0]).toBe('● $ line1 … · local')
    expect(settledCollapsed).toContain('  1')
    expect(settledCollapsed).toContain('  2')
    expect(settledCollapsed).toContain('  … 2 more lines (Ctrl+O to expand)')
    expect(settledCollapsed).toContain('  [exit 2]')
    expect(settledCollapsed).toContain('  [full output: /tmp/spill.txt]')

    mode = 'expanded'
    block.invalidate()
    const expanded = block.render(80)
    expect(expanded).toContain('  4')

    mode = 'hidden'
    const hidden = block.render(80)
    expect(hidden).toEqual([
      '● $ line1 … · local',
      '  [exit 2]',
      '  [full output: /tmp/spill.txt]',
    ])

    // Signal & cancelled footer branches and MAX_BODY_LINES cap
    const signalBlock = new UserBashBlock('kill-me', 'context', context)
    mode = 'expanded'
    const fiveThousandLines = Array.from({ length: 4005 }, (_, index) => `row-${String(index)}`).join('\n')
    signalBlock.settle({
      mode: 'context',
      command: 'kill-me',
      output: fiveThousandLines,
      exitCode: null,
      signal: 'SIGKILL',
      cancelled: false,
    })
    const signalRendered = signalBlock.render(80)
    expect(signalRendered.at(-1)).toBe('  [SIGKILL]')
    expect(signalRendered.length).toBe(4002)

    const cancelBlock = new UserBashBlock('sleep 5', 'context', context)
    cancelBlock.settle({
      mode: 'context',
      command: 'sleep 5',
      output: '',
      exitCode: null,
      signal: null,
      cancelled: true,
    })
    expect(cancelBlock.render(80)).toEqual(['● $ sleep 5', '  [cancelled]'])
  })
})

describe('TerminalApp interactive ! and !! Bash mode', () => {
  it('activates ! and !! modes, steps back with Backspace, cancels with Esc/Ctrl+C without interrupting a running turn, and refreshes on locale change', async () => {
    const { shell } = fakeShellExecutor({
      immediateResult: () => ({
        exitCode: 0,
        signal: null,
        timedOut: false,
        aborted: false,
        timeoutMs: 60_000,
        stdout: { text: 'ok', truncated: false },
        stderr: { text: '', truncated: false },
      }),
    })
    const harness = await bashAppHarness({ shell, color: true })

    // Running Agent turn must NOT be interrupted by Esc or Ctrl+C while in Bash mode
    harness.agent.setStatus('running')
    harness.ctx.emit('agent/status', { agent: harness.agent.agent, status: 'running' })

    // `!` enters context Bash mode
    harness.press('!')
    await waitForScreen(harness.headless, '!>')
    expect(await harness.text()).toContain('Bash mode (shared with agent)')

    // Live locale update refreshes the active Bash mode hint
    harness.app.applyConfig(terminalConfig({ color: false, locale: 'zh', screen: 'inline' }))
    await waitForScreen(harness.headless, 'Bash 模式')
    harness.app.applyConfig(terminalConfig({ color: false, locale: 'en', screen: 'inline' }))

    // Second `!` on empty editor enters local `!!` mode
    harness.press('!')
    await waitForScreen(harness.headless, '!!>')
    expect(await harness.text()).toContain('Local bash mode')

    // Third `!` passes through as command text (`! true`), then Backspace removes it, then steps back `!!>` -> `!>` -> `dsh>`
    harness.press('!')
    harness.press('\x7f')
    harness.press('\x7f')
    await waitForScreen(harness.headless, '!>')
    harness.press('\x7f')
    await waitForScreen(harness.headless, 'dsh>')

    // Enter `!` mode, type draft text, press Esc -> clears draft, restores `dsh>`, does NOT cancel running Agent turn
    harness.press('!')
    harness.press('l')
    harness.press('s')
    harness.press('\x1b')
    await waitForScreen(harness.headless, 'dsh>')
    expect(harness.agent.cancels).toEqual([])

    // Enter `!!` mode, press Ctrl+C -> cancels Bash mode without cancelling running Agent turn
    harness.press('!')
    harness.press('!')
    harness.press('\x03')
    await waitForScreen(harness.headless, 'dsh>')
    expect(harness.agent.cancels).toEqual([])

    // Empty submission in `!` mode simply exits back to `dsh>`
    harness.press('!')
    harness.press('\r')
    await waitForScreen(harness.headless, 'dsh>')
  })

  it('executes ! under full host access in Session workdir, injects context once without transcript duplication, and excludes !! from context', async () => {
    const { shell, requests } = fakeShellExecutor({
      immediateResult: spec => ({
        exitCode: 0,
        signal: null,
        timedOut: false,
        aborted: false,
        timeoutMs: 60_000,
        stdout: { text: `ran:${spec.command}@${spec.workdir}\n`, truncated: false },
        stderr: { text: '', truncated: false },
      }),
    })
    const harness = await bashAppHarness({ shell, workingDirectory: '/repo/subdir' })

    // 1. `!` context mode execution
    harness.press('!')
    for (const ch of 'git status') harness.press(ch)
    harness.press('\r')

    await waitForScreen(harness.headless, '● $ git status')
    await waitForScreen(harness.headless, 'ran:git status@/repo/subdir')
    expect(requests[0]).toMatchObject({
      command: 'git status',
      workdir: '/repo/subdir',
      onExpiry: 'none',
      sandboxPolicy: { mode: 'danger-full-access', workspaceRoot: '/repo/subdir' },
    })
    expect(harness.agent.injected).toHaveLength(1)
    const injectedMsg = harness.agent.injected[0]!
    expect(messageText(injectedMsg)).toContain('<user-bash-command exit="0">')
    expect(messageText(injectedMsg)).toContain('$ git status')

    // Simulate next-turn durable commit of the injected `UserMessage`: transcript must NOT duplicate it!
    const blocksBeforeCommit = harness.transcript().renderedBlocks().length
    harness.transcript().append({
      seq: SessionSeq(1),
      time: Date.now(),
      surfaceOp: 'append',
      type: 'user/message',
      data: injectedMsg,
    })
    expect(harness.transcript().renderedBlocks().length).toBe(blocksBeforeCommit)

    // 2. `!!` local mode execution via Ctrl+Enter — excluded from Agent context
    harness.press('!')
    harness.press('!')
    for (const ch of 'pwd') harness.press(ch)
    harness.press('\x1b[13;5u')
    await waitForScreen(harness.headless, '● $ pwd · local')
    expect(harness.agent.injected).toHaveLength(1)

    // 3. Submitting a recalled/prefixed `!echo from-history` directly from normal mode dispatches to Bash mode
    const editor = Reflect.get(harness.app, 'editor') as { onSubmit?: (line: string) => void }
    editor.onSubmit?.('!echo from-history')
    await waitForScreen(harness.headless, '● $ echo from-history')
    expect(harness.agent.injected).toHaveLength(2)
    expect(harness.agent.received).toEqual([])
  })

  it('aborts an in-flight Bash subprocess on Esc, Ctrl+C, or dispose() and guards concurrent runs or missing shell', async () => {
    const { shell, runs } = fakeShellExecutor()
    const harness = await bashAppHarness({ shell })
    harness.agent.setStatus('running')

    // Launch a long-running `! sleep 30` and stream live output into the transcript card
    harness.press('!')
    for (const ch of 'sleep 30') harness.press(ch)
    harness.press('\r')
    await vi.waitFor(() => { expect(runs).toHaveLength(1) })
    runs[0]?.pushDelta('streaming-tick\n')
    await waitForScreen(harness.headless, 'streaming-tick')

    // Bare `!` submitted directly is a no-op; starting a second command while one is running prints a busy warning notice
    const editor = Reflect.get(harness.app, 'editor') as { onSubmit?: (line: string) => void }
    editor.onSubmit?.('!   ')
    editor.onSubmit?.('!echo second')
    await waitForScreen(harness.headless, 'A shell command is already running')

    // Esc kills the running Bash command without cancelling the running Agent turn
    harness.press('\x1b')
    await waitForScreen(harness.headless, '[cancelled]')
    expect(runs[0]?.killed()).toBe(true)
    expect(harness.agent.cancels).toEqual([])

    // Second long-running command cancelled via Ctrl+C
    harness.press('!')
    for (const ch of 'sleep 60') harness.press(ch)
    harness.press('\r')
    await vi.waitFor(() => { expect(runs).toHaveLength(2) })
    harness.press('\x03')
    await vi.waitFor(() => { expect(runs[1]?.killed()).toBe(true) })
    expect(harness.agent.cancels).toEqual([])

    // Third long-running command aborted on `app.dispose()`
    harness.press('!')
    for (const ch of 'sleep 90') harness.press(ch)
    harness.press('\r')
    await vi.waitFor(() => { expect(runs).toHaveLength(3) })
    harness.app.dispose()
    expect(runs[2]?.killed()).toBe(true)

    // Missing `shell` service reports localized notice
    const noShellHarness = await bashAppHarness()
    noShellHarness.press('!')
    for (const ch of 'ls') noShellHarness.press(ch)
    noShellHarness.press('\r')
    await waitForScreen(noShellHarness.headless, 'This composition has no shell executor.')
  })

  it('replays historical <user-bash-command> messages as UserBashBlock on Session resume', async () => {
    const historicalEnvelope = formatBashContextMessage({
      mode: 'context',
      command: 'uname -s',
      output: 'Darwin',
      exitCode: 0,
      signal: null,
      cancelled: false,
    })
    const harness = await bashAppHarness({
      seed: [userMessage(0, historicalEnvelope)],
    })

    await waitForScreen(harness.headless, '● $ uname -s')
    await waitForScreen(harness.headless, 'Darwin')
    expect(harness.transcript().renderedBlocks()).toContain('UserBashBlock')
    expect(await harness.text()).not.toContain('<user-bash-command')
  })
})
