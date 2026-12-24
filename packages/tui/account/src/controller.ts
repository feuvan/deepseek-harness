/**
 * Terminal account plugin: first-run credential setup, browser account
 * sign-in, and the `/account` dock over `ctx.terminalUi`. It owns the
 * DeepSeek account and credential interactions that the presentation core
 * deliberately does not depend on.
 *
 * @module @deepseek-ai/dsh-tui-account
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ModelSelection } from '@deepseek-ai/dsh-agent'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-deepseek-account'
import { ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import { copy } from '@deepseek-ai/dsh-tui/copy'
import { loadTuiModelCatalog } from '@deepseek-ai/dsh-tui/model-selector'
import { TuiError, type TerminalActivityStatus, type TerminalUi, type TuiModelRow } from '@deepseek-ai/dsh-tui'
import {
  AccountLoginError,
  accountClientMetadata,
  openBrowserUrl,
  signInWithAccount,
} from './account-login.ts'
import { AccountPanel } from './components/account.ts'
import { OnboardingPanel } from './components/onboarding.ts'

/** Deadline for one account profile or wallet query. */
export const ACCOUNT_QUERY_TIMEOUT_MS = 15_000

/** One account query exceeded the terminal's wait budget. */
class AccountQueryTimeoutError extends TuiError {
  constructor(message: string) {
    super('TUI_ACCOUNT_QUERY_TIMEOUT', message)
  }
}

/**
 * Bound one account request without leaving its rejection unhandled.
 * @param promise - provider operation.
 * @param signal - closes the panel or supersedes the request.
 * @param timeoutMs - deadline for this request.
 * @returns the provider value.
 * @throws {AccountQueryTimeoutError} after the terminal's deadline.
 */
async function withAccountTimeout<T>(promise: Promise<T>, signal: AbortSignal, timeoutMs: number): Promise<T> {
  /* v8 ignore next -- callers check a live panel before starting the request */
  if (signal.aborted) throw new AccountQueryTimeoutError(copy.account.timeout)
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new AccountQueryTimeoutError(copy.account.timeout)) }, timeoutMs)
    /* v8 ignore next -- panel close/refresh cancellation is covered by the timeout path */
    const onAbort = (): void => { cleanup(); reject(new AccountQueryTimeoutError(copy.account.timeout)) }
    const cleanup = (): void => { clearTimeout(timer); signal.removeEventListener('abort', onAbort) }
    signal.addEventListener('abort', onAbort, { once: true })
    // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- preserve the provider's rejection reason
    promise.then(() => { cleanup(); resolve() }, (error: unknown) => { cleanup(); reject(error) })
  })
  return await promise
}

/**
 * Settle one account query for partial rendering.
 * @param promise - provider operation.
 * @param signal - closes the panel or supersedes the request.
 * @param timeoutMs - deadline for this request.
 * @returns the value or its failure.
 */
