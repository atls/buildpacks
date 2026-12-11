import type { ImageRegistry } from './interfaces.ts'
import type { ImageRelease }  from './interfaces.ts'
import type { ReleasePlan }   from './interfaces.ts'
import type { ReleaseRecord } from './interfaces.ts'

import { checkDigest }        from './references.ts'
import { checkRepository }    from './references.ts'
import { releasePlan }        from './releases.ts'
import { compareVersions }    from './releases.ts'

const matchesRelease = (current: ImageRelease | null, source: string, plan: ReleasePlan) =>
  current?.source === source && current.version === plan.version && current.type === plan.type

const settleWrites = async <T>(operations: ReadonlyArray<Promise<T>>): Promise<Array<T>> => {
  const results = await Promise.allSettled(operations)
  const errors: Array<unknown> = results.flatMap((result) =>
    result.status === 'rejected' ? [result.reason as unknown] : [])
  if (errors.length) throw new AggregateError(errors, 'Registry writes failed')
  return results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []))
}

export const releaseImages = async (
  releases: ReadonlyArray<ReleaseRecord>,
  client: ImageRegistry
) => {
  if (!Array.isArray(releases)) throw new TypeError('Releases must be an array')
  const repositories = new Set<string>()
  const planned = releases.map((release: ReleaseRecord) => {
    const repository = checkRepository(release.repository)
    if (repositories.has(repository)) throw new Error('Duplicate release repository')
    repositories.add(repository)
    const plan = releasePlan(
      release.type,
      release.version,
      release.latest === undefined ? false : release.latest
    )
    const digest = checkDigest(release.digest)
    return {
      repository,
      source: `${repository}@${digest}`,
      digest,
      exact: `${repository}:${plan.tag}`,
      plan,
    }
  })

  const prepared = await Promise.all(
    planned.map(async (release) => {
      const { source, digest, exact, plan, repository } = release
      const candidate = await client.inspect(source)
      if (candidate?.digest !== digest) throw new Error('Candidate digest is unavailable')
      const existing = await client.inspect(exact)
      if (existing && !matchesRelease(existing.release, source, plan))
        throw new Error('Published version has different content')
      const channels = await Promise.all(
        plan.channels.map(async (channel) => {
          const image = `${repository}:${channel}`
          const current = await client.inspect(image)
          if (!current) return image
          const metadata = current.release
          if (metadata?.type !== plan.type)
            throw new Error('Channel has no compatible release metadata')
          releasePlan(plan.type, metadata.version)
          const comparison = compareVersions(plan.version, metadata.version)
          if (comparison < 0) return null
          if (comparison === 0 && metadata.source !== source)
            throw new Error('Channel version has different content')
          return comparison === 0 ? null : image
        })
      )
      return {
        ...release,
        existing,
        channels: channels.filter((image): image is string => image !== null),
      }
    })
  )

  const published = await settleWrites(
    prepared.map(async (release) => {
      if (!release.existing)
        await client.publishVersion(release.exact, release.source, release.plan)
      const result = await client.inspect(release.exact)
      if (!result || !matchesRelease(result.release, release.source, release.plan))
        throw new Error('Version publication readback failed')
      return { ...release, publishedDigest: checkDigest(result.digest) }
    })
  )

  await settleWrites(
    published.flatMap((release) =>
      release.channels.map(async (channel) => {
        await client.updateChannel(channel, `${release.repository}@${release.publishedDigest}`)
        const result = await client.inspect(channel)
        if (result?.digest !== release.publishedDigest)
          throw new Error('Channel publication readback failed')
      }))
  )
  return published.map(({ exact, publishedDigest, plan, channels }) => ({
    image: exact,
    digest: publishedDigest,
    type: plan.type,
    version: plan.version,
    channels,
  }))
}
