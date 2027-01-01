import test from 'node:test'
import assert from 'node:assert/strict'
import { chmod, cp, readFile } from 'node:fs/promises'

import {
  addWorktree,
  aboardJson,
  fixtureRoot,
  initProfile,
  initRepo,
  installBundle,
  makeCrashableAboard,
  packPlugin,
  packageRoot,
  prepareRun,
  readProfileManifest,
  removeBundle,
  rm,
  runDsh,
  writeFile,
  path,
} from './helpers.mjs'
import { assertOk } from './helpers.mjs'

function assertCompleted(run, label) {
  assert.equal(run.result.ok, true, `${label}: ${run.result.stderr}\n${run.result.stdout}`)
  assert.ok(run.final, `${label}: no final event\n${run.result.stdout}\n${run.result.stderr}`)
  assert.equal(run.final.reason?.kind, 'completed', `${label}: final reason was ${JSON.stringify(run.final.reason)}`)
  for (const result of run.toolResults) {
    assert.equal(
      result.status,
      'completed',
      `${label}: tool call failed: ${JSON.stringify(result)}\nstderr:\n${run.result.stderr}\nstdout:\n${run.result.stdout}`,
    )
  }
}

async function installAcceptanceProfile(run) {
  await initProfile(run)
  assertOk(await installBundle(run, fixtureRoot), 'install test support bundle')
  const tarball = await packPlugin(run)
  assertOk(await installBundle(run, tarball), 'install packaged dsh-aboard')
  const manifest = await readProfileManifest(run)
  assert.equal(manifest.dependencies['dsh-aboard'].startsWith('file:'), true)
  assert.ok(manifest.dsh.profile.bundles.includes('dsh-aboard'))
  return tarball
}

