import type { PackageOptions } from './interfaces.ts'
import type { PackageResult }  from './interfaces.ts'

import { execFile }            from 'node:child_process'
import { cp }                  from 'node:fs/promises'
import { mkdir }               from 'node:fs/promises'
import { mkdtemp }             from 'node:fs/promises'
import { appendFile }          from 'node:fs/promises'
import { readFile }            from 'node:fs/promises'
import { writeFile }           from 'node:fs/promises'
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
  const run = async (command: string, args: Array<string>) => {
    const operation = execute(command, args, {
      env: environment,
      cwd: root,
      maxBuffer: 8 * 1024 * 1024,
    })
    operation.child.stdin?.end()
    return operation
  }
  const render = (template: string, values: Record<string, string>) =>
    template.replaceAll(/"\$\{([A-Z_]+)\}"/g, (_, key: string) => {
      if (!Object.hasOwn(values, key)) throw new Error(`Unknown package placeholder: ${key}`)
      return JSON.stringify(values[key])
    })
  const stageBuildpack = async (source: string, name: string, ...directories: Array<string>) => {
    const stage = join(output, name)
    const descriptor = await readFile(join(root, source, 'buildpack.toml'), 'utf8')
    await mkdir(stage)
    await writeFile(
      join(stage, 'buildpack.toml'),
      render(descriptor, {
        RELEASE_VERSION: version,
        NODE_BUILDPACK_VERSION: upstream.node.version,
      })
    )
    await Promise.all(
      directories.map(async (entry) =>
        cp(join(root, source, entry), join(stage, entry), { recursive: true }))
    )
    return stage
  }
  const [group, compatibility, workspace, requirements] = await Promise.all([
    stageBuildpack('buildpacks/yarn', 'group'),
    stageBuildpack('buildpacks/yarn/compatibility', 'compatibility', 'bin'),
    stageBuildpack('buildpacks/yarn/workspace', 'workspace', 'bin', 'src'),
    stageBuildpack('extensions/requirements', 'requirements', 'bin'),
  ])
  const template = await readFile(join(root, 'buildpacks/yarn/package.toml'), 'utf8')

  const archives = await Promise.all(
    architectures.map(async (architecture) => {
      const input = join(output, `upstream-${architecture}`)
      await downloadPackages({ directory: input, packages: [upstream.node[architecture]] })
      const config = join(output, `yarn-${architecture}.toml`)
      await writeFile(
        config,
        render(template, {
          BUILDPACK_DIR: group,
          COMPATIBILITY_BUILDPACK_URI: compatibility,
          WORKSPACE_BUILDPACK_URI: workspace,
          REQUIREMENTS_BUILDPACK_URI: requirements,
          NODE_BUILDPACK_URI: join(input, 'node.cnb'),
        })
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
