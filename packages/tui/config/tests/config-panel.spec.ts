/**
 * Row loading and bottom-dock tests for the `/config` panel: the loader over a
 * real Cordis context with provided service doubles, and the rendered dock's
 * tabs, scrolling, activation, and failure reporting.
 *
 * @module tests/features/config-panel
 */

import { describe, expect, it, vi } from 'vitest'
import { onTestFinished } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { visibleWidth } from '@earendil-works/pi-tui'
import type {} from '@deepseek-ai/dsh-permission-presets'
import type {} from '@deepseek-ai/dsh-plugin-manager'
import {
  ConfigPanel,
  loadConfigRows,
  type ConfigActionResult,
  type ConfigActionOutcome,
  type ConfigDisplayState,
  type ConfigModelState,
  type ConfigPanelActions,
  type ConfigPermissionOption,
  type ConfigRow,
  type ConfigSection,
  type ConfigTeamMode,
} from '../src/config-panel.ts'
import { copy } from '@deepseek-ai/dsh-tui/copy'
import { createPalette } from '@deepseek-ai/dsh-tui/palette'

function freshContext(services: Record<string, unknown> = {}): Context {
  const ctx = new Context()
  for (const [name, value] of Object.entries(services)) ctx.provide(name, value)
  onTestFinished(async () => { await ctx.fiber.dispose() })
  return ctx
}

function visibleLines(lines: readonly string[]): string[] {
  return lines.map(line => line.replace(/\u001b\[[0-9;?]*[A-Za-z]/gu, '').replace(/\u001b\][^\u0007]*\u0007/gu, ''))
}

/** Up-arrow escape sequence. */
const UP = '\u001b[A'

/** Down-arrow escape sequence. */
const DOWN = '\u001b[B'

/** Right-arrow escape sequence. */
const RIGHT = '\u001b[C'

/** Left-arrow escape sequence. */
const LEFT = '\u001b[D'

/** Tab key. */
const TAB = '\t'

/** Shift+Tab escape sequence. */
const SHIFT_TAB = '\u001b[Z'

/** Page-up escape sequence. */
const PAGE_UP = '\u001b[5~'

/** Page-down escape sequence. */
const PAGE_DOWN = '\u001b[6~'

/** Enter key. */
const ENTER = '\r'

/** Escape key. */
const ESCAPE = '\u001b'

/** The styled palette used to assert the active tab's styling. */
const COLORED = createPalette(true)

/** The model route the loader tests start from. */
const MODEL: ConfigModelState = { provider: 'alpha', model: 'alpha-1', effort: 'high', effortImplicit: false }

/** The display values the loader tests start from. */
const DISPLAY: ConfigDisplayState = {
  color: true,
  animation: false,
  previewLines: 10,
  windowBlocks: 200,
  transcriptView: 'standard',
  collapseTiming: 'completion',
  foldedReplies: 'all',
  title: 'Test Terminal',
  locale: 'auto',
  busyEnter: 'queue',
  programStatus: 'auto',
  screen: 'inline',
}

/** Two selectable permission presets. */
const PRESETS: readonly ConfigPermissionOption[] = [
  { value: 'read-only', name: 'Read only', description: 'No writes' },
  { value: 'workspace-write', name: 'Workspace write' },
]

/** One enabled, one disabled, one read-only optional bundle, and a non-optional one. */

/** Recorded action calls and the actions service that produces them. */
interface ActionRecorder {
  /** The injectable actions service. */
  readonly actions: ConfigPanelActions
  /** Every action call, in order, as `name` or `name:argument`. */
  readonly calls: string[]
}

/**
 * Build the recording actions service.
 * @param overrides - implementations to replace.
 * @returns the service and its recorded calls.
 */
function recordingActions(overrides: Partial<ConfigPanelActions> = {}): ActionRecorder {
  const calls: string[] = []
  const actions: ConfigPanelActions = Object.assign({
    pickModel: () => { calls.push('pickModel') },
    pickEffort: () => { calls.push('pickEffort') },
    setTeamMode: (enabled: boolean) => { calls.push(`setTeamMode:${String(enabled)}`) },
    setPermission: (value: string) => { calls.push(`setPermission:${value}`) },
    toggleCards: () => { calls.push('toggleCards') },
    setDisplay: (field: string, value: string) => { calls.push(`setDisplay:${field}:${value}`) },
  }, overrides)
  return { actions, calls }
}

/** Values one {@link loadRows} run starts from. */
interface LoaderOptions {
  /** Model route to report; defaults to {@link MODEL}. */
  readonly model?: ConfigModelState
  /** Current permission preset; absent when the projection reports none. */
  readonly permission?: string | undefined
  /** Display values; defaults to {@link DISPLAY}. */
  readonly display?: ConfigDisplayState
  /** Current localized tool-card mode value. */
  readonly cardsMode?: string | undefined
  /** Agent Teams selection; absent leaves the Team service uncomposed. */
  readonly teamMode?: ConfigTeamMode
  /** Permission catalog to provide; absent leaves the service unprovided. */
  readonly presets?: readonly ConfigPermissionOption[]
  /** Subset of `presets` eligible as profile defaults; defaults to `presets`. */
  readonly defaultPresets?: readonly ConfigPermissionOption[]
  /** Whether profile settings persistence is composed. */
  readonly persistPermissions?: boolean
  /** Action implementations to replace. */
  readonly actions?: Partial<ConfigPanelActions>
}

/** One loaded row set with its recorded actions. */
interface LoadedRows {
  /** The rows the loader returned. */
  readonly rows: ConfigRow[]
  /** Every action call, in order. */
  readonly calls: string[]
}

/**
 * Load rows over a real Cordis context that provides the optional services.
 * @param options - model, permission, display, service, and action values.
 * @returns the loaded rows and the recorded action calls.
 */
async function loadRows(options: LoaderOptions = {}): Promise<LoadedRows> {
  const recorder = recordingActions(options.actions)
  const services: Record<string, unknown> = {}
  if (options.presets !== undefined) {
    const presets = [...options.presets]
    const defaultOptions = [...(options.defaultPresets ?? presets)]
    services['permissionPresets'] = { catalog: () => ({ options: presets, defaultOptions }) }
  }
  const ctx = freshContext(services)
  const rows = loadConfigRows({
    model: options.model ?? MODEL,
    permission: options.permission,
    display: options.display ?? DISPLAY,
    cardsMode: options.cardsMode,
    persistPermissions: options.persistPermissions,
    ...(options.teamMode === undefined ? {} : { teamMode: options.teamMode }),
    permissionPresets: ctx.get('permissionPresets'),
    actions: recorder.actions,
  })
  return { rows, calls: recorder.calls }
}

/**
 * Find one loaded row by identity.
 * @param rows - loaded rows.
 * @param id - row identity.
 * @returns the row.
 * @throws when no row carries the identity.
 */
function findRow(rows: readonly ConfigRow[], id: string): ConfigRow {
  const found = rows.find(row => row.id === id)
  if (found === undefined) throw new Error(`missing row ${id}`)
  return found
}

