import assert from 'node:assert/strict'
import { test } from 'node:test'

import { promoteImages } from '../src/promote.js'

const digest = `sha256:${'1'.repeat(64)}`
const publishedDigest = `sha256:${'2'.repeat(64)}`
const release = { repository: 'registry.invalid/app', digest, type: 'stable', version: '1.4.0' }
const metadata = (version, source = `${release.repository}@${digest}`) => ({
  digest: publishedDigest,
  annotations: {
    'org.opencontainers.image.version': version,
    'io.atls.release.type': 'stable',
    'io.atls.release.source': source,
  },
})

test('publishes the exact version before the channel and reads each write back', async () => {
  const writes = []
  const images = new Map([[`${release.repository}@${digest}`, { digest }]])
  const client = {
    inspect: async (image) => images.get(image) ?? null,
    version: async (image) => {
      writes.push(image)
      images.set(image, metadata('1.4.0'))
    },
    tag: async (image) => {
      writes.push(image)
      images.set(image, metadata('1.4.0'))
    },
  }
  const result = await promoteImages([release], client)
  assert.deepEqual(result, [
    {
      image: 'registry.invalid/app:1.4.0',
      digest: publishedDigest,
      type: 'stable',
      version: '1.4.0',
      channels: ['registry.invalid/app:stable'],
    },
  ])
  assert.deepEqual(writes, ['registry.invalid/app:1.4.0', 'registry.invalid/app:stable'])
  writes.length = 0
  await promoteImages([release], client)
  assert.deepEqual(writes, [])
})

test('a later target preflight failure prevents every write', async () => {
  let writes = 0
  const client = {
    inspect: async (image) => (image === `${release.repository}@${digest}` ? { digest } : null),
    version: async () => {
      writes += 1
    },
    tag: async () => {
      writes += 1
    },
  }
  await assert.rejects(
    promoteImages([release, { ...release, repository: 'registry.invalid/other' }], client),
    /unavailable/
  )
  assert.equal(writes, 0)
})

test('conflicting exact versions and channels are rejected without writes', async () => {
  for await (const conflict of [':1.4.0', ':stable']) {
    let writes = 0
    const client = {
      inspect: async (image) => {
        if (image.endsWith(`@${digest}`)) return { digest }
        if (image.endsWith(conflict)) return metadata('1.4.0', 'different-content')
        return null
      },
      version: async () => {
        writes += 1
      },
      tag: async () => {
        writes += 1
      },
    }
    await assert.rejects(promoteImages([release], client), /different content/)
    assert.equal(writes, 0)
  }
})

test('an older release cannot rewind a newer channel', async () => {
  const writes = []
  const client = {
    inspect: async (image) => {
      if (image.endsWith(`@${digest}`)) return { digest }
      if (image.endsWith(':stable')) return metadata('1.5.0')
      return metadata('1.4.0')
    },
    version: async (image) => writes.push(image),
    tag: async (image) => writes.push(image),
  }
  await promoteImages([release], client)
  assert.deepEqual(writes, [])
})

test('invalid inputs never reach registry writes', async () => {
  for await (const invalid of [
    { ...release, digest: 'latest' },
    { ...release, type: 'unknown' },
    { ...release, latest: 'true' },
  ]) {
    await assert.rejects(promoteImages([invalid], { inspect: async () => null }))
  }
})
