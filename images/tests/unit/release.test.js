import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'

import { releaseImages } from '../../src/release.ts'

const digest = `sha256:${'1'.repeat(64)}`
const publishedDigest = `sha256:${'2'.repeat(64)}`
const release = { repository: 'registry.invalid/app', digest, type: 'stable', version: '1.4.0' }
const candidate = { digest, release: null, platforms: [] }
const metadata = (version, source = `${release.repository}@${digest}`) => ({
  digest: publishedDigest,
  release: { version, type: 'stable', source },
  platforms: [],
})

test('publishes the exact version before the channel and reads each write back', async () => {
  const writes = []
  const images = new Map([[`${release.repository}@${digest}`, candidate]])
  const client = {
    inspect: async (image) => images.get(image) ?? null,
    publishVersion: async (image) => {
      writes.push(image)
      images.set(image, metadata('1.4.0'))
    },
    updateChannel: async (image) => {
      writes.push(image)
      images.set(image, metadata('1.4.0'))
    },
  }
  const result = await releaseImages([release], client)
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
  await releaseImages([release], client)
  assert.deepEqual(writes, [])
})

test('a later target preflight failure prevents every write', async () => {
  let writes = 0
  const client = {
    inspect: async (image) => (image === `${release.repository}@${digest}` ? candidate : null),
    publishVersion: async () => {
      writes += 1
    },
    updateChannel: async () => {
      writes += 1
    },
  }
  await assert.rejects(
    releaseImages([release, { ...release, repository: 'registry.invalid/other' }], client),
    /unavailable/
  )
  assert.equal(writes, 0)
})

for (const conflict of [':1.4.0', ':stable']) {
  test(`conflicting ${conflict} rejects the release without writes`, async () => {
    let writes = 0
    const client = {
      inspect: async (image) => {
        if (image.endsWith(`@${digest}`)) return candidate
        if (image.endsWith(conflict)) return metadata('1.4.0', 'different-content')
        return null
      },
      publishVersion: async () => {
        writes += 1
      },
      updateChannel: async () => {
        writes += 1
      },
    }
    await assert.rejects(releaseImages([release], client), /different content/)
    assert.equal(writes, 0)
  })
}

test('an older release cannot rewind a newer channel', async () => {
  const writes = []
  const client = {
    inspect: async (image) => {
      if (image.endsWith(`@${digest}`)) return candidate
      if (image.endsWith(':stable')) return metadata('1.5.0')
      return metadata('1.4.0')
    },
    publishVersion: async (image) => {
      writes.push(image)
    },
    updateChannel: async (image) => {
      writes.push(image)
    },
  }
  await releaseImages([release], client)
  assert.deepEqual(writes, [])
})

test('invalid inputs never reach registry writes', async () => {
  await Promise.all(
    [
      [{ ...release, digest: 'latest' }, /Expected an immutable sha256 digest/],
      [{ ...release, type: 'unknown' }, /Unknown release type/],
      [{ ...release, latest: 'true' }, /latest requires stable opt-in/],
      [{ ...release, latest: null }, /latest requires stable opt-in/],
    ].map(async ([invalid, error]) => {
      let writes = 0
      const client = {
        inspect: async () => null,
        publishVersion: async () => {
          writes += 1
        },
        updateChannel: async () => {
          writes += 1
        },
      }
      await assert.rejects(releaseImages([invalid], client), error)
      assert.equal(writes, 0)
    })
  )
})

test(
  'a failed version write waits for remaining writes and never updates channels',
  { timeout: 5000 },
  async () => {
    const other = { ...release, repository: 'registry.invalid/other' }
    const images = new Map()
    let finish
    const gate = new Promise((resolve) => {
      finish = resolve
    })
    let channels = 0
    let settled = false
    const client = {
      inspect: async (image) => (image.includes('@') ? candidate : (images.get(image) ?? null)),
      publishVersion: async (image, source) => {
        if (image.startsWith('registry.invalid/app:')) throw new Error('Rejected write')
        await gate
        images.set(image, metadata('1.4.0', source))
      },
      updateChannel: async () => {
        channels += 1
      },
    }
    const result = releaseImages([release, other], client)
    const rejection = assert.rejects(result, AggregateError)
    result.then(
      () => {
        settled = true
      },
      () => {
        settled = true
      }
    )
    await setImmediate()
    try {
      assert.equal(settled, false)
    } finally {
      finish()
    }
    await rejection
    assert.equal(channels, 0)
  }
)

test('retry completes a partially written channel set without replacing the version', async () => {
  const images = new Map([[`${release.repository}@${digest}`, candidate]])
  const writes = []
  let failLatest = true
  const client = {
    inspect: async (image) => images.get(image) ?? null,
    publishVersion: async (image) => {
      writes.push(image)
      images.set(image, metadata('1.4.0'))
    },
    updateChannel: async (image) => {
      if (failLatest && image.endsWith(':latest')) throw new Error('Rejected channel write')
      writes.push(image)
      images.set(image, metadata('1.4.0'))
    },
  }
  await assert.rejects(releaseImages([{ ...release, latest: true }], client), AggregateError)
  failLatest = false
  writes.length = 0
  await releaseImages([{ ...release, latest: true }], client)
  assert.deepEqual(writes, ['registry.invalid/app:latest'])
})
