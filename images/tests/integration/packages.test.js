import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'

import { createDownload } from '../../../buildpacks/tests/containers/download.js'

const execute = promisify(execFile)
const sha256 = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'

test('action inputs produce verified files and GitHub outputs without credentials', async (context) => {
  const { directory, url } = await createDownload(context)
  const output = join(directory, 'github-output')
  await execute(process.execPath, [new URL('../../action.js', import.meta.url).pathname], {
    env: {
      INPUT_OPERATION: 'packages',
      INPUT_DIRECTORY: directory,
      INPUT_PACKAGES: JSON.stringify([{ name: 'nodejs.cnb', url, sha256 }]),
      GITHUB_OUTPUT: output,
    },
  })
  assert.equal(
    await readFile(output, 'utf8'),
    `directory=${directory}\nfiles=${JSON.stringify([join(directory, 'nodejs.cnb')])}\n`
  )
  assert.equal(await readFile(join(directory, 'nodejs.cnb'), 'utf8'), 'abc')
})