/**
 * Read one row's activation, proving the row is actionable.
 * @param rows - loaded rows.
 * @param id - row identity.
 * @returns the row's action.
 * @throws when the row is read-only.
 */
function activator(rows: readonly ConfigRow[], id: string): (nextValue?: string) => ConfigActionOutcome {
  const activate = findRow(rows, id).activate
  if (activate === undefined) throw new Error(`row ${id} is not actionable`)
  return activate
}

/** Recorded panel outcomes and the panel that produced them. */
interface PanelHarness {
  /** The panel under test. */
  readonly panel: ConfigPanel
  /** Every activated row, in order. */
  readonly activations: ConfigRow[]
  /** Every notice the panel reported, in order. */
  readonly notices: string[]
  /** Every restart notice the panel reported, in order. */
  readonly restarts: string[]
  /** The number of cancellation reports. */
  readonly cancels: number[]
}

/** Values one {@link panelFor} run starts from. */
interface PanelOptions {
  /** Rows to present. */
  readonly rows: readonly ConfigRow[]
  /** Handler implementations to replace. */
  readonly handlers?: Partial<PanelHarnessHandlers>
  /** Whether the palette styles text. */
  readonly color?: boolean
  /** Body height; the panel defaults to 8 and clamps to 3–10. */
  readonly visibleRows?: number
}

/** Panel handlers with every callback required, for replacement by tests. */
interface PanelHarnessHandlers {
  /** Activation observer. */
  readonly onActivate: (row: ConfigRow) => void
  /** Cancellation observer. */
  readonly onCancel: () => void
  /** Notice observer. */
  readonly onNotice: (message: string) => void
  /** Restart-notice observer. */
  readonly onRestartNotice: (message: string) => void
  /** Settled-write observer. */
  readonly onChanged?: () => void
}


/**
 * Point the panel at one display row.
 * @param panel - panel under test.
 * @param id - display row identity.
 */
function focusDisplayRow(panel: ConfigPanel, id: string): void {
  const rows = Reflect.get(panel, 'rows') as readonly ConfigRow[]
  const section = rows.filter(row => row.section === 'display')
  const index = section.findIndex(row => row.id === id)
  if (index < 0) throw new Error(`display row ${id} is missing`)
  Reflect.set(panel, 'section', 'display')
  Reflect.set(panel, 'cursor', index)
  Reflect.set(panel, 'scroll', 0)
}

/**
 * Build one panel with recording callbacks.
 * @param options - rows, handler replacements, palette color, and body height.
 * @returns the panel and its recorded outcomes.
 */
function panelFor(options: PanelOptions): PanelHarness {
  const activations: ConfigRow[] = []
  const notices: string[] = []
  const restarts: string[] = []
  const cancels: number[] = []
  const handlers: PanelHarnessHandlers = Object.assign({
    onActivate: (row: ConfigRow) => { activations.push(row) },
    onCancel: () => { cancels.push(1) },
    onNotice: (message: string) => { notices.push(message) },
    onRestartNotice: (message: string) => { restarts.push(message) },
  }, options.handlers)
  const panel = new ConfigPanel({
    rows: options.rows,
    palette: createPalette(options.color ?? false),
    handlers,
    ...(options.visibleRows === undefined ? {} : { visibleRows: options.visibleRows }),
  })
  return { panel, activations, notices, restarts, cancels }
}

/**
 * Build one actionable row.
 * @param id - row identity and label.
 * @param activate - the row's action.
 * @param section - owning section; defaults to the initially active model tab.
 * @returns the row.
 */
function actionRow(id: string, activate: () => ConfigActionOutcome, section: ConfigSection = 'model'): ConfigRow {
  return { id, section, label: id, value: '', scope: undefined, readOnly: false, activate }
}

/**
 * Build one read-only row without markers.
 * @param section - owning section.
 * @param id - row identity and label.
 * @returns the row.
 */
function plainRow(section: ConfigSection, id: string): ConfigRow {
  return { id, section, label: id, value: '', scope: undefined, readOnly: true }
}

/**
 * Build a numbered run of read-only rows in one section.
 * @param section - owning section.
 * @param count - number of rows.
 * @returns the rows, labelled `row-00`, `row-01`, and so on.
 */
function manyRows(section: ConfigSection, count: number): ConfigRow[] {
  return Array.from({ length: count }, (_, index) => plainRow(section, `row-${String(index).padStart(2, '0')}`))
}

/**
 * Render one panel as visible text.
 * @param panel - the panel.
 * @param width - terminal columns.
 * @returns the rendered text joined with line feeds.
 */
function rendered(panel: ConfigPanel, width = 120): string {
  return visibleLines(panel.render(width)).join('\n')
}

/**
 * Render only the body lines, excluding the tab bar and the hint.
 * @param panel - the panel.
 * @param visibleRows - body height the panel was constructed with.
 * @returns the body text joined with line feeds.
 */
function body(panel: ConfigPanel, visibleRows = 8): string {
  return visibleLines(panel.render(120)).slice(6, 6 + visibleRows).join('\n')
}

/** @returns whether the styled line for one label carries inverse selection. */
function selected(panel: ConfigPanel, label: string): boolean {
  return panel.render(120).some(line => line.includes('\u001b[7m') && line.includes(label))
}

/**
 * Wait for one settled activation to release the panel's input gate.
 * @returns a promise settled after the activation's microtasks run.
 */
async function settle(): Promise<void> {
  await new Promise<void>((resolve) => { setTimeout(resolve, 0) })
}

/**
 * The localized heading of one section, as the tab bar renders it.
 * @param section - the section.
 * @returns the heading text.
 */
function heading(section: ConfigSection): string {
  switch (section) {
    case 'model': return copy.config.modelSection
    case 'permissions': return copy.config.permissionSection
    case 'display': return copy.config.displaySection
  }
}

/**
 * Switch from the initial model tab to the display tab.
 * @param panel - the panel.
 */
function goToDisplay(panel: ConfigPanel): void {
  panel.handleInput(TAB)
  panel.handleInput(TAB)
}

