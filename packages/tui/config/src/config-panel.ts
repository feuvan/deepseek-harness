/**
 * The `/config` bottom dock: one tab per configuration category, each listing
 * its rows in a scrolling window. Actionable rows mutate the live application
 * through injected actions; rows owned by the profile configuration show
 * read-only values. {@link loadConfigRows} reads the rows from the composed
 * services and {@link ConfigPanel} renders and navigates them.
 *
 * @module @deepseek-ai/dsh-tui/config-panel
 */

import { matchesKey, truncateToWidth, visibleWidth, type Component } from '@earendil-works/pi-tui'
import { copy } from '@deepseek-ai/dsh-tui/copy'
import { displayText } from '@deepseek-ai/dsh-tui/display-text'
import { COLLAPSE_TIMINGS, FOLDED_REPLIES, TRANSCRIPT_VIEW_MODES } from '@deepseek-ai/dsh-tui/presentation'
import { type BusyEnter, type CollapseTiming, type FoldedReplies, type LocaleConfig, type Palette, type ProgramStatusMode, type TranscriptViewMode } from '@deepseek-ai/dsh-tui'

/** The configuration categories the panel renders, in display order. */
export type ConfigSection = 'model' | 'permissions' | 'display'

/** The layer that owns one configuration value. */
export type ConfigScope = 'session' | 'profile' | 'repository'

/** What one row activation reports back to the panel. */
export interface ConfigActionResult {
  /** Localized notice to show after the change settles; absent for silent changes. */
  readonly notice?: string
  /** Whether the change takes effect only after a restart. */
  readonly restartRequired?: boolean
  /** Whether the change was rejected and the displayed value must revert. */
  readonly failed?: boolean
}

/** A row activation's result, either settled synchronously or as a promise. */
export type ConfigActionOutcome = ConfigActionResult | void | Promise<ConfigActionResult | void>

/** One rendered line of the configuration panel. */
export interface ConfigRow {
  /** Stable row identity, used for restart markers. */
  readonly id: string
  /** Category the row renders under. */
  readonly section: ConfigSection
  /** Localized row label. */
  readonly label: string
  /** Value text; empty for an action row that carries no value. */
  readonly value: string
  /** Layer that owns the value when the row is a setting rather than a live fact. */
  readonly scope: ConfigScope | undefined
  /** Whether the row only displays a value and ignores Enter. */
  readonly readOnly: boolean
  /** Whether the service or value behind this row is unavailable. */
  readonly unavailable?: boolean
  /** One-sentence meaning shown in the description column. */
  readonly description?: string
  /** Additional localized status marker rendered after the value. */
  readonly marker?: string
  /** Whether the value is an On/Off toggle that flips before the action settles. */
  readonly toggle?: boolean
  /** Ordered values the row cycles through; mutually exclusive with toggle and prompt. */
  readonly cycle?: readonly string[]
  /** Whether activation opens an inline text prompt for the value. */
  readonly prompt?: boolean
  /** Action invoked by Enter; absent for read-only rows. */
  readonly activate?: (nextValue?: string) => ConfigActionOutcome
}

/** The model route and reasoning-effort facts the model section shows. */
export interface ConfigModelState {
  /** Registered provider route of the current selection. */
  readonly provider: string
  /** Provider-owned model id of the current selection. */
  readonly model: string
  /** Explicitly selected reasoning effort, when the current selection sets one. */
  readonly effort: string | undefined
  /** Whether `effort` comes from the adapter default rather than the selection. */
  readonly effortImplicit: boolean
}

/** The saved Agent Teams selection the model section shows for the presented root Session. */
export interface ConfigTeamMode {
  /** Saved selection; `undefined` while the Session projection has not produced one. */
  readonly enabled: boolean | undefined
}

/** Fields shown in the terminal-display section. */
export type DisplayField =
  | 'transcriptView'
  | 'collapseTiming'
  | 'foldedReplies'
  | 'color'
  | 'animation'
  | 'previewLines'
  | 'windowBlocks'
  | 'title'
  | 'locale'
  | 'busyEnter'
  | 'programStatus'
  | 'screen'

/** The terminal display values the profile configuration owns. */
export interface ConfigDisplayState {
  /** Whether rendered text carries ANSI styling. */
  readonly color: boolean
  /** Whether the running footer animates its status sweep and elapsed clock. */
  readonly animation: boolean
  /** Maximum body lines shown for a collapsed tool card. */
  readonly previewLines: number
  /** Maximum transcript blocks kept rendered at once. */
  readonly windowBlocks: number
  /** Work-details presentation mode for the transcript. */
  readonly transcriptView: TranscriptViewMode
  /** When a completed Turn folds its work details. */
  readonly collapseTiming: CollapseTiming
  /** Which Assistant replies stay visible when a Turn folds. */
  readonly foldedReplies: FoldedReplies
  /** Prefix for the terminal title. */
  readonly title: string
  /** Configured interface language, with `auto` still unresolved. */
  readonly locale: LocaleConfig
  /** Delivery mode plain Enter uses while the Agent runs. */
  readonly busyEnter: BusyEnter
  /** OSC 7501 program-status reporting mode. */
  readonly programStatus: ProgramStatusMode
  /** Renderer ownership. */
  readonly screen: string
}

