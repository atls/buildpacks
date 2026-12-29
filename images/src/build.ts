import type { BuildOptions }      from './interfaces.ts'

import { execFile }               from 'node:child_process'
import { spawn }                  from 'node:child_process'
import { randomUUID }             from 'node:crypto'
import { access }                 from 'node:fs/promises'
import { mkdtemp }                from 'node:fs/promises'
import { rm }                     from 'node:fs/promises'
import { writeFile }              from 'node:fs/promises'
import { tmpdir }                 from 'node:os'
import { join }                   from 'node:path'
import { resolve as resolvePath } from 'node:path'
import { promisify }              from 'node:util'

import { downloadPackages }       from '../../buildpacks/index.ts'
import upstream from '../upstream.json' with { type: 'json' }
import { applicationLabels }      from './labels.ts'
import { checkDigest }            from './references.ts'
import { checkRepository }        from './references.ts'
import { registry }               from './registry.ts'
import { releasePlan }            from './versions.ts'

const execute = promisify(execFile)

export const buildImage = async ({
  image,
  latestImage,
  workspace,
  builder,
  buildpack,
  projectPath,
  runImage,
  dockerHost,
  trustExtraBuildpacks = false,
  publish = true,
  exportImage = false,
  buildEnv = '',
  source,
  revision,
  repository,
  releaseType,
  releaseVersion,
  stableLatest = false,
  client = registry,
  environment = process.env,
  pack = 'pack',
  docker = 'docker',
  path = environment.GITHUB_WORKSPACE || process.cwd(),
  temporaryRoot = environment.RUNNER_TEMP || tmpdir(),
}: BuildOptions) => {
  if (projectPath) {
    if (workspace || buildpack)
      throw new Error('A prepared project cannot override its buildpack group')
    path = resolvePath(path, projectPath)
    await access(join(path, 'project.toml'))
  } else if (!buildpack) {
    throw new Error('A Yarn build requires a buildpack, or supply a prepared project path')
  }
  if (!publish && (releaseType || releaseVersion || repository || stableLatest || latestImage)) {
    throw new Error('A local build cannot accept publication inputs')
  }
  if (dockerHost && (publish || !/^unix:\/\/\/[^\r\n\0]+$/.test(dockerHost))) {
    throw new Error('dockerHost requires a Unix socket endpoint and a local build')
  }
  const release = releaseType ? releasePlan(releaseType, releaseVersion || '', stableLatest) : null
  if (exportImage && (!publish || release))
    throw new Error('Image export requires an ordinary publication')
  const labels = applicationLabels(source, revision, release?.version)
  if (labels && projectPath) throw new Error('Application image labels require a Yarn build')
  if (release) {
    checkRepository(repository)
    if (image || latestImage) throw new Error('Release mode cannot accept legacy image tags')
    image = `${repository}:candidate-${randomUUID()}`
  } else if (repository || releaseVersion || stableLatest) {
    throw new Error('Release inputs require a release type')
  }
  if (!image || (publish && !release && !latestImage && !exportImage) || !builder) {
    throw new Error('Pack publication requires both image tags or a release, and a builder')
  }

  let temporaryDirectory: string | undefined

  try {
    const packEnvironment = { ...environment }
    delete packEnvironment.BUILD_ENV
    delete packEnvironment.INPUT_BUILDENV
    if (dockerHost) {
      packEnvironment.DOCKER_HOST = dockerHost
      delete packEnvironment.DOCKER_CONTEXT
    }

    if (buildEnv || labels || exportImage) {
      temporaryDirectory = await mkdtemp(join(temporaryRoot, 'atls-pack-build-'))
    }

    const requirement = buildEnv
      .split('\n')
      .map((line) => line.trim())
      .findLast((line) => line === 'BP_REQUIRE' || line.startsWith('BP_REQUIRE='))
    const requestedExtensions = requirement?.includes('=')
      ? requirement.slice('BP_REQUIRE='.length)
      : requirement && packEnvironment.BP_REQUIRE
    if (publish && !projectPath && requestedExtensions?.trim()) {
      if (!runImage) {
        const { stdout } = await execute(
          pack,
          ['builder', 'inspect', builder, '--depth', '0', '--output', 'json'],
          { env: packEnvironment }
        )
        const descriptor: { remote_info?: { run_images?: Array<{ name: string }> } } =
          JSON.parse(stdout)
        runImage = descriptor.remote_info?.run_images?.[0]?.name
        if (!runImage)
          throw new Error('Builder does not declare a run image for extension publication')
      }
      await execute(docker, ['pull', runImage], { env: packEnvironment })
      const { stdout: manifest } = await execute(
        docker,
        ['buildx', 'imagetools', 'inspect', '--raw', runImage],
        { env: packEnvironment }
      )
      const index: {
        manifests?: Array<{ digest: string; platform?: { os: string; architecture: string } }>
      } = JSON.parse(manifest)
      if (index.manifests) {
        const { stdout: architecture } = await execute(
          docker,
          ['image', 'inspect', '--format', '{{.Architecture}}', runImage],
          { env: packEnvironment }
        )
        const platform = index.manifests.find(
          ({ platform: target }) =>
            target?.os === 'linux' && target.architecture === architecture.trim()
        )
        if (!platform) throw new Error('Run image does not declare a manifest for this platform')
        const runRepository = runImage.split('@')[0].replace(/:[^/:]+$/, '')
        await execute(docker, ['pull', `${runRepository}@${checkDigest(platform.digest)}`], {
          env: packEnvironment,
        })
      }
    }

    const args = ['build', image, '--builder', builder]
    if (!projectPath && buildpack) args.push('--buildpack', buildpack)
    if (labels && temporaryDirectory) {
      const { stdout } = await execute(
        docker,
        ['version', '--format', '{{.Server.Os}}/{{.Server.Arch}}'],
        {
          env: packEnvironment,
        }
      )
      const platform = stdout.trim()
      if (platform !== 'linux/amd64' && platform !== 'linux/arm64') {
        throw new Error('Application image labels require Linux AMD64 or ARM64')
      }
      const {
        files: [labelsPackage],
      } = await downloadPackages({
        directory: temporaryDirectory,
        packages: [upstream.imageLabels[platform]],
      })
      args.push('--buildpack', labelsPackage, '--env', `BP_IMAGE_LABELS=${labels}`)
    }
    args.push('--path', path, '--trust-builder')
    if (trustExtraBuildpacks) args.push('--trust-extra-buildpacks')
    if (runImage) args.push('--run-image', runImage)
    if (dockerHost) args.push('--docker-host', dockerHost)
    if (workspace) args.push('--env', `WORKSPACE=${workspace}`)
    if (!projectPath) args.push('--env', 'SKILLS_NPM_TOKEN')
    if (publish) args.push('--publish')
    if (publish && !release && latestImage) args.push('--tag', latestImage)
    if (exportImage && temporaryDirectory) args.push('--report-output-dir', temporaryDirectory)

    if (buildEnv && temporaryDirectory) {
      const environmentFile = join(temporaryDirectory, 'env')
      await writeFile(environmentFile, buildEnv.endsWith('\n') ? buildEnv : `${buildEnv}\n`, {
        mode: 0o600,
      })
      args.push('--env-file', environmentFile)
    }

    await new Promise<void>((resolve, reject) => {
      const child = spawn(pack, args, { env: packEnvironment, stdio: 'inherit' })

      child.once('error', reject)
      child.once('close', (code, signal) => {
        if (code === 0) {
          resolve()
        } else {
          reject(new Error(`Pack exited with ${signal || `code ${code}`}`))
        }
      })
    })
    if (exportImage && temporaryDirectory) {
      const { stdout } = await execute('yq', [
        '-p',
        'toml',
        '-er',
        '.image.digest',
        join(temporaryDirectory, 'report.toml'),
      ])
      return {
        repository: checkRepository(image.replace(/:[^/:]+$/, '')),
        digest: checkDigest(stdout.trim()),
      }
    }
    if (release) {
      const candidate = await client.inspect(image)
      if (!candidate) throw new Error('Published candidate is unavailable')
      return {
        repository: checkRepository(repository),
        digest: checkDigest(candidate.digest),
        type: release.type,
        version: release.version,
        latest: stableLatest,
      }
    }
    return undefined
  } finally {
    if (temporaryDirectory) {
      await rm(temporaryDirectory, { recursive: true, force: true })
    }
  }
}

