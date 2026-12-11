import { spawn } from 'node:child_process'
import { appendFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { releasePlan } from './src/releases.ts'
import { registry } from './src/registry.ts'
import { checkDigest, checkRepository } from './src/references.ts'

export const publishImage = async ({
  image,
  latestImage,
  workspace,
  builder,
  buildpack,
  buildEnv = '',
  repository,
  releaseType,
  releaseVersion,
  stableLatest = false,
  client = registry,
  environment = process.env,
  pack = 'pack',
  path = environment.GITHUB_WORKSPACE || process.cwd(),
  temporaryRoot = environment.RUNNER_TEMP || tmpdir(),
}) => {
  const release = releaseType ? releasePlan(releaseType, releaseVersion, stableLatest) : null
  if (release) {
    checkRepository(repository)
    if (image || latestImage) throw new Error('Release mode cannot accept legacy image tags')
    image = `${repository}:candidate-${randomUUID()}`
  } else if (repository || releaseVersion || stableLatest) {
    throw new Error('Release inputs require a release type')
  }
  if (!image || (!release && !latestImage) || !workspace || !builder || !buildpack) {
    throw new Error('Pack publication requires both image tags, workspace, builder, and buildpack')
  }

  let temporaryDirectory

  try {
    const args = [
      'build',
      image,
      '--builder',
      builder,
      '--buildpack',
      buildpack,
      '--path',
      path,
      '--env',
      `WORKSPACE=${workspace}`,
      '--env',
      'SKILLS_NPM_TOKEN',
      '--publish',
      '--trust-builder',
    ]
    if (!release) args.push('--tag', latestImage)

    if (buildEnv) {
      temporaryDirectory = await mkdtemp(join(temporaryRoot, 'atls-pack-build-'))
      const environmentFile = join(temporaryDirectory, 'env')
      await writeFile(environmentFile, buildEnv.endsWith('\n') ? buildEnv : `${buildEnv}\n`, {
        mode: 0o600,
      })
      args.push('--env-file', environmentFile)
    }

    const packEnvironment = { ...environment }
    delete packEnvironment.BUILD_ENV
    delete packEnvironment.INPUT_BUILDENV

    await new Promise((resolve, reject) => {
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
    if (release) {
      const candidate = await client.inspect(image)
      if (!candidate) throw new Error('Published candidate is unavailable')
      return {
        repository,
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

export const runAction = async (environment = process.env, options = {}) => {
  if (
    environment.INPUT_STABLELATEST &&
    !['true', 'false'].includes(environment.INPUT_STABLELATEST)
  ) {
    throw new Error('stableLatest must be true or false')
  }
  return publishImage({
    image: environment.INPUT_IMAGE,
    latestImage: environment.INPUT_LATESTIMAGE,
    workspace: environment.INPUT_WORKSPACE,
    builder: environment.INPUT_BUILDER,
    buildpack: environment.INPUT_BUILDPACK,
    buildEnv: environment.INPUT_BUILDENV,
    repository: environment.INPUT_REPOSITORY,
    releaseType: environment.INPUT_RELEASETYPE,
    releaseVersion: environment.INPUT_RELEASEVERSION,
    stableLatest: environment.INPUT_STABLELATEST === 'true',
    environment,
    ...options,
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const release = await runAction()
  if (release && process.env.GITHUB_OUTPUT)
    await appendFile(process.env.GITHUB_OUTPUT, `release=${JSON.stringify(release)}\n`)
}