test('packaged plugin exposes every aboard MCP tool and both canonical Skills through a real DSH Agent', async (context) => {
  const run = await prepareRun()
  context.after(() => rm(run.root, { recursive: true, force: true }))
  await installAcceptanceProfile(run)
  const repo = await initRepo(run, 'surface')

  const setupSteps = [
    { tool: 'skill', arguments: { name: 'agent-board-workflow' } },
    { tool: 'skill', arguments: { name: 'agent-board-management' } },
    {
      tool: 'mcp__aboard__create_task',
      arguments: {
        title: 'Acceptance task',
        description: 'Created by the surface acceptance session.',
        acceptance_criteria: 'The ledger record is returned through DSH.',
        idempotency_key: 'surface-create-1',
      },
    },
    {
      tool: 'mcp__aboard__update_task',
      arguments: {
        task: '1',
        expected_version: 1,
        title: 'Acceptance task updated',
        idempotency_key: 'surface-update-1',
      },
    },
    {
      tool: 'mcp__aboard__queue_task',
      arguments: { task: '1', expected_version: 2, idempotency_key: 'surface-queue-1' },
    },
    {
      tool: 'mcp__aboard__create_task',
      arguments: { title: 'Second task', idempotency_key: 'surface-create-2' },
    },
    {
      tool: 'mcp__aboard__queue_task',
      arguments: { task: '2', expected_version: 1, idempotency_key: 'surface-queue-2' },
    },
    { tool: 'mcp__aboard__get_task', arguments: { task: '1' } },
    { tool: 'mcp__aboard__list_tasks', arguments: { states: ['READY'] } },
    { text: 'surface setup complete' },
  ]
  const setup = await runDsh(run, { cwd: repo, steps: setupSteps })
  assertCompleted(setup, 'setup session')

  const workflowSkill = setup.toolResults.find((result) => result.callId === 'scripted-call-1')
  const managementSkill = setup.toolResults.find((result) => result.callId === 'scripted-call-2')
  assert.match(workflowSkill.result, /<skill_content name="agent-board-workflow">/)
  assert.match(managementSkill.result, /<skill_content name="agent-board-management">/)

  const tasksAfterSetup = await aboardJson(run, repo, ['task', 'list'])
  assert.deepEqual(tasksAfterSetup.value.tasks.map((task) => [task.number, task.state, task.title]), [
    [1, 'READY', 'Acceptance task updated'],
    [2, 'READY', 'Second task'],
  ])
  const ready = await aboardJson(run, repo, ['ready', 'list'])
  assert.deepEqual(ready.value.tasks.map((task) => task.number), [1, 2])
  const task2 = await aboardJson(run, repo, ['task', 'get', '2'])

  const finishSteps = [
    { tool: 'mcp__aboard__list_ready', arguments: {} },
    {
      tool: 'mcp__aboard__reorder_ready',
      arguments: {
        expected_version: ready.value.version,
        tasks: ['2', '1'],
        idempotency_key: 'surface-reorder-1',
      },
    },
    { tool: 'mcp__aboard__list_ready', arguments: {} },
    {
      tool: 'mcp__aboard__set_task_state',
      arguments: {
        task: '2',
        expected_version: task2.value.task.version,
        state: 'IN_PROGRESS',
        idempotency_key: 'surface-state-1',
      },
    },
    {
      tool: 'mcp__aboard__record_fact',
      arguments: {
        task: '2',
        kind: 'note',
        body: 'Acceptance fact appended through the DSH MCP bridge.',
        idempotency_key: 'surface-fact-1',
      },
    },
    { tool: 'mcp__aboard__list_facts', arguments: { task: '2' } },
    { tool: 'mcp__aboard__list_events', arguments: { task: '2', limit: 50 } },
    { tool: 'mcp__aboard__get_task', arguments: { task: '1' } },
    { text: 'surface finish complete' },
  ]
  const finish = await runDsh(run, { cwd: repo, steps: finishSteps })
  assertCompleted(finish, 'finish session')
  const readyAfterReorder = finish.toolCalls
    .map((call, index) => ({ call, result: finish.toolResults[index] }))
    .filter(({ call }) => call.tool === 'mcp__aboard__list_ready')[1]
  assert.match(readyAfterReorder.result.result, /"number":2[\s\S]*"number":1/)

  const mcpTools = [...setup.toolCalls, ...finish.toolCalls]
    .map((call) => call.tool)
    .filter((name) => name.startsWith('mcp__aboard__'))
  assert.deepEqual(new Set(mcpTools), new Set([
    'mcp__aboard__create_task',
    'mcp__aboard__get_task',
    'mcp__aboard__list_tasks',
    'mcp__aboard__update_task',
    'mcp__aboard__queue_task',
    'mcp__aboard__set_task_state',
    'mcp__aboard__list_ready',
    'mcp__aboard__reorder_ready',
    'mcp__aboard__record_fact',
    'mcp__aboard__list_facts',
    'mcp__aboard__list_events',
  ]))

  const finalReady = await aboardJson(run, repo, ['ready', 'list'])
  assert.deepEqual(finalReady.value.tasks.map((task) => task.number), [1])
  const finalTask2 = await aboardJson(run, repo, ['task', 'get', '2'])
  assert.equal(finalTask2.value.task.state, 'IN_PROGRESS')
  const history2 = await aboardJson(run, repo, ['history', '2'])
  assert.equal(history2.value.facts.length, 1)
  assert.equal(history2.value.facts[0].body, 'Acceptance fact appended through the DSH MCP bridge.')
  assert.equal(history2.value.facts[0].actor, 'harness/dsh')
  assert.ok(history2.value.events.some((event) => event.actor === 'harness/dsh'))
})