/** One permission preset the panel can switch to. */
export interface ConfigPermissionOption {
  /** Stable preset value written by the switch. */
  readonly value: string
  /** Localized display label. */
  readonly name: string
  /** Localized one-sentence meaning; absent when the preset declares none. */
  readonly description?: string
}

/** The permission-preset catalog face the row loader reads. */
export interface ConfigPermissionService {
  /**
   * Read the currently selectable presets and those eligible as profile defaults.
   * @returns the presets in contribution order and the configured default subset.
   */
  catalog(): {
    readonly options: readonly ConfigPermissionOption[]
    readonly defaultOptions: readonly ConfigPermissionOption[]
  }
}

/** The write actions the panel's actionable rows invoke. */
export interface ConfigPanelActions {
  /**
   * Open the model selector.
   * @returns an optional result the panel reports.
   */
  pickModel(): ConfigActionOutcome
  /**
   * Open the reasoning-effort chooser.
   * @returns an optional result the panel reports.
   */
  pickEffort(): ConfigActionOutcome
  /**
   * Save the presented root Session's Agent Teams selection.
   * @param enabled - the requested selection.
   * @returns an optional result the panel reports, including a rejected write.
   */
  setTeamMode(enabled: boolean): ConfigActionOutcome
  /**
   * Switch the current session's permission preset and persist eligible defaults.
   * @param value - the preset value to select.
   * @returns an optional result the panel reports.
   */
  setPermission(value: string): ConfigActionOutcome
  /**
   * Cycle the tool-card density.
   * @returns an optional result the panel reports.
   */
  toggleCards(): ConfigActionOutcome
  /**
   * Persist one terminal-display field through the active profile.
   * @param field - terminal-ui configuration field.
   * @param value - display value entered or selected by the user.
   * @returns an optional result the panel reports.
   */
  setDisplay(field: DisplayField, value: string): ConfigActionOutcome
}

/** The values {@link loadConfigRows} reads. */
export interface ConfigPanelDeps {
  /** Current model route and effort. */
  readonly model: ConfigModelState
  /** Agent Teams selection; absent when the composition mounts no Team service or presents a subagent. */
  readonly teamMode?: ConfigTeamMode | undefined
  /** Current permission preset value, when the Session projection knows it. */
  readonly permission: string | undefined
  /** Terminal display values from the resolved profile configuration. */
  readonly display: ConfigDisplayState
  /** Localized label of the active tool-card visibility mode, when known. */
  readonly cardsMode?: string | undefined
  /**
   * Whether configured permission presets persist to the active profile when
   * selected. When `true`, rows in `catalog().defaultOptions` carry
   * `scope: 'profile'` while current-session-only rows carry `scope: 'session'`;
   * when `false` or omitted, all permission rows carry `scope: 'session'`.
   */
  readonly persistPermissions?: boolean | undefined
  /** Permission catalog; absent when the composition mounts no permission service. */
  readonly permissionPresets?: ConfigPermissionService | undefined
  /** Write actions for the actionable rows. */
  readonly actions: ConfigPanelActions
}

/** The callbacks the panel reports through. */
export interface ConfigPanelHandlers {
  /** Called with an activated row before its action runs. */
  readonly onActivate?: (row: ConfigRow) => void
  /** Called when the user closes the panel without activating a row. */
  readonly onCancel: () => void
  /** Called with the localized notice an action result carries. */
  readonly onNotice?: (message: string) => void
  /** Called when an action's change takes effect only after a restart. */
  readonly onRestartNotice: (message: string) => void
  /** Called after an asynchronous action settles, so the panel repaints. */
  readonly onChanged?: () => void
}

/** Constructor values for {@link ConfigPanel}. */
export interface ConfigPanelOptions {
  /** Rows to present, in the order the loader returned them. */
  readonly rows: readonly ConfigRow[]
  /** Terminal style table. */
  readonly palette: Palette
  /** Callbacks the panel reports through. */
  readonly handlers: ConfigPanelHandlers
  /**
   * Body rows rendered below the tab bar; defaults to 8 and is clamped to
   * 3–10 so the tab bar, body, and hint stay within the dock's line budget.
   */
  readonly visibleRows?: number
}

/** Section order shared by the loader and the panel. */
const SECTION_ORDER: readonly ConfigSection[] = ['model', 'permissions', 'display']

/** Default number of body rows rendered below the tab bar. */
const DEFAULT_VISIBLE_ROWS = 8

