import { execFile } from 'node:child_process'

export const SERVER_NAME = 'aboard'

let mcpClientModule

async function loadMcpClientHost() {
  mcpClientModule ??= import('@deepseek-ai/dsh-mcp-client')
  return (await mcpClientModule).McpClientHost
}

/**
 * A tiny plugin whose only job is to own an McpClientHost on a child fiber of
 * an Agent scope. The fiber is held by AboardRuntime so plugin unload can
 * release the host service as well as its mounted MCP instances.
 */
const HOST_OWNER = {
  name: 'dsh-aboard-host',
  apply(ctx, holder) {
    // Host-plane plugins (the Web profile's `mcp-manager`) already provide the
    // global `mcpClientHost` service. Give each Agent's host its own isolated
    // service realm so constructing a host here never collides with that one.
    holder.host = new holder.McpClientHost(ctx.isolate('mcpClientHost'))
  },
}

/**
 * Create the real DSH MCP client host below the Agent's scope.
 * @param {object} agent live Agent
 * @returns {Promise<{host:McpClientHost, dispose:()=>Promise<void>}>}
 */
async function createDefaultHost(agent) {
  const McpClientHost = await loadMcpClientHost()
  const holder = { McpClientHost }
  const fiber = agent.ctx.plugin(HOST_OWNER, holder)
  await fiber
  if (holder.host === undefined) {
    throw new Error('dsh-aboard: MCP client host did not initialize')
  }
  return {
    host: holder.host,
    dispose: () => fiber.dispose(),
  }
}

/**
 * Identify the Git common directory for a local working directory. This is
 * used only to decide whether an MCP remount can be avoided: two worktrees of
 * the same clone share the same common directory and therefore the same
 * aboard ledger. The plugin does not interpret the ledger or read its files.
 * @param {string} cwd existing local directory
 * @returns {Promise<string | undefined>}
 */
