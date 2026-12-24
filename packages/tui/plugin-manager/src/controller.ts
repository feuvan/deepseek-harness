/**
 * Terminal plugin-management plugin: registers `/plugin`, presents the
 * Session/Global plugin dock, and drives profile bundle operations through
 * `ctx.pluginManager` over the `ctx.terminalUi` contribution seam.
 *
 * @module @deepseek-ai/dsh-tui-plugin-manager
 */

import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { PluginEntryId } from '@deepseek-ai/dsh-plugin-manager'
import { copy } from '@deepseek-ai/dsh-tui/copy'
import { type TerminalUi } from '@deepseek-ai/dsh-tui'
import { PluginPanel, type PluginPanelRow, type PluginTab } from './components/plugins.ts'

/** Owns the `/plugin` command and its one dock panel. */
export class PluginManagerController {
  private panel: PluginPanel | undefined
  private tab: PluginTab = 'session'
  private request = 0

  /**
   * @param ctx - host context carrying the Plugin Manager service.
   * @param ui - terminal contribution seam.
   */
  constructor(private readonly ctx: Context, private readonly ui: TerminalUi) {}

  /**
   * Register the `/plugin` command and return its teardown.
   * @returns disposer closing the dock and removing the command.
   */
  install(): () => void {
    const disposeCommand = this.ui.registerCommand({
      name: 'plugin',
      description: copy.commands.plugin,
      run: argument => this.command(argument),
    })
    return () => {
      disposeCommand()
      this.closePanel()
      this.request += 1
    }
  }

  /**
   * Open plugin management or dispatch one management argument.
   * @param argument - empty to open the dock, or `session`, `global`, `add`, `remove`, `enable`, `disable`.
   */
  private async command(argument: string | undefined): Promise<void> {
    const manager = this.ctx.get('pluginManager')
    if (manager === undefined) {
      this.ui.notice(copy.plugin.unavailable)
      return
    }
    const text = argument?.trim() ?? ''
    if (text === '') {
      this.openPanel('session')
      return
    }
    const [verb = '', ...rest] = text.split(/\s+/u)
    const target = rest.join(' ')
    switch (verb.toLowerCase()) {
      case 'session':
        this.openPanel('session')
        return
      case 'global':
        this.openPanel('global')
        return
      case 'add':
      case 'install':
        if (target === '') {
          this.ui.notice(copy.plugin.usage)
          return
        }
        await this.installPlugin(target)
        return
      case 'remove':
        if (target === '') {
          this.ui.notice(copy.plugin.usage)
          return
        }
        await this.removePlugin(target)
        return
      case 'enable':
      case 'disable':
        if (target === '') {
          this.ui.notice(copy.plugin.usage)
          return
        }
        await this.setBundleEnabled(target, verb.toLowerCase() === 'enable')
        return
      default:
        this.ui.notice(copy.plugin.usage)
    }
  }

  /**
   * Open the plugin dock on one tab.
   * @param tab - Session-mounted plugins or profile bundles.
   */
  private openPanel(tab: PluginTab): void {
    const manager = this.ctx.get('pluginManager')
    if (manager === undefined) {
      this.ui.notice(copy.plugin.unavailable)
      return
    }
    this.tab = tab
    const panel = new PluginPanel({
      palette: this.ui.palette,
      actions: {
        switchTab: (next) => { this.openPanel(next) },
        toggle: (row) => { void this.toggleRow(row) },
        refresh: () => { void this.refreshPanel() },
        close: () => { this.closePanel() },
        requestRender: () => { this.ui.requestRender() },
      },
    })
    this.panel = panel
    this.ui.openDock(panel, () => { this.closePanel() })
    void this.refreshPanel()
  }

  /** Close the plugin dock. */
  private closePanel(): void {
    this.panel = undefined
    this.ui.closeDock()
  }

  /**
   * Read localized text with the active terminal language as fallback.
   * @param value - localized text or its English fallback.
   * @returns the active-language string.
   */
  private pluginText(value: string | { readonly en: string; readonly [locale: string]: string } | undefined): string | undefined {
    if (value === undefined) return undefined
    if (typeof value === 'string') return value
    return value[this.ui.locale] ?? value.en
  }

