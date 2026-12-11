import { appendFile } from 'node:fs/promises'

import { releaseImages } from './src/release.ts'
import { registry } from './src/registry.ts'

const releases = await releaseImages(JSON.parse(process.env.RELEASES ?? ''), registry)
if (process.env.GITHUB_OUTPUT)
  await appendFile(process.env.GITHUB_OUTPUT, `releases=${JSON.stringify(releases)}\n`)
