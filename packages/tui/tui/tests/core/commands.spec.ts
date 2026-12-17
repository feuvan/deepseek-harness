import { afterEach, describe, expect, it, vi } from 'vitest'
import { CommandId } from '@deepseek-ai/dsh-commands'
import type { CommandDescriptor } from '@deepseek-ai/dsh-commands'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { Composer, type ComposerDeps, type LocalCommands } from '../../src/commands.ts'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import { chinese, copy, setCopyLocale } from '../../src/copy.ts'
import { createSession, mountSessions } from '../support/fakes.ts'
import {
  agentDouble, commandsDouble, freshContext, type AgentDouble, type CommandsDouble,
} from './harness.ts'

afterEach(() => {
  setCopyLocale('en')
})

/** One composer under test with its recorded outcomes. */
interface ComposerHarness {
  readonly composer: Composer
  readonly commands: CommandsDouble
  readonly local: string[]
  readonly reasoningArgs: (string | undefined)[]
  readonly effortArgs: (string | undefined)[]
  readonly permissionArgs: (string | undefined)[]
  readonly queueArgs: (string | undefined)[]
  readonly steerArgs: (string | undefined)[]
  readonly btwArgs: (string | undefined)[]
  readonly presetArgs: (string | undefined)[]
  readonly newArgs: (string | undefined)[]
  readonly resumeArgs: (string | undefined)[]
  readonly rewindArgs: (string | undefined)[]
  readonly cardArgs: (string | undefined)[]
  readonly configures: string[]
  readonly notices: string[]
  readonly agent: AgentDouble
  readonly ready: (agent: Agent | undefined) => void
}

/**
 * Build one composer over a real Session store and a command-registry double.
 * @param options - descriptors, execution override, and initial Agent status.
 * @returns the composer harness.
 */
async function composerHarness(options: {
  descriptors?: readonly CommandDescriptor[]
  execute?: (line: string) => Promise<import('@deepseek-ai/dsh-commands').CommandExecution | undefined>
  status?: 'idle' | 'running'
  expandPrompt?: ComposerDeps['expandPrompt']
  choices?: ComposerDeps['choices']
  busyEnter?: 'queue' | 'steer'
  isPlanModeActive?: () => boolean
  onCommandSettled?: () => void
} = {}): Promise<ComposerHarness> {
  const ctx = freshContext()
  await mountSessions(ctx)
  const session = createSession(ctx, SessionId('composer-session'))
  const agent = agentDouble({ session, ...(options.status === undefined ? {} : { status: options.status }) })
  const commands = commandsDouble({
    ...(options.descriptors === undefined ? {} : { descriptors: options.descriptors }),
    ...(options.execute === undefined ? {} : { execute: options.execute }),
  })
  ctx.provide('commands', commands.service)
  const local: string[] = []
  const reasoningArgs: (string | undefined)[] = []
  const effortArgs: (string | undefined)[] = []
  const permissionArgs: (string | undefined)[] = []
  const queueArgs: (string | undefined)[] = []
  const steerArgs: (string | undefined)[] = []
  const btwArgs: (string | undefined)[] = []
  const presetArgs: (string | undefined)[] = []
  const newArgs: (string | undefined)[] = []
  const resumeArgs: (string | undefined)[] = []
  const rewindArgs: (string | undefined)[] = []
  const cardArgs: (string | undefined)[] = []
  const configures: string[] = []
  const notices: string[] = []
  let presented: Agent | undefined = agent.agent
  const record = (name: string) => (): void => { local.push(name) }
  const controls: LocalCommands = {
    help: record('help'),
    status: record('status'),
    model: record('model'),
    clear: record('clear'),
    reasoning: (argument) => { local.push('reasoning'); reasoningArgs.push(argument) },
    cards: (argument) => { local.push('cards'); cardArgs.push(argument) },
    redraw: record('redraw'),
    effort: (argument) => { local.push('effort'); effortArgs.push(argument) },
    permission: (argument) => { local.push('permission'); permissionArgs.push(argument) },
    queue: (argument) => { local.push('queue'); queueArgs.push(argument) },
    steer: (argument) => { local.push('steer'); steerArgs.push(argument) },
    btw: (argument) => { local.push('btw'); btwArgs.push(argument) },
    config: () => { local.push('config'); configures.push('config') },
    login: record('login'),
    account: record('account'),
    update: record('update'),
    plugin: record('plugin'),
    preset: (argument) => { local.push('preset'); presetArgs.push(argument) },
    newSession: (argument) => { local.push('new'); newArgs.push(argument) },
    sessions: () => { local.push('sessions') },
    resume: (argument) => { local.push('resume'); resumeArgs.push(argument) },
    rewind: (argument) => { local.push('rewind'); rewindArgs.push(argument) },
    terminal: () => { local.push('terminal') },
    exit: record('exit'),
  }
  const composer = new Composer({
    ctx,
    agent: () => presented,
    local: controls,
    notice: (text) => { notices.push(text) },
    busyEnter: options.busyEnter ?? 'queue',
    ...(options.expandPrompt === undefined ? {} : { expandPrompt: options.expandPrompt }),
    ...(options.choices === undefined ? {} : { choices: options.choices }),
    ...(options.isPlanModeActive === undefined ? {} : { isPlanModeActive: options.isPlanModeActive }),
    ...(options.onCommandSettled === undefined ? {} : { onCommandSettled: options.onCommandSettled }),
  })
  return {
    composer,
    commands,
    local,
    reasoningArgs,
    effortArgs,
    permissionArgs,
    queueArgs,
    steerArgs,
    btwArgs,
    presetArgs,
    newArgs,
    resumeArgs,
    rewindArgs,
    cardArgs,
    configures,
    notices,
    agent,
    ready: (next) => { presented = next },
  }
}

