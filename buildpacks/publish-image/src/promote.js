import { releasePlan, compareVersions } from './releases.ts'
import {
  registry,
  checkDigest,
  checkRepository,
  sourceAnnotation,
  versionAnnotation,
  typeAnnotation,
} from './registry.js'

export const promoteImages = async (releases, client = registry) => {
  if (!Array.isArray(releases)) throw new TypeError('Releases must be an array')
  const writes = []
  const repositories = new Set()
  for await (const release of releases) {
    const repository = checkRepository(release.repository)
    if (repositories.has(repository)) throw new Error('Duplicate release repository')
    repositories.add(repository)
    const plan = releasePlan(release.type, release.version, release.latest ?? false)
    const digest = checkDigest(release.digest)
    const source = `${repository}@${digest}`
    const candidate = await client.inspect(source)
    if (!candidate || candidate.digest !== digest)
      throw new Error('Candidate digest is unavailable')
    const exact = `${repository}:${plan.tag}`
    const existing = await client.inspect(exact)
    if (
      existing &&
      (existing.annotations?.[sourceAnnotation] !== source ||
        existing.annotations?.[versionAnnotation] !== plan.version ||
        existing.annotations?.[typeAnnotation] !== plan.type)
    ) {
      throw new Error('Published version has different content')
    }
    const channels = []
    for await (const channel of plan.channels) {
      const image = `${repository}:${channel}`
      const current = await client.inspect(image)
      if (current) {
        const annotations = current.annotations ?? {}
        if (annotations[typeAnnotation] !== plan.type || !annotations[versionAnnotation])
          throw new Error('Channel has no compatible release metadata')
        releasePlan(plan.type, annotations[versionAnnotation])
        const comparison = compareVersions(plan.version, annotations[versionAnnotation])
        if (comparison < 0) continue
        if (comparison === 0 && annotations[sourceAnnotation] !== source)
          throw new Error('Channel version has different content')
        if (comparison === 0) continue
      }
      channels.push(image)
    }
    writes.push({ exact, source, plan, existing, channels })
  }

  for await (const write of writes) {
    if (!write.existing) await client.version(write.exact, write.source, write.plan)
    const published = await client.inspect(write.exact)
    if (
      !published ||
      published.annotations?.[sourceAnnotation] !== write.source ||
      published.annotations?.[versionAnnotation] !== write.plan.version ||
      published.annotations?.[typeAnnotation] !== write.plan.type
    ) {
      throw new Error('Version publication readback failed')
    }
    write.published = `${write.exact.slice(0, write.exact.lastIndexOf(':'))}@${checkDigest(published.digest)}`
  }
  for await (const write of writes) {
    for await (const channel of write.channels) {
      await client.tag(channel, write.published)
      const result = await client.inspect(channel)
      if (result?.digest !== write.published.split('@')[1])
        throw new Error('Channel publication readback failed')
    }
  }
  return writes.map(({ exact, published, plan, channels }) => ({
    image: exact,
    digest: published.split('@')[1],
    type: plan.type,
    version: plan.version,
    channels,
  }))
}
