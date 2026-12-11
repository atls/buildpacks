import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'

import { releaseImages } from '../../src/release.ts'
import { registry } from '../../src/registry.ts'

const execute = promisify(execFile)

test(
  'real registry preserves exact versions and rejects stale or conflicting promotion',
  {
    skip: !process.env.IMAGE_RELEASE_REGISTRY,
  },
  async (context) => {
    const host = process.env.IMAGE_RELEASE_REGISTRY
    const endpoint = URL.parse(`http://${host}`)
    if (!endpoint || !['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname)) {
      throw new Error('Registry integration tests require a loopback test registry')
    }
    const root = await mkdtemp(join(tmpdir(), 'atls-release-registry-'))
    const repository = `${host}/release-test-${randomUUID()}`
    const candidate = `${repository}:candidate`
    let created = false
    context.after(async () => {
      try {
        if (created) await execute('docker', ['image', 'rm', candidate])
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    })
    const archive = join(root, 'candidate.tar')
    const push = async () => {
      await execute('docker', ['save', '--output', archive, candidate])
      await execute('skopeo', [
        'copy',
        '--dest-tls-verify=false',
        `docker-archive:${archive}`,
        `docker://${candidate}`,
      ])
    }
    await writeFile(join(root, 'Dockerfile'), 'FROM scratch\nCOPY marker /marker\n')
    await writeFile(join(root, 'marker'), 'first')
    await execute('docker', ['build', '--platform', 'linux/arm64', '--tag', candidate, root])
    created = true
    await push()
    const first = await registry.inspect(candidate)
    const release = { repository, digest: first.digest, type: 'stable', version: '1.4.0' }
    await releaseImages([release], registry)
    const stable = await registry.inspect(`${repository}:stable`)
    const exact = await registry.inspect(`${repository}:1.4.0`)
    assert.equal(stable.digest, exact.digest)
    assert.equal(await registry.inspect(`${repository}:latest`), null)
    await releaseImages([release], registry)
    assert.equal((await registry.inspect(`${repository}:1.4.0`)).digest, exact.digest)

    await writeFile(join(root, 'marker'), 'second')
    await execute('docker', ['build', '--platform', 'linux/arm64', '--tag', candidate, root])
    await push()
    const second = await registry.inspect(candidate)
    await assert.rejects(
      releaseImages([{ ...release, digest: second.digest }], registry),
      /different content/
    )
    assert.equal((await registry.inspect(`${repository}:1.4.0`)).digest, exact.digest)
    await releaseImages([{ ...release, digest: second.digest, version: '1.3.0' }], registry)
    assert.equal((await registry.inspect(`${repository}:stable`)).digest, stable.digest)
    await releaseImages(
      [{ ...release, digest: second.digest, version: '1.5.0', latest: true }],
      registry
    )
    assert.equal(
      (await registry.inspect(`${repository}:latest`)).digest,
      (await registry.inspect(`${repository}:1.5.0`)).digest
    )
    await execute('docker', ['build', '--platform', 'linux/amd64', '--tag', candidate, root])
    await push()
    const amd64 = await registry.inspect(candidate)
    await execute('docker', [
      'buildx',
      'imagetools',
      'create',
      '--tag',
      `${repository}:multi`,
      `${repository}@${second.digest}`,
      `${repository}@${amd64.digest}`,
    ])
    const multi = await registry.inspect(`${repository}:multi`)
    await releaseImages(
      [{ repository, digest: multi.digest, type: 'beta', version: '2.0.0-beta.1' }],
      registry
    )
    const beta = await registry.inspect(`${repository}:beta`)
    assert.deepEqual([...beta.platforms].sort(), ['linux/amd64', 'linux/arm64'])
    assert.equal(
      (await registry.inspect(`${repository}:stable`)).digest,
      (await registry.inspect(`${repository}:1.5.0`)).digest
    )
  }
)