/** Smallest body height that still fits both scroll indicators and one row. */
const MIN_VISIBLE_ROWS = 3

/** Largest body height, keeping the whole dock at twelve lines. */
const MAX_VISIBLE_ROWS = 10

/** The kind of fallback row a section without data shows. */
type ConfigFallback = 'unavailable' | 'empty'

/** One scroll window over the active tab's rows. */
interface ScrollWindow {
  /** Index of the first visible row. */
  readonly start: number
  /** Number of rows rendered inside the window. */
  readonly capacity: number
  /** Rows hidden below the window. */
  readonly below: number
}

/**
 * The localized heading of one configuration section.
 * @param section - the section.
 * @returns the heading shown above its rows.
 */
function sectionTitle(section: ConfigSection): string {
  const titles: Record<ConfigSection, string> = {
    model: copy.config.modelSection,
    permissions: copy.config.permissionSection,
    display: copy.config.displaySection,
  }
  return titles[section]
}

/**
 * The localized marker naming the layer that owns a value.
 * @param scope - the owning layer.
 * @returns the marker text.
 */
function scopeLabel(scope: ConfigScope): string {
  switch (scope) {
    case 'session': return copy.config.scopeSession
    case 'profile': return copy.config.scopeProfile
    case 'repository': return copy.config.scopeRepository
  }
}

/**
 * The tab adjacent to one section, cycling through the fixed order.
 * @param section - the current section.
 * @param delta - `1` for the next tab, `-1` for the previous one.
 * @returns the adjacent section.
 */
function adjacentSection(section: ConfigSection, delta: 1 | -1): ConfigSection {
  switch (section) {
    case 'model': return delta === 1 ? 'permissions' : 'display'
    case 'permissions': return delta === 1 ? 'display' : 'model'
    case 'display': return delta === 1 ? 'model' : 'permissions'
  }
}

/**
 * Extract a printable message from an unknown action failure.
 * @param error - the rejection or throw reason.
 * @returns the error message, or the value coerced to text.
 */
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Rows for the model and reasoning-effort section.
 * @param deps - the values the loader reads.
 * @returns the current route and effort with their change actions and the Agent Teams switch.
 */
function modelRows(deps: ConfigPanelDeps): ConfigRow[] {
  return [
    {
      id: 'model.current',
      section: 'model',
      label: copy.statusPanel.model,
      value: `${deps.model.provider}/${deps.model.model}`,
      scope: undefined,
      readOnly: true,
      description: copy.config.descriptions.modelCurrent,
    },
    {
      id: 'model.change',
      section: 'model',
      label: copy.config.changeModel,
      value: '',
      scope: 'session',
      readOnly: false,
      description: copy.config.descriptions.modelChange,
      activate: () => deps.actions.pickModel(),
    },
    {
      id: 'effort.current',
      section: 'model',
      label: copy.statusPanel.effort,
      value: effortValue(deps.model),
      scope: undefined,
      readOnly: true,
      description: copy.config.descriptions.effortCurrent,
    },
    {
      id: 'effort.change',
      section: 'model',
      label: copy.config.changeEffort,
      value: '',
      scope: 'session',
      readOnly: false,
      description: copy.config.descriptions.effortChange,
      activate: () => deps.actions.pickEffort(),
    },
    ...teamModeRows(deps),
  ]
}

/**
 * Row for the per-Session Agent Teams switch.
 * @param deps - the values the loader reads.
 * @returns the switch row, an unavailable fallback row when the projection is missing, or no row when the Team service is absent.
 */
function teamModeRows(deps: ConfigPanelDeps): ConfigRow[] {
  const team = deps.teamMode
  if (team === undefined) return []
  if (team.enabled === undefined) {
    return [fallbackRow('model', 'unavailable', copy.config.unavailable('agentTeams'))]
  }
  return [{
    id: 'model.team',
    section: 'model',
    label: copy.config.teamMode,
    value: team.enabled ? copy.config.on : copy.config.off,
    scope: 'session',
    readOnly: false,
    description: copy.config.descriptions.teamMode,
    toggle: true,
    activate: (next?: string) => deps.actions.setTeamMode(
      (next ?? (team.enabled === true ? copy.config.off : copy.config.on)) === copy.config.on,
    ),
  }]
}

/**
 * Format the effective reasoning effort of one model selection.
 * @param model - the current route and effort facts.
 * @returns the selected level, the adapter default, or the provider default.
 */
function effortValue(model: ConfigModelState): string {
  if (model.effort === undefined) return copy.statusPanel.effortDefault
  return model.effortImplicit ? copy.statusPanel.effortImplicit(model.effort) : model.effort
}

/**
 * One fallback row for a section whose service or data is absent.
 * @param section - the section that needs the fallback.
 * @param kind - whether the service is missing or the catalog is empty.
 * @param label - the localized fallback label.
 * @returns the read-only fallback row.
 */