describe('Composer.submit', () => {
  it.each([
    ['help', 'help'],
    ['status', 'status'],
    ['model', 'model'],
    ['clear', 'clear'],
    ['reasoning', 'reasoning'],
    ['cards', 'cards'],
    ['redraw', 'redraw'],
    ['effort', 'effort'],
    ['permission', 'permission'],
    ['queue', 'queue'],
    ['steer', 'steer'],
    ['btw', 'btw'],
    ['config', 'config'],
    ['preset', 'preset'],
    ['new', 'new'],
    ['sessions', 'sessions'],
    ['resume', 'resume'],
    ['rewind', 'rewind'],
    ['exit', 'exit'],
    ['quit', 'exit'],
  ] as const)('runs the terminal-local /%s control', async (name, control) => {
    const harness = await composerHarness()

    harness.composer.submit(`/${name}`)

    expect(harness.local).toEqual([control])
    expect(harness.commands.executed).toEqual([])
  })

  it('dispatches /new with or without an optional initial prompt', async () => {
    const harness = await composerHarness()

    harness.composer.submit('/new')
    harness.composer.submit('/new start fresh task')

    expect(harness.local).toEqual(['new', 'new'])
    expect(harness.newArgs).toEqual([undefined, 'start fresh task'])
  })

  it('dispatches /resume with an exact Session id', async () => {
    const harness = await composerHarness()

    harness.composer.submit('/resume session-other')

    expect(harness.local).toEqual(['resume'])
    expect(harness.resumeArgs).toEqual(['session-other'])
  })

  it('dispatches /rewind with optional last or turn selector', async () => {
    const harness = await composerHarness()

    harness.composer.submit('/rewind')
    harness.composer.submit('/rewind last')
    harness.composer.submit('/rewind #2')

    expect(harness.local).toEqual(['rewind', 'rewind', 'rewind'])
    expect(harness.rewindArgs).toEqual([undefined, 'last', '#2'])
    expect(harness.composer.slashCommands()).toContainEqual(expect.objectContaining({
      name: 'rewind',
      argumentHint: '[last|#<turn>]',
    }))
  })

  it('dispatches /btw with a side question or bare reopen', async () => {
    const harness = await composerHarness()

    harness.composer.submit('/btw what does parseCmdline do?')
    harness.composer.submit('/btw')

    expect(harness.local).toEqual(['btw', 'btw'])
    expect(harness.btwArgs).toEqual(['what does parseCmdline do?', undefined])
    expect(harness.composer.slashCommands()).toContainEqual(expect.objectContaining({
      name: 'btw',
      argumentHint: '<question>',
    }))
  })

  it('runs a local control with trailing arguments and tabs', async () => {
    const harness = await composerHarness()

    harness.composer.submit('/help\tignored')
    harness.composer.submit('/status later')

    expect(harness.local).toEqual(['help', 'status'])
  })

  it.each(['', '   ', '\n\t '])('ignores blank input %j', async (line) => {
    const harness = await composerHarness()

    harness.composer.submit(line)

    expect(harness.local).toEqual([])
    expect(harness.notices).toEqual([])
    expect(harness.agent.received).toEqual([])
  })

  it('treats a slash line with an uppercase name as a prompt', async () => {
    const harness = await composerHarness()

    harness.composer.submit('/Help me')

    expect(harness.agent.received).toEqual(['/Help me'])
    expect(harness.local).toEqual([])
  })

  it('reports an unregistered command while the agent is not ready', async () => {
    const harness = await composerHarness()
    harness.ready(undefined)

    harness.composer.submit('/missing')

    expect(harness.notices).toEqual(['The agent is not ready yet.'])
  })

  it('reports an unknown registered command', async () => {
    const harness = await composerHarness({ execute: async () => undefined })

    harness.composer.submit('/missing')
    await vi.waitFor(() => {
      expect(harness.notices).toEqual(['Unknown command: /missing. Type /help for the available commands.'])
    })
    expect(harness.commands.executed).toEqual(['/missing'])
  })

  it('stays silent when the registered command settles successfully', async () => {
    const harness = await composerHarness({
      execute: async () => ({ commandId: CommandId('command-1'), result: { kind: 'success' } }),
    })

    harness.composer.submit('/inspect')
    await Promise.resolve()
    await Promise.resolve()

    expect(harness.commands.executed).toEqual(['/inspect'])
    expect(harness.notices).toEqual([])
  })

  it.each([
    ['an Error', new Error('inspect failed'), 'Command failed: inspect failed'],
    ['a non-Error', 'inspect failed', 'Command failed: inspect failed'],
  ] as const)('reports a command rejection from %s', async (_label, rejection, message) => {
    const harness = await composerHarness({
      execute: async () => { throw rejection },
    })

    harness.composer.submit('/inspect')

    await vi.waitFor(() => { expect(harness.notices).toEqual([message]) })
  })

  it('reports a prompt while the agent is not ready', async () => {
    const harness = await composerHarness()
    harness.ready(undefined)

    harness.composer.submit('hello')

    expect(harness.notices).toEqual(['The agent is not ready yet.'])
    expect(harness.agent.received).toEqual([])
  })

  it('follows up with a prompt while the agent is idle', async () => {
    const harness = await composerHarness({ status: 'idle' })

    harness.composer.submit('  keep exact text ')

    expect(harness.agent.received).toEqual(['  keep exact text '])
  })

  it('queues a prompt while running under the default busy-Enter mode', async () => {
    const harness = await composerHarness({ status: 'running' })

    harness.composer.submit('queue this')

    expect(harness.agent.followups).toEqual(['queue this'])
    expect(harness.agent.steered).toEqual([])
    expect(harness.notices).toEqual([copy.queue.queued])
  })

  it('steers a prompt while running when busy-Enter is steer', async () => {
    const harness = await composerHarness({ status: 'running', busyEnter: 'steer' })

    harness.composer.submit('steer this')

    expect(harness.agent.steered).toEqual(['steer this'])
    expect(harness.agent.followups).toEqual([])
    expect(harness.notices).toEqual([copy.queue.steered])
  })

  it.each([
    { configured: 'queue', mode: 'steer', expected: 'steer' },
    { configured: 'steer', mode: 'queue', expected: 'queue' },
  ] as const)('honours the explicit $mode delivery over a $configured busy-Enter', async ({ configured, mode, expected }) => {
    const harness = await composerHarness({ status: 'running', busyEnter: configured })

    harness.composer.submit('explicit', mode)

    if (expected === 'steer') {
      expect(harness.agent.steered).toEqual(['explicit'])
      expect(harness.agent.followups).toEqual([])
      expect(harness.notices).toEqual([copy.queue.steered])
    } else {
      expect(harness.agent.followups).toEqual(['explicit'])
      expect(harness.agent.steered).toEqual([])
      expect(harness.notices).toEqual([copy.queue.queued])
    }
  })

  it('delivers an idle prompt as a follow-up regardless of the explicit mode', async () => {
    const harness = await composerHarness({ status: 'idle', busyEnter: 'steer' })

    harness.composer.submit('idle prompt', 'steer')

    expect(harness.agent.followups).toEqual(['idle prompt'])
    expect(harness.agent.steered).toEqual([])
    expect(harness.notices).toEqual([])
  })

  it('passes the explicit mode through the expanding path', async () => {
    const harness = await composerHarness({
      status: 'running',
      busyEnter: 'queue',
      expandPrompt: async () => ({ content: [{ type: 'text', text: 'expanded' }], notices: [] }),
    })

    harness.composer.submit('with @a.png', 'steer')

    await vi.waitFor(() => { expect(harness.agent.steered).toEqual(['expanded']) })
    expect(harness.notices).toEqual([copy.queue.steered])
  })

  it('sends the expanded prompt content and reports its notices', async () => {
    const attachment = {
      attachmentId: AttachmentId('attachment-1'),
      mediaType: 'image/png' as const,
      bytes: 3,
      width: 1,
      height: 1,
    }
    const content: ContentBlock[] = [{ type: 'text', text: 'look @a.png' }, { type: 'image', attachment }]
    const harness = await composerHarness({
      expandPrompt: async () => ({ content, notices: ['first notice', 'second notice'] }),
    })
    const sent: ContentBlock[][] = []
    vi.spyOn(harness.agent.agent, 'followup').mockImplementation((message) => { sent.push([...message.content]) })

    harness.composer.submit('look @a.png')

    await vi.waitFor(() => { expect(sent).toHaveLength(1) })
    expect(sent[0]?.map(block => block.type)).toEqual(['text', 'image'])
    expect(harness.notices).toEqual(['first notice', 'second notice'])
  })

  it('omits the expansion for a composition without mention services', async () => {
    const harness = await composerHarness()
    const sent: ContentBlock[][] = []
    vi.spyOn(harness.agent.agent, 'followup').mockImplementation((message) => { sent.push([...message.content]) })

    harness.composer.submit('plain @a.png prompt')

    expect(sent).toEqual([[{ type: 'text', text: 'plain @a.png prompt' }]])
    expect(harness.notices).toEqual([])
  })

  it.each([
    ['an Error', new Error('mentions failed'), 'mentions failed'],
    ['a non-Error', 'mentions failed', 'mentions failed'],
  ])('falls back to the plain prompt when expansion rejects with %s', async (_label, rejection, message) => {
    const harness = await composerHarness({
      expandPrompt: async () => { throw rejection },
    })
    const sent: ContentBlock[][] = []
    vi.spyOn(harness.agent.agent, 'followup').mockImplementation((received) => { sent.push([...received.content]) })

    harness.composer.submit('keep @a.png')

    await vi.waitFor(() => { expect(sent).toHaveLength(1) })
    expect(sent[0]).toEqual([{ type: 'text', text: 'keep @a.png' }])
    expect(harness.notices).toEqual([`Prompt preparation failed: ${message}`])
  })

  it('reports when the agent disappears while the prompt expands', async () => {
    let resolveExpansion!: (value: { content: ContentBlock[]; notices: string[] }) => void
    const harness = await composerHarness({
      expandPrompt: () => new Promise((resolve) => { resolveExpansion = resolve }),
    })

    harness.composer.submit('look @a.png')
    harness.ready(undefined)
    resolveExpansion({ content: [{ type: 'text', text: 'look @a.png' }], notices: [] })

    await vi.waitFor(() => { expect(harness.notices).toEqual(['The agent is not ready yet.']) })
    expect(harness.agent.received).toEqual([])
  })

  it('reports when the agent disappears after a failed expansion', async () => {
    let rejectExpansion!: (error: Error) => void
    const harness = await composerHarness({
      expandPrompt: () => new Promise((_resolve, reject) => { rejectExpansion = reject }),
    })

    harness.composer.submit('look @a.png')
    harness.ready(undefined)
    rejectExpansion(new Error('mentions failed'))

    await vi.waitFor(() => {
      expect(harness.notices).toEqual(['Prompt preparation failed: mentions failed'])
    })
    expect(harness.agent.received).toEqual([])
  })
})

