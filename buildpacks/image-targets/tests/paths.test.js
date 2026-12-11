import assert from 'node:assert/strict'
import test from 'node:test'

import { selectTargetsByPaths } from '../src/paths.js'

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
    () => selectTargetsByPaths([{ pathsInclude: 'apps/**', pathsExclude: [] }], []),
    TypeError
  )
})
