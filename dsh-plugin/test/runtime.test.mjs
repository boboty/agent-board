import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'

import { AboardRuntime } from '../src/runtime.js'

function status(state) {
  const handle = {
    state,
    current() {
      return handle.state
    },
  }
  return handle
}

class Harness {
  constructor() {
    this.listeners = new Map()
    this.cleanups = []
    this.agents = []
    this.cwds = new Map()
    this.remote = new Map()
    this.commonDirs = new Map()
    this.hosts = []
    this.mounts = []
    this.disposedInstances = 0
    this.disposedHosts = 0
    this.logs = []
    this.config = {
      command: 'aboard',
      actor: 'harness/test',
      toolLoading: 'eager',
      startupTimeoutMs: 500,
      toolCallTimeoutMs: 1000,
    }
    this.ctx = {
      logger: {
        info: (...args) => this.logs.push(args.join(' ')),
        warn: (...args) => this.logs.push(args.join(' ')),
      },
      agents: {
        list: () => [...this.agents],
        get: (id) => this.agents.find((agent) => agent.session.id === id),
      },
      workingDirectory: {
        get: (session) => this.cwds.get(session.id),
        host: (session) => this.remote.get(session.id),
      },
      on: (event, handler) => {
        const list = this.listeners.get(event) ?? []
        list.push(handler)
        this.listeners.set(event, list)
        return () => {}
      },
      effect: (factory) => {
        const cleanup = factory()
        if (typeof cleanup === 'function') this.cleanups.push(cleanup)
        return () => {}
      },
    }
    this.createHost = async (agent) => {
      const host = {
        agent,
        validate: (input) => ({ ...input }),
        mount: (mcpConfig) => {
          const instance = {
            ready: this.readyPromise ?? Promise.resolve(this.nextStatus ?? status({ state: 'connected', toolCount: 12 })),
            dispose: async () => {
              this.disposedInstances += 1
            },
          }
          this.mounts.push({ agent, mcpConfig, instance, host: hostHandle })
          return instance
        },
      }
      const hostHandle = {
        host,
        dispose: async () => {
          this.disposedHosts += 1
        },
      }
      this.hosts.push(hostHandle)
      return hostHandle
    }
  }

  agent(id, cwd) {
    const agent = { session: { id }, ctx: {} }
    this.agents.push(agent)
    this.cwds.set(id, cwd)
    return agent
  }

  async emit(event, ...args) {
    for (const handler of this.listeners.get(event) ?? []) {
      await handler(...args)
    }
  }

  runtime() {
    return new AboardRuntime(this.ctx, this.config, {
      executable: '/fake/aboard',
      createHost: this.createHost,
      resolveGitCommonDir: async (cwd) => this.commonDirs.get(cwd),
    })
  }
}

test('start mounts existing agents and passes the committed cwd and actor to aboard mcp', async () => {
  const harness = new Harness()
  const agent = harness.agent('s1', '/repo/main')
  const runtime = harness.runtime()
  await runtime.start()

  assert.equal(harness.mounts.length, 1)
  const config = harness.mounts[0].mcpConfig
  assert.equal(config.command, '/fake/aboard')
  assert.deepEqual(config.args, ['mcp'])
  assert.equal(config.cwd, '/repo/main')
  assert.equal(config.env.AGENT_BOARD_ACTOR, 'harness/test')
  assert.equal(config.toolLoading, 'eager')
  assert.equal(runtime.records.get('s1').status.current().state, 'connected')
  await runtime.dispose()
  assert.equal(harness.disposedInstances, 1)
  assert.equal(harness.disposedHosts, 1)
  assert.equal(agent.session.id, 's1')
})

test('agent/created and session working-directory changes mount a fresh host in the same Agent scope', async () => {
  const harness = new Harness()
  const runtime = harness.runtime()
  await runtime.start()

  const agent = harness.agent('s2', '/repo/main')
  await harness.emit('agent/created', { agent })
  assert.equal(harness.mounts.length, 1)
  assert.equal(harness.hosts.length, 1)

  harness.cwds.set('s2', '/repo/worktree')
  await harness.emit('session/event', agent.session, {
    type: 'workspace-root/change',
    data: { cwd: '/repo/worktree' },
  })

  assert.equal(harness.mounts.length, 2)
  assert.equal(harness.mounts[1].mcpConfig.cwd, '/repo/worktree')
  assert.equal(harness.hosts.length, 2, 'each context replacement gets a fresh host fiber')
  assert.equal(harness.disposedInstances, 1, 'the previous MCP client was disposed')
  assert.equal(harness.disposedHosts, 1, 'the previous host service was disposed')
  await runtime.dispose()
})