function fallbackRow(section: ConfigSection, kind: ConfigFallback, label: string): ConfigRow {
  return { id: `${section}.${kind}`, section, label, value: '', scope: undefined, readOnly: true, unavailable: true }
}

/**
 * Resolve the configuration layer owning one permission row.
 * @param persist - whether profile settings persistence is composed.
 * @param defaultValues - preset values eligible as profile defaults.
 * @param value - preset value of the row.
 * @returns `'profile'` when activating the row persists a profile default, otherwise `'session'`.
 */
function permissionScope(
  persist: boolean | undefined,
  defaultValues: ReadonlySet<string>,
  value: string,
): ConfigScope {
  if (persist === true && defaultValues.has(value)) return 'profile'
  return 'session'
}

/**
 * Rows for the permission section.
 * @param deps - the values the loader reads.
 * @returns one row per selectable preset, or a fallback row.
 */
function permissionRows(deps: ConfigPanelDeps): ConfigRow[] {
  const presets = deps.permissionPresets
  if (presets === undefined) {
    return [fallbackRow('permissions', 'unavailable', copy.config.unavailable('permissionPresets'))]
  }
  const catalog = presets.catalog()
  if (catalog.options.length === 0) return [fallbackRow('permissions', 'empty', copy.config.none)]
  const defaultValues = new Set(catalog.defaultOptions.map(option => option.value))
  return catalog.options.map(option => ({
    id: `permission.${option.value}`,
    section: 'permissions',
    label: option.name,
    value: '',
    scope: permissionScope(deps.persistPermissions, defaultValues, option.value),
    readOnly: false,
    description: option.description ?? copy.config.descriptions.permission,
    ...(option.value === deps.permission ? { marker: copy.prompt.permissionCurrent } : {}),
    activate: () => deps.actions.setPermission(option.value),
  }))
}

/**
 * One read-only row for a display value the profile configuration owns.
 * @param field - the configuration key serving as the row label.
 * @param value - the current value rendered as text.
 * @returns the row.
 */
function displayRow(field: 'screen', value: string): ConfigRow {
  return {
    id: `display.${field}`,
    section: 'display',
    label: field,
    value,
    scope: 'profile',
    readOnly: true,
    description: copy.config.descriptions.display[field],
  }
}

/**
 * Rows for the terminal-display section.
 * @param deps - the values the loader reads.
 * @returns editable profile values followed by the in-session toggles.
 */
function displayRows(deps: ConfigPanelDeps): ConfigRow[] {
  const display = deps.display
  const action = (field: DisplayField) => (next = '') => deps.actions.setDisplay(field, next)
  const bool = (field: 'color' | 'animation', enabled: boolean): ConfigRow => ({
    id: `display.${field}`,
    section: 'display',
    label: field,
    value: enabled ? copy.config.on : copy.config.off,
    scope: 'profile',
    readOnly: false,
    description: copy.config.descriptions.display[field],
    toggle: true,
    activate: action(field),
  })
  const cycle = (field: 'locale' | 'busyEnter' | 'programStatus', value: string, values: readonly string[]): ConfigRow => ({
    id: `display.${field}`,
    section: 'display',
    label: field,
    value,
    scope: 'profile',
    readOnly: false,
    description: copy.config.descriptions.display[field],
    cycle: values,
    activate: action(field),
  })
  const prompt = (field: 'previewLines' | 'windowBlocks' | 'title', value: string): ConfigRow => ({
    id: `display.${field}`,
    section: 'display',
    label: field,
    value,
    scope: 'profile',
    readOnly: false,
    description: copy.config.descriptions.display[field],
    prompt: true,
    activate: action(field),
  })
  const preference = (
    field: 'transcriptView' | 'collapseTiming' | 'foldedReplies',
    label: string,
    description: string,
    value: string,
    values: readonly string[],
  ): ConfigRow => ({
    id: `display.${field}`,
    section: 'display',
    label,
    value,
    scope: 'profile',
    readOnly: false,
    description,
    cycle: values,
    activate: action(field),
  })
  return [
    preference(
      'transcriptView',
      copy.workDetails.title,
      copy.workDetails.description,
      copy.workDetails.levels[display.transcriptView],
      TRANSCRIPT_VIEW_MODES.map(mode => copy.workDetails.levels[mode]),
    ),
    preference(
      'collapseTiming',
      copy.workDetails.collapse.title,
      copy.workDetails.collapse.description,
      copy.workDetails.collapse.levels[display.collapseTiming],
      COLLAPSE_TIMINGS.map(timing => copy.workDetails.collapse.levels[timing]),
    ),
    preference(
      'foldedReplies',
      copy.workDetails.foldedReplies.title,
      copy.workDetails.foldedReplies.description,
      copy.workDetails.foldedReplies.levels[display.foldedReplies],
      FOLDED_REPLIES.map(replies => copy.workDetails.foldedReplies.levels[replies]),
    ),
    bool('color', display.color),
    bool('animation', display.animation),
    prompt('previewLines', String(display.previewLines)),
    prompt('windowBlocks', String(display.windowBlocks)),
    prompt('title', display.title),
    cycle('locale', display.locale, ['auto', 'en', 'zh']),
    cycle('busyEnter', display.busyEnter, ['queue', 'steer']),
    cycle('programStatus', display.programStatus, ['auto', 'always', 'off']),
    displayRow('screen', display.screen),
    {
      id: 'display.cards',
      section: 'display',
      label: copy.config.toolCards,
      value: deps.cardsMode ?? '',
      scope: 'session',
      readOnly: false,
      description: copy.config.descriptions.cards,
      activate: () => deps.actions.toggleCards(),
    },
  ]
}

