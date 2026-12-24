/**
 * Terminal configuration plugin: registers `/config` and presents the tabbed
 * configuration dock over `ctx.terminalUi` controls.
 *
 * @module @deepseek-ai/dsh-tui-config
 */

import { copy } from '@deepseek-ai/dsh-tui/copy'
import { type TerminalUi } from '@deepseek-ai/dsh-tui'
import {
  ConfigPanel,
  loadConfigRows,
  type ConfigPermissionService,
  type ConfigRow,
} from './config-panel.ts'

/** Owns the `/config` command and its dock panel. */
export class ConfigTuiController {
  private panel: ConfigPanel | undefined

  /** @param ui - terminal contribution seam. */
  constructor(private readonly ui: TerminalUi) {}

  /**
   * Register the `/config` command and return teardown.
   * @returns disposer removing the command and closing its dock.
   */
  install(): () => void {
    const disposeCommand = this.ui.registerCommand({
      name: 'config',
      description: copy.commands.config,
      run: () => { void this.open() },
    })
    return () => {
      disposeCommand()
      if (this.panel !== undefined) {
        this.panel = undefined
        this.ui.closeDock()
      }
    }
  }

  /** Present the configuration panel over the composed controls. */
  async open(): Promise<void> {
    await this.ui.prepareModelCatalog()
    const initialModel = this.ui.modelState()
    if (initialModel === undefined) {
      this.ui.notice(copy.commands.agentNotReady)
      return
    }
    const permissionState = this.ui.permissionState()
    const configPermissionPresets: ConfigPermissionService | undefined = permissionState === undefined
      ? undefined
      : {
        catalog: () => ({
          options: permissionState.options,
          defaultOptions: permissionState.defaultOptions,
        }),
      }
    const buildRows = (): readonly ConfigRow[] => {
      const model = this.ui.modelState() ?? initialModel
      const permission = this.ui.permissionState()
      const teamMode = this.ui.teamModeState()
      return loadConfigRows({
        model: {
          provider: model.provider,
          model: model.model,
          effort: model.effort,
          effortImplicit: model.effortImplicit,
        },
        permission: permission?.current,
        display: this.ui.displayState(),
        cardsMode: copy.cards.levels[this.ui.cardsMode()],
        persistPermissions: permission?.persist === true,
        ...(teamMode === undefined ? {} : { teamMode }),
        ...(configPermissionPresets === undefined ? {} : { permissionPresets: configPermissionPresets }),
        actions: {
          pickModel: () => {
            this.ui.closeDock()
            void this.ui.openModelSelector()
            return undefined
          },
          pickEffort: () => {
            this.ui.closeDock()
            void this.ui.openEffortChooser()
            return undefined
          },
          setTeamMode: enabled => this.ui.setTeamMode(enabled),
          setPermission: async (value) => {
            const result = await this.ui.switchPermission(value)
            panel.setRows(buildRows())
            return result
          },
          toggleCards: () => {
            this.ui.toggleCards()
            panel.setRows(buildRows())
            return undefined
          },
          setDisplay: (field, value) => this.ui.setDisplay(field, value),
        },
      })
    }
    const panel = new ConfigPanel({
      rows: buildRows(),
      palette: this.ui.palette,
      handlers: {
        onCancel: () => { this.close() },
        onNotice: (message) => { this.ui.notice(message) },
        onRestartNotice: (message) => { this.ui.notice(message) },
        onChanged: () => { this.ui.requestRender() },
      },
    })
    this.panel = panel
    this.ui.openDock(panel, () => { this.close() })
    this.ui.requestRender()
  }

  /** Close the configuration dock. */
  private close(): void {
    this.panel = undefined
    this.ui.closeDock()
  }
}
