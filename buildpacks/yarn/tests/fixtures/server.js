import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const rootRequire = createRequire(join(root, 'package.json'))
const selectedRequire = createRequire(join(process.cwd(), 'package.json'))
const otherRequire = createRequire(join(root, 'services/other/package.json'))
const resolves = (require, name) => {
  try {
    require.resolve(name)
    return true
  } catch {
    return false
  }
}
const manifest = JSON.parse(await readFile(join(process.cwd(), 'package.json'), 'utf8'))
const rootManifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const raijinRuntime = rootManifest.dependencies?.['@atls/raijin']
  ? rootRequire('@atls/raijin').runtime
  : null
const built = await readFile(join(process.cwd(), 'built.txt'), 'utf8')

createServer((request, response) => {
  response.setHeader('content-type', 'application/json')
  response.end(
    JSON.stringify({
      name: manifest.name || '<unnamed root>',
      location: relative(root, process.cwd()) || '.',
      built,
      rootRuntime: rootRequire('is-number')(42),
      raijinRuntime,
      selectedRuntime: resolves(selectedRequire, 'ansi-regex'),
      unusedRuntime: resolves(otherRequire, 'is-odd'),
      rootDev: resolves(rootRequire, 'is-even'),
      selectedDev: resolves(selectedRequire, 'is-even'),
      node: process.versions.node,
    })
  )
}).listen(Number(process.env.PORT || 3000), '0.0.0.0')