test('toolLoading on-demand keeps the MCP catalog until the Agent loads named tools', async (context) => {
  const run = await prepareRun()
  context.after(() => rm(run.root, { recursive: true, force: true }))
  await installAcceptanceProfile(run)
  await writeFile(path.join(run.profileDir, 'cordis.patch.yml'), [
    '- id: aboard',
    '  config:',
    '    toolLoading: on-demand',
    '',
  ].join('\n'))
  const repo = await initRepo(run, 'on-demand')

  const session = await runDsh(run, {
    cwd: repo,
    steps: [
      { tool: 'test_list_tools', arguments: {} },
      {
        tool: 'mcp__aboard__load_tools',
        arguments: { tools: ['create_task', 'list_tasks'] },
      },
      {
        tool: 'mcp__aboard__create_task',
        arguments: { title: 'Created after on-demand load', idempotency_key: 'on-demand-create' },
      },
      { tool: 'mcp__aboard__list_tasks', arguments: {} },
      { text: 'on-demand complete' },
    ],
  })
  assertCompleted(session, 'on-demand session')

  const initialTools = JSON.parse(session.toolResults[0].result).names
  assert.ok(initialTools.includes('mcp__aboard__load_tools'))
  assert.equal(initialTools.includes('mcp__aboard__create_task'), false, 'unloaded tools stay out of the initial list')
  assert.match(session.toolResults[1].result, /create_task/)
  assert.match(session.toolResults[2].result, /Created after on-demand load/)
  assert.match(session.toolResults[3].result, /Created after on-demand load/)
  const tasks = await aboardJson(run, repo, ['task', 'list'])
  assert.deepEqual(tasks.value.tasks.map((task) => task.title), ['Created after on-demand load'])
})

test('linked Git worktrees share one ledger and an independent clone stays isolated', async (context) => {
  const run = await prepareRun()
  context.after(() => rm(run.root, { recursive: true, force: true }))
  await installAcceptanceProfile(run)
  const main = await initRepo(run, 'shared-main')
  const worktree = await addWorktree(run, main, 'shared-worktree', 'acceptance-worktree')
  const clone = await initRepo(run, 'isolated-clone')

  const mainRun = await runDsh(run, {
    cwd: main,
    steps: [
      {
        tool: 'mcp__aboard__create_task',
        arguments: { title: 'Task from main worktree', idempotency_key: 'worktree-create-main' },
      },
      { text: 'main complete' },
    ],
  })
  assertCompleted(mainRun, 'main worktree')

  const worktreeRun = await runDsh(run, {
    cwd: worktree,
    steps: [
      { tool: 'mcp__aboard__list_tasks', arguments: {} },
      {
        tool: 'mcp__aboard__create_task',
        arguments: { title: 'Task from linked worktree', idempotency_key: 'worktree-create-linked' },
      },
      { text: 'worktree complete' },
    ],
  })
  assertCompleted(worktreeRun, 'linked worktree')
  assert.match(worktreeRun.toolResults[0].result, /Task from main worktree/)

  const mainTasks = await aboardJson(run, main, ['task', 'list'])
  assert.deepEqual(mainTasks.value.tasks.map((task) => task.title), [
    'Task from main worktree',
    'Task from linked worktree',
  ])
  const worktreeTasks = await aboardJson(run, worktree, ['task', 'list'])
  assert.deepEqual(worktreeTasks.value.tasks.map((task) => task.id), mainTasks.value.tasks.map((task) => task.id))

  const cloneRun = await runDsh(run, {
    cwd: clone,
    steps: [
      { tool: 'mcp__aboard__list_tasks', arguments: {} },
      { text: 'clone complete' },
    ],
  })
  assertCompleted(cloneRun, 'independent clone')
  assert.match(cloneRun.toolResults[0].result, /"tasks":\[\]/)
})

test('a host working-directory change remounts aboard for the new repository', async (context) => {
  const run = await prepareRun()
  context.after(() => rm(run.root, { recursive: true, force: true }))
  await installAcceptanceProfile(run)
  const first = await initRepo(run, 'context-first')
  const second = await initRepo(run, 'context-second')

  const session = await runDsh(run, {
    cwd: first,
    steps: [
      {
        tool: 'mcp__aboard__create_task',
        arguments: { title: 'First repository task', idempotency_key: 'context-first' },
      },
      {
        tool: 'test_set_working_directory',
        arguments: { path: second },
      },
      // DSH captures the tool surface for a step before pre-step listeners run.
      // This helper occupies the first step after the cross-repository swap;
      // the replacement MCP tools are available on the following step.
      { tool: 'test_list_tools', arguments: {} },
      {
        tool: 'mcp__aboard__create_task',
        arguments: { title: 'Second repository task', idempotency_key: 'context-second' },
      },
      { tool: 'mcp__aboard__list_tasks', arguments: {} },
      { text: 'context switch complete' },
    ],
  })
  assertCompleted(session, 'context switch')

  const firstTasks = await aboardJson(run, first, ['task', 'list'])
  const secondTasks = await aboardJson(run, second, ['task', 'list'])
  assert.deepEqual(firstTasks.value.tasks.map((task) => task.title), ['First repository task'])
  assert.deepEqual(secondTasks.value.tasks.map((task) => task.title), ['Second repository task'])
  const listResult = session.toolCalls
    .map((call, index) => ({ call, result: session.toolResults[index] }))
    .find(({ call }) => call.tool === 'mcp__aboard__list_tasks')
  assert.match(listResult.result.result, /Second repository task/)
  assert.doesNotMatch(listResult.result.result, /First repository task/)
})