describe('loadConfigRows', () => {
  it('orders the four sections and reports the current model route', async () => {
    const { rows, calls } = await loadRows({ presets: PRESETS })

    expect([...new Set(rows.map(row => row.section))]).toEqual(['model', 'permissions', 'display'])
    expect(findRow(rows, 'model.current')).toMatchObject({
      label: copy.statusPanel.model,
      value: 'alpha/alpha-1',
      scope: undefined,
      readOnly: true,
    })
    expect(findRow(rows, 'effort.current')).toMatchObject({
      label: copy.statusPanel.effort,
      value: 'high',
      readOnly: true,
    })

    await activator(rows, 'model.change')()
    await activator(rows, 'effort.change')()

    expect(calls).toEqual(['pickModel', 'pickEffort'])
  })

  it('formats the provider default and the implicit adapter effort', async () => {
    const fallback = await loadRows({ model: { ...MODEL, effort: undefined } })
    expect(findRow(fallback.rows, 'effort.current').value).toBe(copy.statusPanel.effortDefault)

    const implicit = await loadRows({ model: { ...MODEL, effort: 'low', effortImplicit: true } })
    expect(findRow(implicit.rows, 'effort.current').value).toBe(copy.statusPanel.effortImplicit('low'))
  })

  it('lists the Agent Teams switch with the saved value and passes the next state to its action', async () => {
    const off = await loadRows({ teamMode: { enabled: false } })
    expect(off.rows.filter(row => row.section === 'model').map(row => row.id)).toEqual([
      'model.current', 'model.change', 'effort.current', 'effort.change', 'model.team',
    ])
    expect(findRow(off.rows, 'model.team')).toMatchObject({
      label: copy.config.teamMode,
      value: copy.config.off,
      scope: 'session',
      readOnly: false,
      toggle: true,
      description: copy.config.descriptions.teamMode,
    })
    await activator(off.rows, 'model.team')()

    const on = await loadRows({ teamMode: { enabled: true } })
    expect(findRow(on.rows, 'model.team').value).toBe(copy.config.on)
    await activator(on.rows, 'model.team')()

    expect(off.calls).toEqual(['setTeamMode:true'])
    expect(on.calls).toEqual(['setTeamMode:false'])
  })

  it('omits the Agent Teams switch when the Team service is not composed', async () => {
    const { rows } = await loadRows()

    expect(rows.some(row => row.id === 'model.team')).toBe(false)
    expect(rows.some(row => row.id === 'model.unavailable')).toBe(false)
  })

  it('reports Agent Teams unavailable when the Session projection is missing', async () => {
    const { rows } = await loadRows({ teamMode: { enabled: undefined } })

    expect(findRow(rows, 'model.unavailable')).toMatchObject({
      label: copy.config.unavailable('agentTeams'),
      value: '',
      scope: undefined,
      readOnly: true,
      unavailable: true,
    })
    expect(findRow(rows, 'model.unavailable').activate).toBeUndefined()
  })

  it('reports the profile-owned display values and the in-session toggles', async () => {
    const first = await loadRows({ display: { ...DISPLAY, color: true, animation: false } })
    expect(findRow(first.rows, 'display.color')).toMatchObject({
      label: 'color',
      value: copy.config.on,
      scope: 'profile',
      readOnly: false,
      toggle: true,
    })
    expect(findRow(first.rows, 'display.animation').value).toBe(copy.config.off)
    expect(findRow(first.rows, 'display.previewLines').value).toBe('10')
    expect(findRow(first.rows, 'display.windowBlocks').value).toBe('200')
    expect(findRow(first.rows, 'display.title').value).toBe('Test Terminal')
    expect(findRow(first.rows, 'display.locale').value).toBe('auto')
    expect(findRow(first.rows, 'display.screen').value).toBe('inline')
    expect(findRow(first.rows, 'display.transcriptView')).toMatchObject({
      label: copy.workDetails.title,
      value: copy.workDetails.levels.standard,
      scope: 'profile',
      readOnly: false,
      cycle: ['Compact', 'Standard', 'Detailed', 'Verbose'],
      description: copy.workDetails.description,
    })
    expect(findRow(first.rows, 'display.collapseTiming')).toMatchObject({
      label: copy.workDetails.collapse.title,
      value: copy.workDetails.collapse.levels.completion,
      cycle: ['On completion', 'On next message'],
      description: copy.workDetails.collapse.description,
    })
    expect(findRow(first.rows, 'display.foldedReplies')).toMatchObject({
      label: copy.workDetails.foldedReplies.title,
      value: copy.workDetails.foldedReplies.levels.all,
      cycle: ['All replies', 'Final answer only'],
      description: copy.workDetails.foldedReplies.description,
    })
    expect(findRow(first.rows, 'display.color').description).toBe(copy.config.descriptions.display.color)
    expect(findRow(first.rows, 'display.screen').description).toBe(copy.config.descriptions.display.screen)
    expect(findRow(first.rows, 'display.windowBlocks').description).toBe(copy.config.descriptions.display.windowBlocks)
    expect(findRow(first.rows, 'display.cards').value).toBe('')
    expect(findRow(first.rows, 'display.cards').description).toBe(copy.config.descriptions.cards)
    expect(findRow(first.rows, 'model.current').description).toBe(copy.config.descriptions.modelCurrent)
    expect(findRow(first.rows, 'model.change').description).toBe(copy.config.descriptions.modelChange)
    expect(findRow(first.rows, 'effort.current').description).toBe(copy.config.descriptions.effortCurrent)
    expect(findRow(first.rows, 'effort.change').description).toBe(copy.config.descriptions.effortChange)
    expect(findRow(first.rows, 'display.busyEnter')).toMatchObject({
      label: 'busyEnter',
      value: 'queue',
      scope: 'profile',
      readOnly: false,
      cycle: ['queue', 'steer'],
    })
    expect(findRow(first.rows, 'display.programStatus')).toMatchObject({
      label: 'programStatus',
      value: 'auto',
      scope: 'profile',
      readOnly: false,
      cycle: ['auto', 'always', 'off'],
      description: copy.config.descriptions.display.programStatus,
    })
    expect(findRow(first.rows, 'display.screen')).toMatchObject({ readOnly: true })
    expect(findRow(first.rows, 'display.previewLines')).toMatchObject({ prompt: true, readOnly: false })

    const second = await loadRows({
      display: {
        ...DISPLAY,
        color: false,
        animation: true,
        transcriptView: 'detailed',
        collapseTiming: 'next-input',
        foldedReplies: 'final',
      },
      cardsMode: 'expanded',
    })
    expect(findRow(second.rows, 'display.color').value).toBe(copy.config.off)
    expect(findRow(second.rows, 'display.animation').value).toBe(copy.config.on)
    expect(findRow(second.rows, 'display.cards').value).toBe('expanded')
    expect(findRow(second.rows, 'display.transcriptView').value).toBe(copy.workDetails.levels.detailed)
    expect(findRow(second.rows, 'display.collapseTiming').value).toBe(copy.workDetails.collapse.levels['next-input'])
    expect(findRow(second.rows, 'display.foldedReplies').value).toBe(copy.workDetails.foldedReplies.levels.final)

    await activator(first.rows, 'display.cards')()
    await activator(first.rows, 'display.transcriptView')('detailed')
    await activator(first.rows, 'display.collapseTiming')('next-input')
    await activator(first.rows, 'display.foldedReplies')('final')
    expect(first.calls).toEqual([
      'toggleCards',
      'setDisplay:transcriptView:detailed',
      'setDisplay:collapseTiming:next-input',
      'setDisplay:foldedReplies:final',
    ])
  })

  it('lists the permission catalog with the current preset marked', async () => {
    const { rows, calls } = await loadRows({ presets: PRESETS, permission: 'workspace-write' })

    const current = findRow(rows, 'permission.workspace-write')
    expect(current).toMatchObject({
      label: 'Workspace write',
      value: '',
      scope: 'session',
      readOnly: false,
      marker: copy.prompt.permissionCurrent,
    })
    expect(findRow(rows, 'permission.read-only')).toMatchObject({
      label: 'Read only',
      value: '',
      description: 'No writes',
    })
    expect(findRow(rows, 'permission.workspace-write').description).toBe(copy.config.descriptions.permission)
    expect(findRow(rows, 'permission.read-only').marker).toBeUndefined()

    await activator(rows, 'permission.read-only')()
    expect(calls).toEqual(['setPermission:read-only'])
  })

  it('marks configured defaults as profile-scoped when settings persistence is composed', async () => {
    const options: readonly ConfigPermissionOption[] = [
      ...PRESETS,
      { value: 'auto', name: 'Auto review', description: 'Per-call review' },
    ]
    const { rows } = await loadRows({
      presets: options,
      defaultPresets: PRESETS,
      persistPermissions: true,
      permission: 'auto',
    })

    expect(findRow(rows, 'permission.read-only').scope).toBe('profile')
    expect(findRow(rows, 'permission.workspace-write').scope).toBe('profile')
    expect(findRow(rows, 'permission.auto')).toMatchObject({
      scope: 'session',
      marker: copy.prompt.permissionCurrent,
    })

    const unpersisted = await loadRows({
      presets: options,
      defaultPresets: PRESETS,
      persistPermissions: false,
    })
    expect(findRow(unpersisted.rows, 'permission.read-only').scope).toBe('session')
  })

  it('replaces panel rows in place when setRows refreshes live state', async () => {
    const initial = await loadRows({ presets: PRESETS, persistPermissions: true, permission: 'workspace-write' })
    const harness = panelFor({ rows: initial.rows })
    harness.panel.handleInput(TAB)
    expect(visibleLines(harness.panel.render(160)).join('\n')).toContain('Workspace write')
    expect(visibleLines(harness.panel.render(160)).join('\n')).toContain(`(profile · ${copy.prompt.permissionCurrent})`)

    const updated = await loadRows({ presets: PRESETS, persistPermissions: true, permission: 'read-only' })
    harness.panel.setRows(updated.rows)
    const rendered = visibleLines(harness.panel.render(160))
    const readOnlyLine = rendered.find(line => line.includes('Read only')) ?? ''
    const workspaceLine = rendered.find(line => line.includes('Workspace write')) ?? ''
    expect(readOnlyLine).toContain(`(profile · ${copy.prompt.permissionCurrent})`)
    expect(workspaceLine).not.toContain(copy.prompt.permissionCurrent)
  })

  it('shows unavailable rows when the optional services are absent', async () => {
    const { rows } = await loadRows()

    expect(findRow(rows, 'permissions.unavailable')).toMatchObject({
      label: copy.config.unavailable('permissionPresets'),
      value: '',
      scope: undefined,
      readOnly: true,
    })
    expect(findRow(rows, 'permissions.unavailable').activate).toBeUndefined()
  })

  it('shows a placeholder row for an empty catalog', async () => {
    const { rows } = await loadRows({ presets: [] })

    expect(findRow(rows, 'permissions.empty')).toMatchObject({ label: copy.config.none, readOnly: true })
  })
})

