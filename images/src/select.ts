import type { Workspace }         from './interfaces.ts'
import type { WorkspaceManifest } from './interfaces.ts'

import { execFile }               from 'node:child_process'
import { readFile }               from 'node:fs/promises'
import { join }                   from 'node:path'
import { promisify }              from 'node:util'

import { selectTargetsByPaths }   from './paths.ts'
import { resolveImageTargets }    from './targets.ts'

const execute = promisify(execFile)

const readWorkspace = (line: string): Workspace => {
  const value: unknown = JSON.parse(line)
  if (
    typeof value !== 'object' ||
    value === null ||
    !('location' in value) ||
    typeof value.location !== 'string'
  )
    throw new Error('Invalid Yarn workspace location')
  const dependencies: unknown =
    'workspaceDependencies' in value ? value.workspaceDependencies : undefined
  if (
    dependencies !== undefined &&
    (!Array.isArray(dependencies) ||
      dependencies.some((entry: unknown) => typeof entry !== 'string'))
  )
    throw new Error('Invalid Yarn workspace dependencies')
  return {
    location: value.location,
    workspaceDependencies: dependencies as Array<string> | undefined,
  }
}

const readManifest = (contents: string): WorkspaceManifest => {
  const value: unknown = JSON.parse(contents)
  if (typeof value !== 'object' || value === null) throw new Error('Invalid workspace manifest')
  const name = 'name' in value && typeof value.name === 'string' ? value.name : undefined
  const scripts: unknown = 'scripts' in value ? value.scripts : undefined
  return {
    name,
    scripts:
      typeof scripts === 'object' && scripts !== null && !Array.isArray(scripts)
        ? (scripts as Record<string, unknown>)
        : undefined,
  }
}

export const selectImages = async (environment: NodeJS.ProcessEnv = process.env) => {
  const root = environment.GITHUB_WORKSPACE || process.cwd()
  const base = environment.BASE_SHA
  const graph = environment.DEPENDENCY_GRAPH
  if (graph && (graph !== 'yarn-pnp' || !environment.TARGETS)) {
    throw new Error('dependencyGraph supports yarn-pnp only with explicit targets')
  }
  if (environment.TARGETS) {
    if (
      !base ||
      ![40, 64].includes(base.length) ||
      !/^[a-f0-9]+$/.test(base) ||
      /^0+$/.test(base)
    ) {
      throw new Error('Path selection requires a nonzero comparison SHA')
    }
    if (environment.INCLUDE || environment.EXCLUDE)
      throw new Error('targets cannot be combined with legacy filters')
    const targets: unknown = JSON.parse(environment.TARGETS)
    const head = graph
      ? (
          await execute('git', ['rev-parse', '--verify', 'HEAD^{commit}'], { cwd: root })
        ).stdout.trim()
      : 'HEAD'
    const { stdout } = await execute(
      'git',
      [
        'diff',
        '--name-only',
        '-z',
        '--no-renames',
        '--no-ext-diff',
        '--no-textconv',
        base,
        head,
        '--',
      ],
      {
        cwd: root,
        encoding: 'utf8',
      }
    )
    const changedPaths = stdout.split('\0').filter(Boolean)
    if (graph) {
      const { selectByDependencyGraph } = await import('./yarn-pnp/select.ts')
      return selectByDependencyGraph(targets, changedPaths, root, base, head)
    }
    return selectTargetsByPaths(targets, changedPaths)
  }
  const include = (environment.INCLUDE || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
  const exclude = (environment.EXCLUDE || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)

  if (include.length > 0 && exclude.length > 0) {
    throw new Error('include and exclude cannot be combined')
  }

  const allMode = include.length > 0 || exclude.length > 0

  if (!allMode && (!base || /^0+$/.test(base))) {
    throw new Error('Changed-workspace selection requires a nonzero comparison SHA')
  }

  const listWorkspaces = async (...options: Array<string>): Promise<Array<Workspace>> => {
    const { stdout } = await execute('yarn', ['workspaces', 'list', '--json', ...options], {
      cwd: root,
      encoding: 'utf8',
    })

    return stdout.split('\n').filter(Boolean).map(readWorkspace)
  }

  const workspaces = await listWorkspaces('--verbose')
  const changedLocations = allMode
    ? []
    : (await listWorkspaces(`--since=${base}`)).map(({ location }) => location)
  let explicitLocations

  if (allMode) {
    const flags = [
      ...include.flatMap((glob) => ['--include', glob]),
      ...exclude.flatMap((glob) => ['--exclude', glob]),
    ]
    const { stdout } = await execute(
      'yarn',
      ['workspaces', 'foreach', '--all', '--dry-run', ...flags, 'exec', 'node'],
      { cwd: root, encoding: 'utf8' }
    )
    const [heading, ...selection] = stdout.trimEnd().split('\n')

    if (heading !== 'Option --all is set; selecting all workspaces') {
      throw new Error('Unexpected Yarn workspace selection output')
    }

    const knownLocations = new Set(workspaces.map(({ location }) => location))
    const excludedLocations = new Set()

    for (const line of selection) {
      const match = line.match(
        /^Excluding (.+) because it (?:doesn't match the --include filter|matches the --exclude filter)$/
      )

      if (!match || !knownLocations.has(match[1])) {
        throw new Error('Unexpected Yarn workspace selection output')
      }

      excludedLocations.add(match[1])
    }

    explicitLocations = workspaces
      .map(({ location }) => location)
      .filter((location) => !excludedLocations.has(location))
  }
  const manifests = new Map<string, WorkspaceManifest>(
    await Promise.all(
      workspaces.map(
        async ({ location }) =>
          [
            location,
            readManifest(await readFile(join(root, location, 'package.json'), 'utf8')),
          ] as const
      )
    )
  )
  return resolveImageTargets({
    workspaces,
    changedLocations,
    explicitLocations,
    manifests,
  })
}
