import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const pack = fileURLToPath(new URL('../mocks/pack.js', import.meta.url))

export const createPublisher = async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'atls-publish-image-test-'))
  context.after(() => rm(directory, { recursive: true, force: true }))
  const log = join(directory, 'pack.json')
  const buildEnv = 'SYNTHETIC_API_KEY=fixture-not-a-secret'
  return {
    options: {
      image: 'registry.invalid/app:revision',
      latestImage: 'registry.invalid/app:latest',
      workspace: '@example/app',
      builder: 'registry.invalid/builder:24',
      buildpack: 'registry.invalid/buildpack:24',
      buildEnv,
      environment: {
        ...process.env,
        BUILD_ENV: buildEnv,
        SKILLS_NPM_TOKEN: 'synthetic-token',
        PACK_LOG_FILE: log,
      },
      pack,
      path: directory,
      temporaryRoot: directory,
    },
    log,
    readInvocation: async () => JSON.parse(await readFile(log, 'utf8')),
  }
}
