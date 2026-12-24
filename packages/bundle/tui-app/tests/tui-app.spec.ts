/** The TUI app bundle's declared profile patch, preset declarations, and mounted plugin rows. */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { applyEntryPatches, parseEntryYaml, type PatchOptions } from '@deepseek-ai/cordis-plugin-include'
import { inject as sessionInject, name as sessionName } from '../src/index.ts'
import { inject as startupInject, name as startupName, TUI_STARTUP_SERVICE } from '../src/startup.ts'

/** A `!!js` expression after the bundle schema has parsed it. */
interface PatchExpression {
  readonly __jsExpr: string
}

/** One loader patch entry as the bundle declares it. */
interface PatchEntry {
  readonly id?: string
  readonly disabled?: boolean
  readonly config?: Record<string, unknown>
  readonly insert?: readonly PatchRow[]
}

/** One inserted plugin row. */
interface PatchRow {
  readonly id?: string
  readonly name?: string
  readonly inject?: readonly string[]
  readonly config?: Record<string, unknown>
}

const root = fileURLToPath(new URL('..', import.meta.url))
const baseRoot = fileURLToPath(new URL('../../base/', import.meta.url))
const realmRoot = fileURLToPath(new URL('../../agent-realm/', import.meta.url))
const PRESET_IDS = ['standard', 'chat', 'ptc', 'minimal', 'cordis'] as const

/** The published manifest, read from the bundle root. */
const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  dsh?: { bundle?: { patch?: readonly string[] } }
  files?: readonly string[]
}

/**
 * Parse one bundle patch file with `!!js` expressions intact.
 * @param file - absolute path to the patch file.
 * @returns the patch entries.
 */
function parsePatch(file: string): PatchEntry[] {
  return parseEntryYaml(readFileSync(file, 'utf8')) as PatchEntry[]
}

const realmManifest = JSON.parse(readFileSync(resolve(realmRoot, 'package.json'), 'utf8')) as {
  dependencies?: Record<string, string>
  dsh?: { bundle?: { patch?: readonly string[] } }
  files?: readonly string[]
}
/** Every patch file the bundle applies, in manifest order. */
const patchFiles = (manifest.dsh!.bundle!.patch ?? []).map(file => resolve(root, file))

/** The parsed bundle patches, with `!!js` expressions intact. */
const patches = patchFiles.flatMap(parsePatch)
const realmPatchFiles = (realmManifest.dsh!.bundle!.patch ?? []).map(file => resolve(realmRoot, file))
const realmPatches = realmPatchFiles.flatMap(parsePatch)

/** The rows the bundle inserts over the base composition. */
const rows = patches.flatMap(patch => patch.insert ?? [])
const realmRows = realmPatches.flatMap(patch => patch.insert ?? [])

/** Read one inserted row by id. */
function row(id: string): PatchRow {
  const found = rows.find(candidate => candidate.id === id)
  if (found === undefined) throw new Error(`the tui-app patch inserts no row "${id}"`)
  return found
}