/**
 * Read every configuration row from the composed services.
 * @param deps - the model, permission, display, and action values.
 * @returns the rows in section order.
 */
export function loadConfigRows(deps: ConfigPanelDeps): ConfigRow[] {
  return [
    ...modelRows(deps),
    ...permissionRows(deps),
    ...displayRows(deps),
  ]
}

/**
 * Pad one string to a visible width.
 * @param text - source text.
 * @param width - target columns.
 * @returns the text followed by spaces.
 */
function padEnd(text: string, width: number): string {
  return `${text}${' '.repeat(Math.max(0, width - visibleWidth(text)))}`
}

/** The `/config` bottom dock: one tab per section over a scrolling row list. */
export class ConfigPanel implements Component {
  private rows: readonly ConfigRow[]
  private readonly palette: Palette
  private readonly handlers: ConfigPanelHandlers
  private readonly bodyHeight: number
  private readonly restartMarkers = new Map<string, string>()
  private readonly values = new Map<string, string>()
  private readonly saved = new Map<string, string>()
  private readonly saving = new Set<string>()
  private section: ConfigSection = 'model'
  private cursor = 0
  private scroll = 0
  private busy = false
  private searching = false
  private query = ''
  private editing: { readonly row: ConfigRow; buffer: string } | undefined
  private message: string | undefined

  /**
   * @param options - rows, the terminal style table, callbacks, and the body height.
   */
  constructor(options: ConfigPanelOptions) {
    this.rows = options.rows
    this.palette = options.palette
    this.handlers = options.handlers
    const requested = options.visibleRows ?? DEFAULT_VISIBLE_ROWS
    this.bodyHeight = Math.min(MAX_VISIBLE_ROWS, Math.max(MIN_VISIBLE_ROWS, Math.floor(requested)))
  }

  /**
   * Handle one input sequence while the dock has focus.
   * @param data - raw terminal input.
   */
  handleInput(data: string): void {
    if (this.busy) return
    if (this.editing !== undefined) {
      this.handleEditing(data)
      return
    }
    if (this.searching) {
      this.message = undefined
      if (matchesKey(data, 'escape')) {
        if (this.query !== '') {
          this.query = ''
          this.cursor = 0
        } else {
          this.searching = false
        }
        return
      }
      if (matchesKey(data, 'enter')) {
        this.activateCurrent()
        return
      }
      if (this.moveByKey(data)) return
      if (matchesKey(data, 'backspace')) {
        this.query = this.query.slice(0, -1)
        this.cursor = 0
        this.scroll = 0
        return
      }
      if (data.length === 1 && data >= ' ' && data !== '\x7f') {
        this.query += data
        this.cursor = 0
        this.scroll = 0
      }
      return
    }
    if (matchesKey(data, '/')) {
      this.searching = true
      this.query = ''
      this.cursor = 0
      this.scroll = 0
      this.message = undefined
      return
    }
    if (matchesKey(data, 'tab') || matchesKey(data, 'right')) {
      this.switchSection(1)
      return
    }
    if (matchesKey(data, 'shift+tab') || matchesKey(data, 'left')) {
      this.switchSection(-1)
      return
    }
    if (this.moveByKey(data)) return
    if (matchesKey(data, 'enter')) {
      this.activateCurrent()
      return
    }
    if (matchesKey(data, 'escape')) this.handlers.onCancel()
  }

  /**
   * Render the dock.
   * @param width - available terminal columns.
   * @returns the tab bar, exactly the body height of body lines, and the hint line.
   */
  render(width: number): string[] {
    const lines = [
      this.palette.heading(truncateToWidth(copy.config.title, width)),
      this.palette.dim(truncateToWidth(`  ${copy.config.subtitle}`, width)),
      this.statusLine(width),
      '',
      this.tabBar(width),
      '',
      ...this.bodyLines(this.activeRows(), width),
    ]
    if (this.message !== undefined) lines.push(this.palette.warning(truncateToWidth(`  ${this.message}`, width)))
    if (this.editing !== undefined) {
      lines.push(this.palette.accent(truncateToWidth(
        `  ${copy.config.editPrompt(displayText(this.editing.row.label), displayText(this.editing.buffer))}`,
        width,
      )))
    }
    lines.push(this.palette.dim(truncateToWidth(`  ${this.footer()}`, width)))
    return lines
  }

