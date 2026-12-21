/** Explicit resource acquisition through the Python carrier's private dispatcher. */
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile, copyFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { expect, it } from 'vitest'

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-resource-download-'))
  const bootstrap = join(root, 'node', 'runtime-bootstrap.mjs')
  const platform = process.platform === 'darwin' ? 'macos' : process.platform === 'win32' ? 'win' : process.platform
  const resources = join(root, `${platform}-${process.arch}`)
  const cache = join(root, 'cache')
  const home = join(root, 'home')
  async function file(path: string, content: string) {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, content)
  }
  await file(join(resources, 'downloads.json'), JSON.stringify({ identity: 'a'.repeat(64), office: [], pnpm: {} }))
  await mkdir(dirname(bootstrap), { recursive: true })
  await copyFile(new URL('../python/sdk-runtime/runtime-bootstrap.mjs', import.meta.url), bootstrap)
  await file(join(root, 'node/node_modules/@deepseek-ai/dsh-home-paths/package.json'), '{"type":"module","exports":"./index.mjs"}')
  await file(join(root, 'node/node_modules/@deepseek-ai/dsh-home-paths/index.mjs'), `
    import { homedir } from 'node:os';
    import { join, resolve } from 'node:path';
    export function resolveDshHome(configured, env = process.env) {
      const raw = configured ?? env.DSH_HOME;
      if (raw === undefined || raw.trim() === '') return join(homedir(), '.dsh');
      const value = raw.trim();
      const expanded = value === '~' ? homedir()
        : value.startsWith('~/') || value.startsWith('~' + String.fromCharCode(92)) ? join(homedir(), value.slice(2))
          : value;
      return resolve(expanded);
    }
  `)
  await file(join(root, 'node/node_modules/@deepseek-ai/dsh-http-proxy/package.json'), '{"type":"module","exports":"./index.mjs"}')
  await file(join(root, 'node/node_modules/@deepseek-ai/dsh-http-proxy/index.mjs'), 'export async function installProxyFromEnvironment(env) { if (typeof env.get !== "function") throw new Error("missing environment lookup"); return async () => {} }')
  await file(join(root, 'node/node_modules/@deepseek-ai/dsh-sandbox-windows-acl/package.json'), '{"type":"module","exports":{"./runner":"./runner.mjs"}}')
  await file(join(root, 'node/node_modules/@deepseek-ai/dsh-sandbox-windows-acl/runner.mjs'), '')
  await file(join(root, 'node/node_modules/@deepseek-ai/dsh/package.json'), '{"type":"module"}')
  await file(join(root, 'node/node_modules/@deepseek-ai/dsh/lib/bin.js'), `
    export async function runCli(options = {}) {
      const result = process.argv[2] ? { argv: process.argv.slice(2) }
        : { primary: process.env.DSH_PRIMARY_RUNTIME };
      const office = Object.keys(process.env).filter(name => /^DSH_BUNDLED_OFFICE_(?:CLI|NODE)$/.test(name));
      if (office.length > 0) result.office = office;
      if (options.packageManager) Object.assign(result, { packageManager: options.packageManager, hostPath: process.env.PATH });
      console.log(JSON.stringify(result));
    }
  `)
  await file(join(root, 'node/node_modules/@deepseek-ai/dsh-tool-workspace-dependencies/package.json'), '{"type":"module","exports":"./index.mjs"}')
  await file(join(root, 'node/node_modules/@deepseek-ai/dsh-tool-workspace-dependencies/index.mjs'), `
    import { readFile } from 'node:fs/promises';
    import { join } from 'node:path';
    export async function resolvePrimaryRuntime(root) {
      const manifest = JSON.parse(await readFile(join(root, 'runtime.json'), 'utf8'));
      return {
        node: manifest.node ? join(root, 'dependencies/node/bin', process.platform === 'win32' ? 'node.exe' : 'node') : undefined,
        pnpm: manifest.pnpm ? join(root, 'dependencies/pnpm/bin/pnpm.mjs') : undefined,
      };
    }
  `)
  await file(join(root, 'node/primary-runtime.mjs'), `
    import { mkdir, writeFile } from 'node:fs/promises';
    import { join } from 'node:path';
    export async function downloadNodeRuntime(target, destination) {
      if (process.env.DSH_RUNTIME_DOWNLOAD !== undefined) throw new Error("private selector leaked");
      await mkdir(join(destination, 'bin'), { recursive: true });
      await writeFile(join(destination, 'bin', process.platform === 'win32' ? 'node.exe' : 'node'), 'node');
    }
    export async function preparePrimaryRuntime({ output }) {
      if (process.env.DSH_RUNTIME_DOWNLOAD !== undefined) throw new Error("private selector leaked");
      await mkdir(join(output, 'primary-runtime'), { recursive: true });
      await writeFile(join(output, 'primary-runtime/runtime.json'), '{}');
    }
  `)
  await file(join(root, 'node/office-sidecar.mjs'), `
    import { mkdir, writeFile } from 'node:fs/promises';
    import { join } from 'node:path';
    export async function downloadOfficeSidecar(packages, destination) {
      const directory = join(destination, 'node_modules/@deepseek-ai/libreoffice-kit/lib');
      await mkdir(directory, { recursive: true });
      await writeFile(join(directory, 'cli.js'), 'cli');
      if (process.env.DSH_FIXTURE_FAIL) throw new Error('fixture download failed');
      if (process.env.DSH_FIXTURE_BARRIER) {
        process.stderr.write('ready\\n');
        await new Promise(resolve => process.stdin.once('data', resolve));
        process.stdin.pause();
      }
    }
  `)
  function run(resource?: string, extra: NodeJS.ProcessEnv = {}, args: string[] = []) {
    const child = spawn(process.execPath, [bootstrap, ...args], {
      env: { ...process.env, DSH_RESOURCE_CACHE: cache, DSH_RUNTIME_DOWNLOAD: resource,
        DSH_HOME: home, DSH_PRIMARY_RUNTIME: undefined, DSH_OFFICE_SIDECAR: undefined, ...extra },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let stdout = '', stderr = ''
    child.stdout.on('data', (data) => { stdout += String(data) })
    let reportReady: (() => void) | undefined
    let failReady: ((error: Error) => void) | undefined
    const ready = extra.DSH_FIXTURE_BARRIER === undefined ? Promise.resolve()
      : new Promise<void>((resolve, reject) => { reportReady = resolve; failReady = reject })
    child.stderr.on('data', (data) => { stderr += String(data); if (stderr.includes('ready\n')) reportReady?.() })
    const done = new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
      child.once('error', reject)
      child.once('close', (code) => { failReady?.(new Error(`download exited before readiness: ${stderr}`)); resolve({ code, stdout, stderr }) })
    })
    return { child, ready, done }
  }
  return { root, cache, home, run, file }
}