describe('Composer.slashCommands', () => {
  it('lists the terminal-local controls while the agent is not ready', async () => {
    const harness = await composerHarness()
    harness.ready(undefined)

    const listed = harness.composer.slashCommands()

    expect(listed.map(command => command.name)).toEqual([
      'help', 'status', 'model', 'clear', 'reasoning', 'cards', 'redraw', 'effort', 'permission', 'queue', 'steer', 'btw', 'config', 'login', 'account', 'update', 'plugin', 'preset', 'new', 'sessions', 'resume', 'rewind', 'terminal', 'exit', 'quit',
    ])
    expect(listed.every(command => command.description !== undefined && command.description.length > 0)).toBe(true)
  })

  it('hints the optional prompt argument of /new and exact id argument of /resume', async () => {
    const harness = await composerHarness()

    const newCmd = harness.composer.slashCommands().find(command => command.name === 'new')
    const resume = harness.composer.slashCommands().find(command => command.name === 'resume')

    expect(newCmd).toMatchObject({ name: 'new', argumentHint: '[prompt]' })
    expect(newCmd).not.toHaveProperty('getArgumentCompletions')
    expect(resume).toMatchObject({ name: 'resume', argumentHint: '<id>' })
    expect(resume).not.toHaveProperty('getArgumentCompletions')
  })

  it('appends registered commands with their argument hints', async () => {
    const harness = await composerHarness({
      descriptors: [
        { name: 'inspect', description: 'Inspect state', input: { hint: '<target>' } },
        { name: 'ping', description: 'Ping the agent' },
      ],
    })

    const listed = harness.composer.slashCommands()

    expect(listed.at(-2)).toEqual({ name: 'inspect', description: 'Inspect state', argumentHint: '<target>' })
    expect(listed.at(-1)).toEqual({ name: 'ping', description: 'Ping the agent' })
  })
})