describe('ConfigPanel tab bar', () => {
  it('renders one tab per section in fixed order with the active tab highlighted', async () => {
    const { rows } = await loadRows({ presets: PRESETS })
    const harness = panelFor({ rows, color: true })

    const line = harness.panel.render(200)[4] ?? ''

    const positions = [heading('model'), heading('permissions'), heading('display')]
      .map(title => line.indexOf(title))
    expect(positions[0]).toBeGreaterThanOrEqual(0)
    expect([...positions].sort((left, right) => left - right)).toEqual(positions)
    expect(line).toContain(COLORED.inverse(` ${heading('model')} `))
    expect(line).toContain(COLORED.dim(` ${heading('permissions')} `))

    harness.panel.handleInput(TAB)

    const next = harness.panel.render(200)[4] ?? ''
    expect(next).toContain(COLORED.inverse(` ${heading('permissions')} `))
    expect(next).toContain(COLORED.dim(` ${heading('model')} `))
  })

  it('cycles tabs with Tab/Shift+Tab and the left/right arrows', async () => {
    const { rows } = await loadRows({ presets: PRESETS })
    const harness = panelFor({ rows })

    expect(rendered(harness.panel)).toContain('alpha/alpha-1')
    harness.panel.handleInput(TAB)
    expect(rendered(harness.panel)).toContain('Read only')
    expect(rendered(harness.panel)).not.toContain('alpha/alpha-1')
    harness.panel.handleInput(RIGHT)
    expect(rendered(harness.panel)).toContain('previewLines')
    harness.panel.handleInput(LEFT)
    expect(rendered(harness.panel)).toContain('Read only')
    harness.panel.handleInput(SHIFT_TAB)
    expect(rendered(harness.panel)).toContain('alpha/alpha-1')

    harness.panel.handleInput(SHIFT_TAB)
    expect(rendered(harness.panel)).toContain('previewLines')
    harness.panel.handleInput(SHIFT_TAB)
    expect(rendered(harness.panel)).toContain('Read only')
    harness.panel.handleInput(SHIFT_TAB)
    expect(rendered(harness.panel)).toContain('alpha/alpha-1')

    harness.panel.handleInput(TAB)
    harness.panel.handleInput(TAB)
    expect(rendered(harness.panel)).toContain('previewLines')
    harness.panel.handleInput(TAB)
    expect(rendered(harness.panel)).toContain('alpha/alpha-1')
  })

  it('resets the row cursor when switching tabs', async () => {
    const { rows } = await loadRows({ presets: PRESETS })
    const harness = panelFor({ rows, color: true })

    harness.panel.handleInput(DOWN)
    harness.panel.handleInput(DOWN)
    expect(selected(harness.panel, copy.statusPanel.effort)).toBe(true)

    harness.panel.handleInput(TAB)
    harness.panel.handleInput(SHIFT_TAB)

    expect(selected(harness.panel, copy.statusPanel.model)).toBe(true)
  })
})

describe('ConfigPanel row navigation', () => {
  it('moves the cursor with wrap-around inside the active tab', async () => {
    const { rows } = await loadRows({ presets: PRESETS })
    const harness = panelFor({ rows, color: true })

    expect(selected(harness.panel, copy.statusPanel.model)).toBe(true)
    harness.panel.handleInput(UP)
    expect(selected(harness.panel, copy.config.changeEffort)).toBe(true)
    harness.panel.handleInput(DOWN)
    expect(selected(harness.panel, copy.statusPanel.model)).toBe(true)
    harness.panel.handleInput(DOWN)
    expect(selected(harness.panel, copy.config.changeModel)).toBe(true)
  })

  it('jumps by the body height with PageDown and PageUp', () => {
    const harness = panelFor({ rows: manyRows('display', 20), visibleRows: 5, color: true })
    goToDisplay(harness.panel)

    expect(selected(harness.panel, 'row-00')).toBe(true)
    for (const expected of ['row-05', 'row-10', 'row-15', 'row-19']) {
      harness.panel.handleInput(PAGE_DOWN)
      expect(selected(harness.panel, expected)).toBe(true)
    }
    for (const expected of ['row-14', 'row-09', 'row-04', 'row-00']) {
      harness.panel.handleInput(PAGE_UP)
      expect(selected(harness.panel, expected)).toBe(true)
    }
  })
})