it('supplies downloaded Node and pnpm to profile and CLI package operations without changing the host PATH', async () => {
  const { root, cache, run, file } = await fixture()
  try {
    await run('primary').done
    const primary = join(cache, 'a'.repeat(64), 'primary', 'primary-runtime')
    await file(join(primary, 'runtime.json'), JSON.stringify({ node: '24.9.0', pnpm: '11.0.0' }))
    const node = join(primary, 'dependencies/node/bin', process.platform === 'win32' ? 'node.exe' : 'node')
    for (const args of [[], ['plugin', '--profile', 'sdk', 'add', 'local-bundle']]) {
      const result = await run(undefined, { PATH: '' }, args).done
      expect(result.code, result.stderr).toBe(0)
      expect(JSON.parse(result.stdout)).toMatchObject({
        packageManager: { command: node, args: [join(primary, 'dependencies/pnpm/bin/pnpm.mjs')],
          env: { PATH: `${dirname(node)}${delimiter}` } }, hostPath: '',
      })
    }
  } finally { await rm(root, { recursive: true, force: true }) }
})

it('reuses the shared Harness-home primary runtime when no explicit or cached runtime is selected', async () => {
  const { root, home, run, file } = await fixture()
  try {
    const shared = join(home, 'dsh-runtimes', 'dsh-primary-runtime')
    await file(join(shared, 'runtime.json'), JSON.stringify({ node: '24.21.0', pnpm: '11.28.5' }))
    const node = join(shared, 'dependencies/node/bin', process.platform === 'win32' ? 'node.exe' : 'node')
    const pnpm = join(shared, 'dependencies/pnpm/bin/pnpm.mjs')
    for (const args of [[], ['plugin', '--profile', 'tui', 'add', 'dsh-purge']]) {
      const result = await run(undefined, { PATH: '' }, args).done
      expect(result.code, result.stderr).toBe(0)
      expect(JSON.parse(result.stdout)).toMatchObject({
        packageManager: { command: node, args: [pnpm], env: { PATH: `${dirname(node)}${delimiter}` } },
        hostPath: '',
      })
    }

    const tildeHome = join(root, 'tilde-home')
    const tildeShared = join(tildeHome, '.dsh', 'dsh-runtimes', 'dsh-primary-runtime')
    await file(join(tildeShared, 'runtime.json'), JSON.stringify({ node: '24.21.0', pnpm: '11.28.5' }))
    const viaTilde = await run(undefined, {
      DSH_HOME: '~/.dsh', HOME: tildeHome, USERPROFILE: tildeHome, PATH: '',
    }).done
    expect(viaTilde.code, viaTilde.stderr).toBe(0)
    expect(JSON.parse(viaTilde.stdout)).toMatchObject({ packageManager: {
      command: join(tildeShared, 'dependencies/node/bin', process.platform === 'win32' ? 'node.exe' : 'node'),
    } })
    const viaDefault = await run(undefined, {
      DSH_HOME: undefined, HOME: tildeHome, USERPROFILE: tildeHome, PATH: '',
    }).done
    expect(viaDefault.code, viaDefault.stderr).toBe(0)
    expect(JSON.parse(viaDefault.stdout)).toMatchObject({ packageManager: {
      command: join(tildeShared, 'dependencies/node/bin', process.platform === 'win32' ? 'node.exe' : 'node'),
    } })
  } finally { await rm(root, { recursive: true, force: true }) }
})