describe('Composer.helpLines', () => {
  it('lists local controls without a registered catalog', async () => {
    const harness = await composerHarness()
    harness.ready(undefined)

    const lines = harness.composer.helpLines()

    expect(lines[0]).toBe('Keys')
    expect(lines).toContain('  /help               Show keys and commands')
    expect(lines).toContain('  /preset             ' + copy.commands.preset)
    expect(lines).toContain('  /sessions           ' + copy.commands.sessions)
    expect(lines).toContain('  /resume             ' + copy.commands.resume)
    expect(lines).toContain('  /cards              ' + copy.commands.cards)
    expect(lines).toContain('  /steer              ' + copy.commands.steer)
    expect(lines).toContain('  /terminal           ' + copy.commands.terminal)
    expect(lines.some(line => line.includes('/inspect'))).toBe(false)
  })

  it('lists registered commands and their input hints', async () => {
    const harness = await composerHarness({
      descriptors: [
        { name: 'inspect', description: 'Inspect state', input: { hint: '<target>' } },
        { name: 'ping', description: 'Ping the agent' },
      ],
    })

    const lines = harness.composer.helpLines()

    expect(lines).toContain('  /inspect <target>   Inspect state')
    expect(lines).toContain('  /ping               Ping the agent')
  })
})

describe('Composer.statusLines', () => {
  it('reports the agent is not ready', async () => {
    const harness = await composerHarness()
    harness.ready(undefined)

    expect(harness.composer.statusLines()).toEqual(['The agent is not ready yet.'])
  })

  it('reports the Session, model, and status facts', async () => {
    const ctx = freshContext()
    await mountSessions(ctx)
    const session = createSession(ctx, SessionId('status-session'), { meta: { origin: 'subagent' } })
    const agent = agentDouble({ session, status: 'running', options: { provider: 'prov', model: 'mod' } })
    const composer = new Composer({
      ctx,
      agent: () => agent.agent,
      local: {
        help: () => {}, status: () => {}, model: () => {}, clear: () => {},
        reasoning: () => {}, cards: () => {}, redraw: () => {}, effort: () => {}, permission: () => {},
        queue: () => {}, steer: () => {}, btw: () => {}, config: () => {},
        login: () => {}, account: () => {}, update: () => {}, plugin: () => {},
        preset: () => {}, newSession: () => {}, sessions: () => {}, resume: () => {}, rewind: () => {}, terminal: () => {}, exit: () => {},
      },
      notice: () => {},
      busyEnter: 'queue',
    })

    expect(composer.statusLines()).toEqual([
      'Session    status-session',
      `Created    ${new Date(session.header.createdAt).toISOString()}`,
      'Provider   prov',
      'Model      mod',
      'Status     running',
      '',
      copy.panel.closeHint,
    ])
  })

  it('labels the status facts through the active copy', async () => {
    const harness = await composerHarness()

    const lines = harness.composer.statusLines()

    expect(lines.some(line => line.startsWith(copy.statusPanel.session))).toBe(true)
    expect(lines.some(line => line.startsWith(copy.statusPanel.model))).toBe(true)
  })
})

