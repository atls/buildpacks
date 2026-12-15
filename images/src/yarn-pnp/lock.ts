import { parseSyml } from '@yarnpkg/parsers'

import { record }    from './values.ts'
import { stable }    from './values.ts'

export const readLock = (text: string) => {
  const parsed = record(parseSyml(text))
  const metadataKey = '__metadata'
  const metadata = record(parsed[metadataKey])
  const { version } = metadata
  if (
    (typeof version !== 'string' && typeof version !== 'number') ||
    !/^\d+$/.test(String(version))
  ) {
    throw new Error('Unsupported Yarn lockfile')
  }

  const entries = new Map<string, Record<string, unknown>>()
  const descriptors = new Map<string, string>()
  for (const [descriptorsKey, value] of Object.entries(parsed)) {
    if (descriptorsKey === metadataKey) continue
    const entry = record(value)
    if (typeof entry.resolution !== 'string') throw new Error('Missing Yarn resolution')
    const previous = entries.get(entry.resolution)
    if (previous && stable(previous) !== stable(entry)) throw new Error('Ambiguous Yarn resolution')
    entries.set(entry.resolution, entry)
    for (const descriptor of descriptorsKey.split(', ')) {
      if (descriptors.has(descriptor)) throw new Error('Duplicate Yarn descriptor')
      descriptors.set(descriptor, entry.resolution)
    }
  }

  const resolutions = new Map<string, string>()
  for (const [locator, entry] of entries) {
    const dependencies = Object.entries(record(entry.dependencies ?? {})).map(([name, range]) => {
      if (typeof range !== 'string') throw new Error('Invalid Yarn dependency range')
      return [name, descriptors.get(`${name}@${range}`)]
    })
    resolutions.set(locator, stable([entry, Object.fromEntries(dependencies)]))
  }
  return { metadata, resolutions }
}
