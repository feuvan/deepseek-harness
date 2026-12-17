/**
 * App-shell contract for starting a fresh top-level Session in place (`/new`).
 *
 * The terminal delegates Agent creation and disposal to the app shell's
 * {@link SessionNew} service so the presentation layer never constructs or
 * disposes root Agent handles directly.
 *
 * @module @deepseek-ai/dsh-tui/new-session
 */

import type { Agent, ModelSelection } from '@deepseek-ai/dsh-agent'
import type { SessionId } from '@deepseek-ai/dsh-session'

/** Stable service key the app shell provides and the terminal consumes for `/new`. */
export const SESSION_NEW_SERVICE = 'terminalSessionNew'

/** Parameters describing one fresh top-level Session transition. */
export interface SessionNewRequest {
  /** Exact persisted identity of the presented Session being replaced. */
  readonly sourceSessionId: SessionId
  /** Active model route and reasoning effort to carry over to the new Agent. */
  readonly selection?: Readonly<ModelSelection>
}

/**
 * App-owned service that creates a fresh top-level Session in the current
 * working directory and replaces the owned root Agent handle without restarting
 * the process.
 */
export interface SessionNew {
  /**
   * Flush `sourceSessionId`, mint a new top-level Session under the active
   * workspace and Agent preset, dispose the previous root Agent handle once the
   * replacement succeeds, and return the newly bound root Agent.
   * @param request - source Session and model selection to carry over.
   * @returns the newly bound root Agent.
   */
  create(request: SessionNewRequest): Promise<Agent>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** App-shell new-session service used by `/new`; absent when the host cannot replace the Agent. */
    terminalSessionNew?: SessionNew
  }
}