describe('Composer command arguments', () => {
  it('passes a parsed local-control argument', async () => {
    const harness = await composerHarness()

    harness.composer.submit('/effort high')
    harness.composer.submit('/effort')
    harness.composer.submit('/effort   ')

    expect(harness.effortArgs).toEqual(['high', undefined, undefined])
    expect(harness.local).toEqual(['effort', 'effort', 'effort'])
  })

  it('passes a parsed permission argument', async () => {
    const harness = await composerHarness()

    harness.composer.submit('/permission read-only')
    harness.composer.submit('/permission')

    expect(harness.permissionArgs).toEqual(['read-only', undefined])
    expect(harness.local).toEqual(['permission', 'permission'])
  })

  it('dispatches a registered command with its argument text unchanged', async () => {
    const harness = await composerHarness({
      execute: async () => ({ commandId: CommandId('command-1'), result: { kind: 'success' } }),
    })

    harness.composer.submit('/inspect src/app.ts')

    await vi.waitFor(() => { expect(harness.commands.executed).toEqual(['/inspect src/app.ts']) })
  })

  it('offers effort argument completions through the choice provider', async () => {
    const harness = await composerHarness({
      choices: {
        efforts: async () => [
          { value: 'low', label: 'Low', description: 'fast' },
          { value: 'high', label: 'High' },
          { value: 'default', label: 'default' },
        ],
      },
    })

    const effort = harness.composer.slashCommands().find(command => command.name === 'effort')

    expect(effort?.argumentHint).toBe('<level>')
    expect(await effort?.getArgumentCompletions?.('lo')).toEqual([{ value: 'low', label: 'Low', description: 'fast' }])
    expect(await effort?.getArgumentCompletions?.('HIGH')).toEqual([{ value: 'high', label: 'High' }])
    expect(await effort?.getArgumentCompletions?.('zzz')).toEqual([])
  })

  it('returns null for effort completions without a choice provider', async () => {
    const harness = await composerHarness()

    const effort = harness.composer.slashCommands().find(command => command.name === 'effort')

    expect(await effort?.getArgumentCompletions?.('')).toBeNull()
  })

  it('keeps the local permission entry and drops the registered duplicate', async () => {
    const harness = await composerHarness({
      descriptors: [{ name: 'permission', description: 'Set the permission preset', input: { hint: '<preset>' } }],
    })

    const listed = harness.composer.slashCommands()

    expect(listed.filter(command => command.name === 'permission')).toEqual([
      { name: 'permission', description: 'Show or switch the permission preset' },
    ])
  })

  it('offers preset completions on the local permission command', async () => {
    const harness = await composerHarness({
      descriptors: [{ name: 'permission', description: 'Set the permission preset', input: { hint: '<preset>' } }],
      choices: {
        permissions: () => [
          { value: 'read-only', label: 'Read only', description: 'no writes' },
          { value: 'workspace-write', label: 'Workspace write' },
        ],
      },
    })

    const permission = harness.composer.slashCommands().find(command => command.name === 'permission')

    expect(permission?.argumentHint).toBe('<preset>')
    expect(await permission?.getArgumentCompletions?.('read')).toEqual([{ value: 'read-only', label: 'Read only', description: 'no writes' }])
    expect(await permission?.getArgumentCompletions?.('')).toHaveLength(2)
  })

  it('omits permission argument completions without a choice provider', async () => {
    const harness = await composerHarness({
      descriptors: [{ name: 'permission', description: 'Set the permission preset', input: { hint: '<preset>' } }],
    })

    const permission = harness.composer.slashCommands().find(command => command.name === 'permission')

    expect(permission?.argumentHint).toBeUndefined()
    expect(permission).not.toHaveProperty('getArgumentCompletions')
  })

  it('deduplicates the registered permission command in the help body', async () => {
    const harness = await composerHarness({
      descriptors: [{ name: 'permission', description: 'Set the permission preset', input: { hint: '<preset>' } }],
    })

    const lines = harness.composer.helpLines()

    expect(lines.filter(line => line.includes('/permission'))).toEqual([
      '  /permission         Show or switch the permission preset',
    ])
  })

  it('lists the Shift+Tab permission and Ctrl+T effort keys in the help body', async () => {
    const harness = await composerHarness()

    const lines = harness.composer.helpLines()

    expect(lines).toContain('  Shift+Tab          cycle permission modes and plan mode')
    expect(lines).toContain('  Ctrl+T             cycle reasoning effort')
    expect(lines).toContain('  /effort             Show or set the reasoning effort')
    expect(lines).toContain('  /permission         Show or switch the permission preset')
    expect(lines).toContain('  /config             Show and change the configuration')
  })

  it('toggles bare /plan when Plan mode is active, normalizes /plan on, and invokes onCommandSettled', async () => {
    let planActive = false
    let settledCount = 0
    const executed: string[] = []
    const harness = await composerHarness({
      isPlanModeActive: () => planActive,
      onCommandSettled: () => { settledCount += 1 },
      execute: (line) => {
        executed.push(line)
        if (line === '/plan fail') return Promise.reject(new Error('boom'))
        return Promise.resolve({ commandId: CommandId('c-plan'), result: { kind: 'success' as const, text: 'ok' } })
      },
    })

    harness.composer.submit('/plan')
    await vi.waitFor(() => {
      expect(executed).toEqual(['/plan'])
      expect(settledCount).toBe(1)
    })

    planActive = true
    harness.composer.submit('/plan')
    await vi.waitFor(() => {
      expect(executed).toEqual(['/plan', '/plan off'])
      expect(settledCount).toBe(2)
    })

    harness.composer.submit('/plan on')
    await vi.waitFor(() => { expect(executed).toEqual(['/plan', '/plan off', '/plan']) })

    harness.composer.submit('/plan audit frontend deps')
    await vi.waitFor(() => { expect(executed).toEqual(['/plan', '/plan off', '/plan', '/plan audit frontend deps']) })

    harness.composer.submit('/plan fail')
    await vi.waitFor(() => { expect(settledCount).toBe(5) })
    expect(harness.notices).toContain('Command failed: boom')
  })
})


