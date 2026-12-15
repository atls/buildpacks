import type { Package } from './interfaces.ts'

import { posix }        from 'node:path'

import { parse }        from 'acorn'

import { array }        from './values.ts'
import { pair }         from './values.ts'
import { record }       from './values.ts'
import { stable }       from './values.ts'

const key = (name: unknown, reference: unknown) => JSON.stringify([name, reference])
const workspacePrefix = 'workspace:'

export const readPnp = (loader: string, data?: string) => {
  const program = parse(loader, { ecmaVersion: 'latest', allowHashBang: true })
  const declarations = program.body.flatMap((statement) =>
    statement.type === 'VariableDeclaration' ? statement.declarations : [])
  const literals = declarations.filter(
    ({ id }) => id.type === 'Identifier' && id.name === 'RAW_RUNTIME_STATE'
  )
  const literal = literals[0]?.init
  const inline =
    literals.length === 1 && literal?.type === 'Literal' && typeof literal.value === 'string'
      ? literal
      : undefined
  if (data === undefined ? !inline : literals.length !== 0)
    throw new Error('Unsupported PnP loader')
  const source = data ?? inline?.value
  if (typeof source !== 'string') throw new Error('Missing PnP data')
  const payload = record(JSON.parse(source))
  const code = inline ? loader.slice(0, inline.start) + loader.slice(inline.end) : loader
  const packages = new Map<string, Package>()
  const roots = new Map<string, string>()
  const locations = new Map<string, string>()
  const exclusions = new Set<string>()
  for (const row of array(payload.fallbackExclusionList)) {
    const [name, references] = pair(row)
    for (const reference of array(references)) exclusions.add(key(name, reference))
  }
  for (const entry of array(payload.dependencyTreeRoots)) {
    const { name, reference } = record(entry)
    if (
      typeof name !== 'string' ||
      typeof reference !== 'string' ||
      !reference.startsWith(workspacePrefix) ||
      roots.has(name)
    )
      throw new Error('Invalid PnP workspace')
    const location = reference.slice(workspacePrefix.length)
    if (
      location !== '.' &&
      (posix.normalize(location) !== location ||
        posix.isAbsolute(location) ||
        location.startsWith('../') ||
        location === '..' ||
        location.endsWith('/') ||
        !location)
    )
      throw new Error('Invalid PnP workspace location')
    roots.set(name, key(name, reference))
    locations.set(`${name}@${reference}`, location)
  }
  for (const row of array(payload.packageRegistryData)) {
    const [name, packagesData] = pair(row)
    if (name !== null && typeof name !== 'string') throw new Error('Invalid PnP package name')
    for (const tuple of array(packagesData)) {
      const [reference, input] = pair(tuple)
      if (name === null ? reference !== null : typeof reference !== 'string') {
        throw new Error('Invalid PnP package reference')
      }
      const id = key(name, reference)
      if (packages.has(id)) throw new Error('Duplicate PnP package')
      const entry = record(input)
      if (typeof entry.packageLocation !== 'string') throw new Error('Invalid PnP package location')
      const dependencies = array(entry.packageDependencies).flatMap((dependency) => {
        const [alias, target] = pair(dependency)
        if (typeof alias !== 'string') throw new Error('Invalid PnP dependency name')
        if (target === null) return []
        const [dependencyName, dependencyReference] =
          typeof target === 'string' ? [alias, target] : pair(target)
        if (typeof dependencyName !== 'string' || typeof dependencyReference !== 'string') {
          throw new Error('Invalid PnP dependency reference')
        }
        return [key(dependencyName, dependencyReference)]
      })
      const base = typeof reference === 'string' ? reference.replace(/^virtual:[^#]+#/, '') : ''
      if (['file:', 'link:', 'portal:'].some((protocol) => base.startsWith(protocol))) {
        throw new Error('Unsupported local Yarn package reference')
      }
      const locator = base === '' ? '' : `${name}@${base}`
      packages.set(id, { locator, state: stable([entry, exclusions.has(id)]), dependencies })
    }
  }
  const projectRoot = key(null, null)
  if (!packages.has(projectRoot) || [...roots.values()].some((root) => !packages.has(root))) {
    throw new Error('Missing PnP workspace in registry')
  }
  const localFields = [
    '__info',
    'dependencyTreeRoots',
    'fallbackExclusionList',
    'packageRegistryData',
  ]
  const settings = Object.fromEntries(
    Object.entries(payload).filter(([field]) => !localFields.includes(field))
  )
  return { packages, roots, locations, projectRoot, settings: stable([code, settings]) }
}
