#!/usr/bin/env node
import { appendFile, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const args = process.argv.slice(2)
if (process.env.PACK_COMMAND_LOG)
  await appendFile(process.env.PACK_COMMAND_LOG, `${JSON.stringify(args)}\n`)
if (args[0] === 'builder') {
  process.stdout.write(
    JSON.stringify({
      remote_info: { run_images: [{ name: 'registry.invalid/run:24' }] },
    })
  )
} else if (args[0] === 'buildx') {
  process.stdout.write(
    JSON.stringify({
      manifests: [
        { digest: `sha256:${'f'.repeat(64)}`, platform: { os: 'linux', architecture: 'arm64' } },
        { digest: `sha256:${'a'.repeat(64)}`, platform: { os: 'linux', architecture: 'amd64' } },
      ],
    })
  )
} else if (args[0] === 'image') {
  process.stdout.write('amd64\n')
} else if (args[0] === 'build') {
  const report = args.indexOf('--report-output-dir')
  if (report >= 0)
    await writeFile(join(args[report + 1], 'report.toml'), process.env.PACK_REPORT || '')
  const index = args.indexOf('--env-file')
  const environmentFile = index < 0 ? undefined : args[index + 1]
  const file = environmentFile ? await stat(environmentFile) : null
  await writeFile(
    process.env.PACK_LOG_FILE,
    JSON.stringify({
      args,
      environmentFile,
      contents: environmentFile ? await readFile(environmentFile, 'utf8') : null,
      permissions: file?.mode.toString(8).slice(-3),
      inheritedBuildEnv: process.env.BUILD_ENV,
      inheritedActionBuildEnv: process.env.INPUT_BUILDENV,
      dockerHost: process.env.DOCKER_HOST,
      dockerContext: process.env.DOCKER_CONTEXT,
    })
  )
  if (process.env.PACK_FAIL === '1') process.exitCode = 7
}