describe('Composer copy and /queue', () => {
  it('sources every local description from the active copy', async () => {
    const harness = await composerHarness()

    const expected: Record<string, string> = {
      help: copy.commands.help,
      status: copy.commands.status,
      model: copy.commands.model,
      clear: copy.commands.clear,
      reasoning: copy.commands.reasoning,
      cards: copy.commands.cards,
      redraw: copy.commands.redraw,
      effort: copy.commands.effort,
      permission: copy.commands.permission,
      queue: copy.commands.queue,
      config: copy.commands.config,
      exit: copy.commands.exit,
      quit: copy.commands.quit,
    }
    for (const command of harness.composer.slashCommands()) {
      if (expected[command.name] !== undefined) expect(command.description).toBe(expected[command.name])
    }
    expect(harness.composer.helpLines()[0]).toBe(copy.commands.helpTitle)
    expect(harness.composer.helpLines()).toContain(copy.commands.helpCommandsTitle)
    expect(harness.composer.helpLines().join('\n')).toContain('  Ctrl+V             attach an image from the clipboard')
  })

  it('sources the status panel labels from the active copy', async () => {
    const harness = await composerHarness()

    const lines = harness.composer.statusLines()
    const labels = copy.statusPanel

    expect(lines[0]).toContain(labels.session)
    expect(lines[1]).toContain(labels.created)
    expect(lines[2]).toContain(labels.provider)
    expect(lines[3]).toContain(labels.model)
    expect(lines[4]).toContain(labels.state)
  })

  it('switches the command labels with the locale', async () => {
    setCopyLocale('zh')
    const harness = await composerHarness()

    const queue = harness.composer.slashCommands().find(command => command.name === 'queue')
    const lines = harness.composer.helpLines()

    expect(queue?.description).toBe(chinese.commands.queue)
    expect(lines[0]).toBe(chinese.commands.helpTitle)
    expect(lines).toContain(chinese.commands.helpCommandsTitle)
  })

  it('passes a parsed reasoning argument', async () => {
    const harness = await composerHarness()

    harness.composer.submit('/reasoning detailed')
    harness.composer.submit('/reasoning')

    expect(harness.reasoningArgs).toEqual(['detailed', undefined])
    expect(harness.local).toEqual(['reasoning', 'reasoning'])
  })

  it('offers the reasoning levels as argument completions', async () => {
    const harness = await composerHarness()
    const reasoning = harness.composer.slashCommands().find(command => command.name === 'reasoning')

    expect(reasoning?.argumentHint).toBe('<level>')
    expect(await reasoning?.getArgumentCompletions?.('det')).toEqual([{ value: 'detailed', label: 'detailed' }])
    expect(await reasoning?.getArgumentCompletions?.('VERB')).toEqual([{ value: 'verbose', label: 'verbose' }])
    expect(await reasoning?.getArgumentCompletions?.('')).toEqual([
      { value: 'compact', label: 'compact' },
      { value: 'standard', label: 'standard' },
      { value: 'detailed', label: 'detailed' },
      { value: 'verbose', label: 'verbose' },
    ])
    expect(await reasoning?.getArgumentCompletions?.('zzz')).toEqual([])
  })

  it('localizes the reasoning level completions', async () => {
    setCopyLocale('zh')
    const harness = await composerHarness()
    const reasoning = harness.composer.slashCommands().find(command => command.name === 'reasoning')

    expect(await reasoning?.getArgumentCompletions?.('详细')).toEqual([{ value: 'detailed', label: '详细' }])
    expect(await reasoning?.getArgumentCompletions?.('')).toHaveLength(4)
  })

  it('offers the card modes as argument completions', async () => {
    const harness = await composerHarness()
    const cards = harness.composer.slashCommands().find(command => command.name === 'cards')

    expect(cards?.argumentHint).toBe('<mode>')
    expect(await cards?.getArgumentCompletions?.('')).toEqual([
      { value: 'collapsed', label: copy.cards.levels.collapsed },
      { value: 'expanded', label: copy.cards.levels.expanded },
      { value: 'hidden', label: copy.cards.levels.hidden },
    ])
    expect(await cards?.getArgumentCompletions?.('EXP')).toEqual([{ value: 'expanded', label: 'expanded' }])
    expect(await cards?.getArgumentCompletions?.('hid')).toEqual([{ value: 'hidden', label: 'hidden' }])
    expect(await cards?.getArgumentCompletions?.('zzz')).toEqual([])
  })

  it('localizes and filters the card mode completions', async () => {
    setCopyLocale('zh')
    const harness = await composerHarness()
    const cards = harness.composer.slashCommands().find(command => command.name === 'cards')

    expect(await cards?.getArgumentCompletions?.('')).toHaveLength(3)
    expect(await cards?.getArgumentCompletions?.('隐藏')).toEqual([{ value: 'hidden', label: '隐藏' }])
    expect(await cards?.getArgumentCompletions?.('展')).toEqual([{ value: 'expanded', label: '展开' }])
  })

  it('passes a parsed card argument', async () => {
    const harness = await composerHarness()

    harness.composer.submit('/cards hidden')
    harness.composer.submit('/cards')

    expect(harness.cardArgs).toEqual(['hidden', undefined])
    expect(harness.local).toEqual(['cards', 'cards'])
  })

  it('passes a parsed queue argument', async () => {
    const harness = await composerHarness()

    harness.composer.submit('/queue remember this')
    harness.composer.submit('/queue')

    expect(harness.queueArgs).toEqual(['remember this', undefined])
    expect(harness.local).toEqual(['queue', 'queue'])
  })
})

