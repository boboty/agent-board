/**
 * Plugin configuration. Defaults intentionally mirror the values used by
 * DSH's MCP client bridge; only the values that need to be shared with the
 * host or passed to aboard are validated here.
 */

export const DEFAULT_CONFIG = Object.freeze({
  command: 'aboard',
  actor: 'harness/dsh',
  toolLoading: 'eager',
  startupTimeoutMs: 15000,
  toolCallTimeoutMs: 60000,
})

const KNOWN_FIELDS = new Set([
  'command',
  'actor',
  'toolLoading',
  'startupTimeoutMs',
  'toolCallTimeoutMs',
])

export class AboardConfigError extends Error {
  constructor(message) {
    super(`dsh-aboard: ${message}`)
    this.name = 'AboardConfigError'
    this.code = 'INVALID_CONFIG'
  }
}

/**
 * Validate and copy public plugin configuration.
 * @param {unknown} input raw Loader config
 * @returns {typeof DEFAULT_CONFIG} normalized config
 */
export function normalizeConfig(input) {
  if (input === undefined || input === null) return { ...DEFAULT_CONFIG }
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw new AboardConfigError('config must be an object')
  }
  for (const key of Object.keys(input)) {
    if (!KNOWN_FIELDS.has(key)) {
      throw new AboardConfigError(
        `unknown config field ${JSON.stringify(key)}; supported fields: ${[...KNOWN_FIELDS].join(', ')}`,
      )
    }
  }

  const config = { ...DEFAULT_CONFIG, ...input }

  if (typeof config.command !== 'string' || config.command.trim().length === 0) {
    throw new AboardConfigError('config.command must be a non-empty string')
  }
  config.command = config.command.trim()

  if (typeof config.actor !== 'string' || config.actor.trim().length === 0) {
    throw new AboardConfigError('config.actor must be a non-empty string')
  }
  config.actor = config.actor.trim()

  if (config.toolLoading !== 'eager' && config.toolLoading !== 'on-demand') {
    throw new AboardConfigError('config.toolLoading must be "eager" or "on-demand"')
  }

  for (const [field, value] of [
    ['startupTimeoutMs', config.startupTimeoutMs],
    ['toolCallTimeoutMs', config.toolCallTimeoutMs],
  ]) {
    if (!Number.isInteger(value) || value < 100 || value > 2_147_483_647) {
      throw new AboardConfigError(`config.${field} must be an integer between 100 and 2147483647`)
    }
  }

  return config
}
