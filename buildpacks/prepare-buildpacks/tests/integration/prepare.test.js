import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'

import { preparePackages } from '../../prepare.js'
import { createDownload } from '../containers/download.js'

const sha256 = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
const execute = promisify(execFile)

test('action inputs produce verified files and GitHub outputs without credentials', async (context) => {
  const { directory, url } = await createDownload(context)
  const output = join(directory, 'github-output')
  await execute(process.execPath, [new URL('../../prepare.js', import.meta.url).pathname], {
    env: {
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

test('downloaded packages match the locked checksum and descriptor filename', async (context) => {
  const { directory, url } = await createDownload(context)
  const result = await preparePackages({
    directory,
    packages: [{ name: 'nodejs.cnb', url, sha256 }],
  })
  assert.deepEqual(result, { directory, files: [join(directory, 'nodejs.cnb')] })
  assert.equal(await readFile(result.files[0], 'utf8'), 'abc')
  assert.deepEqual(await readdir(directory), ['nodejs.cnb'])
})

test('a checksum failure leaves no usable package or partial downloads', async (context) => {
  const { directory, url } = await createDownload(context)
  await assert.rejects(
    preparePackages({ directory, packages: [{ name: 'nodejs.cnb', url, sha256: '0'.repeat(64) }] }),
    /Checksum mismatch/
  )
  assert.deepEqual(await readdir(directory), [])
})

test('a failed download is rejected without creating a package', async (context) => {
  const { directory, url } = await createDownload(context)
  await assert.rejects(
    preparePackages({
      directory,
      packages: [{ name: 'nodejs.cnb', url: new URL('/missing', url).href, sha256 }],
    }),
    /HTTP 404/
  )
  assert.deepEqual(await readdir(directory), [])
})

test('existing packages are never overwritten and earlier batch writes are removed', async (context) => {
  const { directory, url } = await createDownload(context)
  await writeFile(join(directory, 'existing.cnb'), 'preserve')
  await assert.rejects(
    preparePackages({
      directory,
      packages: [
        { name: 'nodejs.cnb', url, sha256 },
        { name: 'existing.cnb', url, sha256 },
      ],
    }),
    { code: 'EEXIST' }
  )
  assert.deepEqual(await readdir(directory), ['existing.cnb'])
  assert.equal(await readFile(join(directory, 'existing.cnb'), 'utf8'), 'preserve')
})

test('invalid package records fail before any request or filesystem write', async (context) => {
  const { directory, url, requests } = await createDownload(context)
  await assert.rejects(
    preparePackages({ directory, packages: [{ name: '../escape.cnb', url, sha256 }] }),
    /unique .cnb filename/
  )
  await assert.rejects(
    preparePackages({
      directory,
      packages: [{ name: 'nodejs.cnb', url: 'file:///package.cnb', sha256 }],
    }),
    /HTTP\(S\) URL/
  )
  assert.equal(requests(), 0)
  assert.deepEqual(await readdir(directory), [])
})
