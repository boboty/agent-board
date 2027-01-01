import { spawn } from 'node:child_process'
import { access, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { constants as fsConstants, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const repositoryRoot = path.resolve(packageRoot, '..')
export const fixtureRoot = path.join(packageRoot, 'test', 'fixtures', 'test-support')
export const dshCommand = process.env.DSH_BIN ?? 'dsh'
export const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm'

let sharedGoCache

function goCacheDirectory() {
  if (process.env.GOCACHE !== undefined && process.env.GOCACHE !== '') return process.env.GOCACHE
  if (sharedGoCache === undefined) {
    sharedGoCache = path.join(tmpdir(), `dsh-aboard-go-cache-${process.pid}`)
    process.once('exit', () => {
      try {
        rmSync(sharedGoCache, { recursive: true, force: true })
      } catch {
        // Best-effort cleanup; the cache is under the system temp directory.
      }
    })
  }
  return sharedGoCache
}

/**
 * Spawn one process without a shell, collect bounded output, and return its
 * result without throwing on a non-zero exit.
 */
export function exec(command, args, options = {}) {
  const timeoutMs = options.timeoutMs ?? 180_000
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGKILL')
    }, timeoutMs)
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      resolve({ code, signal, ok: code === 0 && !timedOut, stdout, stderr, timedOut, command, args })
    })
  })
}