  /**
   * Render the dock readiness summary.
   * @param width - terminal columns.
   * @returns the styled readiness line.
   */
  private statusLine(width: number): string {
    const actionable = this.rows.filter(row => row.activate !== undefined).length
    const unavailable = this.rows.some(row => row.unavailable === true)
    let status: string
    if (unavailable) status = this.palette.warning(copy.config.degradedStatus)
    else if (actionable > 0) status = this.palette.success(copy.config.readyStatus)
    else status = this.palette.dim(copy.config.readOnlyStatus)
    const summary = copy.config.summary(this.rows.length, actionable)
    return truncateToWidth(` ${status}  ${this.palette.dim(summary)}`, width)
  }

  /**
   * Build the contextual key footer.
   * @returns the footer text.
   */
  private footer(): string {
    if (this.editing !== undefined) return copy.config.editHint
    if (this.searching) return `/${this.query}  ${copy.config.searchHint}`
    const row = this.activeRows()[this.cursor]
    const action = row?.activate === undefined ? copy.config.footerReadOnly : copy.config.footerAction
    return `${copy.config.tabHint} · ${action}`
  }

  /**
   * Replace the row snapshot after an in-place action updates live Session or profile state.
   * @param rows - refreshed rows in section order.
   */
  setRows(rows: readonly ConfigRow[]): void {
    this.rows = rows
  }

  /** No cached state exists: the tab, cursor, and scroll window are read on each render. */
  invalidate(): void {}

  /** @returns the rows of the active tab, in loader order. */
  private activeRows(): readonly ConfigRow[] {
    const rows = this.rows.filter(row => row.section === this.section)
    if (this.query === '') return rows
    const needle = this.query.toLowerCase()
    return rows.filter(row => [row.label, row.value, row.description ?? '', row.marker ?? '']
      .some(value => value.toLowerCase().includes(needle)))
  }

  /**
   * Move to the adjacent tab and reset the row cursor.
   * @param delta - `1` for the next tab, `-1` for the previous one.
   */
  private switchSection(delta: 1 | -1): void {
    this.message = undefined
    this.section = adjacentSection(this.section, delta)
    this.cursor = 0
    this.scroll = 0
  }

  /**
   * Move the row cursor with wrap-around inside the active tab.
   * @param delta - `-1` up or `1` down.
   */
  private moveCursor(delta: number): void {
    this.message = undefined
    const count = this.activeRows().length
    if (count === 0) return
    this.cursor = (this.cursor + delta + count) % count
  }

  /**
   * Apply an arrow or page navigation key to the row cursor.
   * @param data - raw terminal input.
   * @returns whether the key was a movement key.
   */
  private moveByKey(data: string): boolean {
    if (matchesKey(data, 'up')) { this.moveCursor(-1); return true }
    if (matchesKey(data, 'down')) { this.moveCursor(1); return true }
    if (matchesKey(data, 'pageUp')) { this.pageCursor(-1); return true }
    if (matchesKey(data, 'pageDown')) { this.pageCursor(1); return true }
    return false
  }

  /**
   * Jump the row cursor by one body height, clamped to the active tab.
   * @param direction - `-1` toward the first row, `1` toward the last.
   */
  private pageCursor(direction: 1 | -1): void {
    const count = this.activeRows().length
    if (count === 0) return
    this.cursor = Math.min(count - 1, Math.max(0, this.cursor + direction * this.bodyHeight))
  }

  /**
   * Render the scrolling body of one tab.
   * @param rows - the active tab's rows.
   * @param width - available terminal columns.
   * @returns exactly the configured body height lines.
   */
  private bodyLines(rows: readonly ConfigRow[], width: number): string[] {
    const lines: string[] = []
    if (rows.length === 0) {
      lines.push(this.palette.dim(truncateToWidth(`  ${this.query === '' ? copy.config.none : copy.config.noMatches}`, width)))
    } else {
      const window = this.windowFor(rows.length)
      if (window.start > 0) lines.push(this.indicator('↑', window.start, width))
      const visible = rows.slice(window.start, window.start + window.capacity)
      for (const [offset, row] of visible.entries()) {
        lines.push(this.rowLine(row, window.start + offset === this.cursor, width))
      }
      if (window.below > 0) lines.push(this.indicator('↓', window.below, width))
    }
    while (lines.length < this.bodyHeight) lines.push('')
    return lines
  }

