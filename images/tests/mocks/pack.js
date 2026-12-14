#!/usr/bin/env node
import { readFile, stat, writeFile } from 'node:fs/promises'

const args = process.argv.slice(2)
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
  })
)
if (process.env.PACK_FAIL === '1') process.exitCode = 7
