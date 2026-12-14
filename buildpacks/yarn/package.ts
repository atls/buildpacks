import type { PackageOptions } from './interfaces.ts'
import type { PackageResult }  from './interfaces.ts'

import { execFile }            from 'node:child_process'
import { mkdir }               from 'node:fs/promises'
import { mkdtemp }             from 'node:fs/promises'
import { appendFile }          from 'node:fs/promises'
import { readFile }            from 'node:fs/promises'
import { join }                from 'node:path'
import { resolve }             from 'node:path'
import { fileURLToPath }       from 'node:url'
import { pathToFileURL }       from 'node:url'
import { promisify }           from 'node:util'

import { downloadPackages }    from '../index.ts'
import upstream from './upstream.json' with { type: 'json' }

const execute = promisify(execFile)
const root = fileURLToPath(new URL('../../', import.meta.url))

export const createPackage = async ({
  directory,
  version,
  architectures = ['amd64', 'arm64'],
  environment = process.env,
  pack = 'pack',
  regctl = 'regctl',
}: PackageOptions): Promise<PackageResult> => {
  if (
    !directory ||
    !version ||
    !architectures.length ||
    architectures.some((architecture) => !['amd64', 'arm64'].includes(architecture)) ||
    new Set(architectures).size !== architectures.length
  )
    throw new Error('Provide a directory, release version and distinct supported architectures')
  const destination = resolve(directory)
  await mkdir(destination, { recursive: true })
  const output = await mkdtemp(join(destination, 'yarn-'))
  const run = async (command: string, args: Array<string>, env = environment) => {
    const operation = execute(command, args, { env, cwd: root, maxBuffer: 8 * 1024 * 1024 })
    operation.child.stdin?.end()
    return operation
  }
  const variables: NodeJS.ProcessEnv = {
    ...environment,
    RELEASE_VERSION: version,
    NODE_BUILDPACK_VERSION: upstream.node.version,
    TEMPLATE_VARIABLES: [
      'NODE_BUILDPACK_VERSION',
      'NODE_BUILDPACK_URI',
      'COMPATIBILITY_BUILDPACK_URI',
      'WORKSPACE_BUILDPACK_URI',
      'REQUIREMENTS_BUILDPACK_URI',
    ]
      .map((name) => `$${name}`)
      .join(' '),
  }
  const components = [
    { source: 'buildpacks/yarn/compatibility', stage: join(output, 'compatibility') },
    { source: 'buildpacks/yarn/workspace', stage: join(output, 'workspace') },
    { source: 'extensions/requirements', stage: join(output, 'requirements') },
  ]
  await Promise.all(
    components.map(async ({ source, stage }) =>
      run(
        'bash',
        [join(root, 'buildpacks/package.sh'), join(root, source), stage, `${stage}.toml`],
        variables
      ))
  )
  variables.COMPATIBILITY_BUILDPACK_URI = join(output, 'compatibility')
  variables.WORKSPACE_BUILDPACK_URI = join(output, 'workspace')
  variables.REQUIREMENTS_BUILDPACK_URI = join(output, 'requirements')

  const archives = await Promise.all(
    architectures.map(async (architecture) => {
      const input = join(output, `upstream-${architecture}`)
      await downloadPackages({ directory: input, packages: [upstream.node[architecture]] })
      const config = join(output, `yarn-${architecture}.toml`)
      const stage = join(output, `group-${architecture}`)
      await run(
        'bash',
        [join(root, 'buildpacks/package.sh'), join(root, 'buildpacks/yarn'), stage, config],
        {
          ...variables,
          NODE_BUILDPACK_URI: join(input, 'node.cnb'),
        }
      )
      const path = join(output, `yarn-${architecture}.cnb`)
      await run(pack, [
        'buildpack',
        'package',
        path,
        '--config',
        config,
        '--format',
        'file',
        '--target',
        `linux/${architecture}`,
      ])
      await run('bash', [
        join(root, 'buildpacks/verify.sh'),
        path,
        stage,
        ...components.map((component) => component.stage),
      ])
      return { architecture, path }
    })
  )

  if (archives.length === 1) return { directory: output, archives }
  const layout = `ocidir://${join(output, 'oci')}:${version}`
  const references = await Promise.all(
    archives.map(async ({ architecture, path }) => {
      const extracted = join(output, `oci-${architecture}`)
      await mkdir(extracted)
      await run('tar', ['-xf', path, '-C', extracted])
      const index: unknown = JSON.parse(await readFile(join(extracted, 'index.json'), 'utf8'))
      if (
        typeof index !== 'object' ||
        index === null ||
        !('manifests' in index) ||
        !Array.isArray(index.manifests) ||
        index.manifests.length !== 1
      )
        throw new Error('Expected one platform manifest in the buildpack archive')
      const manifest: unknown = index.manifests[0]
      if (
        typeof manifest !== 'object' ||
        manifest === null ||
        !('digest' in manifest) ||
        typeof manifest.digest !== 'string'
      )
        throw new Error('Missing buildpack archive manifest digest')
      return `ocidir://${extracted}@${manifest.digest}`
    })
  )
  await run(regctl, [
    'index',
    'create',
    layout,
    ...references.flatMap((reference) => ['--ref', reference]),
  ])
  return { directory: output, archives, layout }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await createPackage({
    directory: process.argv[2],
    version: process.env.RELEASE_VERSION || '',
  })
  process.stdout.write(`${JSON.stringify(result)}\n`)
  if (process.env.GITHUB_OUTPUT) {
    const outputs = [`directory=${result.directory}`, `archives=${JSON.stringify(result.archives)}`]
    if (result.layout) outputs.push(`layout=${result.layout}`)
    await appendFile(process.env.GITHUB_OUTPUT, `${outputs.join('\n')}\n`)
  }
}