  /**
   * Derive the scroll window that keeps the cursor visible.
   * @param count - number of rows in the active tab.
   * @returns the window and the number of rows hidden above and below it.
   */
  private windowFor(count: number): ScrollWindow {
    if (count <= this.bodyHeight) return { start: 0, capacity: count, below: 0 }
    let start = Math.min(this.scroll, count - 1)
    for (;;) {
      const capacity = this.capacityFor(start, count)
      if (this.cursor < start) {
        start = this.cursor
        continue
      }
      if (this.cursor >= start + capacity) {
        start = this.cursor - capacity + 1
        continue
      }
      this.scroll = start
      return { start, capacity, below: count - start - capacity }
    }
  }

  /**
   * Rows that fit in the body budget at one scroll position.
   * @param start - index of the first visible row.
   * @param count - number of rows in the active tab.
   * @returns the number of rows the window may render.
   */
  private capacityFor(start: number, count: number): number {
    let capacity = this.bodyHeight - (start > 0 ? 1 : 0)
    capacity = Math.min(capacity, count - start)
    if (start + capacity < count) capacity -= 1
    return capacity
  }

  /**
   * Render one scroll indicator line.
   * @param direction - `↑` for rows hidden above, `↓` for rows hidden below.
   * @param count - number of hidden rows.
   * @param width - available terminal columns.
   * @returns the dim indicator line.
   */
  private indicator(direction: '↑' | '↓', count: number, width: number): string {
    return this.palette.dim(truncateToWidth(`  ${direction} ${copy.moreRows(count)}`, width))
  }

  /**
   * Render the tab bar.
   * @param width - available terminal columns.
   * @returns the styled tab labels on one line.
   */
  private tabBar(width: number): string {
    const bar = SECTION_ORDER.map((section) => {
      const label = ` ${sectionTitle(section)} `
      return section === this.section ? this.palette.inverse(label) : this.palette.dim(label)
    }).join('   ')
    return truncateToWidth(bar, width)
  }

  /**
   * Render one body row.
   * @param row - the row.
   * @param selected - whether the cursor is on the row.
   * @param width - available terminal columns.
   * @returns the row line.
   */
  private rowLine(row: ConfigRow, selected: boolean, width: number): string {
    const label = displayText(row.label)
    const value = displayText(this.displayValue(row))
    const description = displayText(row.description ?? '')
    const labelWidth = Math.min(22, Math.max(4, visibleWidth(label)))
    const valueWidth = Math.min(20, Math.max(4, visibleWidth(value)))
    const markers = this.markersOf(row)
    const markerWidth = visibleWidth(markers)
    const gap = 2
    const cursor = selected ? this.palette.accent('❯') : ' '
    const descriptionWidth = Math.max(0, width - 4 - labelWidth - valueWidth - markerWidth - (gap * 2))
    let line = `  ${cursor} ${padEnd(label, labelWidth)}${' '.repeat(gap)}${padEnd(value, valueWidth)}${markers}${' '.repeat(gap)}${truncateToWidth(description, descriptionWidth)}`
    line = truncateToWidth(line, width)
    return selected ? this.palette.inverse(padEnd(line, width)) : line
  }

  /**
   * Format one row's value column with action and toggle values.
   * @param row - the row.
   * @returns the display value.
   */
  private displayValue(row: ConfigRow): string {
    const value = this.valueOf(row)
    if (row.activate !== undefined && this.isToggle(row)) {
      return value === copy.config.on ? '[x] On' : '[ ] Off'
    }
    if (row.activate !== undefined && value === '') return copy.config.action
    return value
  }

  /** Invoke the highlighted row's action and report its result. */
  private activateCurrent(): void {
    const row = this.activeRows()[this.cursor]
    if (row === undefined) return
    if (row.activate === undefined) {
      this.message = row.unavailable === true ? copy.config.rowUnavailable : copy.config.rowReadOnly
      return
    }
    if (row.prompt === true) {
      this.editing = { row, buffer: this.valueOf(row) }
      this.message = undefined
      return
    }
    const optimistic = row.toggle === true || row.cycle !== undefined
    const nextValue = row.cycle === undefined ? this.nextToggleValue(row) : this.nextCycleValue(row, row.cycle)
    this.executeRow(row, optimistic ? nextValue : undefined, optimistic)
  }

  /**
   * Run one row action, tracking an optimistic value when the row has one.
   * @param row - activated row.
   * @param nextValue - value passed to the action.
   * @param optimistic - whether the displayed value changes before settlement.
   */
  private executeRow(row: ConfigRow, nextValue: string | undefined, optimistic: boolean): void {
    if (optimistic && nextValue !== undefined) {
      this.saving.add(row.id)
      this.values.set(row.id, nextValue)
    }
    this.busy = true
    this.handlers.onActivate?.(row)
    let outcome: ConfigActionOutcome
    try {
      outcome = row.activate?.(nextValue)
    } catch (error: unknown) {
      this.restoreOptimistic(row, optimistic)
      this.busy = false
      this.handlers.onNotice?.(copy.config.writeFailed(errorMessage(error)))
      this.handlers.onChanged?.()
      return
    }
    void Promise.resolve(outcome).then(
      (result) => { this.report(result, row, optimistic, nextValue ?? '') },
      (error: unknown) => {
        this.restoreOptimistic(row, optimistic)
        this.handlers.onNotice?.(copy.config.writeFailed(errorMessage(error)))
      },
    ).finally(() => {
      this.busy = false
      this.handlers.onChanged?.()
    })
  }