test('moving from the main checkout into a linked worktree keeps the MCP connection and shares the ledger', async (context) => {
  const run = await prepareRun()
  context.after(() => rm(run.root, { recursive: true, force: true }))
  await installAcceptanceProfile(run)
  const main = await initRepo(run, 'move-main')
  const worktree = await addWorktree(run, main, 'move-worktree', 'move-worktree-branch')

  const session = await runDsh(run, {
    cwd: main,
    steps: [
      {
        tool: 'mcp__aboard__create_task',
        arguments: { title: 'Created before entering worktree', idempotency_key: 'move-main' },
      },
      {
        tool: 'test_set_working_directory',
        arguments: { path: worktree },
      },
      {
        tool: 'mcp__aboard__create_task',
        arguments: { title: 'Created inside linked worktree', idempotency_key: 'move-linked' },
      },
      { tool: 'mcp__aboard__list_tasks', arguments: {} },
      { text: 'worktree move complete' },
    ],
  })
  assertCompleted(session, 'worktree move')

  const tasks = await aboardJson(run, main, ['task', 'list'])
  assert.deepEqual(tasks.value.tasks.map((task) => task.title), [
    'Created before entering worktree',
    'Created inside linked worktree',
  ])
  const listResult = session.toolResults.at(-1)
  assert.match(listResult.result, /Created before entering worktree/)
  assert.match(listResult.result, /Created inside linked worktree/)
})

test('missing and outdated aboard dependencies fail visibly without stopping the DSH host', async (context) => {
  const run = await prepareRun()
  context.after(() => rm(run.root, { recursive: true, force: true }))
  await initProfile(run)
  assertOk(await installBundle(run, fixtureRoot), 'install test support')
  assertOk(await installBundle(run, packageRoot), 'install linked plugin')

  const repo = await initRepo(run, 'dependency-failures')
  const missing = path.join(run.root, 'not-installed', 'aboard')
  await writeFile(path.join(run.profileDir, 'cordis.patch.yml'), [
    '- id: aboard',
    '  config:',
    `    command: ${JSON.stringify(missing)}`,
    '',
  ].join('\n'))

  const missingRun = await runDsh(run, {
    cwd: repo,
    steps: [{ text: 'host survived missing dependency' }],
  })
  assertCompleted(missingRun, 'missing aboard')
  assert.match(missingRun.result.stderr, /ABOARD_NOT_FOUND|aboard executable not found/)
  assert.match(missingRun.final.text, /host survived missing dependency/)

  const oldExecutable = path.join(run.root, 'old-aboard')
  await writeFile(oldExecutable, '#!/bin/sh\necho v0.2.4\n')
  await chmod(oldExecutable, 0o755)
  await writeFile(path.join(run.profileDir, 'cordis.patch.yml'), [
    '- id: aboard',
    '  config:',
    `    command: ${JSON.stringify(oldExecutable)}`,
    '',
  ].join('\n'))

  const oldRun = await runDsh(run, {
    cwd: repo,
    steps: [{ text: 'host survived outdated dependency' }],
  })
  assertCompleted(oldRun, 'outdated aboard')
  assert.match(oldRun.result.stderr, /ABOARD_VERSION_TOO_OLD|older than required/)
  assert.match(oldRun.final.text, /host survived outdated dependency/)
})

