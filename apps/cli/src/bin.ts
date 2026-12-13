#!/usr/bin/env node
/**
 * Command-line entry for dsh.
 * @module @deepseek-ai/dsh/bin
 */

/* v8 ignore file -- built-bin acceptance exercises this self-executing dispatch. */

import { getDshRuntimeVersion, loadLayeredEnv, StartupError } from '@deepseek-ai/dsh-app-boot'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { parseDshArgs, type DshInvocation } from './args.ts'
import { absolutizePatchArgs, relaunchArgs } from './relaunch.ts'
import { reportStartupFailure } from './startup-diagnostics.ts'
import type { RunProfileOptions } from './profile-boot.ts'

/** Installation-owned dependencies supplied by a packaged CLI launcher. */
export type RunCliOptions = Pick<RunProfileOptions, 'packageManager'> & {
  /** Permit plugin commands for Desktop's existing profile; reserved for its installed carrier. */
  manageDesktopProfile?: boolean
}

/**
 * Build the in-place relaunch callback for this invocation. The launcher keeps
 * its own flags and app arguments separate, so the replacement reuses the
 * original launcher prefix and substitutes only the app's argument family.
 * @param invocation - the resolved profile invocation.
 * @returns the callback, or undefined on a platform without `process.execve`.
 */
function createRelaunch(
  invocation: Extract<DshInvocation, { mode: 'profile' }>,
): ((args: readonly string[]) => never) | undefined {
  if (typeof process.execve !== 'function') return undefined
  const entry = process.argv[1]
  if (entry === undefined) return undefined
  const launcherArgs = absolutizePatchArgs(process.argv.slice(2, process.argv.length - invocation.args.length))
  const standalone = /(?:^|[\\/])runtime-bootstrap\.mjs$/u.test(entry)
  return (args) => {
    process.execve?.(
      process.execPath,
      relaunchArgs({
        execPath: process.execPath,
        execArgv: process.execArgv,
        entry,
        launcherArgs,
        args,
        standalone,
      }),
      process.env,
    )
    throw /* plain-error: process.execve replaces the process image and returns only on an OS contract breach. */ new Error('dsh: process replacement returned unexpectedly')
  }
}

/**
 * Run the public dsh command-line interface.
 * @param options - Package runtime and Desktop profile access supplied by the installation.
 * @returns a promise that settles when the selected command mode finishes.
 */
export async function runCli(options: RunCliOptions = {}): Promise<void> {
  const version = getDshRuntimeVersion()
  const { manageDesktopProfile, ...profileOptions } = options
  const invocation = parseDshArgs(process.argv.slice(2), version, manageDesktopProfile)

  switch (invocation.mode) {
    case 'exit':
      process.exitCode = invocation.exitCode
      return
    case 'profile': {
      const { runProfile } = await import('./profile-boot.ts')
      try {
        const relaunch = createRelaunch(invocation)
        await runProfile({
          environment: loadLayeredEnv('dsh'),
          profile: invocation.profile,
          fromDefaultProfile: invocation.fromDefaultProfile,
          patchFiles: invocation.patches,
          args: invocation.args,
          ...(relaunch === undefined ? {} : { relaunch }),
          ...profileOptions,
        })
      } catch (error) {
        if (!(error instanceof StartupError)) throw error
        await reportStartupFailure(error, { home: resolveDshHome(), version, profile: invocation.profile })
        process.exit(1)
      }
      break
    }
    case 'plugin': {
      const { runPlugin } = await import('./plugin.ts')
      process.exitCode = await runPlugin(invocation.profile, invocation.args, options.packageManager)
      break
    }
    case 'dump-config': {
      const { runDumpConfig } = await import('./dump-config.ts')
      runDumpConfig(
        invocation.profile,
        invocation.defaultOnly,
        invocation.patches,
        invocation.fromDefaultProfile,
      )
      break
    }
    case 'dump-config-schema': {
      const { runDumpConfigSchema } = await import('./dump-config-schema.ts')
      await runDumpConfigSchema(invocation.profile, invocation.patches, invocation.fromDefaultProfile)
      break
    }
    default:
      invocation satisfies never
      throw new Error(`dsh: unhandled invocation mode ${JSON.stringify(invocation)}`)
  }
}

if (import.meta.main) {
  await runCli()
}
