import type { Target }     from './interfaces.ts'

import { excludesPath }    from '../paths.ts'
import { includesPath }    from '../paths.ts'
import { readTargets }     from '../paths.ts'
import { affectedTargets } from './impact.ts'
import { readSnapshot }    from './snapshot.ts'

const resolutionFiles = new Set(['yarn.lock', '.pnp.cjs', '.pnp.data.json'])

function assertWorkspace(target: unknown): asserts target is Target {
  if (
    !target ||
    typeof target !== 'object' ||
    !('workspace' in target) ||
    typeof target.workspace !== 'string' ||
    !target.workspace
  ) {
    throw new Error('yarn-pnp targets require an exact workspace name')
  }
}

export const selectByDependencyGraph = async (
  input: unknown,
  changedPaths: ReadonlyArray<string>,
  directory: string,
  before: string,
  after: string
) => {
  const targets = readTargets(input).map((target) => {
    assertWorkspace(target)
    return target
  })
  const source = changedPaths.filter((path) => !resolutionFiles.has(path))
  const explicit = targets.filter((target) => source.some((path) => includesPath(target, path)))
  const remaining = targets.filter(
    (target) =>
      !explicit.includes(target) && changedPaths.some((path) => !excludesPath(target, path))
  )
  if (!remaining.length) return explicit
  if (changedPaths.includes('.pnp.loader.mjs')) {
    const global = new Set([
      ...explicit,
      ...remaining.filter((target) => !excludesPath(target, '.pnp.loader.mjs')),
    ])
    return targets.filter((target) => global.has(target))
  }

  let affected
  try {
    const [base, head] = await Promise.all([
      readSnapshot(directory, before),
      readSnapshot(directory, after),
    ])
    affected = affectedTargets(remaining, changedPaths, base, head)
  } catch {
    process.stderr.write('Yarn dependency graph could not be verified; selecting conservatively.\n')
    affected = remaining
  }
  const selected = new Set([...explicit, ...affected])
  return targets.filter((target) => selected.has(target))
}