export const runBuildAction = async (environment = process.env, options = {}) => {
  if (
    environment.INPUT_STABLELATEST &&
    !['true', 'false'].includes(environment.INPUT_STABLELATEST)
  ) {
    throw new Error('stableLatest must be true or false')
  }
  if (environment.INPUT_PUBLISH && !['true', 'false'].includes(environment.INPUT_PUBLISH)) {
    throw new Error('publish must be true or false')
  }
  if (
    environment.INPUT_TRUSTEXTRABUILDPACKS &&
    !['true', 'false'].includes(environment.INPUT_TRUSTEXTRABUILDPACKS)
  ) {
    throw new Error('trustExtraBuildpacks must be true or false')
  }
  return buildImage({
    image: environment.INPUT_IMAGE,
    latestImage: environment.INPUT_LATESTIMAGE,
    workspace: environment.INPUT_WORKSPACE,
    builder: environment.INPUT_BUILDER || '',
    buildpack: environment.INPUT_BUILDPACK,
    projectPath: environment.INPUT_PATH,
    runImage: environment.INPUT_RUNIMAGE,
    dockerHost: environment.INPUT_DOCKERHOST,
    trustExtraBuildpacks: environment.INPUT_TRUSTEXTRABUILDPACKS === 'true',
    publish: environment.INPUT_PUBLISH !== 'false',
    exportImage: environment.INPUT_EXPORTIMAGE === 'true',
    buildEnv: environment.INPUT_BUILDENV,
    source: environment.INPUT_SOURCE,
    revision: environment.INPUT_REVISION,
    repository: environment.INPUT_REPOSITORY,
    releaseType: environment.INPUT_RELEASETYPE,
    releaseVersion: environment.INPUT_RELEASEVERSION,
    stableLatest: environment.INPUT_STABLELATEST === 'true',
    environment,
    ...options,
  })
}