async function settle<T>(
  promise: Promise<T>,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> {
  try {
    return { ok: true, value: await withAccountTimeout(promise, signal, timeoutMs) }
  } catch (error: unknown) {
    return { ok: false, error }
  }
}

/**
 * Order one provider's rows with DeepSeek Flash first.
 * @param rows - catalog rows.
 * @param provider - provider route to keep.
 * @returns the provider's rows, preferred model first.
 */
function preferredRows(rows: readonly TuiModelRow[], provider: string): readonly TuiModelRow[] {
  return rows.filter(row => row.provider === provider)
    .sort((left, right) => Number(right.model === 'deepseek-flash') - Number(left.model === 'deepseek-flash'))
}

/** Build the durable model selection for one catalog row. */
function selectionForRow(row: TuiModelRow): ModelSelection {
  return {
    provider: row.provider,
    model: row.model,
    ...(row.defaultEffort === undefined ? {} : { reasoningEffort: ReasoningEffortId(row.defaultEffort) }),
  }
}

/** Owns the account dock, first-run setup overlay, and their activity state. */
export class AccountTuiController {
  /** Deadline for one account query; tests may shorten it. */
  accountTimeoutMs = ACCOUNT_QUERY_TIMEOUT_MS
  private accountPanel: AccountPanel | undefined
  private accountQuery: AbortController | undefined
  private accountRequest = 0
  private onboarding: OnboardingPanel | undefined
  private onboardingClose: (() => void) | undefined
  private onboardingAttempted = false
  private disposed = false

  /**
   * @param ctx - host context carrying credentials, account, and LLM services.
   * @param ui - terminal contribution seam.
   */
  constructor(private readonly ctx: Context, private readonly ui: TerminalUi) {}

  /**
   * Register commands, activity, and first-run setup, returning teardown.
   * @returns disposer removing commands and closing owned surfaces.
   */
  install(): () => void {
    const disposeAccount = this.ui.registerCommand({
      name: 'account',
      description: copy.commands.account,
      run: () => { this.openAccountPanel() },
    })
    const disposeLogin = this.ui.registerCommand({
      name: 'login',
      description: copy.commands.login,
      run: () => { this.openOnboarding() },
    })
    const disposeActivity = this.ui.registerActivitySource({
      status: () => this.activityStatus(),
    })
    const stopReady = this.ui.whenReady(() => { void this.maybeOnboard() })
    return () => {
      this.disposed = true
      stopReady()
      disposeActivity()
      disposeLogin()
      disposeAccount()
      this.onboardingClose?.()
      this.onboardingClose = undefined
      this.onboarding = undefined
      this.accountQuery?.abort()
      this.accountQuery = undefined
      this.accountPanel = undefined
    }
  }

  /** @returns activity reported for setup or an in-flight account sign-in. */
  private activityStatus(): TerminalActivityStatus | undefined {
    if (this.onboarding !== undefined) {
      const status = this.onboarding.programStatus()
      if (status.phase === 'working') return { state: 'working', message: status.message }
      return { state: 'blocked', kind: 'auth', message: status.message }
    }
    if (this.accountPanel?.currentView().login !== undefined) {
      return { state: 'blocked', kind: 'auth', message: copy.account.loginWaiting }
    }
    return undefined
  }

  /**
   * Open the first-run setup flow when no usable credential or model route
   * exists. Compositions without the credential or account seam skip it.
   */
  private async maybeOnboard(): Promise<void> {
    if (this.onboardingAttempted || this.disposed) return
    this.onboardingAttempted = true
    const credentials = this.ctx.get('credentials')
    const account = this.ctx.get('deepseekAccount')
    if (credentials === undefined && account === undefined) return
    if (account !== undefined) {
      try {
        if ((await account.getState()).status === 'credential-stored' && await this.selectStoredAccountModel()) return
      } catch (error: unknown) {
        // The account view is advisory here; the flow reports the real failure.
        void error
      }
    }
    if (credentials !== undefined) {
      try {
        if (await credentials.resolve(credentialRef('DEEPSEEK_API_KEY')) !== undefined) return
      } catch (error: unknown) {
        // A broken credential file is a setup problem; offer the flow instead of exiting.
        void error
      }
    }
    let catalog: Awaited<ReturnType<typeof loadTuiModelCatalog>> | undefined
    try {
      catalog = await loadTuiModelCatalog(this.ctx)
    } catch {
      catalog = undefined
    }
    if (catalog !== undefined && catalog.rows.length > 0) return
    this.openOnboarding()
  }

  /**
   * Select the stored account route when its model catalog is available.
   * @returns whether one model was selected.
   */
  private async selectStoredAccountModel(): Promise<boolean> {
    try {
      const catalog = await loadTuiModelCatalog(this.ctx)
      const row = preferredRows(catalog.rows, 'deepseek-account')[0]
      if (row === undefined) return false
      await this.applyModel(row)
      return true
    } catch {
      return false
    }
  }

  /** Present the interactive account dock. */
  private openAccountPanel(): void {
    const account = this.ctx.get('deepseekAccount')
    if (account === undefined) {
      this.ui.notice(copy.account.unavailable)
      return
    }
    /* v8 ignore next 4 -- the dock owns input while open, so a second command cannot reach this branch */
    if (this.accountPanel !== undefined) {
      void this.refreshAccount()
      return
    }
    const panel = new AccountPanel({
      palette: this.ui.palette,
      actions: {
        refresh: () => { void this.refreshAccount() },
        signIn: () => { void this.startAccountSignIn() },
        signOut: () => { void this.signOutAccount() },
        /* v8 ignore next -- platform browser launching is not exercised by headless tests */
        openUsage: (url) => { openBrowserUrl(url) },
        /* v8 ignore next -- platform browser launching is not exercised by headless tests */
        openTopUp: (url) => { openBrowserUrl(url) },
        close: () => { this.closeAccountPanel() },
        cancel: () => {
          this.accountQuery?.abort()
          this.accountQuery = undefined
          void this.refreshAccount()
        },
        requestRender: () => { this.ui.requestRender() },
      },
    })
    this.accountPanel = panel
    this.ui.openDock(panel, () => { this.closeAccountPanel() })
    void this.refreshAccount()
  }

  /** Close the account dock and cancel its pending query. */
  private closeAccountPanel(): void {
    this.accountQuery?.abort()
    this.accountQuery = undefined
    this.accountPanel = undefined
    this.ui.closeDock()
    this.ui.refreshActivity()
  }

  /**
   * Load the account state, profile, and wallets into the visible panel.
   * A profile or wallet failure degrades one section instead of hiding the rest.
   */
  private async refreshAccount(): Promise<void> {
    const account = this.ctx.get('deepseekAccount')
    const panel = this.accountPanel
    /* v8 ignore next -- the panel closes before this method can run without both services */
    if (account === undefined || panel === undefined) return
    const request = ++this.accountRequest
    this.accountQuery?.abort()
    const controller = new AbortController()
    this.accountQuery = controller
    panel.setView({ status: 'loading', canSignIn: true })
    try {
      const state = await withAccountTimeout(account.getState(), controller.signal, this.accountTimeoutMs)
      /* v8 ignore next -- a newer request or closed panel supersedes this one */
      if (request !== this.accountRequest || this.accountPanel !== panel) return
      if (state.status === 'signed-out') {
        panel.setView({ status: 'signed-out', canSignIn: true, links: state.links })
        return
      }
      const client = accountClientMetadata(this.ui.locale)
      const [profile, balance] = await Promise.all([
        settle(account.getProfile(client), controller.signal, this.accountTimeoutMs),
        settle(account.getBalance(client), controller.signal, this.accountTimeoutMs),
      ])
      /* v8 ignore next -- a newer request or closed panel supersedes this one */
      if (request !== this.accountRequest || this.accountPanel !== panel) return
      if (profile.ok && profile.value === null) {
        panel.setView({ status: 'signed-out', canSignIn: true, links: state.links })
        return
      }
      const profileValue = profile.ok && profile.value?.status === 'ready' ? profile.value.value : null
      const balanceValue = balance.ok && balance.value?.status === 'ready' ? balance.value : null
      panel.setView({
        status: 'signed-in',
        canSignIn: true,
        profile: profileValue,
        ...(profileValue === null ? { profileFailed: true } : {}),
        ...(balanceValue === null
          ? { balanceFailed: true }
          : { wallets: balanceValue.value, bonusWallets: balanceValue.bonusWallets }),
        ...(balanceValue === null ? {} : { balanceFailed: false }),
        links: state.links,
      })
    } catch (error: unknown) {
      /* v8 ignore next -- a newer request or closed panel supersedes this one */
      if (request !== this.accountRequest || this.accountPanel !== panel) return
      panel.setView({ status: 'error', canSignIn: true, error: this.accountError(error) })
    } finally {
      /* v8 ignore next -- a superseding request already installed a newer controller */
      if (this.accountQuery === controller) this.accountQuery = undefined
    }
  }

  /** Start browser sign-in or re-login from the account dock. */
  private async startAccountSignIn(): Promise<void> {
    const account = this.ctx.get('deepseekAccount')
    const panel = this.accountPanel
    /* v8 ignore next -- both services are present while the account dock is open */
    if (account === undefined || panel === undefined) return
    const previous = panel.currentView()
    this.accountQuery?.abort()
    const controller = new AbortController()
    this.accountQuery = controller
    panel.setView({ ...previous, canSignIn: true, login: { phase: 'starting' }, busy: undefined, error: undefined })
    this.ui.refreshActivity()
    try {
      await signInWithAccount(this.ctx, {
        locale: this.ui.locale,
        signal: controller.signal,
        onUpdate: (update) => {
          /* v8 ignore next -- closing the dock supersedes the attempt */
          if (this.accountPanel === panel) {
            panel.setView({ ...previous, canSignIn: true, login: update, busy: undefined, error: undefined })
            this.ui.refreshActivity()
          }
        },
      })
      /* v8 ignore next -- closing the dock supersedes the completed attempt */
      if (this.accountPanel !== panel) return
      this.ui.notice(copy.account.signedInNotice)
      await this.refreshAccount()
    } catch (error: unknown) {
      /* v8 ignore next -- closing the dock supersedes the failed attempt */
      if (this.accountPanel !== panel) return
      if (error instanceof AccountLoginError && error.code === 'cancelled') {
        await this.refreshAccount()
        return
      }
      panel.setView({ status: 'error', canSignIn: true, error: this.accountError(error) })
    } finally {
      if (this.accountQuery === controller) this.accountQuery = undefined
      this.ui.refreshActivity()
    }
  }

  /** Sign out from the account dock and fall back from an account-only model route. */
  private async signOutAccount(): Promise<void> {
    const account = this.ctx.get('deepseekAccount')
    const panel = this.accountPanel
    /* v8 ignore next -- both services are present while the account dock is open */
    if (account === undefined || panel === undefined) return
    const previous = panel.currentView()
    panel.setView({ ...previous, canSignIn: true, busy: copy.account.working, error: undefined })
    try {
      await account.signOut(accountClientMetadata(this.ui.locale))
      /* v8 ignore next -- closing the dock supersedes the completed sign-out */
      if (this.accountPanel !== panel) return
      this.ui.notice(copy.account.signedOutNotice)
      await this.refreshAccount()
    } catch (error: unknown) {
      /* v8 ignore next -- closing the dock supersedes the failed sign-out */
      if (this.accountPanel === panel) panel.setView({ status: 'error', canSignIn: true, error: this.accountError(error) })
    }
  }

  /**
   * Turn one account failure into user-facing text.
   * @param error - thrown account, network, or timeout failure.
   * @returns localized copy.
   */
  accountError(error: unknown): string {
    if (error instanceof AccountLoginError) {
      return copy.onboarding.accountFailures[error.code] ?? copy.account.failed(error.message)
    }
    if (error instanceof AccountQueryTimeoutError) return copy.account.timeout
    return copy.account.failed(error instanceof Error ? error.message : String(error))
  }

  /** Present the first-run setup overlay. */
  private openOnboarding(): void {
    if (this.disposed || this.onboarding !== undefined) return
    const credentials = this.ctx.get('credentials')
    const account = this.ctx.get('deepseekAccount')
    const panel = new OnboardingPanel({
      palette: this.ui.palette,
      rows: () => this.ui.terminalSize().rows,
      actions: {
        canSignIn: account !== undefined,
        signIn: async (update, signal) => {
          try {
            const result = await signInWithAccount(this.ctx, { locale: this.ui.locale, onUpdate: update, signal })
            const rows = await this.loadOnboardingModels('deepseek-account')
            if (result.profile?.name !== null && result.profile?.name !== undefined) {
              this.ui.notice(copy.onboarding.accountSuccess(result.profile.name))
            } else {
              this.ui.notice(copy.onboarding.accountSuccessUnknown)
            }
            return rows
          } catch (error: unknown) {
            if (error instanceof AccountLoginError) throw error
            throw new AccountLoginError('failed', error instanceof Error ? error.message : String(error))
          }
        },
        saveApiKey: async (key) => {
          if (credentials === undefined) throw new TuiError('TUI_COMPOSITION_MISSING', 'the credential store is not composed')
          await credentials.set(credentialRef('DEEPSEEK_API_KEY'), key)
          return await this.loadOnboardingModels('deepseek-official')
        },
        chooseModel: async (row) => {
          await this.applyModel(row)
          this.closeOnboarding()
        },
        skip: () => { this.closeOnboarding() },
        requestRender: () => {
          this.ui.refreshActivity()
          this.ui.requestRender()
        },
      },
    })
    this.onboarding = panel
    this.onboardingClose = this.ui.openOverlay(panel)
    this.ui.refreshActivity()
    this.ui.requestRender()
  }

  /**
   * Load the models of one provider, preferring DeepSeek Flash.
   * @param provider - provider route to list.
   * @returns ordered rows; throws when the provider exposes none.
   */
  private async loadOnboardingModels(provider: string): Promise<readonly TuiModelRow[]> {
    const catalog = await loadTuiModelCatalog(this.ctx)
    const rows = preferredRows(catalog.rows, provider)
    if (rows.length === 0) {
      const failure = catalog.failures.find(item => item.provider === provider)
      throw new TuiError('TUI_ONBOARDING_FAILED', failure?.message ?? copy.onboarding.apiKeyInvalid)
    }
    return rows
  }

  /**
   * Select one discovered model and persist it as the default for later sessions.
   * @param row - chosen catalog row.
   */
  private async applyModel(row: TuiModelRow): Promise<void> {
    await this.ui.selectModel(selectionForRow(row), { persistDefault: true })
    this.ui.notice(copy.onboarding.connected(row.providerName, row.name))
    this.ui.requestRender()
  }

  /** Hide the setup overlay and restore composer focus. */
  private closeOnboarding(): void {
    const close = this.onboardingClose
    this.onboardingClose = undefined
    this.onboarding = undefined
    close?.()
    this.ui.refreshActivity()
    this.ui.requestRender()
  }
}