it('prefers explicit and cached primary runtimes over the shared runtime and honors the empty opt-out', async () => {
  const { root, cache, home, run, file } = await fixture()
  try {
    const shared = join(home, 'dsh-runtimes', 'dsh-primary-runtime')
    await file(join(shared, 'runtime.json'), JSON.stringify({ node: '24.21.0', pnpm: '11.28.5' }))
    const disabled = await run(undefined, { DSH_PRIMARY_RUNTIME: '', PATH: '' }).done
    expect(disabled.code, disabled.stderr).toBe(0)
    expect(JSON.parse(disabled.stdout)).not.toHaveProperty('packageManager')

    const explicit = join(root, 'replacement')
    await file(join(explicit, 'runtime.json'), JSON.stringify({ node: '24.9.0', pnpm: '11.0.0' }))
    const explicitResult = await run(undefined, { DSH_PRIMARY_RUNTIME: explicit, PATH: '' }).done
    expect(explicitResult.code, explicitResult.stderr).toBe(0)
    expect(JSON.parse(explicitResult.stdout)).toMatchObject({ packageManager: {
      command: join(explicit, 'dependencies/node/bin', process.platform === 'win32' ? 'node.exe' : 'node'),
    } })

    await run('primary').done
    const cached = join(cache, 'a'.repeat(64), 'primary', 'primary-runtime')
    await file(join(cached, 'runtime.json'), JSON.stringify({ node: '24.9.0', pnpm: '11.0.0' }))
    const cachedResult = await run(undefined, { PATH: '' }).done
    expect(cachedResult.code, cachedResult.stderr).toBe(0)
    expect(JSON.parse(cachedResult.stdout)).toMatchObject({ packageManager: {
      command: join(cached, 'dependencies/node/bin', process.platform === 'win32' ? 'node.exe' : 'node'),
    } })
  } finally { await rm(root, { recursive: true, force: true }) }
})

it('falls back from an incomplete or invalid shared runtime without failing startup', async () => {
  const { root, home, run, file } = await fixture()
  try {
    const shared = join(home, 'dsh-runtimes', 'dsh-primary-runtime')
    await file(join(shared, 'runtime.json'), '{not json')
    const invalid = await run(undefined, { PATH: '' }).done
    expect(invalid.code, invalid.stderr).toBe(0)
    expect(JSON.parse(invalid.stdout)).not.toHaveProperty('packageManager')

    await file(join(shared, 'runtime.json'), JSON.stringify({ node: '24.21.0' }))
    const withoutPnpm = await run(undefined, { PATH: '' }).done
    expect(withoutPnpm.code, withoutPnpm.stderr).toBe(0)
    expect(JSON.parse(withoutPnpm.stdout)).not.toHaveProperty('packageManager')
  } finally { await rm(root, { recursive: true, force: true }) }
})

