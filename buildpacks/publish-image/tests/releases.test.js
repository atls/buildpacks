import assert from 'node:assert/strict'
import { test } from 'node:test'

import { releasePlan, compareVersions } from '../src/releases.ts'

test('all five release types produce only their own channel', () => {
  for (const [type, version] of [
    ['pre-alpha', '1.4.0-pre-alpha.1'],
    ['alpha', '1.4.0-alpha.1'],
    ['pre-beta', '1.4.0-pre-beta.1'],
    ['beta', '1.4.0-beta.1'],
    ['stable', '1.4.0'],
  ]) {
    assert.deepEqual(releasePlan(type, version).channels, [type])
  }
  assert.deepEqual(releasePlan('stable', '1.4.0', true).channels, ['stable', 'latest'])
})

test('release policy rejects incompatible versions and unknown types', () => {
  for (const [type, version, latest] of [
    ['unknown', '1.4.0'],
    ['alpha', '1.4.0'],
    ['stable', '1.4.0-beta.1'],
    ['beta', '1.4.0-alpha.1'],
    ['stable', '01.4.0'],
    ['beta', '1.4.0-beta.01'],
    ['stable', '1.4.0\n'],
    ['beta', '1.4.0-beta.1', true],
  ])
    assert.throws(() => releasePlan(type, version, latest))
})

test('release precedence is numeric and ignores build metadata', () => {
  assert.equal(compareVersions('1.4.0-beta.10', '1.4.0-beta.2'), 1)
  assert.equal(compareVersions('1.4.0', '1.4.0-beta.10'), 1)
  assert.equal(compareVersions('1.4.0', '1.5.0'), -1)
  assert.equal(compareVersions('1.4.0+build.2', '1.4.0+build.1'), 0)
  assert.equal(releasePlan('stable', '1.4.0+build.2').tag, '1.4.0_build.2')
})