describe('dsh-tui-app bundle', () => {
  it('declares the terminal patch while the shared realm owns the preset declarations', () => {
    expect(manifest.dsh?.bundle?.patch).toEqual(['./cordis.patch.yml'])
    expect(manifest.files?.some(file => file.startsWith('presets/'))).toBe(false)
    expect(realmManifest.dsh?.bundle?.patch).toEqual([
      './cordis.patch.yml',
      './presets/standard.patch.yml',
      './presets/chat.patch.yml',
      './presets/ptc.patch.yml',
      './presets/minimal.patch.yml',
      './presets/cordis.patch.yml',
    ])
    expect(realmManifest.files).toContain('presets/standard.patch.yml')
    for (const dependency of [
      '@deepseek-ai/dsh-agent-preset',
      '@deepseek-ai/dsh-agent-preset-registry',
      '@deepseek-ai/dsh-cordis-host-runner',
      '@deepseek-ai/dsh-tui-agent-team',
      '@deepseek-ai/dsh-tui',
      '@deepseek-ai/dsh-file-reference-local',
    ]) {
      expect(manifest.dependencies).toHaveProperty(dependency)
    }
    for (const peer of [
      '@deepseek-ai/dsh-agent',
      '@deepseek-ai/dsh-agent-default-model',
      '@deepseek-ai/dsh-fs',
      '@deepseek-ai/dsh-session',
      '@deepseek-ai/dsh-session-persistence',
      '@deepseek-ai/dsh-session-query',
    ]) {
      expect(manifest.peerDependencies).toHaveProperty(peer)
    }
    expect(manifest.devDependencies).toHaveProperty('@deepseek-ai/dsh-agent-preset-registry')
  })

  it('runs the terminal-specific composition choices over base', () => {
    expect(patches.find(patch => patch.id === 'hmr')).toBeUndefined()
    expect(patches.find(patch => patch.id === 'system-prompt')?.config?.['personaPrefix'])
      .toBe('You are a coding agent powered by the {{model}} model.')
  })

  it('moves the agent plane behind presets and keeps the process-global host rows', () => {
    for (const id of [
      'tool-plugin-manager', 'tool-bash', 'tool-fs', 'tool-todo', 'tool-web',
      'compaction-basic', 'plan-mode', 'tool-subagent', 'tool-subagent-fork',
    ]) expect(realmPatches.find(patch => patch.id === id), id).toMatchObject({ disabled: true })

    expect(realmRows.find(row => row.id === 'subagent-model-selection-settings')?.name).toBe('@deepseek-ai/dsh-tool-subagent/model-selection-settings')
    expect(realmRows.find(row => row.id === 'cordis-host-runner')?.name).toBe('@deepseek-ai/dsh-cordis-host-runner')
    expect(realmRows.some(candidate => candidate.id === 'schedule')).toBe(true)
    expect(rows.some(candidate => candidate.id === 'cordis-inspect-providers' || candidate.name === '@deepseek-ai/dsh-tool-cordis/host')).toBe(false)
    expect(rows.some(candidate => candidate.id === 'agent-preset-registry')).toBe(false)
    expect(realmPatches.find(patch => patch.id === 'agent-preset-registry')).toEqual({
      id: 'agent-preset-registry',
      disabled: false,
      config: { default: 'standard' },
    })
    expect(rows.some(candidate => candidate.name === '@deepseek-ai/dsh-tool-ask-user')).toBe(false)
  })

  it('inserts the startup provider, session owner, terminal, Team surface, and file index', () => {
    expect(row('tui-startup').name).toBe('@deepseek-ai/dsh-tui-app/startup')
    expect(row('tui-session')).toMatchObject({ name: '@deepseek-ai/dsh-tui-app', inject: [TUI_STARTUP_SERVICE] })
    expect(row('terminal-ui')).toMatchObject({ name: '@deepseek-ai/dsh-tui', inject: [TUI_STARTUP_SERVICE] })
    expect(row('tui-agent-team').name).toBe('@deepseek-ai/dsh-tui-agent-team')
    expect(row('file-reference-local').name).toBe('@deepseek-ai/dsh-file-reference-local')
  })

  it('leaves the Team service and task tools to the base layer and names no retired Team package', () => {
    for (const name of ['@deepseek-ai/dsh-agent-team', '@deepseek-ai/dsh-tool-agent-team']) {
      expect(rows.some(candidate => candidate.name === name), name).toBe(false)
    }
    for (const file of [...patchFiles, resolve(root, 'package.json')]) {
      const source = readFileSync(file, 'utf8')
      for (const retired of [
        '@deepseek-ai/dsh-experimental-agent-team-profile',
        '@deepseek-ai/dsh-experimental-tui-agent-team',
      ]) {
        expect(source, `${file} names ${retired}`).not.toContain(retired)
      }
    }
  })

  it('wires the published identity, resume target, and preset into the session row', () => {
    const sessionConfig = row('tui-session').config ?? {}
    const terminalConfig = row('terminal-ui').config ?? {}
    const sessionId = sessionConfig['sessionId'] as PatchExpression
    const resumeSessionId = sessionConfig['resumeSessionId'] as PatchExpression
    const preset = sessionConfig['preset'] as PatchExpression
    const terminalSessionId = terminalConfig['sessionId'] as PatchExpression
    expect(sessionId.__jsExpr).toBe('ctx.tuiStartup.sessionId')
    expect(resumeSessionId.__jsExpr).toBe('ctx.tuiStartup.resumeSessionId')
    expect(preset.__jsExpr).toBe('ctx.tuiStartup.preset')
    expect(terminalSessionId.__jsExpr).toBe('ctx.tuiStartup.sessionId')
    expect(Object.keys(sessionConfig).sort()).toEqual(['preset', 'resumeSessionId', 'sessionId'])
    expect(Object.keys(terminalConfig)).toEqual(['sessionId'])
  })

  it('keeps the row inject lists aligned with the plugin exports they mount', () => {
    expect(startupName).toBe('tui-startup')
    expect(sessionName).toBe('tui-session')
    expect(startupInject).toEqual(['cmdlineArgs'])
    expect(sessionInject).toEqual(['agentDefaultModel', 'agentPresets', 'agents'])
    expect(TUI_STARTUP_SERVICE).toBe('tuiStartup')
  })

  it('declares one preset row per shipped declaration in the shared realm', () => {
    for (const id of PRESET_IDS) {
      const presetRows = realmRows.filter(candidate => candidate.name === '@deepseek-ai/dsh-agent-preset')
      expect(presetRows.map(candidate => candidate.config?.['id']).sort()).toEqual([...PRESET_IDS].sort())
      expect(presetRows.map(candidate => candidate.id)).toContain(`preset-${id}`)
      const declared = presetRows.find(candidate => candidate.config?.['id'] === id)
      expect(declared?.config?.['order'], id).toBe(PRESET_IDS.indexOf(id) + 1)
      expect(Array.isArray(declared?.config?.['plugins']), id).toBe(true)
    }
  })

  it.each(PRESET_IDS)('keeps each %s preset declaration only in the shared realm', (id) => {
    expect(readFileSync(resolve(realmRoot, `presets/${id}.patch.yml`), 'utf8')).toContain(`id: preset-${id}`)
    expect(() => readFileSync(resolve(root, `presets/${id}.patch.yml`), 'utf8')).toThrow()
  })

  it('declares every plugin package mounted by its patch and the shared realm patch', () => {
    const collect = (source: unknown): string[] => {
      const packages = new Set<string>()
      const walk = (value: unknown): void => {
        if (Array.isArray(value)) {
          for (const item of value) walk(item)
          return
        }
        if (value === null || typeof value !== 'object') return
        const entry = value as { name?: unknown; insert?: unknown; config?: unknown }
        if (typeof entry.name === 'string' && entry.name.startsWith('@')) {
          const parts = entry.name.split('/')
          if (parts.length >= 2) packages.add(`${parts[0]}/${parts[1]}`)
        }
        walk(entry.insert)
        if (Array.isArray(entry.config)) walk(entry.config)
        else if (entry.config !== null && typeof entry.config === 'object') {
          walk((entry.config as { plugins?: unknown }).plugins)
        }
      }
      walk(source)
      return [...packages]
    }
    const tuiPackages = collect(patches).filter(name => name !== '@deepseek-ai/dsh-tui-app')
    for (const packageName of tuiPackages) {
      expect(manifest.dependencies, packageName).toHaveProperty(packageName)
    }
    for (const packageName of collect(realmPatches)) {
      expect(realmManifest.dependencies, packageName).toHaveProperty(packageName)
    }
  })

  it('composes over dsh-base without patch warnings or duplicate top-level row ids', () => {
    const warnings: string[] = []
    const basePatches = parseEntryYaml(readFileSync(resolve(baseRoot, 'cordis.patch.yml'), 'utf8')) as PatchOptions[]
    const tuiPatches = patchFiles.flatMap(file => parseEntryYaml(readFileSync(file, 'utf8')) as PatchOptions[])
    const composed = applyEntryPatches([], [...basePatches, ...tuiPatches], (format, ...args) => {
      warnings.push(`${format} ${args.map(String).join(' ')}`)
    })
    expect(warnings).toEqual([])
    const ids = composed.data.flatMap(entry => typeof entry.id === 'string' ? [entry.id] : [])
    expect(new Set(ids).size).toBe(ids.length)
  })
})
