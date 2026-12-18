/**
 * Typed operational, configuration, and interaction failures of the terminal front door.
 *
 * @module @deepseek-ai/dsh-tui/error
 */

import { HarnessError } from '@deepseek-ai/dsh-error'

/** Stable failure categories raised by the terminal front door. */
export type TuiErrorCode =
  | 'TUI_INVALID_CONFIG'
  | 'TUI_NOT_INTERACTIVE'
  | 'TUI_COMPOSITION_MISSING'
  | 'TUI_COMMAND_EXISTS'
  | 'TUI_ONBOARDING_FAILED'
  | 'TUI_QUESTION_CANCELLED'
  | 'TUI_ACCOUNT_QUERY_TIMEOUT'
  | 'TUI_MISSING_ROUTE'
  | 'TUI_EXTERNAL_EDITOR_FAILED'
  | 'TUI_INVALID_PROGRAM_STATUS_ID'
  | 'TUI_PROGRAM_STATUS_ID_EXISTS'

/** Operational or composition failure raised by `@deepseek-ai/dsh-tui`. */
export class TuiError extends HarnessError {
  declare readonly code: TuiErrorCode

  /**
   * @param code - stable failure category.
   * @param message - human-readable diagnostic.
   * @param options - optional chained cause.
   */
  constructor(code: TuiErrorCode, message: string, options?: ErrorOptions) {
    super(message, code, options)
  }
}
