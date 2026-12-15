import type { Snapshot } from './interfaces.ts'
import type { Target }   from './interfaces.ts'

import { posix }         from 'node:path'

import { excludesPath }  from '../paths.ts'

const reachable = (snapshot: Snapshot, workspace: string) => {
  const root = snapshot.roots.get(workspace)
  if (!root) return undefined

  const packages = new Map<string, string>()
  const locations = new Set<string>()
  for (const start of [root, snapshot.projectRoot]) {
    const pending = [start]
    while (pending.length) {
      const key = pending.pop()!
      if (packages.has(key)) continue
      const entry = snapshot.packages.get(key)
      if (!entry) throw new Error('Unresolved package in Yarn PnP data')

      const resolution = snapshot.resolutions.get(entry.locator)
      if (entry.locator && !resolution)
        throw new Error('PnP package is missing from the Yarn lockfile')
      packages.set(key, JSON.stringify([entry.state, resolution]))
      const location = snapshot.locations.get(entry.locator)
      if (location && (location !== '.' || start === root)) locations.add(location)
      pending.push(...entry.dependencies)
    }
  }
  return { packages, locations }
}

const sourceChanged = (
  path: string,
  locations: ReadonlySet<string>,
  reachableLocations: Set<string>
) => {
  let directory = posix.dirname(path)
  while (directory !== '.') {
    if (locations.has(directory)) return reachableLocations.has(directory)
    directory = posix.dirname(directory)
  }
  return reachableLocations.has('.')
}

export const affectedTargets = (
  targets: ReadonlyArray<Target>,
  changedPaths: ReadonlyArray<string>,
  before: Snapshot,
  after: Snapshot
) => {
  if (before.settings !== after.settings) return targets

  const beforeLocations = new Set(before.locations.values())
  const afterLocations = new Set(after.locations.values())
  return targets.filter((target) => {
    const previous = reachable(before, target.workspace)
    const current = reachable(after, target.workspace)
    if (!previous || !current) return true

    if (
      previous.packages.size !== current.packages.size ||
      [...previous.packages].some(([key, value]) => current.packages.get(key) !== value)
    )
      return true

    return changedPaths.some(
      (path) =>
        !excludesPath(target, path) &&
        (sourceChanged(path, beforeLocations, previous.locations) ||
          sourceChanged(path, afterLocations, current.locations))
    )
  })
}
