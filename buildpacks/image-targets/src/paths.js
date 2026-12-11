/* eslint n/no-unsupported-features/node-builtins: ["error", { "version": ">=24.8.0" }] */
import { posix } from 'node:path'

export const selectTargetsByPaths = (targets, changedPaths) => {
  if (!Array.isArray(targets) || !Array.isArray(changedPaths)) {
    throw new TypeError('Targets and changed paths must be arrays')
  }

  if (changedPaths.some((path) => typeof path !== 'string'))
    throw new TypeError('Changed paths must be strings')
  const imageNames = new Set()
  for (const target of targets) {
    if (
      !target ||
      typeof target.imageName !== 'string' ||
      !target.imageName.split(/[._-]/).every((part) => /^[a-z0-9]+$/.test(part))
    ) {
      throw new TypeError('Target requires a valid imageName')
    }
    if (imageNames.has(target.imageName)) throw new Error('Duplicate imageName')
    imageNames.add(target.imageName)
    for (const key of ['pathsInclude', 'pathsExclude']) {
      if (
        !Array.isArray(target[key]) ||
        target[key].some((pattern) => typeof pattern !== 'string' || !pattern)
      ) {
        throw new TypeError(`${key} must be an array of nonempty patterns`)
      }
    }
  }

  return targets.filter(({ pathsInclude, pathsExclude }) =>
    changedPaths.some(
      (path) =>
        pathsInclude.some((pattern) => posix.matchesGlob(path, pattern)) &&
        !pathsExclude.some((pattern) => posix.matchesGlob(path, pattern))
    )
  )
}
