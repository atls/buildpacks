import { createHash } from 'node:crypto'
import { createWriteStream, constants } from 'node:fs'
import { appendFile, copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { pathToFileURL } from 'node:url'

const downloadTimeout = 300_000

const complete = async (operations) => {
  const results = await Promise.allSettled(operations)
  const failure = results.find((result) => result.status === 'rejected')
  if (failure) throw failure.reason
}

export const preparePackages = async ({ packages, directory }) => {
  if (!directory || !Array.isArray(packages) || packages.length === 0) {
    throw new Error('Provide a package directory and a nonempty packages array')
  }
  const names = new Set()
  for (const entry of packages) {
    if (
      !entry ||
      typeof entry.name !== 'string' ||
      entry.name !== basename(entry.name) ||
      entry.name.includes('\\') ||
      !entry.name.endsWith('.cnb') ||
      names.has(entry.name) ||
      typeof entry.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(entry.sha256)
    ) {
      throw new Error('Each package needs a unique .cnb filename and a SHA-256 checksum')
    }
    const url = new URL(entry.url)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      throw new Error('Packages require an HTTP(S) URL without credentials')
    }
    names.add(entry.name)
  }
  const destination = resolve(directory)
  await mkdir(destination, { recursive: true })
  const temporary = await mkdtemp(join(destination, '.download-'))
  const files = []
  try {
    await complete(
      packages.map(async ({ name, url, sha256 }) => {
        const response = await fetch(url, { signal: AbortSignal.timeout(downloadTimeout) })
        if (!response.ok) {
          await response.body?.cancel()
          throw new Error(`Package download failed with HTTP ${response.status}`)
        }
        const digest = createHash('sha256')
        const file = join(temporary, name)
        await pipeline(
          response.body,
          new Transform({
            transform(chunk, encoding, callback) {
              digest.update(chunk, encoding)
              callback(null, chunk)
            },
          }),
          createWriteStream(file, { flags: 'wx' })
        )
        if (digest.digest('hex') !== sha256) throw new Error(`Checksum mismatch for ${name}`)
      })
    )
    await complete(
      packages.map(async ({ name }) => {
        const target = join(destination, name)
        await copyFile(join(temporary, name), target, constants.COPYFILE_EXCL)
        files.push(target)
      })
    )
    return { directory: destination, files }
  } catch (error) {
    await Promise.all(files.map((file) => rm(file)))
    throw error
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await preparePackages({
    packages: JSON.parse(process.env.INPUT_PACKAGES || 'null'),
    directory: process.env.INPUT_DIRECTORY,
  })
  if (process.env.GITHUB_OUTPUT)
    await appendFile(
      process.env.GITHUB_OUTPUT,
      `directory=${result.directory}\nfiles=${JSON.stringify(result.files)}\n`
    )
}
