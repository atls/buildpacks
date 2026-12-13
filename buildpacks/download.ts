import type { TransformCallback } from 'node:stream'

import type { PackageSource }     from './interfaces.ts'

import { createHash }             from 'node:crypto'
import { createWriteStream }      from 'node:fs'
import { constants }              from 'node:fs'
import { copyFile }               from 'node:fs/promises'
import { mkdir }                  from 'node:fs/promises'
import { mkdtemp }                from 'node:fs/promises'
import { rm }                     from 'node:fs/promises'
import { basename }               from 'node:path'
import { join }                   from 'node:path'
import { resolve }                from 'node:path'
import { Transform }              from 'node:stream'
import { pipeline }               from 'node:stream/promises'

const downloadTimeout = 300_000

const complete = async (operations: Array<Promise<unknown>>) => {
  const results = await Promise.allSettled(operations)
  const failure = results.find((result) => result.status === 'rejected')
  if (failure) throw failure.reason
}

export const downloadPackages = async ({
  packages,
  directory,
}: {
  packages: unknown
  directory?: string
}) => {
  if (!directory || !Array.isArray(packages) || packages.length === 0) {
    throw new Error('Provide a package directory and a nonempty packages array')
  }
  const names = new Set()
  const sources: Array<PackageSource> = []
  for (const value of packages) {
    const entry: unknown = value
    if (
      typeof entry !== 'object' ||
      entry === null ||
      !('name' in entry) ||
      typeof entry.name !== 'string' ||
      entry.name !== basename(entry.name) ||
      entry.name.includes('\\') ||
      !entry.name.endsWith('.cnb') ||
      names.has(entry.name) ||
      !('sha256' in entry) ||
      typeof entry.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(entry.sha256)
    ) {
      throw new Error('Each package needs a unique .cnb filename and a SHA-256 checksum')
    }
    if (!('url' in entry) || typeof entry.url !== 'string')
      throw new Error('Packages require an HTTP(S) URL without credentials')
    const url = new URL(entry.url)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      throw new Error('Packages require an HTTP(S) URL without credentials')
    }
    names.add(entry.name)
    sources.push({ name: entry.name, url: entry.url, sha256: entry.sha256 })
  }
  const destination = resolve(directory)
  await mkdir(destination, { recursive: true })
  const temporary = await mkdtemp(join(destination, '.download-'))
  const files: Array<string> = []
  try {
    await complete(
      sources.map(async ({ name, url, sha256 }) => {
        const response = await fetch(url, { signal: AbortSignal.timeout(downloadTimeout) })
        if (!response.ok) {
          await response.body?.cancel()
          throw new Error(`Package download failed with HTTP ${response.status}`)
        }
        if (!response.body) throw new Error('Package download has no body')
        const digest = createHash('sha256')
        const file = join(temporary, name)
        await pipeline(
          response.body,
          new Transform({
            transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback) {
              digest.update(chunk)
              callback(null, chunk)
            },
          }),
          createWriteStream(file, { flags: 'wx' })
        )
        if (digest.digest('hex') !== sha256) throw new Error(`Checksum mismatch for ${name}`)
      })
    )
    await complete(
      sources.map(async ({ name }) => {
        const target = join(destination, name)
        await copyFile(join(temporary, name), target, constants.COPYFILE_EXCL)
        files.push(target)
      })
    )
    return { directory: destination, files }
  } catch (error) {
    await Promise.all(files.map(async (file) => rm(file)))
    throw error
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}
