import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const createDownload = async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'atls-prepare-buildpacks-test-'))
  context.after(() => rm(directory, { recursive: true, force: true }))
  let requests = 0
  const server = createServer((request, response) => {
    requests += 1
    response.writeHead(request.url === '/missing' ? 404 : 200)
    response.end('abc')
  })
  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', resolve)
  })
  context.after(() => {
    server.closeAllConnections()
    return new Promise((resolve, reject) => {
      server.close((error) => {
        if (error) reject(error)
        else resolve()
      })
    })
  })
  return {
    directory,
    url: `http://127.0.0.1:${server.address().port}/package`,
    requests: () => requests,
  }
}