describe('ConfigPanel scrolling', () => {
  it('shows a bottom indicator at the start of the list', () => {
    const harness = panelFor({ rows: manyRows('display', 20), visibleRows: 5 })
    goToDisplay(harness.panel)

    expect(body(harness.panel, 5)).toContain(`↓ ${copy.moreRows(16)}`)
    expect(body(harness.panel, 5)).not.toContain('↑ ')
  })

  it('shows both indicators in the middle of the list', () => {
    const harness = panelFor({ rows: manyRows('display', 20), visibleRows: 5 })
    goToDisplay(harness.panel)
    harness.panel.handleInput(PAGE_DOWN)
    harness.panel.handleInput(PAGE_DOWN)

    expect(body(harness.panel, 5)).toContain(`↑ ${copy.moreRows(8)}`)
    expect(body(harness.panel, 5)).toContain(`↓ ${copy.moreRows(9)}`)
  })

  it('shows only a top indicator at the end of the list', () => {
    const harness = panelFor({ rows: manyRows('display', 20), visibleRows: 5 })
    goToDisplay(harness.panel)
    for (let page = 0; page < 4; page += 1) harness.panel.handleInput(PAGE_DOWN)

    expect(body(harness.panel, 5)).toContain(`↑ ${copy.moreRows(16)}`)
    expect(body(harness.panel, 5)).not.toContain('↓ ')
  })

  it('caps the rendered lines at the configured body height', () => {
    const rows = manyRows('display', 20)

    expect(panelFor({ rows }).panel.render(100)).toHaveLength(15)
    expect(panelFor({ rows, visibleRows: 5 }).panel.render(100)).toHaveLength(12)
    expect(panelFor({ rows, visibleRows: 99 }).panel.render(100)).toHaveLength(17)
    expect(panelFor({ rows, visibleRows: 1 }).panel.render(100)).toHaveLength(10)
  })

  it('pads a short tab body to the configured height', async () => {
    const { rows } = await loadRows({ presets: PRESETS })
    const harness = panelFor({ rows })

    const lines = harness.panel.render(100)

    expect(lines).toHaveLength(15)
    expect(lines.slice(10, 14)).toEqual(['', '', '', ''])
  })
})

