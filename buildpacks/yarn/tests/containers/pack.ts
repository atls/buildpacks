import { createPackage } from '../../package.ts'

export const packageBuildpack = async (directory: string, environment: NodeJS.ProcessEnv) => {
  if (!['x64', 'arm64'].includes(process.arch))
    throw new Error('Unsupported native test architecture')
  const architecture = process.arch === 'x64' ? 'amd64' : 'arm64'
  if (environment.PACK_SMOKE_BUILDPACK)
    return { archive: environment.PACK_SMOKE_BUILDPACK, architecture }
  const result = await createPackage({
    directory,
    version: '2.0.0-test.1',
    architectures: [architecture],
    environment,
  })
  return { archive: result.archives[0].path, architecture }
}
