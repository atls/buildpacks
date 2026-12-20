import { appendFile } from 'node:fs/promises'

import { runBuildAction } from './src/build.ts'
import { downloadPackages } from '../buildpacks/index.ts'
import { releaseImages } from './src/release.ts'
import { registry } from './src/registry.ts'
import { selectImages } from './src/select.ts'

const environment = process.env
const output = async (name, value) => {
  if (environment.GITHUB_OUTPUT)
    await appendFile(
      environment.GITHUB_OUTPUT,
      `${name}=${typeof value === 'string' ? value : JSON.stringify(value)}\n`
    )
}

switch (environment.INPUT_OPERATION || 'build') {
  case 'select': {
    if (!environment.GITHUB_OUTPUT) throw new Error('Missing GitHub Actions output path')
    const matrix = await selectImages({
      ...environment,
      BASE_SHA: environment.INPUT_BASE,
      TARGETS: environment.INPUT_TARGETS,
      INCLUDE: environment.INPUT_INCLUDE,
      EXCLUDE: environment.INPUT_EXCLUDE,
      SELECTION: environment.INPUT_SELECTION,
    })
    await output('matrix', matrix)
    break
  }
  case 'packages': {
    const result = await downloadPackages({
      packages: JSON.parse(environment.INPUT_PACKAGES || 'null'),
      directory: environment.INPUT_DIRECTORY,
    })
    await output('directory', result.directory)
    await output('files', result.files)
    break
  }
  case 'build': {
    const result = await runBuildAction()
    await output(
      'image',
      result ? `${result.repository}@${result.digest}` : environment.INPUT_IMAGE
    )
    if (result && 'type' in result) await output('release', result)
    break
  }
  case 'release': {
    const releases = await releaseImages(JSON.parse(environment.INPUT_RELEASES || 'null'), registry)
    await output('releases', releases)
    break
  }
  default:
    throw new Error('Unknown image operation')
}