test('a remote execution host is not bridged to a local aboard process', async () => {
  const harness = new Harness()
  harness.remote.set('s3', { id: 'host-1', cwd: '/remote/repo' })
  const agent = harness.agent('s3', '/remote/repo')
  agent.ctx = {}

  harness.remote.set('s3', { id: 'host-1', cwd: '/remote/repo' })
  const runtime = harness.runtime()
  await runtime.start()
  assert.equal(harness.mounts.length, 0)
  assert.equal(runtime.records.get('s3').remote, true)

  harness.remote.delete('s3')
  harness.cwds.set('s3', '/local/repo')
  await harness.emit('session/event', agent.session, {
    type: 'workspace-root/change',
    data: { cwd: '/local/repo' },
  })
  assert.equal(harness.mounts.length, 1)
  assert.equal(harness.mounts[0].mcpConfig.cwd, '/local/repo')
  await runtime.dispose()
})

test('moving to another worktree of the same clone keeps the connection, while another repository remounts', async () => {
  const harness = new Harness()
  harness.commonDirs.set('/repo/main', '/repo/.git')
  harness.commonDirs.set('/repo/worktree', '/repo/.git')
  const agent = harness.agent('s8', '/repo/main')
  const runtime = harness.runtime()
  await runtime.start()
  assert.equal(harness.mounts.length, 1)

  harness.cwds.set('s8', '/repo/worktree')
  await harness.emit('session/event', agent.session, {
    type: 'workspace-root/change',
    data: { cwd: '/repo/worktree' },
  })
  assert.equal(harness.mounts.length, 1, 'a shared Git common directory keeps the same ledger connection')
  assert.equal(runtime.records.get('s8').cwd, '/repo/worktree')
  assert.equal(harness.disposedInstances, 0)

  harness.cwds.set('s8', '/repo/other')
  harness.commonDirs.set('/repo/other', '/repo/other/.git')
  await harness.emit('session/event', agent.session, {
    type: 'workspace-root/change',
    data: { cwd: '/repo/other' },
  })
  assert.equal(harness.mounts.length, 2)
  assert.equal(harness.mounts[1].mcpConfig.cwd, '/repo/other')
  await runtime.dispose()
})

test('switching between directories without a Git common directory remounts instead of reusing the old cwd', async () => {
  const harness = new Harness()
  harness.nextStatus = status({ state: 'reconnecting', attempt: 1, maxAttempts: 10, nextRetryAtMs: 0, lastError: 'not initialized' })
  const agent = harness.agent('s9', '/tmp/non-git-a')
  const runtime = harness.runtime()
  await runtime.start()
  assert.equal(harness.mounts.length, 1)

  // The same directory may still reuse a connected/reconnecting process when
  // Git cannot identify a common directory.
  await runtime.enqueue('s9', () => runtime.sync(agent, {}))
  assert.equal(harness.mounts.length, 1)

  harness.cwds.set('s9', '/tmp/non-git-b')
  await harness.emit('session/event', agent.session, {
    type: 'workspace-root/change',
    data: { cwd: '/tmp/non-git-b' },
  })
  assert.equal(harness.mounts.length, 2, 'unknown common directories must not be treated as equal across different cwds')
  assert.equal(harness.mounts[1].mcpConfig.cwd, '/tmp/non-git-b')
  assert.equal(runtime.records.get('s9').cwd, '/tmp/non-git-b')
  assert.equal(harness.disposedInstances, 1)
  await runtime.dispose()
})

test('multiple live Agents receive independent MCP processes and contexts', async () => {
  const harness = new Harness()
  const first = harness.agent('s10', '/tmp/repo-a')
  const second = harness.agent('s11', '/tmp/repo-b')
  const runtime = harness.runtime()
  await runtime.start()
  assert.deepEqual(harness.mounts.map((mount) => mount.mcpConfig.cwd).sort(), ['/tmp/repo-a', '/tmp/repo-b'])
  assert.equal(new Set(harness.mounts.map((mount) => mount.agent)).size, 2)
  assert.equal(harness.hosts.length, 2)
  await runtime.dispose()
  assert.equal(harness.disposedInstances, 2)
  assert.equal(harness.disposedHosts, 2)
  assert.equal(first.session.id, 's10')
  assert.equal(second.session.id, 's11')
})

