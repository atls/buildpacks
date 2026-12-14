import type { ReleaseType } from './interfaces.ts'

export const releaseTypes = {
  'pre-alpha': { prerelease: 'pre-alpha', channel: 'pre-alpha', latest: false },
  alpha: { prerelease: 'alpha', channel: 'alpha', latest: false },
  'pre-beta': { prerelease: 'pre-beta', channel: 'pre-beta', latest: false },
  beta: { prerelease: 'beta', channel: 'beta', latest: false },
  stable: { prerelease: null, channel: 'stable', latest: true },
} as const

const number = '(0|[1-9][0-9]*)'
const versionPattern = new RegExp(
  `^${number}\\.${number}\\.${number}(?:-([0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*))?(?:\\+([0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*))?$`
)

export const readVersion = (version: string) => {
  if (typeof version !== 'string') throw new TypeError('Release version must be a string')
  const match = version.match(versionPattern)
  if (!match) throw new Error('Invalid release version')
  const prerelease = match.at(4)?.split('.') ?? []
  if (prerelease.some((part) => /^\d+$/.test(part) && part.length > 1 && part.startsWith('0'))) {
    throw new Error('Invalid numeric prerelease identifier')
  }
  return { core: match.slice(1, 4).map(BigInt), prerelease }
}

export const releasePlan = (type: string, version: string, latest = false) => {
  if (!Object.hasOwn(releaseTypes, type)) throw new Error('Unknown release type')
  const rule = releaseTypes[type as ReleaseType]
  const parsed = readVersion(version)
  if (
    rule.prerelease === null
      ? parsed.prerelease.length !== 0
      : parsed.prerelease[0] !== rule.prerelease
  ) {
    throw new Error('Version does not match release type')
  }
  if (typeof latest !== 'boolean' || (latest && !rule.latest))
    throw new Error('latest requires stable opt-in')
  const tag = version.replace('+', '_')
  if (tag.length > 128) throw new Error('Release version exceeds the registry tag length')
  return {
    type: type as ReleaseType,
    version,
    tag,
    channels: latest ? [rule.channel, 'latest'] : [rule.channel],
  }
}

export const compareVersions = (left: string, right: string) => {
  const a = readVersion(left)
  const b = readVersion(right)
  for (const index of [0, 1, 2]) {
    if (a.core[index] !== b.core[index]) return a.core[index] > b.core[index] ? 1 : -1
  }
  if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0
  if (a.prerelease.length === 0) return 1
  if (b.prerelease.length === 0) return -1
  for (const index of Array.from(
    { length: Math.max(a.prerelease.length, b.prerelease.length) },
    (_, value) => value
  )) {
    const x = a.prerelease.at(index)
    const y = b.prerelease.at(index)
    if (x === y) continue
    if (x === undefined || y === undefined) return x === undefined ? -1 : 1
    const nx = /^\d+$/.test(x)
    const ny = /^\d+$/.test(y)
    if (nx && ny) return BigInt(x) > BigInt(y) ? 1 : -1
    if (nx !== ny) return nx ? -1 : 1
    return x > y ? 1 : -1
  }
  return 0
}