describe('ConfigPanel rendering', () => {
  it('renders row values and scope, read-only, and custom markers', async () => {
    const { rows } = await loadRows({ presets: PRESETS, permission: 'read-only' })
    const harness = panelFor({ rows })

    expect(rendered(harness.panel)).toContain('alpha/alpha-1')
    expect(rendered(harness.panel)).toContain(`(${copy.config.readOnly})`)
    expect(rendered(harness.panel)).toContain(`(${copy.config.scopeSession})`)

    harness.panel.handleInput(TAB)
    expect(rendered(harness.panel)).toContain(copy.prompt.permissionCurrent)

    harness.panel.handleInput(RIGHT)
    expect(rendered(harness.panel)).toContain(`(${copy.config.scopeProfile})`)
    expect(rendered(harness.panel)).toContain('[x] On')
  })

  it('renders a bare row without markers', () => {
    const harness = panelFor({
      rows: [
        { id: 'scoped', section: 'model', label: 'Scoped', value: '', scope: 'repository', readOnly: false },
        { id: 'marked', section: 'model', label: 'Marked', value: 'value', scope: undefined, readOnly: false, marker: 'beta' },
        { id: 'bare', section: 'model', label: 'Bare', value: '', scope: undefined, readOnly: false },
      ],
    })

    const text = rendered(harness.panel)

    expect(text).toContain(`(${copy.config.scopeRepository})`)
    expect(text).toContain('(beta)')
    const bare = visibleLines(harness.panel.render(120)).find(line => line.includes('Bare'))
    expect(bare).toBeDefined()
    expect(bare).not.toContain('(')
  })

  it('renders none for a tab without rows and keeps it inert', () => {
    const harness = panelFor({ rows: [plainRow('display', 'only')] })

    expect(rendered(harness.panel)).toContain(copy.config.none)

    for (const key of [UP, DOWN, PAGE_UP, PAGE_DOWN, ENTER]) harness.panel.handleInput(key)

    expect(harness.activations).toEqual([])
    expect(rendered(harness.panel)).toContain(copy.config.none)

    goToDisplay(harness.panel)
    expect(rendered(harness.panel)).toContain('only')
  })

  it('truncates every line to the available width', async () => {
    const { rows } = await loadRows({
      presets: [{ value: 'a-very-long-preset-value', name: 'A permission preset with a very long display name' }],
      display: { ...DISPLAY, title: 'A terminal title that is far wider than the panel' },
    })
    const harness = panelFor({ rows })

    const lines = harness.panel.render(20)

    for (const line of lines) expect(visibleWidth(line)).toBeLessThanOrEqual(20)
    expect(lines).toHaveLength(15)
  })

  it('renders the header, subtitle, blank lines, tab bar, and footer hint', () => {
    const harness = panelFor({ rows: [actionRow('alpha', () => {})] })
    const lines = visibleLines(harness.panel.render(100))

    expect(lines[0]).toBe(copy.config.title)
    expect(lines[1]).toBe(`  ${copy.config.subtitle}`)
    expect(lines[2]).toContain(copy.config.readyStatus)
    expect(lines[2]).toContain(copy.config.summary(1, 1))
    expect(lines[3]).toBe('')
    expect(lines[4]).toContain(copy.config.modelSection)
    expect(lines[5]).toBe('')
    expect(lines.at(-1)).toBe(`  ${copy.config.tabHint} · ${copy.config.footerAction}`)
    expect(lines).toHaveLength(15)
  })

  it('separates tabs with three spaces', () => {
    const harness = panelFor({ rows: [actionRow('alpha', () => {})], color: true })
    const line = harness.panel.render(200)[4] ?? ''

    expect(line).toContain(
      `${COLORED.inverse(` ${heading('model')} `)}   ${COLORED.dim(` ${heading('permissions')} `)}`,
    )
    expect(line).toContain(COLORED.dim(` ${heading('display')} `))
  })

  it('lays rows out in label, value, and description columns with a selected inverse line', () => {
    const harness = panelFor({
      rows: [
        {
          id: 'model.current', section: 'model', label: 'Model', value: 'alpha/m-1', scope: undefined,
          readOnly: true, description: 'Current model route',
        },
        {
          id: 'model.change', section: 'model', label: 'Change', value: '', scope: undefined,
          readOnly: false, description: 'Pick another model', activate: () => {},
        },
      ],
      color: true,
    })

    const lines = harness.panel.render(80)
    const selectedLine = lines.find(line => line.includes('Current model route')) ?? ''
    expect(selectedLine).toContain('Model')
    expect(selectedLine).toContain('alpha/m-1')
    expect(selectedLine).toContain('\u001b[7m')
    expect(visibleWidth(selectedLine)).toBe(80)
    const actionLine = lines.find(line => line.includes('Pick another model')) ?? ''
    expect(actionLine).toContain(copy.config.action)
    expect(actionLine).not.toContain('\u001b[7m')
  })

  it('shows action and checkbox values only for activatable rows', () => {
    const harness = panelFor({
      rows: [
        { id: 'open', section: 'model', label: 'Open', value: '', scope: undefined, readOnly: false, activate: () => {} },
        {
          id: 'on', section: 'model', label: 'On toggle', value: copy.config.on, scope: undefined,
          readOnly: false, toggle: true, activate: () => {},
        },
        {
          id: 'off', section: 'model', label: 'Off toggle', value: copy.config.off, scope: undefined,
          readOnly: false, toggle: true, activate: () => {},
        },
        { id: 'read', section: 'model', label: 'Read only', value: copy.config.on, scope: undefined, readOnly: true },
      ],
    })
    const lines = visibleLines(harness.panel.render(120))

    expect(lines.some(line => line.includes('Open') && line.includes(copy.config.action))).toBe(true)
    expect(lines.some(line => line.includes('On toggle') && line.includes('[x] On'))).toBe(true)
    expect(lines.some(line => line.includes('Off toggle') && line.includes('[ ] Off'))).toBe(true)
    expect(lines.some(line => line.includes('Read only') && line.includes(copy.config.on))).toBe(true)
    expect(lines.some(line => line.includes('Read only') && line.includes('[x]'))).toBe(false)
  })

  it('truncates long label and value columns within the description column', () => {
    const harness = panelFor({
      rows: [{
        id: 'long', section: 'model', label: 'A label longer than twenty-two columns', value: 'a-value-that-is-longer-than-twenty', scope: undefined,
        readOnly: true, description: 'A description that must be truncated to the remaining columns',
      }],
    })

    const line = visibleLines(harness.panel.render(70)).find(entry => entry.includes('A label')) ?? ''

    expect(visibleWidth(line)).toBeLessThanOrEqual(70)
    expect(line).toContain('A label')
    expect(line).toContain('a-v')
  })

  it('filters the active tab with slash search and clears before closing', () => {
    const harness = panelFor({ rows: [actionRow('alpha', () => {}), actionRow('beta', () => {})] })
    const panel = harness.panel

    panel.handleInput('/')
    expect(rendered(panel)).toContain(copy.config.searchHint)
    expect(rendered(panel)).toContain('alpha')
    for (const character of 'bet') panel.handleInput(character)
    expect(rendered(panel)).not.toContain('alpha')
    expect(rendered(panel)).toContain('beta')
    panel.handleInput('\x7f')
    panel.handleInput('\x7f')
    panel.handleInput('\x7f')
    expect(rendered(panel)).toContain('alpha')
    panel.handleInput(ESCAPE)
    expect(rendered(panel)).toContain('alpha')
    expect(rendered(panel)).toContain(copy.config.tabHint)
    panel.handleInput(ESCAPE)
    expect(harness.cancels).toHaveLength(1)
  })

  it('navigates and activates filtered search results', () => {
    const harness = panelFor({ rows: [actionRow('alpha', () => {}), actionRow('gamma', () => {})] })
    const panel = harness.panel

    panel.handleInput('/')
    for (const character of 'a') panel.handleInput(character)
    panel.handleInput(TAB)
    panel.handleInput(DOWN)
    panel.handleInput('\u001b[A')
    expect(harness.activations).toHaveLength(0)
    panel.handleInput(ENTER)
    expect(harness.activations.map(row => row.label)).toEqual(['alpha'])
  })

  it('pages filtered search results with PageDown and PageUp', () => {
    const harness = panelFor({ rows: manyRows('model', 20), visibleRows: 5, color: true })
    const panel = harness.panel
    panel.handleInput('/')
    panel.handleInput('r')

    expect(selected(panel, 'row-00')).toBe(true)
    panel.handleInput(PAGE_DOWN)
    expect(selected(panel, 'row-05')).toBe(true)
    panel.handleInput(PAGE_DOWN)
    expect(selected(panel, 'row-10')).toBe(true)
    panel.handleInput(PAGE_UP)
    expect(selected(panel, 'row-05')).toBe(true)
    panel.handleInput(PAGE_UP)
    expect(selected(panel, 'row-00')).toBe(true)
  })

  it('activates the filtered row with Enter and shows no matches', () => {
    const harness = panelFor({ rows: [actionRow('alpha', () => {}), actionRow('beta', () => {})] })
    const panel = harness.panel

    panel.handleInput('/')
    for (const character of 'zzz') panel.handleInput(character)
    expect(rendered(panel)).toContain(copy.config.noMatches)
    expect(panel.render(120).length).toBeGreaterThan(0)
    panel.handleInput(ESCAPE)
    panel.handleInput(ESCAPE)
    panel.handleInput(ESCAPE)
    expect(harness.cancels).toHaveLength(1)
  })

  it('reports ready, degraded, and read-only readiness with summary counts', () => {
    const ready = panelFor({ rows: [actionRow('open', () => {}), plainRow('model', 'read')] })
    const readyLines = visibleLines(ready.panel.render(120))
    expect(readyLines[2]).toContain(copy.config.readyStatus)
    expect(readyLines[2]).toContain(copy.config.summary(2, 1))

    const degraded = panelFor({
      rows: [
        actionRow('open', () => {}),
        { id: 'plugin.unavailable', section: 'model', label: 'Missing', value: '', scope: undefined, readOnly: true, unavailable: true },
      ],
    })
    expect(visibleLines(degraded.panel.render(120))[2]).toContain(copy.config.degradedStatus)

    const readOnly = panelFor({ rows: [plainRow('model', 'a'), plainRow('model', 'b')] })
    const readOnlyLines = visibleLines(readOnly.panel.render(120))
    expect(readOnlyLines[2]).toContain(copy.config.readOnlyStatus)
    expect(readOnlyLines[2]).toContain(copy.config.summary(2, 0))

    const empty = panelFor({ rows: [] })
    const emptyLines = visibleLines(empty.panel.render(120))
    expect(emptyLines[2]).toContain(copy.config.readOnlyStatus)
    expect(emptyLines[2]).toContain(copy.config.summary(0, 0))
    expect(emptyLines.at(-1)).toBe(`  ${copy.config.tabHint} · ${copy.config.footerReadOnly}`)
  })

  it('styles the readiness line through the palette', () => {
    const ready = panelFor({ rows: [actionRow('open', () => {})], color: true })
    expect(ready.panel.render(120)[2]).toContain(COLORED.success(copy.config.readyStatus))

    const degraded = panelFor({
      rows: [{ id: 'plugin.unavailable', section: 'model', label: 'Missing', value: '', scope: undefined, readOnly: true, unavailable: true }],
      color: true,
    })
    expect(degraded.panel.render(120)[2]).toContain(COLORED.warning(copy.config.degradedStatus))

    const readOnly = panelFor({ rows: [plainRow('model', 'a')], color: true })
    expect(readOnly.panel.render(120)[2]).toContain(COLORED.dim(copy.config.readOnlyStatus))
  })

  it('explains read-only and unavailable activation and clears the message', () => {
    const harness = panelFor({
      rows: [
        plainRow('model', 'read-only-row'),
        { id: 'capability.unavailable', section: 'model', label: 'Unavailable row', value: '', scope: undefined, readOnly: true, unavailable: true },
        actionRow('open', () => {}),
      ],
    })

    harness.panel.handleInput(ENTER)
    let lines = visibleLines(harness.panel.render(120))
    expect(lines.at(-2)).toContain(copy.config.rowReadOnly)
    expect(lines.at(-1)).toBe(`  ${copy.config.tabHint} · ${copy.config.footerReadOnly}`)
    expect(lines).toHaveLength(16)

    harness.panel.handleInput(DOWN)
    lines = visibleLines(harness.panel.render(120))
    expect(lines.some(line => line.includes(copy.config.rowReadOnly))).toBe(false)
    expect(lines).toHaveLength(15)

    harness.panel.handleInput(ENTER)
    lines = visibleLines(harness.panel.render(120))
    expect(lines.at(-2)).toContain(copy.config.rowUnavailable)

    harness.panel.handleInput(UP)
    expect(visibleLines(harness.panel.render(120))).toHaveLength(15)

    harness.panel.handleInput(ENTER)
    harness.panel.handleInput(TAB)
    expect(visibleLines(harness.panel.render(120))).toHaveLength(15)

    harness.panel.handleInput(ENTER)
    harness.panel.handleInput('/')
    expect(visibleLines(harness.panel.render(120))).toHaveLength(15)
    harness.panel.handleInput('a')
    expect(visibleLines(harness.panel.render(120))).toHaveLength(15)

    const empty = panelFor({ rows: [] })
    empty.panel.handleInput(ENTER)
    expect(visibleLines(empty.panel.render(120))).toHaveLength(15)
  })

  it('uses a contextual footer for actionable and read-only rows and search mode', () => {
    const harness = panelFor({ rows: [actionRow('open', () => {}), plainRow('model', 'read')] })

    expect(visibleLines(harness.panel.render(120)).at(-1))
      .toBe(`  ${copy.config.tabHint} · ${copy.config.footerAction}`)

    harness.panel.handleInput(DOWN)
    expect(visibleLines(harness.panel.render(120)).at(-1))
      .toBe(`  ${copy.config.tabHint} · ${copy.config.footerReadOnly}`)

    harness.panel.handleInput('/')
    expect(visibleLines(harness.panel.render(120)).at(-1)).toBe(`  /  ${copy.config.searchHint}`)
    harness.panel.handleInput('a')
    expect(visibleLines(harness.panel.render(120)).at(-1)).toBe(`  /a  ${copy.config.searchHint}`)
  })

  it('invalidates without cached state', () => {
    const harness = panelFor({ rows: [actionRow('alpha', () => {})] })

    expect(() => { harness.panel.invalidate() }).not.toThrow()
    expect(rendered(harness.panel)).toContain('alpha')
  })
})

