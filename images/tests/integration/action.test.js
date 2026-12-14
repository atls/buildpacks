import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { access, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'

const execute = promisify(execFile)
const action = new URL('../../action.js', import.meta.url).pathname

test('release operation returns the empty verified set without registry writes', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'atls-image-action-'))
  context.after(() => rm(directory, { recursive: true, force: true }))
  const output = join(directory, 'output')
  await execute(process.execPath, [action], {
    env: {
      INPUT_OPERATION: 'release',
      INPUT_RELEASES: '[]',
      GITHUB_OUTPUT: output,
    },
  })
  assert.equal(await readFile(output, 'utf8'), 'releases=[]\n')
})

test('an unknown operation fails without emitting a successful output', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'atls-image-action-'))
  context.after(() => rm(directory, { recursive: true, force: true }))
  const output = join(directory, 'output')
  await assert.rejects(
    execute(process.execPath, [action], {
      env: {
        INPUT_OPERATION: 'invalid',
        GITHUB_OUTPUT: output,
      },
    }),
    /Unknown image operation/
  )
  await assert.rejects(access(output), { code: 'ENOENT' })
})
