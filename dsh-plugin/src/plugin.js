import { inspectAboard } from './aboard.js'
import { normalizeConfig } from './config.js'
import { AboardRuntime } from './runtime.js'
import { registerSkills } from './skills.js'

export const name = 'dsh-aboard'
export const inject = ['agents', 'tools', 'workingDirectory']

/**
 * Resolve the existing aboard CLI, validate its minimum version, register the
 * canonical Agent Board skills, and attach MCP tools per Agent workspace.
 */
export async function apply(ctx, rawConfig) {
  const config = normalizeConfig(rawConfig)
  const aboard = await inspectAboard(config.command)
  // Fail activation rather than silently producing an active row with no
  // tools when this DSH installation lacks the host MCP client bridge.
  await import('@deepseek-ai/dsh-mcp-client')
  registerSkills(ctx)
  const runtime = new AboardRuntime(ctx, config, { executable: aboard.path })
  await runtime.start()
}
