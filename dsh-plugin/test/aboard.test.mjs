import test from 'node:test'
import assert from 'node:assert/strict'
import { chmod, mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import {
  AboardError,
  compareVersions,
  inspectAboard,
  parseVersionOutput,
  resolveExecutable,
} from '../src/aboard.js'

async function fakeAboard(version, body = '') {
  const dir = await mkdtemp(path.join(tmpdir(), 'dsh-aboard-test-'))
  const executable = path.join(dir, 'aboard')
  await writeFile(executable, `#!/bin/sh\nif [ "$1" = "version" ]; then echo "${version}"; exit 0; fi\n${body}\n`)
  await chmod(executable, 0o755)
  return { dir, executable }
}

test('parseVersionOutput parses release and prerelease versions', () => {
  assert.deepEqual(parseVersionOutput('v0.2.5\n'), { major: 0, minor: 2, patch: 5, prerelease: [] })
  assert.deepEqual(parseVersionOutput('0.3.0-rc.1\n'), { major: 0, minor: 3, patch: 0, prerelease: ['rc', '1'] })
  assert.throws(() => parseVersionOutput('aboard dev'), (error) => error instanceof AboardError && error.code === 'ABOARD_VERSION_OUTPUT_INVALID')
})

test('compareVersions implements SemVer precedence', () => {
  const parse = parseVersionOutput
  assert.equal(compareVersions(parse('v0.2.5'), parse('v0.2.5')), 0)
  assert.equal(compareVersions(parse('v0.2.4'), parse('v0.2.5')), -1)
  assert.equal(compareVersions(parse('v0.3.0'), parse('v0.2.5')), 1)
  assert.equal(compareVersions(parse('v0.2.5-rc.1'), parse('v0.2.5')), -1)
  assert.equal(compareVersions(parse('v0.2.5-rc.2'), parse('v0.2.5-rc.1')), 1)
  assert.equal(compareVersions(parse('v0.2.5-rc.10'), parse('v0.2.5-rc.2')), 1)
  assert.equal(compareVersions(parse('v0.2.5-1'), parse('v0.2.5-alpha')), -1)
})

test('resolveExecutable finds explicit paths and PATH entries', async (context) => {
  const { dir, executable } = await fakeAboard('v0.2.5')
  context.after(() => rm(dir, { recursive: true, force: true }))

  assert.equal(await resolveExecutable(executable, { env: { PATH: '' }, homeDir: dir }), executable)
  assert.equal(await resolveExecutable('aboard', { env: { PATH: dir }, homeDir: dir }), executable)
})

test('resolveExecutable falls back to user-local Go and bin directories', async (context) => {
  const root = await mkdtemp(path.join(tmpdir(), 'dsh-aboard-home-'))
  context.after(() => rm(root, { recursive: true, force: true }))
  const binDir = path.join(root, '.local', 'bin')
  await mkdir(binDir, { recursive: true })
  const executable = path.join(binDir, 'aboard')
  await writeFile(executable, '#!/bin/sh\necho v0.2.5\n')
  await chmod(executable, 0o755)

  assert.equal(await resolveExecutable('aboard', { env: { PATH: '' }, homeDir: root }), executable)
})

test('resolveExecutable reports ABOARD_NOT_FOUND with install guidance', async () => {
  await assert.rejects(
    resolveExecutable('definitely-not-installed-aboard', { env: { PATH: '' }, homeDir: '/nonexistent' }),
    (error) => error instanceof AboardError
      && error.code === 'ABOARD_NOT_FOUND'
      && error.message.includes('0.2.5')
      && error.message.includes('config.command'),
  )
})

test('inspectAboard returns the resolved executable and version', async (context) => {
  const { dir, executable } = await fakeAboard('v0.2.5')
  context.after(() => rm(dir, { recursive: true, force: true }))
  const result = await inspectAboard(executable, { env: { PATH: '' }, homeDir: dir })
  assert.equal(result.path, executable)
  assert.equal(result.version, 'v0.2.5')
  assert.deepEqual(result.parsed, { major: 0, minor: 2, patch: 5, prerelease: [] })
})

test('inspectAboard rejects an older aboard without stopping at an invalid output', async (context) => {
  const old = await fakeAboard('v0.2.4')
  const invalid = await fakeAboard('dev')
  context.after(() => Promise.all([
    rm(old.dir, { recursive: true, force: true }),
    rm(invalid.dir, { recursive: true, force: true }),
  ]))
  await assert.rejects(
    inspectAboard(old.executable, { env: { PATH: '' }, homeDir: old.dir }),
    (error) => error instanceof AboardError && error.code === 'ABOARD_VERSION_TOO_OLD' && error.message.includes('0.2.5'),
  )
  await assert.rejects(
    inspectAboard(invalid.executable, { env: { PATH: '' }, homeDir: invalid.dir }),
    (error) => error instanceof AboardError && error.code === 'ABOARD_VERSION_OUTPUT_INVALID',
  )
})
