/* eslint n/no-unsupported-features/node-builtins: ["error", { "version": ">=24.8.0" }] */
import type { ImageTarget } from './interfaces.ts'

import { posix }            from 'node:path'

function assertTarget(target: unknown): asserts target is ImageTarget {
  if (
    typeof target !== 'object' ||
    target === null ||
    !('imageName' in target) ||
    typeof target.imageName !== 'string' ||
    !target.imageName.split(/[._-]/).every((part) => /^[a-z0-9]+$/.test(part))
  )
    throw new TypeError('Target requires a valid imageName')

  for (const key of ['pathsInclude', 'pathsExclude'] as const) {
    const value: unknown = key in target ? target[key] : undefined
    if (
      !Array.isArray(value) ||
      value.some((pattern: unknown) => typeof pattern !== 'string' || !pattern)
    )
      throw new TypeError(`${key} must be an array of nonempty patterns`)
  }
}

export const readTargets = (targets: unknown) => {
  if (!Array.isArray(targets)) throw new TypeError('Targets must be an array')
  const imageNames = new Set<string>()
  const verified: Array<ImageTarget> = []
  for (const target of targets) {
    assertTarget(target)
    if (imageNames.has(target.imageName)) throw new Error('Duplicate imageName')
    imageNames.add(target.imageName)
    verified.push(target)
  }

  return verified
}

export const excludesPath = ({ pathsExclude }: ImageTarget, path: string) =>
  pathsExclude.some((pattern) => posix.matchesGlob(path, pattern))

export const includesPath = (target: ImageTarget, path: string) =>
  target.pathsInclude.some((pattern) => posix.matchesGlob(path, pattern)) &&
  !excludesPath(target, path)

export const selectTargetsByPaths = (targets: unknown, changedPaths: unknown) => {
  if (!Array.isArray(targets) || !Array.isArray(changedPaths))
    throw new TypeError('Targets and changed paths must be arrays')
  if (changedPaths.some((path: unknown) => typeof path !== 'string'))
    throw new TypeError('Changed paths must be strings')
  return readTargets(targets).filter((target) =>
    changedPaths.some((path: string) => includesPath(target, path)))
}