  /**
   * Handle one sequence while the inline value prompt owns input.
   * @param data - raw terminal input.
   */
  private handleEditing(data: string): void {
    const editing = this.editing
    /* v8 ignore next -- handleInput dispatches only while editing is set */
    if (editing === undefined) return
    if (matchesKey(data, 'escape')) {
      this.editing = undefined
      return
    }
    if (matchesKey(data, 'enter')) {
      this.editing = undefined
      this.executeRow(editing.row, editing.buffer, true)
      return
    }
    if (matchesKey(data, 'backspace')) {
      editing.buffer = editing.buffer.slice(0, -1)
      return
    }
    if (data.length === 1 && data >= ' ' && data !== '\x7f') editing.buffer += data
  }

  /**
   * Whether a row renders and behaves as an On/Off toggle.
   * @param row - configuration row.
   * @returns whether the row is a toggle.
   */
  private isToggle(row: ConfigRow): boolean {
    return row.activate !== undefined && row.toggle === true
  }

  /**
   * Compute the next On/Off value for one toggle row.
   * @param row - toggle row.
   * @returns the value the action receives.
   */
  private nextToggleValue(row: ConfigRow): string {
    return this.valueOf(row) === copy.config.on ? copy.config.off : copy.config.on
  }

  /**
   * Compute the next value for one cycling row.
   * @param row - cycling row.
   * @param values - ordered values the row cycles through.
   * @returns the next configured value.
   */
  private nextCycleValue(row: ConfigRow, values: readonly string[]): string {
    const current = this.valueOf(row)
    const index = values.indexOf(current)
    /* v8 ignore next -- display cycles are non-empty by construction */
    return values[(index + 1) % values.length] ?? current
  }

  /**
   * Read the displayed value, preferring an optimistic update.
   * @param row - configuration row.
   * @returns the current display value.
   */
  private valueOf(row: ConfigRow): string {
    return this.values.get(row.id) ?? this.saved.get(row.id) ?? row.value
  }

  /**
   * Drop an optimistic update and restore the last saved value.
   * @param row - row with an optimistic value.
   * @param optimistic - whether the row has an optimistic value.
   */
  private restoreOptimistic(row: ConfigRow, optimistic: boolean): void {
    this.saving.delete(row.id)
    if (optimistic) this.values.delete(row.id)
  }

  /**
   * Surface one settled action result.
   * @param result - the result, or void for a silent action.
   * @param row - activated row.
   * @param optimistic - whether the row has an optimistic value.
   * @param nextValue - value passed to the action.
   */
  private report(result: ConfigActionResult | void, row: ConfigRow, optimistic: boolean, nextValue: string): void {
    this.saving.delete(row.id)
    if (result === undefined) {
      if (optimistic) {
        this.commitValue(row, nextValue)
        this.restartMarkers.delete(row.id)
      }
      return
    }
    if (result.failed === true) {
      this.restoreOptimistic(row, optimistic)
    } else if (optimistic) {
      this.commitValue(row, nextValue)
      if (result.restartRequired !== true) this.restartMarkers.delete(row.id)
    }
    if (result.notice !== undefined) this.handlers.onNotice?.(result.notice)
    if (result.restartRequired === true) {
      this.restartMarkers.set(row.id, copy.config.restartMarker)
      this.handlers.onRestartNotice(copy.config.restartRequired)
    }
  }

  /**
   * Mark an optimistic value as saved.
   * @param row - row with an optimistic value.
   * @param value - value accepted by the action.
   */
  private commitValue(row: ConfigRow, value: string): void {
    this.saved.set(row.id, value)
    this.values.delete(row.id)
  }

  /**
   * Render one row's status markers.
   * @param row - the row.
   * @returns the styled marker suffix, empty when the row carries none.
   */
  private markersOf(row: ConfigRow): string {
    const markers: string[] = []
    if (row.scope !== undefined) markers.push(scopeLabel(row.scope))
    if (row.readOnly) markers.push(copy.config.readOnly)
    const restart = this.restartMarkers.get(row.id)
    if (restart !== undefined) markers.push(restart)
    if (this.saving.has(row.id)) markers.push(copy.config.saving)
    if (row.marker !== undefined) markers.push(row.marker)
    if (markers.length === 0) return ''
    const text = `(${markers.join(' · ')})`
    let style: string
    if (restart !== undefined) style = this.palette.warning(text)
    else style = this.saving.has(row.id) ? this.palette.accent(text) : this.palette.dim(text)
    return `  ${style}`
  }
}