describe('Composer.statusLines provider fallback', () => {
  it('renders a dash when the Agent carries no provider route', async () => {
    const ctx = freshContext()
    await mountSessions(ctx)
    const session = createSession(ctx, SessionId('no-provider-session'))
    const agent = agentDouble({ session, options: { model: 'mod' } })
    const composer = new Composer({
      ctx,
      agent: () => agent.agent,
      local: {
        help: () => {}, status: () => {}, model: () => {}, clear: () => {},
        reasoning: () => {}, cards: () => {}, redraw: () => {}, effort: () => {}, permission: () => {},
        queue: () => {}, steer: () => {}, btw: () => {}, config: () => {},
        login: () => {}, account: () => {}, update: () => {}, plugin: () => {},
        preset: () => {}, newSession: () => {}, sessions: () => {}, resume: () => {}, rewind: () => {}, terminal: () => {}, exit: () => {},
      },
      notice: () => {},
      busyEnter: 'queue',
    })

    expect(composer.statusLines().map(line => line.trimEnd())).toContain('Provider   -')
  })
})


describe('Composer contributed commands', () => {
  it('runs a contributed command with the trimmed argument even without an Agent', async () => {
    const harness = await composerHarness()
    harness.ready(undefined)
    const runs: (string | undefined)[] = []
    harness.composer.registerCommand({
      name: 'plug',
      description: 'Plugin command',
      run: (argument) => { runs.push(argument) },
    })

    harness.composer.submit('/plug   keep this ')

    expect(runs).toEqual(['keep this'])
    expect(harness.commands.executed).toEqual([])
    expect(harness.notices).toEqual([])
  })

  it('lists contributed commands in completion and help with hints and choices', async () => {
    const harness = await composerHarness()
    harness.ready(undefined)
    harness.composer.registerCommand({
      name: 'plug',
      description: 'Plugin command',
      argumentHint: '<value>',
      getArgumentCompletions: prefix => prefix === 'x' ? [{ value: 'x1', label: 'X1' }] : [],
      run: () => {},
    })

    const listed = harness.composer.slashCommands().find(command => command.name === 'plug')
    expect(listed).toMatchObject({ name: 'plug', description: 'Plugin command', argumentHint: '<value>' })
    expect(listed?.getArgumentCompletions?.('x')).toEqual([{ value: 'x1', label: 'X1' }])
    expect(listed?.getArgumentCompletions?.('zzz')).toEqual([])
    expect(harness.composer.helpLines()).toContain('  /plug               Plugin command')
  })

  it('rejects duplicate local and contributed names and reports the documented error', async () => {
    const harness = await composerHarness()
    harness.composer.registerCommand({ name: 'plug', description: 'First', run: () => {} })

    expect(() => harness.composer.registerCommand({ name: 'plug', description: 'Again', run: () => {} }))
      .toThrow('terminal-ui: command "/plug" is already registered')
    expect(() => harness.composer.registerCommand({ name: 'help', description: 'Local', run: () => {} }))
      .toThrow('terminal-ui: command "/help" is already registered')
  })

  it('removes a contributed command through its disposer', async () => {
    const harness = await composerHarness()
    harness.ready(undefined)
    const runs: string[] = []
    const dispose = harness.composer.registerCommand({
      name: 'plug',
      description: 'Plugin command',
      run: () => { runs.push('ran') },
    })

    dispose()
    harness.composer.submit('/plug')

    expect(runs).toEqual([])
    expect(harness.composer.slashCommands().some(command => command.name === 'plug')).toBe(false)
    expect(harness.composer.helpLines().some(line => /\/plug\s/u.test(line))).toBe(false)
    // A removed contribution falls through to the Agent-command path.
    expect(harness.commands.executed).toEqual([])
    expect(harness.notices).toEqual(['The agent is not ready yet.'])
  })

  it('falls back to an empty completion list for a misbehaving contributed command', async () => {
    const harness = await composerHarness()
    harness.ready(undefined)
    const command = {
      name: 'plug',
      description: 'Plugin command',
      run: () => {},
    }
    harness.composer.registerCommand(command)
    Reflect.set(command, 'getArgumentCompletions', () => undefined)
    const listed = harness.composer.slashCommands().find(entry => entry.name === 'plug')

    expect(listed?.getArgumentCompletions?.('x')).toEqual([])
  })

  it('keeps contributed commands in registration order behind local controls', async () => {
    const harness = await composerHarness()
    harness.ready(undefined)
    harness.composer.registerCommand({ name: 'plug-a', description: 'A', run: () => {} })
    harness.composer.registerCommand({ name: 'plug-b', description: 'B', run: () => {} })

    const names = harness.composer.slashCommands().map(command => command.name)

    expect(names.indexOf('plug-a')).toBeLessThan(names.indexOf('plug-b'))
    expect(names.indexOf('quit')).toBeLessThan(names.indexOf('plug-a'))
  })
})
