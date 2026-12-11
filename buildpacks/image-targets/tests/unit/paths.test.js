import assert from 'node:assert/strict'
import test from 'node:test'

import { selectTargetsByPaths } from '../../src/paths.js'

const targets = [
  {
    workspace: 'api',
    imageName: 'api',
    pathsInclude: ['apps/api/**', 'packages/shared/**'],
    pathsExclude: ['**/*.md'],
  },
  {
    workspace: 'web',
    imageName: 'web',
    pathsInclude: ['apps/web/**', 'packages/shared/**'],
    pathsExclude: ['**/*.md'],
  },
]

test('selects only targets whose included paths changed', () => {
  assert.deepEqual(selectTargetsByPaths(targets, ['apps/api/src/main.ts']), [targets[0]])
  assert.deepEqual(selectTargetsByPaths(targets, ['packages/shared/index.ts']), targets)
})

test('skips empty diffs and excluded paths without error', () => {
  assert.deepEqual(selectTargetsByPaths(targets, []), [])
  assert.deepEqual(selectTargetsByPaths(targets, ['apps/api/README.md']), [])
  assert.deepEqual(selectTargetsByPaths(targets, ['unrelated/index.ts']), [])
})

test('rejects invalid target masks', () => {
  assert.throws(
    () =>
      selectTargetsByPaths([{ imageName: 'api', pathsInclude: 'apps/**', pathsExclude: [] }], []),
    { name: 'TypeError', message: 'pathsInclude must be an array of nonempty patterns' }
  )
  assert.throws(
    () => selectTargetsByPaths([{ ...targets[0], pathsExclude: [42] }], []),
    /pathsExclude must be an array/
  )
})

test('rejects missing or ambiguous target image names', () => {
  assert.throws(
    () => selectTargetsByPaths([{ pathsInclude: [], pathsExclude: [] }], []),
    /Target requires a valid imageName/
  )
  assert.throws(
    () => selectTargetsByPaths([{ ...targets[0], imageName: '../api' }], []),
    /Target requires a valid imageName/
  )
  assert.throws(() => selectTargetsByPaths([targets[0], targets[0]], []), /Duplicate imageName/)
})
