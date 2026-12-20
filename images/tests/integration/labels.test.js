import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'

import { createProject } from '../../../buildpacks/yarn/tests/builders/project.ts'
import { runBuildAction } from '../../src/build.ts'
import { registry } from '../../src/registry.ts'
import { releaseImages } from '../../src/release.ts'

const execute = promisify(execFile)
const host = process.env.IMAGE_LABELS_REGISTRY
const source = 'https://github.com/example/app'
const revision = '0123456789abcdef0123456789abcdef01234567'
const version = '1.0.0-beta.1'
const prefix = 'org.opencontainers.image.'

test(
  'Yarn application labels survive local build, ordinary publication and candidate promotion',
  {
    skip: !host,
  },
  async (context) => {
    assert.match(host, /^127\.0\.0\.1:[0-9]+$/)
    const root = await mkdtemp(join(tmpdir(), 'atls-oci-labels-'))
    const name = `atls-oci-labels-${randomUUID()}`
    const local = `localhost/${name}:verify`
    const repository = `${host}/${name}`
    const containers = new Set()
    const images = new Set([local])
    const run = async (command, ...args) => (await execute(command, args)).stdout.trim()
    const docker = (...args) => run('docker', ...args)
    const regctl = (...args) => run('regctl', ...args)
    context.after(async () => {
      try {
        if (containers.size) await docker('rm', '--force', ...containers)
        await docker('image', 'rm', '--no-prune', ...images).catch(() => undefined)
        const volumes = (await docker('volume', 'ls', '--filter', `name=${name}`, '-q'))
          .split('\n')
          .filter(Boolean)
        if (volumes.length) await docker('volume', 'rm', ...volumes)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    })

    const checkout = await createProject(root, { target: 'app', cache: 'local', node: 24 })
    const architecture = await docker('version', '--format', '{{.Server.Arch}}')
    assert.ok(['amd64', 'arm64'].includes(architecture))
    const environment = {
      ...process.env,
      GITHUB_WORKSPACE: checkout,
      PACK_HOME: join(root, 'pack'),
      INPUT_BUILDER: 'ghcr.io/atls/builder-base:24-2.0.1',
      INPUT_RUNIMAGE: 'ghcr.io/atls/stack-node:run-24-2.0.1',
      INPUT_BUILDPACK: 'ghcr.io/atls/buildpack-yarn-workspace:2.0.1',
      INPUT_WORKSPACE: '@fixture/app',
      INPUT_TRUSTEXTRABUILDPACKS: 'true',
      INPUT_SOURCE: source,
      INPUT_REVISION: revision,
      INPUT_BUILDENV: [
        'BP_OCI_SOURCE=https://github.com/example/wrong',
        'BP_OCI_REVISION=wrong',
        'BP_OCI_VERSION=99.0.0',
        'BP_IMAGE_LABELS=org.opencontainers.image.source=https://github.com/example/wrong',
      ].join('\n'),
    }
    const build = (inputs) =>
      runBuildAction({ ...environment, ...inputs }, { pack: process.env.IMAGE_LABELS_PACK })
    const verifyLabels = ({ Labels: labels, Env: env }, expectedVersion) => {
      assert.equal(labels[`${prefix}source`], source)
      assert.equal(labels[`${prefix}revision`], revision)
      assert.equal(labels[`${prefix}version`], expectedVersion)
      assert.ok(
        !env.some((entry) => entry.startsWith('BP_OCI_') || entry.startsWith('BP_IMAGE_LABELS='))
      )
    }
    const verifyLaunch = async (image) => {
      const container = await docker('run', '-d', '-p', '127.0.0.1::3000', image)
      containers.add(container)
      const address = await docker('port', container, '3000/tcp')
      const body = await context.waitFor(
        async () => {
          const response = await fetch(`http://${address}`, { signal: AbortSignal.timeout(2000) })
          assert.equal(response.status, 200)
          return response.json()
        },
        { interval: 200, timeout: 30_000 }
      )
      assert.equal(body.built, 'app-built')
    }
    const pull = async (digest) => {
      const image = `${repository}@${digest}`
      await docker('pull', image)
      images.add(image)
      assert.equal(
        await docker('image', 'inspect', '--format', '{{.Architecture}}', image),
        architecture
      )
      return image
    }

    await build({ INPUT_IMAGE: local, INPUT_PUBLISH: 'false' })
    verifyLabels(
      JSON.parse(await docker('image', 'inspect', '--format', '{{json .Config}}', local)),
      ''
    )
    await verifyLaunch(local)

    const published = await build({
      INPUT_IMAGE: `${repository}:main`,
      INPUT_LATESTIMAGE: `${repository}:latest`,
      INPUT_EXPORTIMAGE: 'true',
    })
    const ordinary = await registry.inspect(`${repository}:main`)
    assert.deepEqual(published, { repository, digest: ordinary.digest })
    assert.equal((await registry.inspect(`${repository}:latest`)).digest, ordinary.digest)
    const ordinaryImage = await pull(ordinary.digest)
    verifyLabels(
      JSON.parse(await docker('image', 'inspect', '--format', '{{json .Config}}', ordinaryImage)),
      ''
    )
    await verifyLaunch(ordinaryImage)

    const candidate = await build({
      INPUT_REPOSITORY: repository,
      INPUT_RELEASETYPE: 'beta',
      INPUT_RELEASEVERSION: version,
    })
    const candidateImage = await pull(candidate.digest)
    verifyLabels(
      JSON.parse(await docker('image', 'inspect', '--format', '{{json .Config}}', candidateImage)),
      version
    )
    await verifyLaunch(candidateImage)
    const configDigest = async (ref) =>
      JSON.parse(await regctl('manifest', 'get', '--format', 'raw-body', ref)).config.digest
    const expectedConfig = await configDigest(candidateImage)
    await releaseImages([candidate], registry)
    assert.equal(await configDigest(`${repository}:${version}`), expectedConfig)
    assert.equal(await configDigest(`${repository}:beta`), expectedConfig)
    assert.equal((await registry.inspect(`${repository}:latest`)).digest, ordinary.digest)
  }
)