test('awaitReady removes its abort listener after both normal completion and abort', async () => {
  const harness = new Harness()
  const runtime = harness.runtime()
  const signal = runtime.lifecycle.signal
  assert.equal(getEventListeners(signal, 'abort').length, 0)

  for (let index = 0; index < 5; index += 1) {
    const outcome = await runtime.awaitReady({ ready: Promise.resolve(status({ state: 'connected', toolCount: 11 })) })
    assert.equal(outcome.kind, 'ready')
  }
  assert.equal(getEventListeners(signal, 'abort').length, 0)

  const pending = runtime.awaitReady({ ready: new Promise(() => {}) })
  assert.equal(getEventListeners(signal, 'abort').length, 1)
  runtime.lifecycle.abort()
  assert.equal((await pending).kind, 'aborted')
  assert.equal(getEventListeners(signal, 'abort').length, 0)
  await runtime.dispose()
})

test('plugin disposal during in-flight MCP startup releases the host only once', async () => {
  const harness = new Harness()
  const runtime = harness.runtime()
  await runtime.start()
  const agent = harness.agent('s12', '/tmp/repo')
  harness.readyPromise = new Promise(() => {})
  const created = harness.emit('agent/created', { agent })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(harness.mounts.length, 1)

  const disposing = runtime.dispose()
  await Promise.allSettled([created, disposing])
  assert.equal(harness.disposedInstances, 1)
  assert.equal(harness.disposedHosts, 1, 'the host disposed during startup must not be disposed again')
  assert.equal(runtime.records.has('s12'), false)
})

test('pre-step recovery remounts a failed connection but leaves reconnecting alone', async () => {
  const harness = new Harness()
  const agent = harness.agent('s4', '/repo/main')
  harness.nextStatus = status({ state: 'failed', reason: 'gave-up', lastError: 'not initialized' })
  const runtime = harness.runtime()
  await runtime.start()
  assert.equal(harness.mounts.length, 1)

  let nextCalled = 0
  await harness.emit('agent/pre-step', { agent }, async () => {
    nextCalled += 1
    return { kind: 'enter', messages: [] }
  })
  assert.equal(harness.mounts.length, 2)
  assert.equal(nextCalled, 1)
  assert.equal(harness.disposedInstances, 1)

  harness.nextStatus = status({ state: 'reconnecting', attempt: 1, maxAttempts: 10, nextRetryAtMs: 0, lastError: 'again' })
  await runtime.enqueue('s4', () => runtime.sync(agent, { force: true }))
  const mountsBefore = harness.mounts.length
  await harness.emit('agent/pre-step', { agent }, async () => {
    nextCalled += 1
    return { kind: 'enter', messages: [] }
  })
  assert.equal(harness.mounts.length, mountsBefore, 'reconnecting state is left to DSH reconnect')
  assert.equal(nextCalled, 2)
  await runtime.dispose()
})

test('pre-step waits for an in-flight context replacement before admitting the next request', async () => {
  const harness = new Harness()
  const runtime = harness.runtime()
  await runtime.start()
  const agent = harness.agent('s7', '/repo/main')
  await harness.emit('agent/created', { agent })
  assert.equal(harness.mounts.length, 1)

  let resolveReady
  harness.readyPromise = new Promise((resolve) => {
    resolveReady = resolve
  })
  harness.cwds.set('s7', '/repo/worktree')
  const changing = harness.emit('session/event', agent.session, {
    type: 'workspace-root/change',
    data: { cwd: '/repo/worktree' },
  })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(harness.mounts.length, 2)

  let nextCalled = 0
  let releaseNext
  const preStep = harness.emit('agent/pre-step', { agent }, () => {
    nextCalled += 1
    return new Promise((resolve) => { releaseNext = resolve })
  })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(nextCalled, 0, 'the model request is not prepared while the replacement is mounting')
  resolveReady(status({ state: 'connected', toolCount: 12 }))
  await changing
  for (let attempt = 0; attempt < 20 && nextCalled === 0; attempt += 1) {
    await new Promise((resolve) => setImmediate(resolve))
  }
  assert.equal(nextCalled, 1)
  assert.equal(harness.mounts.length, 2)
  releaseNext({ kind: 'enter', messages: [] })
  await preStep
  await runtime.dispose()
})

test('agent disposal and plugin disposal release instances and hosts, and dispose is idempotent', async () => {
  const harness = new Harness()
  const agent = harness.agent('s5', '/repo/main')
  const runtime = harness.runtime()
  await runtime.start()
  assert.equal(harness.mounts.length, 1)

  await harness.emit('agent/disposed', { agent })
  assert.equal(runtime.records.has('s5'), false)
  assert.equal(harness.disposedInstances, 1)
  assert.equal(harness.disposedHosts, 1)

  const other = harness.agent('s6', '/repo/other')
  await harness.emit('agent/created', { agent: other })
  assert.equal(harness.mounts.length, 2)
  await runtime.dispose()
  await runtime.dispose()
  assert.equal(harness.disposedInstances, 2)
  assert.equal(harness.disposedHosts, 2)
})