function defaultGitCommonDir(cwd) {
  return new Promise((resolve) => {
    execFile(
      'git',
      ['-C', cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir'],
      { timeout: 5000, windowsHide: true, maxBuffer: 64 * 1024 },
      (error, stdout) => {
        if (error) {
          resolve(undefined)
          return
        }
        const value = stdout.trim()
        resolve(value === '' ? undefined : value)
      },
    )
  })
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

function isFailedStatus(record) {
  return record.status?.current().state === 'failed'
}

/**
 * Per-Agent bridge lifecycle. Each live Agent gets one MCP client process
 * whose cwd is that Session's committed working directory. The Board's own
 * Git common-directory discovery is not reproduced here; worktrees naturally
 * converge on the same Board because aboard opens its shared ledger.
 */
export class AboardRuntime {
  /**
   * @param {object} ctx plugin context with agents, tools, and workingDirectory
   * @param {ReturnType<import('./config.js').normalizeConfig>} config normalized plugin config
   * @param {{executable:string, createHost?:typeof createDefaultHost}} options
   */
  constructor(ctx, config, options) {
    this.ctx = ctx
    this.config = config
    this.executable = options.executable
    this.createHost = options.createHost ?? createDefaultHost
    this.resolveGitCommonDir = options.resolveGitCommonDir ?? defaultGitCommonDir
    this.logger = ctx.logger
    this.records = new Map()
    this.queues = new Map()
    this.lifecycle = new AbortController()
    this.disposed = false
    this.disposing = undefined
  }

  /**
   * Attach lifecycle listeners, mount every Agent that already exists after a
   * plugin reload, and return once those initial mounts settle.
   * @returns {Promise<void>}
   */
  async start() {
    const ctx = this.ctx
    this.debug('starting runtime')
    ctx.on('agent/created', ({ agent }) => this.handleCreated(agent))
    ctx.on('agent/disposed', ({ agent }) => this.handleDisposed(agent))
    ctx.on('session/event', (session, event) => this.handleSessionEvent(session, event))
    ctx.on('agent/pre-step', (payload, next) => this.handlePreStep(payload, next))
    ctx.effect(() => () => this.dispose(), 'dsh-aboard.runtime')

    const agents = ctx.agents.list()
    await Promise.allSettled(agents.map((agent) => this.enqueue(agent.session.id, () => this.sync(agent, {}))))
  }

  /**
   * Serialize work per Session so a directory change, disposal, and a plugin
   * unload cannot mount or dispose the same Agent's MCP client out of order.
   * @param {string} sessionId
   * @param {() => Promise<void>} operation
   * @returns {Promise<void>}
   */
  enqueue(sessionId, operation) {
    const previous = this.queues.get(sessionId) ?? Promise.resolve()
    const run = previous.catch(() => {}).then(operation)
    const tracked = run.finally(() => {
      if (this.queues.get(sessionId) === tracked) this.queues.delete(sessionId)
    })
    this.queues.set(sessionId, tracked)
    // Callers await the returned promise; this marks the tracked tail handled
    // for fire-and-forget event callbacks without altering its result.
    tracked.catch(() => {})
    return tracked
  }

  warn(message, error) {
    const detail = error === undefined ? '' : `: ${errorMessage(error)}`
    this.logger?.warn?.(`dsh-aboard: ${message}${detail}`)
    // Product profiles mount no console exporter for `ctx.logger`, so a
    // failure such as a refused MCP registration would otherwise be silent.
    process.stderr.write(`[dsh-aboard] ${message}${detail}\n`)
    this.debug(`${message}${detail}`)
  }

  debug(message) {
    if (process.env.DSH_ABOARD_DEBUG === '1') {
      process.stderr.write(`dsh-aboard[debug]: ${message}\n`)
    }
  }

  async handleCreated(agent) {
    this.debug(`agent/created ${agent.session.id}`)
    try {
      await this.enqueue(agent.session.id, () => this.sync(agent, {}))
    } catch (error) {
      this.warn(`could not attach agent ${JSON.stringify(agent.session.id)}`, error)
    }
  }

  async handleDisposed(agent) {
    try {
      await this.enqueue(agent.session.id, () => this.remove(agent.session.id, agent))
    } catch (error) {
      this.warn(`could not clean up agent ${JSON.stringify(agent.session.id)}`, error)
    }
  }

  handleSessionEvent(session, event) {
    if (event?.type !== 'workspace-root/change') return Promise.resolve()
    const agent = this.records.get(session.id)?.agent ?? this.ctx.agents.get(session.id)
    if (agent === undefined || agent === null) return Promise.resolve()
    const context = {
      cwd: event.data?.cwd,
      remote: event.data?.host !== undefined,
    }
    return this.enqueue(session.id, () => this.sync(agent, context)).catch((error) => {
      this.warn(`could not change context for session ${JSON.stringify(session.id)}`, error)
    })
  }

  async handlePreStep(payload, next) {
    try {
      await this.recover(payload.agent)
    } catch (error) {
      this.warn(`could not refresh agent ${JSON.stringify(payload.agent?.session?.id)}`, error)
    }
    return next()
  }

  /**
   * Reattach an Agent before a model step when its earlier connection gave up
   * or when a live Agent was missed (for example, during a plugin reload).
   * A connection still reconnecting is left to DSH's MCP supervisor.
   * @param {object} agent live Agent
   */
  async recover(agent) {
    if (this.disposed || agent === undefined || agent === null) return
    const sessionId = agent.session.id
    // A working-directory event may have started a replacement mount. Wait for
    // that serialized work before inspecting the record so the next model
    // request sees the replacement tool generation rather than a mid-swap gap.
    const pending = this.queues.get(sessionId)
    if (pending !== undefined) await pending.catch(() => {})
    if (this.disposed) return
    const record = this.records.get(sessionId)
    if (record === undefined) {
      await this.enqueue(sessionId, () => this.sync(agent, {}))
      return
    }
    const cwd = this.ctx.workingDirectory.get(agent.session)
    const remote = this.ctx.workingDirectory.host(agent.session) !== undefined
    if (record.cwd !== cwd || record.remote !== remote) {
      await this.enqueue(sessionId, () => this.sync(agent, {}))
      return
    }
    if (record.remote) return
    if (record.instance === undefined || isFailedStatus(record)) {
      await this.enqueue(sessionId, () => this.sync(agent, { force: true }))
    }
  }

  /**
   * Wait for an MCP instance's initial attempt, but stop waiting promptly
   * when the plugin unloads. The ready promise always has a rejection handler.
   * @param {{ready:Promise<object>}} instance
   * @returns {Promise<{kind:'ready', status:object} | {kind:'error', error:unknown} | {kind:'aborted'}>}
   */
  awaitReady(instance) {
    const ready = instance.ready.then(
      (status) => ({ kind: 'ready', status }),
      (error) => ({ kind: 'error', error }),
    )
    const signal = this.lifecycle.signal
    if (signal.aborted) return Promise.resolve({ kind: 'aborted' })
    let onAbort
    const aborted = new Promise((resolve) => {
      onAbort = () => resolve({ kind: 'aborted' })
      signal.addEventListener('abort', onAbort, { once: true })
    })
    return Promise.race([ready, aborted]).finally(() => {
      signal.removeEventListener('abort', onAbort)
    })
  }

  /**
   * Read the context that one Agent should use now. Event-supplied values win
   * over projections until the event's serialized queue position is reached.
   * @param {object} agent
   * @param {{cwd?:string, remote?:boolean, force?:boolean}} requested
   */
  contextFor(agent, requested) {
    const cwd = requested.cwd ?? this.ctx.workingDirectory.get(agent.session)
    const remote = requested.remote ?? (this.ctx.workingDirectory.host(agent.session) !== undefined)
    return { cwd, remote, force: requested.force === true }
  }

  /**
   * Bring one Agent's mounted MCP client in line with its current context.
   * Must run inside enqueue() for this Session.
   * @param {object} agent live Agent
   * @param {{cwd?:string, remote?:boolean, force?:boolean}} requested
   */
  async sync(agent, requested) {
    if (this.disposed) return
    const sessionId = agent.session.id
    const { cwd, remote, force } = this.contextFor(agent, requested)
    this.debug(`sync ${sessionId} cwd=${JSON.stringify(cwd)} remote=${remote} force=${force}`)
    const previous = this.records.get(sessionId)
    const gitCommonDir = remote ? undefined : await this.resolveGitCommonDir(cwd)
    const sameAgent = previous?.agent === agent

    if (!force && sameAgent && previous.remote === remote) {
      if (remote) return
      const sameGitCommonDir = previous.gitCommonDir === gitCommonDir
      const reusableAcrossDirectories = typeof gitCommonDir === 'string' && gitCommonDir.length > 0
      if (
        previous.instance !== undefined
        && !isFailedStatus(previous)
        && sameGitCommonDir
        && (previous.cwd === cwd || reusableAcrossDirectories)
      ) {
        // A worktree move inside one clone preserves the MCP connection and
        // all of its tools. Without a known Git common directory, only the
        // same directory may reuse the process.
        previous.cwd = cwd
        this.debug(
          `reusing ${sessionId} cwd=${JSON.stringify(cwd)} common=${JSON.stringify(gitCommonDir)}`
        )
        return
      }
    }

    let hostHandle
    // A context replacement gets a fresh host owner fiber as well as a fresh
    // MCP client. This avoids reusing a child fiber whose earlier MCP client
    // just unregistered its tools, and releases the old host service promptly.
    if (previous !== undefined) await this.closeRecord(previous)

    if (remote) {
      this.records.set(sessionId, {
        agent,
        cwd,
        remote: true,
        gitCommonDir: undefined,
        hostHandle: undefined,
        instance: undefined,
        status: undefined,
      })
      return
    }

    let instance
    try {
      if (hostHandle === undefined) {
        hostHandle = await this.createHost(agent)
      }
      if (this.disposed) {
        await this.disposeHost(hostHandle)
        return
      }
      const mcpConfig = hostHandle.host.validate({
        transport: 'stdio',
        serverName: SERVER_NAME,
        command: this.executable,
        args: ['mcp'],
        env: { AGENT_BOARD_ACTOR: this.config.actor },
        cwd,
        toolCallTimeoutMs: this.config.toolCallTimeoutMs,
        startupTimeoutMs: this.config.startupTimeoutMs,
        failOnStartupError: false,
        toolLoading: this.config.toolLoading,
      }, ['dsh-aboard'])
      this.debug(`mounting ${SERVER_NAME} for ${sessionId}`)
      instance = hostHandle.host.mount(mcpConfig)
    } catch (error) {
      this.warn(`could not start MCP for session ${JSON.stringify(sessionId)} in ${JSON.stringify(cwd)}`, error)
      if (!this.disposed) {
        this.records.set(sessionId, {
          agent,
          cwd,
          remote: false,
          gitCommonDir,
          hostHandle,
          instance: undefined,
          status: undefined,
        })
      } else if (hostHandle !== undefined) {
        await this.disposeHost(hostHandle)
      }
      return
    }

    const record = { agent, cwd, remote: false, gitCommonDir, hostHandle, instance, status: undefined }
    this.records.set(sessionId, record)
    const outcome = await this.awaitReady(instance)

    if (outcome.kind === 'aborted' || this.disposed || this.records.get(sessionId) !== record) {
      await this.disposeInstance(record, 'startup interrupted')
      if (this.disposed) {
        await this.disposeHost(hostHandle)
        if (record.hostHandle === hostHandle) record.hostHandle = undefined
      }
      return
    }

    if (outcome.kind === 'error') {
      this.warn(`MCP did not activate for session ${JSON.stringify(sessionId)} in ${JSON.stringify(cwd)}`, outcome.error)
      await this.disposeInstance(record, 'activation error')
      return
    }

    record.status = outcome.status
    const current = outcome.status.current()
    this.debug(`ready ${sessionId}: ${current.state}${'toolCount' in current ? ` toolCount=${current.toolCount}` : ''}`)
    if (current.state === 'connected') {
      this.logger?.info?.(`dsh-aboard: session ${sessionId} connected (${current.toolCount} MCP tools, cwd ${cwd})`)
    } else {
      this.warn(`MCP for session ${sessionId} in ${cwd} is ${current.state}${current.lastError ? `: ${current.lastError}` : ''}`)
    }
  }

  async disposeInstance(record, reason) {
    const instance = record.instance
    record.instance = undefined
    record.status = undefined
    if (instance === undefined) return
    try {
      await instance.dispose()
    } catch (error) {
      this.warn(`disposing an MCP client (${reason}) failed`, error)
    }
  }

  async disposeHost(hostHandle) {
    if (hostHandle === undefined) return
    try {
      await hostHandle.dispose()
    } catch (error) {
      this.warn('disposing an MCP client host failed', error)
    }
  }

  async closeRecord(record) {
    await this.disposeInstance(record, 'record cleanup')
    await this.disposeHost(record.hostHandle)
    record.hostHandle = undefined
  }

  async remove(sessionId, agent) {
    const record = this.records.get(sessionId)
    if (record === undefined) return
    if (agent !== undefined && record.agent !== agent) return
    this.records.delete(sessionId)
    await this.closeRecord(record)
  }

  /**
   * Stop all further mounts, cancel startup waits, and release every owned
   * MCP instance and host service. Idempotent.
   * @returns {Promise<void>}
   */
  dispose() {
    if (this.disposing !== undefined) return this.disposing
    this.disposing = (async () => {
      this.disposed = true
      this.lifecycle.abort()
      await Promise.allSettled([...this.queues.values()])
      for (const sessionId of [...this.records.keys()]) {
        try {
          await this.enqueue(sessionId, () => this.remove(sessionId))
        } catch (error) {
          this.warn(`cleanup failed for session ${JSON.stringify(sessionId)}`, error)
        }
      }
      await Promise.allSettled([...this.queues.values()])
    })()
    return this.disposing
  }
}
