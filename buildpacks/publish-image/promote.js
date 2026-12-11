import { appendFile } from 'node:fs/promises'

import { promoteImages } from './src/promote.js'

const releases = await promoteImages(JSON.parse(process.env.RELEASES ?? ''))
if (process.env.GITHUB_OUTPUT)
  await appendFile(process.env.GITHUB_OUTPUT, `releases=${JSON.stringify(releases)}\n`)