it('uses an explicit primary runtime instead of the cache and honors its empty disable value', async () => {
  const { root, run, file } = await fixture()
  try {
    await run('primary').done
    const primary = join(root, 'replacement')
    await file(join(primary, 'runtime.json'), JSON.stringify({ node: '24.9.0', pnpm: '11.0.0' }))
    const replaced = await run(undefined, { DSH_PRIMARY_RUNTIME: primary }).done
    expect(replaced.code, replaced.stderr).toBe(0)
    expect(JSON.parse(replaced.stdout)).toMatchObject({ packageManager: {
      command: join(primary, 'dependencies/node/bin', process.platform === 'win32' ? 'node.exe' : 'node'),
    } })
    const disabled = await run(undefined, { DSH_PRIMARY_RUNTIME: '' }).done
    expect(disabled.code, disabled.stderr).toBe(0)
    expect(JSON.parse(disabled.stdout)).not.toHaveProperty('packageManager')
    const missing = await run(undefined, { DSH_PRIMARY_RUNTIME: join(root, 'missing') }).done
    expect(missing.code).toBe(1)
    expect(missing.stderr).toContain('ENOENT')
  } finally { await rm(root, { recursive: true, force: true }) }
})

it('starts without downloading, independently downloads either resource, and reuses completed caches', async () => {
  const { root, cache, run } = await fixture()
  try {
    expect(await run().done).toMatchObject({ code: 0, stdout: '{}\n' })
    await expect(readdir(cache)).rejects.toMatchObject({ code: 'ENOENT' })
    const primary = await run('primary').done
    expect(primary.code, primary.stderr).toBe(0)
    expect(JSON.parse(primary.stdout)).toBe(join(cache, 'a'.repeat(64), 'primary', 'primary-runtime'))
    await expect(readdir(join(cache, 'a'.repeat(64), 'office'))).rejects.toMatchObject({ code: 'ENOENT' })
    const office = await run('office').done
    expect(office.code, office.stderr).toBe(0)
    const location = JSON.parse(office.stdout) as string
    expect(await readFile(join(location, 'node_modules/@deepseek-ai/libreoffice-kit/lib/cli.js'), 'utf8')).toBe('cli')
    expect(await run('office', { DSH_FIXTURE_FAIL: '1' }).done).toMatchObject({ code: 0, stdout: office.stdout })
    // A cached sidecar only redirects Kit resolution; the CLI process receives no Office executable paths.
    const started = await run().done
    expect(started.code, started.stderr).toBe(0)
    expect(JSON.parse(started.stdout)).toEqual({ primary: join(cache, 'a'.repeat(64), 'primary', 'primary-runtime') })
  } finally { await rm(root, { recursive: true, force: true }) }
})

it('cleans failed staging and allows an explicit retry', async () => {
  const { root, cache, run } = await fixture()
  try {
    const failed = await run('office', { DSH_FIXTURE_FAIL: '1' }).done
    expect(failed.code).toBe(1)
    expect(failed.stderr).toContain('fixture download failed')
    expect(await readdir(join(cache, 'a'.repeat(64)))).toEqual([])
    expect((await run('office').done).code).toBe(0)
  } finally { await rm(root, { recursive: true, force: true }) }
})

it('publishes one complete cache when two processes download concurrently', async () => {
  const { root, cache, run } = await fixture()
  const jobs = [run('office', { DSH_FIXTURE_BARRIER: '1' }), run('office', { DSH_FIXTURE_BARRIER: '1' })]
  try {
    await Promise.all(jobs.map(job => job.ready))
    for (const job of jobs) job.child.stdin.end('continue')
    const results = await Promise.all(jobs.map(job => job.done))
    for (const result of results) expect(result.code, result.stderr).toBe(0)
    expect(results[0]!.stdout).toBe(results[1]!.stdout)
    expect(await readdir(join(cache, 'a'.repeat(64)))).toEqual(['office'])
  } finally {
    for (const job of jobs) if (job.child.exitCode === null && job.child.signalCode === null) job.child.kill()
    await Promise.allSettled(jobs.map(job => job.done))
    await rm(root, { recursive: true, force: true })
  }
})


it('leaves ordinary CLI arguments to the CLI and rejects an invalid private download selector', async () => {
  const { root, cache, run } = await fixture()
  try {
    expect(await run(undefined, {}, ['--download-office']).done).toMatchObject({
      code: 0, stdout: JSON.stringify({ argv: ['--download-office'] }) + '\n',
    })
    const rejected = await run('invalid').done
    expect(rejected.code).toBe(1)
    expect(rejected.stderr).toContain('DSH_RUNTIME_DOWNLOAD must select office or primary')
    await expect(readdir(cache)).rejects.toMatchObject({ code: 'ENOENT' })
  } finally { await rm(root, { recursive: true, force: true }) }
})
