import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const createPublisher = async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'atls-publish-image-test-'))
  context.after(() => rm(directory, { recursive: true, force: true }))
  const pack = join(directory, 'pack.mjs')
  const log = join(directory, 'pack.json')
  const buildEnv = 'SYNTHETIC_API_KEY=fixture-not-a-secret'
  const script = await readFile(new URL('../mocks/pack.mjs', import.meta.url), 'utf8')
  await writeFile(pack, `#!/usr/bin/env node\n${script}`)
  await chmod(pack, 0o700)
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