test('aboard tools mount when the host already provides mcpClientHost through mcp-manager', async (context) => {
  const run = await prepareRun()
  context.after(() => rm(run.root, { recursive: true, force: true }))
  await installAcceptanceProfile(run)
  // The Web profile mounts mcp-manager at the Host plane, which eagerly creates
  // an McpClientHost and provides the global `mcpClientHost` service. The
  // plugin's per-Agent host must coexist with it instead of colliding.
  await writeFile(path.join(run.profileDir, 'cordis.patch.yml'), [
    '- insert:',
    '    - id: mcp-manager',
    "      name: '@deepseek-ai/dsh-mcp-manager'",
    '',
  ].join('\n'))
  const repo = await initRepo(run, 'web-host-mcp-manager')

  const session = await runDsh(run, {
    cwd: repo,
    steps: [
      { tool: 'mcp__aboard__list_tasks', arguments: {} },
      { text: 'plugin coexists with host MCP manager' },
    ],
  })
  assertCompleted(session, 'host mcp-manager coexistence')
  assert.match(session.toolResults[0].result, /"tasks":\[\]/)
})

test('a session recovers after the repository ledger is initialized in the same turn', async (context) => {
  const run = await prepareRun()
  context.after(() => rm(run.root, { recursive: true, force: true }))
  await installAcceptanceProfile(run)
  const repo = await initRepo(run, 'initialize-recovery', { initBoard: false })

  const session = await runDsh(run, {
    cwd: repo,
    steps: [
      {
        tool: 'test_run_command',
        arguments: { command: 'aboard', args: ['init', '--name', 'initialize-recovery'] },
      },
      // Give DSH's MCP supervisor time to retry after the ledger appears.
      { tool: 'test_list_tools', arguments: {}, delayMs: 3000 },
      {
        tool: 'mcp__aboard__create_task',
        arguments: { title: 'Created after ledger initialization', idempotency_key: 'recovery-initialize' },
      },
      { tool: 'mcp__aboard__list_tasks', arguments: {} },
      { text: 'recovery complete' },
    ],
  })
  assertCompleted(session, 'initialize recovery')
  const tasks = await aboardJson(run, repo, ['task', 'list'])
  assert.deepEqual(tasks.value.tasks.map((task) => task.title), ['Created after ledger initialization'])
})

test('the MCP process can crash and reconnect without losing DSH tools or Board state', async (context) => {
  const run = await prepareRun()
  context.after(() => rm(run.root, { recursive: true, force: true }))
  await installAcceptanceProfile(run)
  const repo = await initRepo(run, 'crash-recovery')
  const wrapper = await makeCrashableAboard(run)
  const marker = path.join(run.root, 'aboard-crash.marker')
  await writeFile(path.join(run.profileDir, 'cordis.patch.yml'), [
    '- id: aboard',
    '  config:',
    `    command: ${JSON.stringify(wrapper)}`,
    '',
  ].join('\n'))

  const session = await runDsh(run, {
    cwd: repo,
    env: { ABOARD_TEST_CRASH_FILE: marker },
    steps: [
      {
        tool: 'mcp__aboard__create_task',
        arguments: { title: 'Created before process crash', idempotency_key: 'crash-before' },
      },
      { tool: 'test_trigger_aboard_crash', arguments: {} },
      // The deterministic model waits on this non-MCP tool while DSH's MCP
      // supervisor notices the closed transport and reconnects the process.
      // DSH's MCP bridge allows up to 5s for transport closure before its
      // reconnect delay, so leave a bounded recovery window for this helper.
      { tool: 'test_list_tools', arguments: {}, delayMs: 8000 },
      {
        tool: 'mcp__aboard__create_task',
        arguments: { title: 'Created after process crash', idempotency_key: 'crash-after' },
      },
      { tool: 'mcp__aboard__list_tasks', arguments: {} },
      { text: 'crash recovery complete' },
    ],
  })
  assertCompleted(session, 'crash recovery')
  const triggered = JSON.parse(session.toolResults[1].result)
  assert.equal(triggered.path, marker)
  const tasks = await aboardJson(run, repo, ['task', 'list'])
  assert.deepEqual(tasks.value.tasks.map((task) => task.title), [
    'Created before process crash',
    'Created after process crash',
  ])
})