  /** Load the active plugin tab into the visible dock. */
  private async refreshPanel(): Promise<void> {
    const manager = this.ctx.get('pluginManager')
    const panel = this.panel
    if (manager === undefined || panel === undefined) return
    const request = ++this.request
    panel.setView({ tab: this.tab, rows: [], status: copy.plugin.loading })
    try {
      const rows: PluginPanelRow[] = this.tab === 'session'
        ? (await manager.listPlugins()).map((plugin) => {
          const description = this.pluginText(plugin.meta?.description)
          return {
            id: `plugin:${plugin.entryId}`,
            kind: 'plugin',
            target: plugin.entryId,
            label: this.pluginText(plugin.meta?.title) ?? plugin.moduleName,
            enabled: plugin.enabled,
            readOnly: plugin.readOnlyReason !== undefined,
            value: plugin.enabled ? copy.plugin.on : copy.plugin.off,
            ...(description === undefined ? {} : { description }),
            ...(plugin.fiberPhase === 'failed' ? { marker: 'failed' } : {}),
          }
        })
        : (await manager.listBundles())
          .filter(bundle => bundle.installed || bundle.enabled || bundle.optional)
          .map((bundle) => {
            const description = bundle.description
            return {
              id: `bundle:${bundle.name}`,
              kind: 'bundle',
              target: bundle.name,
              label: this.pluginText(bundle.meta?.title) ?? bundle.name,
              enabled: bundle.enabled,
              readOnly: bundle.readOnlyReason !== undefined,
              value: bundle.enabled ? copy.plugin.on : copy.plugin.off,
              ...(description === undefined ? {} : { description }),
              ...(bundle.optional ? { marker: copy.plugin.optional } : {}),
            }
          })
      if (request !== this.request || this.panel !== panel) return
      panel.setView({ tab: this.tab, rows })
    } catch (error: unknown) {
      if (request !== this.request || this.panel !== panel) return
      panel.setView({
        tab: this.tab,
        rows: [],
        error: copy.plugin.failed(error instanceof Error ? error.message : String(error)),
      })
    }
  }

  /**
   * Toggle one plugin entry or profile bundle.
   * @param row - selected plugin dock row.
   */
  private async toggleRow(row: PluginPanelRow): Promise<void> {
    const manager = this.ctx.get('pluginManager')
    if (manager === undefined) return
    try {
      const result = row.kind === 'plugin'
        ? await manager.setPluginEnabled(brandString<PluginEntryId>(row.target), !row.enabled)
        : await manager.setBundleEnabled(row.target, !row.enabled)
      if (result.application === 'restart-required') this.ui.notice(copy.plugin.restartRequired)
      else if (result.application === 'applied') this.ui.notice(copy.plugin.applied(row.label))
      else this.ui.notice(copy.plugin.failed(result.application))
      await this.refreshPanel()
    } catch (error: unknown) {
      this.ui.notice(copy.plugin.failed(error instanceof Error ? error.message : String(error)))
    }
  }

  /**
   * Install one bundle package.
   * @param spec - package spec forwarded by `/plugin add`.
   */
  private async installPlugin(spec: string): Promise<void> {
    const manager = this.ctx.get('pluginManager')
    if (manager === undefined) return
    try {
      const result = await manager.installBundle(spec)
      if (result.application === 'restart-required') this.ui.notice(copy.plugin.restartRequired)
      else if (result.application === 'applied') this.ui.notice(copy.plugin.installed(spec))
      else if (result.packageResult?.kind === 'pnpm-missing') this.ui.notice(copy.plugin.pnpmMissing)
      else this.ui.notice(copy.plugin.failed(result.application))
      await this.refreshPanel()
    } catch (error: unknown) {
      this.ui.notice(copy.plugin.failed(error instanceof Error ? error.message : String(error)))
    }
  }

  /**
   * Remove one bundle package.
   * @param name - bundle package name.
   */
  private async removePlugin(name: string): Promise<void> {
    const manager = this.ctx.get('pluginManager')
    if (manager === undefined) return
    try {
      const result = await manager.removeBundle(name)
      if (result.application === 'restart-required') this.ui.notice(copy.plugin.restartRequired)
      else if (result.application === 'applied') this.ui.notice(copy.plugin.removed(name))
      else if (result.packageResult?.kind === 'pnpm-missing') this.ui.notice(copy.plugin.pnpmMissing)
      else this.ui.notice(copy.plugin.failed(result.application))
      await this.refreshPanel()
    } catch (error: unknown) {
      this.ui.notice(copy.plugin.failed(error instanceof Error ? error.message : String(error)))
    }
  }

  /**
   * Enable or disable one profile bundle by name.
   * @param name - bundle package name.
   * @param enabled - requested activation state.
   */
  private async setBundleEnabled(name: string, enabled: boolean): Promise<void> {
    const manager = this.ctx.get('pluginManager')
    if (manager === undefined) return
    try {
      const result = await manager.setBundleEnabled(name, enabled)
      if (result.application === 'restart-required') this.ui.notice(copy.plugin.restartRequired)
      else if (result.application === 'applied') this.ui.notice(copy.plugin.applied(name))
      else this.ui.notice(copy.plugin.failed(result.application))
      await this.refreshPanel()
    } catch (error: unknown) {
      this.ui.notice(copy.plugin.failed(error instanceof Error ? error.message : String(error)))
    }
  }
}
