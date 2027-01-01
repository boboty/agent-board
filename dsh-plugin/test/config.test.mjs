import test from 'node:test'
import assert from 'node:assert/strict'

import { AboardConfigError, DEFAULT_CONFIG, normalizeConfig } from '../src/config.js'

test('normalizeConfig returns defaults for omitted config', () => {
  assert.deepEqual(normalizeConfig(undefined), DEFAULT_CONFIG)
  assert.deepEqual(normalizeConfig(null), DEFAULT_CONFIG)
  assert.notEqual(normalizeConfig(undefined), DEFAULT_CONFIG)
})

test('normalizeConfig accepts documented fields and trims command and actor', () => {
  assert.deepEqual(normalizeConfig({
    command: '  /opt/aboard  ',
    actor: '  human/yan  ',
    toolLoading: 'on-demand',
    startupTimeoutMs: 2000,
    toolCallTimeoutMs: 120000,
  }), {
    command: '/opt/aboard',
    actor: 'human/yan',
    toolLoading: 'on-demand',
    startupTimeoutMs: 2000,
    toolCallTimeoutMs: 120000,
  })
})

test('normalizeConfig rejects unknown fields and invalid values with code INVALID_CONFIG', () => {
  const invalid = [
    [],
    'aboard',
    { nope: true },
    { command: '' },
    { command: '   ' },
    { command: 3 },
    { actor: '' },
    { actor: null },
    { toolLoading: 'lazy' },
    { startupTimeoutMs: 99 },
    { startupTimeoutMs: 1.5 },
    { toolCallTimeoutMs: 0 },
    { toolCallTimeoutMs: 2_147_483_648 },
  ]
  for (const input of invalid) {
    assert.throws(
      () => normalizeConfig(input),
      (error) => error instanceof AboardConfigError && error.code === 'INVALID_CONFIG',
      `expected rejection for ${JSON.stringify(input)}`,
    )
  }
})