test('install, upgrade, uninstall, and reinstall remain reversible', async (context) => {
  const run = await prepareRun()
  context.after(() => rm(run.root, { recursive: true, force: true }))
  await initProfile(run)
  assertOk(await installBundle(run, fixtureRoot), 'install test support')
  const firstTarball = await packPlugin(run)
  assertOk(await installBundle(run, firstTarball), 'install first package')
  const repo = await initRepo(run, 'lifecycle')

  const firstRun = await runDsh(run, {
    cwd: repo,
    steps: [{ tool: 'mcp__aboard__list_tasks', arguments: {} }, { text: 'first version works' }],
  })
  assertCompleted(firstRun, 'first install')

  const firstManifest = await readProfileManifest(run)
  assert.ok(firstManifest.dsh.profile.bundles.includes('dsh-aboard'))

  const secondDir = path.join(run.root, 'package-next')
  await rm(secondDir, { recursive: true, force: true })
  await cp(packageRoot, secondDir, { recursive: true })
  const nextPackageJson = JSON.parse(await readFile(path.join(secondDir, 'package.json'), 'utf8'))
  nextPackageJson.version = '0.1.1'
  await writeFile(path.join(secondDir, 'package.json'), `${JSON.stringify(nextPackageJson, null, 2)}\n`)
  const secondTarball = await packPlugin(run, secondDir)
  const upgrade = await installBundle(run, secondTarball)
  assertOk(upgrade, 'install upgrade package')
  const upgradedManifest = await readProfileManifest(run)
  assert.match(upgradedManifest.dependencies['dsh-aboard'], /0\.1\.1/)

  const upgradedRun = await runDsh(run, {
    cwd: repo,
    steps: [{ tool: 'mcp__aboard__list_tasks', arguments: {} }, { text: 'upgraded host completed' }],
  })
  assertCompleted(upgradedRun, 'upgraded install')

  const remove = await removeBundle(run, 'dsh-aboard')
  assertOk(remove, 'remove plugin')
  const removedManifest = await readProfileManifest(run)
  assert.equal(removedManifest.dependencies['dsh-aboard'], undefined)
  assert.equal(removedManifest.dsh.profile.bundles.includes('dsh-aboard'), false)

  const removedRun = await runDsh(run, {
    cwd: repo,
    steps: [{ text: 'host works after uninstall' }],
  })
  assertCompleted(removedRun, 'uninstalled host')
  assert.equal(removedRun.toolCalls.length, 0)

  assertOk(await installBundle(run, firstTarball), 'reinstall plugin')
  const reinstalled = await runDsh(run, {
    cwd: repo,
    steps: [{ tool: 'mcp__aboard__list_tasks', arguments: {} }, { text: 'reinstalled works' }],
  })
  assertCompleted(reinstalled, 'reinstalled host')
})

test('DSH compatibility preflight refuses a package whose declared DSH range excludes this host', async (context) => {
  const run = await prepareRun()
  context.after(() => rm(run.root, { recursive: true, force: true }))
  await initProfile(run)
  const packageDirectory = path.join(run.root, 'incompatible-package')
  await cp(packageRoot, packageDirectory, { recursive: true })
  const manifestPath = path.join(packageDirectory, 'package.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  manifest.engines.dsh = '>=9.0.0'
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
  const tarball = await packPlugin(run, packageDirectory)

  const refused = await installBundle(run, tarball)
  assert.equal(refused.ok, false, 'incompatible package must be refused before activation')
  const diagnostic = `${refused.stdout}\n${refused.stderr}`
  assert.match(diagnostic, /incompatible-version|does not satisfy|DSH/i)
  const profile = await readProfileManifest(run)
  assert.equal(profile.dependencies?.['dsh-aboard'], undefined)
  assert.equal(profile.dsh.profile.bundles.includes('dsh-aboard'), false)
})