describe('ConfigPanel activation results', () => {
  it('activates the cursor row on the active tab and ignores read-only rows', async () => {
    const { rows, calls } = await loadRows({ presets: PRESETS })
    const harness = panelFor({ rows })

    harness.panel.handleInput(ENTER)
    expect(harness.activations).toEqual([])

    harness.panel.handleInput(DOWN)
    harness.panel.handleInput(ENTER)
    expect(harness.activations.map(row => row.id)).toEqual(['model.change'])
    expect(calls).toEqual(['pickModel'])
    await settle()

    harness.panel.handleInput(TAB)
    harness.panel.handleInput(ENTER)
    expect(harness.activations.map(row => row.id)).toEqual(['model.change', 'permission.read-only'])
    expect(calls).toEqual(['pickModel', 'setPermission:read-only'])
  })

  it('surfaces an action notice and a restart requirement', async () => {
    const harness = panelFor({
      rows: [
        actionRow('notify', () => ({ notice: 'changed' })),
        actionRow('restart', () => ({ restartRequired: true })),
        actionRow('quiet', () => ({})),
        actionRow('silent', () => {}),
      ],
    })

    harness.panel.handleInput(ENTER)
    await vi.waitFor(() => { expect(harness.notices).toEqual(['changed']) })
    await settle()
    expect(harness.restarts).toEqual([])

    harness.panel.handleInput(DOWN)
    harness.panel.handleInput(ENTER)
    await vi.waitFor(() => { expect(harness.restarts).toEqual([copy.config.restartRequired]) })
    expect(rendered(harness.panel)).toContain(copy.config.restartMarker)
    expect(rendered(harness.panel)).not.toContain(copy.config.restartRequired)
    expect(rendered(harness.panel)).toContain(`(${copy.config.restartMarker})`)
    expect(harness.notices).toEqual(['changed'])
    await settle()

    harness.panel.handleInput(DOWN)
    harness.panel.handleInput(ENTER)
    await settle()
    harness.panel.handleInput(DOWN)
    harness.panel.handleInput(ENTER)
    await vi.waitFor(() => {
      expect(harness.activations.map(row => row.id)).toEqual(['notify', 'restart', 'quiet', 'silent'])
    })
    expect(harness.notices).toEqual(['changed'])
    expect(harness.restarts).toEqual([copy.config.restartRequired])
  })

  it('flips the Agent Teams switch and saves the next state', async () => {
    const off = await loadRows({ teamMode: { enabled: false } })
    const harness = panelFor({ rows: off.rows })
    const rows = Reflect.get(harness.panel, 'rows') as readonly ConfigRow[]
    const index = rows.filter(row => row.section === 'model').findIndex(row => row.id === 'model.team')
    Reflect.set(harness.panel, 'cursor', index)

    harness.panel.handleInput(ENTER)
    await settle()

    expect(off.calls).toEqual(['setTeamMode:true'])
    expect(rendered(harness.panel)).toContain('[x] On')
  })

  it('keeps the previous Agent Teams value when the write is rejected', async () => {
    const on = await loadRows({
      teamMode: { enabled: true },
      actions: { setTeamMode: () => ({ failed: true, notice: copy.config.writeFailed('flush failed') }) },
    })
    const harness = panelFor({ rows: on.rows })
    const rows = Reflect.get(harness.panel, 'rows') as readonly ConfigRow[]
    const index = rows.filter(row => row.section === 'model').findIndex(row => row.id === 'model.team')
    Reflect.set(harness.panel, 'cursor', index)

    harness.panel.handleInput(ENTER)

    await vi.waitFor(() => { expect(harness.notices).toEqual([copy.config.writeFailed('flush failed')]) })
    expect(rendered(harness.panel)).toContain('[x] On')
  })

  it('flips a toggle optimistically and keeps the new state after a restart requirement', async () => {
    const calls: string[] = []
    const pending = Promise.withResolvers<ConfigActionResult>()
    let outcome: ConfigActionOutcome = pending.promise
    const { panel } = panelFor({
      rows: [{
        id: 'toggle', section: 'model', label: 'Toggle', value: copy.config.on,
        scope: 'session', readOnly: false, toggle: true,
        activate: (next) => { calls.push(next ?? 'none'); return outcome },
      }],
    })

    panel.handleInput(ENTER)
    expect(calls).toEqual([copy.config.off])
    expect(rendered(panel)).toContain('[ ] Off')
    expect(rendered(panel)).toContain(copy.config.saving)

    pending.resolve({ restartRequired: true })
    await settle()
    expect(rendered(panel)).toContain('[ ] Off')
    expect(rendered(panel)).toContain(copy.config.restartMarker)
    expect(rendered(panel)).not.toContain(copy.config.saving)
    await vi.waitFor(() => { expect(Reflect.get(panel, 'busy')).toBe(false) })

    const second = Promise.withResolvers<ConfigActionResult>()
    outcome = second.promise
    panel.handleInput(ENTER)
    expect(calls).toEqual([copy.config.off, copy.config.on])
    second.resolve({})
    await settle()
    expect(rendered(panel)).toContain('[x] On')
    expect(rendered(panel)).not.toContain(copy.config.restartMarker)
  })

  it('edits display toggles, cycles, and prompted values', async () => {
    const { rows, calls } = await loadRows({ display: { ...DISPLAY, color: true, animation: false, locale: 'auto', busyEnter: 'queue' } })
    const harness = panelFor({ rows })

    focusDisplayRow(harness.panel, 'display.color')
    harness.panel.handleInput(ENTER)
    await settle()
    expect(calls).toEqual(['setDisplay:color:off'])
    expect(rendered(harness.panel)).toContain('[ ] Off')

    focusDisplayRow(harness.panel, 'display.locale')
    harness.panel.handleInput(ENTER)
    await settle()
    expect(calls[1]).toBe('setDisplay:locale:en')
    expect(rendered(harness.panel)).toContain('en')

    focusDisplayRow(harness.panel, 'display.previewLines')
    harness.panel.handleInput(ENTER)
    expect(rendered(harness.panel)).toContain(copy.config.editHint)
    harness.panel.handleInput('\t')
    harness.panel.handleInput(ESCAPE)
    expect(rendered(harness.panel)).not.toContain(copy.config.editHint)
    harness.panel.handleInput(ENTER)
    for (const character of '\x7f\x7f12') harness.panel.handleInput(character)
    harness.panel.handleInput(ENTER)
    await settle()
    expect(calls[2]).toBe('setDisplay:previewLines:12')
    expect(rendered(harness.panel)).toContain('12')

    focusDisplayRow(harness.panel, 'display.screen')
    harness.panel.handleInput(ENTER)
    expect(rendered(harness.panel)).toContain(copy.config.rowReadOnly)
  })

  it('reverts a rejected display update and repaints', async () => {
    let changed = 0
    const { rows, calls } = await loadRows({
      display: { ...DISPLAY, color: true },
      actions: { setDisplay: () => ({ failed: true, notice: 'rejected' }) },
    })
    const harness = panelFor({
      rows,
      handlers: {
        onChanged: () => { changed += 1 },
      },
    })

    focusDisplayRow(harness.panel, 'display.color')
    harness.panel.handleInput(ENTER)

    await vi.waitFor(() => { expect(harness.notices).toEqual(['rejected']) })
    expect(calls).toEqual([])
    expect(rendered(harness.panel)).toContain('[x] On')
    expect(changed).toBeGreaterThan(0)
  })

  it('reverts a rejected toggle to its saved value', async () => {
    const { panel, notices } = panelFor({
      rows: [{
        id: 'toggle', section: 'model', label: 'Toggle', value: copy.config.off,
        scope: 'session', readOnly: false, toggle: true,
        activate: () => ({ failed: true, notice: 'rejected' }),
      }],
    })

    panel.handleInput(ENTER)
    await vi.waitFor(() => { expect(notices).toEqual(['rejected']) })
    expect(rendered(panel)).toContain('[ ] Off')
    expect(rendered(panel)).not.toContain(copy.config.saving)
  })

  it('reports a failed synchronous action', async () => {
    const harness = panelFor({
      rows: [
        actionRow('explode', () => { throw new Error('disk full') }),
        actionRow('offline', () => { throw 'offline' }),
      ],
    })

    harness.panel.handleInput(ENTER)
    await vi.waitFor(() => { expect(harness.notices).toEqual([copy.config.writeFailed('disk full')]) })

    harness.panel.handleInput(DOWN)
    harness.panel.handleInput(ENTER)
    await vi.waitFor(() => { expect(harness.notices).toEqual([
      copy.config.writeFailed('disk full'),
      copy.config.writeFailed('offline'),
    ]) })
  })

  it('reports a failed asynchronous action', async () => {
    const harness = panelFor({ rows: [actionRow('reject', () => Promise.reject(new Error('nope')))] })

    harness.panel.handleInput(ENTER)

    await vi.waitFor(() => { expect(harness.notices).toEqual([copy.config.writeFailed('nope')]) })
  })

  it('ignores input while an action is pending', async () => {
    let release: (() => void) | undefined
    const calls: string[] = []
    const harness = panelFor({
      rows: [actionRow('slow', () => {
        calls.push('slow')
        return new Promise<void>((resolve) => { release = resolve })
      })],
    })

    harness.panel.handleInput(ENTER)
    harness.panel.handleInput(ENTER)
    harness.panel.handleInput(DOWN)
    expect(calls).toEqual(['slow'])

    release?.()
    await vi.waitFor(() => {
      harness.panel.handleInput(ENTER)
      expect(calls).toEqual(['slow', 'slow'])
    })
  })

  it('reports through only the required callbacks', async () => {
    const activations: ConfigRow[] = []
    const restarts: string[] = []
    const panel = new ConfigPanel({
      rows: [
        actionRow('notify', () => ({ notice: 'ignored' })),
        actionRow('explode', () => { throw new Error('boom') }),
        actionRow('reject', async () => { throw 'down' }),
        actionRow('restart', () => ({ restartRequired: true })),
      ],
      palette: createPalette(false),
      handlers: {
        onActivate: (row: ConfigRow) => { activations.push(row) },
        onCancel: () => {},
        onRestartNotice: (message: string) => { restarts.push(message) },
      },
    })

    panel.handleInput(ENTER)
    await settle()
    panel.handleInput(DOWN)
    panel.handleInput(ENTER)
    await vi.waitFor(() => { expect(activations.map(row => row.id)).toEqual(['notify', 'explode']) })

    panel.handleInput(DOWN)
    panel.handleInput(ENTER)
    await vi.waitFor(() => { expect(activations).toHaveLength(3) })
    await settle()

    panel.handleInput(DOWN)
    panel.handleInput(ENTER)
    await vi.waitFor(() => { expect(restarts).toEqual([copy.config.restartRequired]) })
  })

  it('activates without an activation observer', async () => {
    const panel = new ConfigPanel({
      rows: [actionRow('notify', () => ({ notice: 'ignored' }))],
      palette: createPalette(false),
      handlers: { onCancel: () => {}, onRestartNotice: () => {} },
    })

    panel.handleInput(ENTER)
    await settle()

    expect(rendered(panel)).toContain('notify')
  })

  it('closes on Escape through the cancel handler and ignores unrelated keys', () => {
    const harness = panelFor({ rows: [actionRow('alpha', () => {})] })

    harness.panel.handleInput('x')
    expect(harness.cancels).toEqual([])

    harness.panel.handleInput(ESCAPE)

    expect(harness.cancels).toEqual([1])
  })
})
