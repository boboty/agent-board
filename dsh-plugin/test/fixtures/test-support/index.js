import { LlmAdapter } from '@deepseek-ai/dsh-llm'
import { scopeOf } from '@deepseek-ai/dsh-scope'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { execFile } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export const name = 'dsh-aboard-test-support'
export const inject = ['llm', 'tools', 'workingDirectory']

function readSteps() {
  const raw = process.env.DSH_ABOARD_TEST_STEPS
  if (raw === undefined || raw === '') return []
  const parsed = JSON.parse(raw)
  if (!Array.isArray(parsed)) throw new Error('DSH_ABOARD_TEST_STEPS must be a JSON array')
  return parsed
}

function abortableSleep(milliseconds, signal) {
  if (!(milliseconds > 0)) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, milliseconds)
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal.reason ?? new Error('aborted'))
    }
    if (signal?.aborted) {
      onAbort()
      return
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

class ScriptedAdapter extends LlmAdapter {
  constructor(steps) {
    super()
    this.steps = steps
    this.index = 0
  }

  providerInfo(provider) {
    return { id: provider, name: 'Scripted acceptance model' }
  }

  listModels(provider) {
    return Promise.resolve([{ provider, id: 'scripted', name: 'Scripted acceptance model', inputModalities: ['text'] }])
  }

  async *textResponse(text) {
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }

  async *stream(options) {
    options.signal?.throwIfAborted()
    if (options.purpose !== undefined) {
      yield* this.textResponse('Scripted acceptance title')
      return
    }
    const step = this.steps[Math.min(this.index, this.steps.length - 1)] ?? { text: 'Acceptance run complete.' }
    this.index += 1
    await abortableSleep(step.delayMs ?? Number(process.env.DSH_ABOARD_TEST_STEP_DELAY_MS ?? 0), options.signal)
    options.signal?.throwIfAborted()
    if (step.tool !== undefined) {
      const argumentsJson = JSON.stringify(step.arguments ?? {})
      const id = `scripted-call-${this.index}`
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: 0, id, name: step.tool, argumentsDelta: argumentsJson }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name: step.tool, arguments: argumentsJson } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    yield* this.textResponse(step.text ?? 'Acceptance run complete.')
  }
}

export function apply(ctx) {
  ctx.llm.registerAdapter(['scripted'], new ScriptedAdapter(readSteps()))

  ctx.tools.register(defineTool({
    name: 'test_set_working_directory',
    description: 'Acceptance-test helper: move this test Session to another existing absolute local directory.',
    parameters: {
      path: { type: 'string', required: true, description: 'Existing absolute directory to select.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          previous: { type: 'string', required: true },
          path: { type: 'string', required: true },
          agentId: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
      if (exec.agent === undefined) throw new Error('test_set_working_directory requires an Agent')
      const previous = ctx.workingDirectory.get(exec.agent.session)
      const next = await ctx.workingDirectory.set(exec.agent, args.path)
      return { previous, path: next, agentId: exec.agent.session.id }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'test_list_tools',
    description: 'Acceptance-test helper: list the tool names resolved in this Agent scope.',
    parameters: {},
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          names: { type: 'array', required: true, items: { type: 'string' } },
        },
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(_args, exec) {
      if (exec.agent === undefined) throw new Error('test_list_tools requires an Agent')
      const scope = scopeOf(exec.agent.ctx)
      return { names: ctx.tools.getAll(scope).map((tool) => tool.name).sort() }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'test_run_command',
    description: 'Acceptance-test helper: run one local executable with arguments and return its output.',
    parameters: {
      command: { type: 'string', required: true, description: 'Executable name or absolute path.' },
      args: { type: 'array', items: { type: 'string' }, description: 'Arguments passed directly.' },
      cwd: { type: 'string', description: 'Optional absolute working directory.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          stdout: { type: 'string', required: true },
          stderr: { type: 'string', required: true },
          code: { type: 'integer', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
      const cwd = args.cwd ?? (exec.agent === undefined ? undefined : ctx.workingDirectory.get(exec.agent.session))
      const result = await execFileAsync(args.command, args.args ?? [], {
        cwd,
        env: process.env,
        timeout: 30000,
        maxBuffer: 1024 * 1024,
        windowsHide: true,
      })
      return { stdout: result.stdout, stderr: result.stderr, code: 0 }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'test_trigger_aboard_crash',
    description: 'Acceptance-test helper: signal the test aboard wrapper to terminate its current mcp process.',
    parameters: {},
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute() {
      const marker = process.env.ABOARD_TEST_CRASH_FILE
      if (marker === undefined || marker === '') throw new Error('ABOARD_TEST_CRASH_FILE is not configured')
      await writeFile(marker, 'crash\n')
      return { path: marker }
    },
  }))
}
