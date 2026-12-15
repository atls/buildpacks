import type { Snapshot } from './interfaces.ts'

import { execFile }      from 'node:child_process'
import { promisify }     from 'node:util'

import { readLock }      from './lock.ts'
import { readPnp }       from './pnp.ts'
import { record }        from './values.ts'
import { stable }        from './values.ts'

const execute = promisify(execFile)

export const readSnapshot = async (directory: string, revision: string): Promise<Snapshot> => {
  const git = async (...args: Array<string>) => {
    const { stdout } = await execute('git', args, {
      cwd: directory,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    })
    return stdout
  }
  const files = await git(
    'ls-tree',
    '--name-only',
    '-z',
    revision,
    '--',
    'package.json',
    'yarn.lock',
    '.pnp.cjs',
    '.pnp.data.json'
  )
  const split = files.split('\0').includes('.pnp.data.json')
  const [manifest, lock, pnp, data] = await Promise.all([
    git('cat-file', 'blob', `${revision}:package.json`),
    git('cat-file', 'blob', `${revision}:yarn.lock`),
    git('cat-file', 'blob', `${revision}:.pnp.cjs`),
    split ? git('cat-file', 'blob', `${revision}:.pnp.data.json`) : undefined,
  ])
  const { packageManager } = record(JSON.parse(manifest))
  if (typeof packageManager !== 'string' || !packageManager.startsWith('yarn@4.')) {
    throw new Error('Expected a Yarn 4 project')
  }
  const graph = readPnp(pnp, data)
  const { metadata, resolutions } = readLock(lock)
  return { ...graph, resolutions, settings: stable([packageManager, metadata, graph.settings]) }
}
