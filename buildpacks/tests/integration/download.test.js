import assert from 'node:assert/strict'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'

import { downloadPackages } from '../../index.ts'
import { createDownload } from '../containers/download.js'

const sha256 = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'

test('downloaded packages match the locked checksum and descriptor filename', async (context) => {
  const { directory, url } = await createDownload(context)
  const result = await downloadPackages({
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
    downloadPackages({
      directory,
      packages: [{ name: 'nodejs.cnb', url, sha256: '0'.repeat(64) }],
    }),
    /Checksum mismatch/
  )
  assert.deepEqual(await readdir(directory), [])
})

test('a failed download is rejected without creating a package', async (context) => {
  const { directory, url } = await createDownload(context)
  await assert.rejects(
    downloadPackages({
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
    downloadPackages({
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
    downloadPackages({ directory, packages: [{ name: '../escape.cnb', url, sha256 }] }),
    /unique .cnb filename/
  )
  await assert.rejects(
    downloadPackages({
      directory,
      packages: [{ name: 'nodejs.cnb', url: 'file:///package.cnb', sha256 }],
    }),
    /HTTP\(S\) URL/
  )
  assert.equal(requests(), 0)
  assert.deepEqual(await readdir(directory), [])
})
