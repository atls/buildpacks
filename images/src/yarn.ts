import { execFile }             from 'node:child_process'
import { promisify }            from 'node:util'

import { readTargets }          from './paths.ts'
import { selectTargetsByPaths } from './paths.ts'

const execute = promisify(execFile)

const isStringArray = (value: unknown): value is Array<string> =>
  Array.isArray(value) && value.every((item: unknown) => typeof item === 'string')

export const selectYarnWorkspaces = async (
  input: unknown,
  changedPaths: ReadonlyArray<string>,
  root: string,
  base: string
) => {
  const targets = readTargets(input).map((target) => {
    if (!('workspace' in target) || typeof target.workspace !== 'string' || !target.workspace) {
      throw new Error('yarn-workspaces targets require an exact workspace name')
    }
    return { ...target, workspace: target.workspace }
  })
  if (!changedPaths.length || !targets.length) return []

  const explicit = new Set(
    selectTargetsByPaths(targets, changedPaths).map(({ imageName }) => imageName)
  )
  if (explicit.size === targets.length) return targets

  const common = targets[0].pathsExclude.filter((pattern) =>
    targets.every(({ pathsExclude }) => pathsExclude.includes(pattern)))
  const env = { ...process.env }
  if (common.length) {
    const { stdout: config } = await execute(
      'corepack',
      ['yarn', 'config', 'get', 'changesetIgnorePatterns', '--json'],
      { cwd: root }
    )
    const configured: unknown = JSON.parse(config)
    if (!isStringArray(configured)) throw new Error('Invalid Yarn changesetIgnorePatterns')
    if (common.some((pattern) => !configured.includes(pattern))) {
      // Yarn splits environment arrays on commas before expanding variable references.
      env.YARN_CHANGESET_IGNORE_PATTERNS = [...new Set([...configured, ...common])]
        .map((pattern, index) => {
          const key = `ATLS_CHANGESET_IGNORE_PATTERN_${index}`
          env[key] = pattern
          return `\${${key}}`
        })
        .join(',')
    }
  }
  const gitConfigCount = Number(env.GIT_CONFIG_COUNT || '0')
  const gitDiffOptions = ['diff.renames', 'core.quotePath']
  env.GIT_CONFIG_COUNT = String(gitConfigCount + gitDiffOptions.length)
  for (const [offset, key] of gitDiffOptions.entries()) {
    env[`GIT_CONFIG_KEY_${gitConfigCount + offset}`] = key
    env[`GIT_CONFIG_VALUE_${gitConfigCount + offset}`] = 'false'
  }

  const { stdout } = await execute(
    'corepack',
    ['yarn', 'workspaces', 'list', `--since=${base}`, '--recursive', '--json'],
    { cwd: root, env }
  )
  const names = new Set<string>()
  for (const line of stdout.split('\n').filter(Boolean)) {
    const entry: unknown = JSON.parse(line)
    if (
      !entry ||
      typeof entry !== 'object' ||
      !('name' in entry) ||
      (typeof entry.name !== 'string' && entry.name !== null)
    ) {
      throw new Error('Invalid Yarn workspace list entry')
    }
    if (entry.name !== null) names.add(entry.name)
  }
  return targets.filter(
    ({ imageName, workspace }) => explicit.has(imageName) || names.has(workspace)
  )
}
