import { execFile } from 'node:child_process'
import { constants as fsConstants } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'

/** Minimum installed aboard version known to provide the MCP server used here. */
export const MINIMUM_ABOARD_VERSION = '0.2.5'

export class AboardError extends Error {
  constructor(code, message, options) {
    super(message, options)
    this.name = 'AboardError'
    this.code = code
  }
}

/**
 * Parse the exact output of `aboard version` (with or without a leading v).
 * @param {string} output stdout from `aboard version`
 * @returns {{major:number, minor:number, patch:number, prerelease:string[]}}
 */
export function parseVersionOutput(output) {
  const line = String(output).split(/\r?\n/).map((value) => value.trim()).find(Boolean) ?? ''
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(line)
  if (!match) {
    throw new AboardError(
      'ABOARD_VERSION_OUTPUT_INVALID',
      'dsh-aboard: cannot determine the aboard version from `aboard version` output; expected a value such as v0.2.5',
    )
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] === undefined ? [] : match[4].split('.'),
  }
}

/**
 * SemVer precedence comparison, including prerelease identifiers.
 * @param {ReturnType<typeof parseVersionOutput>} left
 * @param {ReturnType<typeof parseVersionOutput>} right
 * @returns {-1|0|1}
 */
export function compareVersions(left, right) {
  for (const field of ['major', 'minor', 'patch']) {
    if (left[field] !== right[field]) return left[field] < right[field] ? -1 : 1
  }
  if (left.prerelease.length === 0 && right.prerelease.length === 0) return 0
  if (left.prerelease.length === 0) return 1
  if (right.prerelease.length === 0) return -1

  const length = Math.max(left.prerelease.length, right.prerelease.length)
  for (let index = 0; index < length; index += 1) {
    const a = left.prerelease[index]
    const b = right.prerelease[index]
    if (a === undefined) return -1
    if (b === undefined) return 1
    if (a === b) continue
    const aNumeric = /^\d+$/.test(a)
    const bNumeric = /^\d+$/.test(b)
    if (aNumeric && bNumeric) return Number(a) < Number(b) ? -1 : 1
    if (aNumeric !== bNumeric) return aNumeric ? -1 : 1
    return a < b ? -1 : 1
  }
  return 0
}

/**
 * Return whether a file exists and can be executed by this user.
 * @param {string} candidate absolute candidate path
 * @returns {Promise<boolean>}
 */
async function isExecutableFile(candidate) {
  try {
    const info = await stat(candidate)
    if (!info.isFile()) return false
    await access(candidate, process.platform === 'win32' ? fsConstants.F_OK : fsConstants.X_OK)
    return true
  } catch {
    return false
  }
}

/**
 * Resolve the aboard executable from an explicit path, PATH, and the common
 * user install directories used by the documented Go and release installs.
 * @param {string} command configured command or path
 * @param {{env?:NodeJS.ProcessEnv, cwd?:string, homeDir?:string}} [options]
 * @returns {Promise<string>} absolute executable path
 */
export async function resolveExecutable(command, options = {}) {
  const env = options.env ?? process.env
  const home = options.homeDir ?? homedir()
  const cwd = options.cwd ?? process.cwd()
  const windows = process.platform === 'win32'
  const hasSeparator = command.includes('/') || command.includes('\\') || path.isAbsolute(command)
  const extensions = windows
    ? (env.PATHEXT ?? '.EXE;.CMD;.COM;.BAT').split(';').filter(Boolean)
    : ['']

  const expand = (candidate) => {
    if (!windows) return [candidate]
    if (path.extname(candidate) !== '') return [candidate]
    return [...extensions.map((extension) => candidate + extension), candidate]
  }

  const directories = hasSeparator
    ? [path.isAbsolute(command) ? path.dirname(command) : path.resolve(cwd, path.dirname(command))]
    : [
        ...(env.PATH ?? '').split(path.delimiter).filter(Boolean),
        path.join(home, '.local', 'bin'),
        path.join(home, 'go', 'bin'),
        path.join(home, 'bin'),
      ]

  const baseName = hasSeparator ? path.basename(command) : command
  const seen = new Set()
  for (const directory of directories) {
    if (seen.has(directory)) continue
    seen.add(directory)
    for (const name of expand(baseName)) {
      const candidate = path.resolve(directory, name)
      if (await isExecutableFile(candidate)) return candidate
    }
  }

  throw new AboardError(
    'ABOARD_NOT_FOUND',
    `dsh-aboard: aboard executable not found: ${JSON.stringify(command)}. Install aboard v${MINIMUM_ABOARD_VERSION} or newer from https://github.com/boboty/agent-board/releases, or set config.command to the absolute path of aboard.`,
  )
}

/**
 * Execute an absolute command without a shell and return stdout.
 * @param {string} executable absolute path
 * @param {string[]} args arguments
 * @param {NodeJS.ProcessEnv} env environment
 * @returns {Promise<string>}
 */
function runVersion(executable, args, env) {
  return new Promise((resolve, reject) => {
    execFile(
      executable,
      args,
      { env, timeout: 10000, maxBuffer: 64 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        if (error) {
          const detail = String(stderr ?? '').trim().slice(0, 500)
          reject(new AboardError(
            'ABOARD_VERSION_CHECK_FAILED',
            `dsh-aboard: could not run ${JSON.stringify(executable)} version${detail ? `: ${detail}` : `: ${error.message}`}`,
            { cause: error },
          ))
          return
        }
        resolve(stdout)
      },
    )
  })
}

/**
 * Locate aboard and check its version. This is environment adaptation only;
 * it does not inspect a Git repository or open a Board database.
 * @param {string} command configured command or path
 * @param {{env?:NodeJS.ProcessEnv, cwd?:string, homeDir?:string, minimumVersion?:string}} [options]
 * @returns {Promise<{path:string, version:string, parsed:ReturnType<typeof parseVersionOutput>}>}
 */
export async function inspectAboard(command, options = {}) {
  const env = options.env ?? process.env
  const executable = await resolveExecutable(command, options)
  const output = await runVersion(executable, ['version'], env)
  const parsed = parseVersionOutput(output)
  const minimum = parseVersionOutput(options.minimumVersion ?? `v${MINIMUM_ABOARD_VERSION}`)
  if (compareVersions(parsed, minimum) < 0) {
    const got = output.trim().split(/\r?\n/).find(Boolean)?.replace(/^v/, '') ?? 'unknown'
    throw new AboardError(
      'ABOARD_VERSION_TOO_OLD',
      `dsh-aboard: aboard ${got} at ${JSON.stringify(executable)} is older than required v${MINIMUM_ABOARD_VERSION}. Upgrade aboard from https://github.com/boboty/agent-board/releases.`,
    )
  }
  return { path: executable, version: output.trim().split(/\r?\n/).find(Boolean) ?? '', parsed }
}