export function assertOk(result, label = '') {
  if (!result.ok) {
    throw new Error(
      `${label || result.command} failed (code ${result.code}${result.timedOut ? ', timed out' : ''})\n`
      + `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
    )
  }
  return result
}

async function isFile(file) {
  try {
    await access(file, fsConstants.F_OK)
    return true
  } catch {
    return false
  }
}

/**
 * Build the current repository's aboard binary with a release version label.
 * The binary is the only ledger implementation used by integration tests.
 */
export async function buildAboard(run) {
  if (process.env.ABOARD_BIN !== undefined && process.env.ABOARD_BIN !== '') {
    const configured = path.resolve(process.env.ABOARD_BIN)
    if (!(await isFile(configured))) throw new Error(`ABOARD_BIN does not exist: ${configured}`)
    return configured
  }
  if (await isFile(path.join(repositoryRoot, 'go.mod')) && await isFile(path.join(repositoryRoot, 'cmd', 'aboard', 'main.go'))) {
    const output = path.join(run.binDir, 'aboard')
    const result = await exec('go', [
      'build',
      '-trimpath',
      '-ldflags', '-X main.version=v0.2.5',
      '-o', output,
      './cmd/aboard',
    ], {
      cwd: repositoryRoot,
      env: { ...process.env, GOCACHE: goCacheDirectory() },
      timeoutMs: 120_000,
    })
    assertOk(result, 'go build aboard')
    return output
  }
  for (const candidate of [
    process.env.ABOARD_BIN,
    path.join(process.env.HOME ?? '', '.local', 'bin', 'aboard'),
    path.join(process.env.HOME ?? '', 'go', 'bin', 'aboard'),
  ]) {
    if (candidate && await isFile(candidate)) return candidate
  }
  throw new Error('integration tests need ABOARD_BIN or a repository checkout to build aboard')
}

export async function prepareRun() {
  const root = await mkdtemp(path.join(tmpdir(), 'dsh-aboard-it-'))
  const run = {
    root,
    dshHome: path.join(root, 'dsh-home'),
    home: path.join(root, 'home'),
    repos: path.join(root, 'repos'),
    binDir: path.join(root, 'bin'),
    packs: path.join(root, 'packs'),
    logs: path.join(root, 'logs'),
    profile: 'test',
    profileDir: path.join(root, 'dsh-home', 'profiles', 'test'),
  }
  await Promise.all([run.dshHome, run.home, run.repos, run.binDir, run.packs, run.logs]
    .map((directory) => mkdir(directory, { recursive: true })))
  run.aboardBin = await buildAboard(run)
  return run
}

export function baseEnv(run, extra = {}) {
  const env = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (key.startsWith('DSH_') || key === 'AGENT_BOARD_ACTOR' || key === 'ABOARD_BIN') continue
    env[key] = value
  }
  env.HOME = run.home
  env.DSH_HOME = run.dshHome
  env.PATH = `${run.binDir}${path.delimiter}${process.env.PATH ?? ''}`
  env.NO_COLOR = '1'
  return { ...env, ...extra }
}

export async function initProfile(run) {
  const result = await exec(dshCommand, [
    '--profile', run.profile,
    '--from-default-profile', 'headless',
    '--dump-config',
  ], { cwd: run.root, env: baseEnv(run), timeoutMs: 120_000 })
  assertOk(result, 'initialize isolated headless profile')
  return result
}

export async function installBundle(run, spec) {
  return exec(dshCommand, ['plugin', '--profile', run.profile, 'add', spec], {
    cwd: run.root,
    env: baseEnv(run),
    timeoutMs: 180_000,
  })
}

export async function removeBundle(run, name) {
  return exec(dshCommand, ['plugin', '--profile', run.profile, 'remove', name], {
    cwd: run.root,
    env: baseEnv(run),
    timeoutMs: 180_000,
  })
}

export async function writeProfilePatch(run, yaml) {
  await writeFile(path.join(run.profileDir, 'cordis.patch.yml'), `${yaml.trim()}\n`)
}

export async function packPlugin(run, packageDirectory = packageRoot) {
  const result = await exec(npmCommand, [
    'pack',
    '--ignore-scripts',
    '--json',
    '--pack-destination', run.packs,
  ], {
    cwd: packageDirectory,
    env: { ...process.env, npm_config_cache: path.join(run.root, 'npm-cache') },
    timeoutMs: 120_000,
  })
  assertOk(result, 'npm pack dsh-plugin')
  let parsed
  try {
    parsed = JSON.parse(result.stdout)
  } catch (error) {
    throw new Error(`npm pack did not return JSON: ${error.message}\n${result.stdout}\n${result.stderr}`)
  }
  const filename = parsed[0]?.filename
  if (typeof filename !== 'string') throw new Error(`npm pack returned no filename: ${result.stdout}`)
  const tarball = path.join(run.packs, filename)
  if (!(await isFile(tarball))) throw new Error(`packed tarball is missing: ${tarball}`)
  return tarball
}

export async function initRepo(run, name, options = {}) {
  const repo = path.join(run.repos, name)
  await mkdir(repo, { recursive: true })
  assertOk(await exec('git', ['init', '-q'], { cwd: repo, env: baseEnv(run) }), `git init ${name}`)
  assertOk(await exec('git', ['config', 'user.email', 'acceptance@example.invalid'], { cwd: repo }))
  assertOk(await exec('git', ['config', 'user.name', 'Acceptance Harness'], { cwd: repo }))
  await writeFile(path.join(repo, 'README.md'), `# ${name}\n`)
  assertOk(await exec('git', ['add', 'README.md'], { cwd: repo }))
  assertOk(await exec('git', ['commit', '-q', '-m', 'Initial commit'], { cwd: repo }), `git commit ${name}`)
  if (options.initBoard !== false) {
    assertOk(await exec(run.aboardBin, ['init', '--name', name], { cwd: repo, env: baseEnv(run) }), `aboard init ${name}`)
  }
  return repo
}

export async function addWorktree(run, mainRepo, name, branch) {
  const worktree = path.join(run.repos, name)
  assertOk(await exec('git', ['-C', mainRepo, 'worktree', 'add', '-q', '-b', branch, worktree], { env: baseEnv(run) }), `git worktree add ${name}`)
  return worktree
}

/**
 * Create a wrapper around the real aboard binary. Its mcp subcommand exits
 * when ABOARD_TEST_CRASH_FILE appears, and the next mcp launch removes that
 * marker before delegating again. Used to test recovery from a dead server.
 */
export async function makeCrashableAboard(run) {
  if (process.platform === 'win32') throw new Error('crashable aboard wrapper is POSIX-only')
  const wrapper = path.join(run.root, 'aboard-crashable.mjs')
  const script = [
    '#!/usr/bin/env node',
    "import { spawn } from 'node:child_process'",
    "import { appendFileSync, existsSync, rmSync } from 'node:fs'",
    '',
    `const real = ${JSON.stringify(run.aboardBin)}`,
    `const log = ${JSON.stringify(path.join(run.root, 'aboard-wrapper.log'))}`,
    "const note = (message) => appendFileSync(log, `${new Date().toISOString()} ${process.pid} ${message}\\n`)",
    'const args = process.argv.slice(2)',
    'const marker = process.env.ABOARD_TEST_CRASH_FILE',
    "if (args[0] === 'mcp') {",
    "  note(`launch mcp marker=${marker}`)",
    '  if (marker) rmSync(marker, { force: true })',
    "  const child = spawn(real, args, { stdio: 'inherit', env: process.env, cwd: process.cwd() })",
    '  let stopping = false',
    '  const stop = () => {',
    '    if (stopping) return',
    '    stopping = true',
    "    note('stop requested')",
    "    if (marker) rmSync(marker, { force: true })",
    // SIGKILL keeps this test wrapper's simulated crash prompt even though
    // the MCP server can wait on stdin after a graceful signal.
    "    child.kill('SIGKILL')",
    '  }',
    '  const timer = setInterval(() => {',
    '    if (marker && existsSync(marker)) stop()',
    '  }, 50)',
    "  child.on('exit', (code, signal) => {",
    '    clearInterval(timer)',
    "    note(`child exit code=${code} signal=${signal}`)",
    '    process.exit(code ?? (signal ? 1 : 0))',
    '  })',
    "  process.on('SIGTERM', stop)",
    "  process.on('SIGINT', stop)",
    '} else {',
    "  note(`launch ${args.join(' ')}`)",
    "  const child = spawn(real, args, { stdio: 'inherit', env: process.env, cwd: process.cwd() })",
    "  child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)))",
    '}',
    '',
  ].join('\n')
  await writeFile(wrapper, script)
  const { chmod } = await import('node:fs/promises')
  await chmod(wrapper, 0o755)
  return wrapper
}

export async function runDsh(run, options) {
  const args = ['--profile', run.profile]
  if (options.permissionMode !== undefined) args.push('--permission-mode', options.permissionMode)
  args.push('--json', options.task ?? 'Run the deterministic acceptance steps.')
  const env = baseEnv(run, {
    ...(process.env.DSH_ABOARD_DEBUG ? { DSH_ABOARD_DEBUG: process.env.DSH_ABOARD_DEBUG } : {}),
    DSH_ABOARD_TEST_STEPS: JSON.stringify(options.steps ?? []),
    ...(options.env ?? {}),
  })
  const result = await exec(dshCommand, args, {
    cwd: options.cwd,
    env,
    timeoutMs: options.timeoutMs ?? 180_000,
  })
  const events = []
  for (const line of result.stdout.split(/\r?\n/)) {
    if (line.trim() === '') continue
    try {
      events.push(JSON.parse(line))
    } catch {
      // A non-JSON line is diagnostics that escaped stdout; leave it in result.
    }
  }
  return {
    result,
    events,
    final: events.findLast((event) => event.type === 'final'),
    toolCalls: events.filter((event) => event.type === 'tool_call'),
    toolResults: events.filter((event) => event.type === 'tool_result'),
  }
}

export async function aboardJson(run, repo, args, options = {}) {
  const result = await exec(run.aboardBin, args, { cwd: repo, env: baseEnv(run, options.env ?? {}) })
  if (!options.allowFailure) assertOk(result, `aboard ${args.join(' ')}`)
  let parsed
  try {
    parsed = JSON.parse(result.stdout)
  } catch (error) {
    throw new Error(`aboard ${args.join(' ')} did not return JSON: ${error.message}\n${result.stdout}\n${result.stderr}`)
  }
  return { result, value: parsed }
}

export function readJson({ stdout }, label) {
  try {
    return JSON.parse(stdout)
  } catch (error) {
    throw new Error(`${label} did not return JSON: ${error.message}\n${stdout}`)
  }
}

export async function readProfileManifest(run) {
  return JSON.parse(await readFile(path.join(run.profileDir, 'package.json'), 'utf8'))
}

export async function readResultFile(file) {
  return readFile(file, 'utf8')
}

export { copyFile, readFile, rm, writeFile, path }
