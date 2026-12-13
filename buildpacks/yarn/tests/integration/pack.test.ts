import type { TestContext } from 'node:test'

import type { Scenario }    from '../interfaces.ts'

import assert               from 'node:assert/strict'
import { execFile }         from 'node:child_process'
import { mkdtemp }          from 'node:fs/promises'
import { mkdir }            from 'node:fs/promises'
import { readFile }         from 'node:fs/promises'
import { rm }               from 'node:fs/promises'
import { writeFile }        from 'node:fs/promises'
import { tmpdir }           from 'node:os'
import { join }             from 'node:path'
import { dirname }          from 'node:path'
import { before }           from 'node:test'
import { after }            from 'node:test'
import { test }             from 'node:test'
import { promisify }        from 'node:util'

import { buildImage }       from '../../../../images/index.ts'
import { createProject }    from '../builders/project.ts'
import { packageBuildpack } from '../containers/pack.ts'

const execute = promisify(execFile)
const builder = process.env.PACK_SMOKE_BUILDER
const builderFor = (node: number) => process.env[`PACK_SMOKE_BUILDER_${node}`] || builder
const runImage = process.env.PACK_SMOKE_RUN_IMAGE
let directory: string
let archive: string
let architecture: string
let environment: NodeJS.ProcessEnv

before(async () => {
  if ((!builderFor(24) && !builderFor(26)) || !runImage) return
  directory = await mkdtemp(join(tmpdir(), 'atls-native-yarn-'))
  await mkdir(join(directory, 'docker'))
  const { stdout: buildx } = await execute('docker', [
    'info',
    '--format',
    '{{range .ClientInfo.Plugins}}{{if eq .Name "buildx"}}{{.Path}}{{end}}{{end}}',
  ])
  const client = {
    auths: {},
    ...(buildx.trim() ? { cliPluginsExtraDirs: [dirname(buildx.trim())] } : {}),
  }
  await writeFile(join(directory, 'docker/config.json'), JSON.stringify(client))
  environment = { ...process.env, DOCKER_CONFIG: join(directory, 'docker') }
  delete environment.SKILLS_NPM_TOKEN
  const result = await packageBuildpack(join(directory, 'packages'), environment)
  archive = result.archive
  architecture = result.architecture
})

after(async () => {
  if (directory) await rm(directory, { recursive: true, force: true })
})

const scenarios: Array<Scenario> = [
  { name: 'root-local', target: 'root', cache: 'local', node: 24 },
  { name: 'root-global', target: 'root', cache: 'global', node: 26, unnamed: true },
  { name: 'workspace-local', target: 'app', cache: 'local', node: 24 },
  { name: 'workspace-global', target: 'app', cache: 'global', node: 26 },
  { name: 'workspace-unnamed-root', target: 'app', cache: 'global', node: 24, unnamed: true },
  { name: 'workspace-cjs-runtime', target: 'app', cache: 'local', node: 24, runtime: 'cjs' },
  {
    name: 'builder-node-line',
    target: 'app',
    cache: 'global',
    node: 24,
    requestedNode: 26,
    builderNode: 24,
  },
  { name: 'workspace-warm-cache', target: 'app', cache: 'global', node: 26, repeat: true },
  { name: 'workspace-no-start', target: 'app', cache: 'global', node: 24, noStart: true },
  { name: 'workspace-no-build', target: 'app', cache: 'global', node: 24, noBuild: true },
  { name: 'workspace-failed-build', target: 'app', cache: 'global', node: 24, failBuild: true },
]

const verifyScenario = async (scenario: Scenario, context: TestContext) => {
  const source = await createProject(join(directory, scenario.name), scenario)
  const original = await readFile(join(source, 'package.json'), 'utf8')
  const originalYarn = await readFile(join(source, '.yarnrc.yml'), 'utf8')
  const originalLock = await readFile(join(source, 'yarn.lock'), 'utf8')
  const image = `localhost/torinasakura-buildpacks-native:${scenario.name}`
  const container = `torinasakura-buildpacks-native-${scenario.name}`
  const docker = async (...args: Array<string>) =>
    execute('docker', args, { env: environment, maxBuffer: 8 * 1024 * 1024 })
  let started = false
  context.after(async () => {
    if (started) await docker('rm', '--force', container)
    await docker('image', 'rm', '--no-prune', image).catch(() => undefined)
    const { stdout } = await docker(
      'volume',
      'ls',
      '--filter',
      `name=pack-cache-localhost_torinasakura-buildpacks-native_${scenario.name}-`,
      '--format',
      '{{.Name}}'
    )
    const volumes = stdout.trim().split('\n').filter(Boolean)
    if (volumes.length) await docker('volume', 'rm', ...volumes)
  })
  const options = {
    image,
    builder: builderFor(scenario.node)!,
    buildpack: archive,
    workspace: scenario.target === 'root' ? undefined : '@fixture/app',
    path: source,
    runImage,
    publish: false,
    trustExtraBuildpacks: true,
    environment,
    buildEnv: scenario.builderNode ? `ATLS_NODE_MAJOR=${scenario.builderNode}` : '',
  }
  if (scenario.noStart || scenario.failBuild) {
    const reason = scenario.noStart
      ? 'Selected workspace has no start script'
      : 'fixture build failed'
    await assert.rejects(
      execute(
        process.execPath,
        [new URL('../../../../images/action.js', import.meta.url).pathname],
        {
          env: {
            ...environment,
            INPUT_OPERATION: 'build',
            INPUT_IMAGE: image,
            INPUT_BUILDER: builderFor(scenario.node),
            INPUT_BUILDPACK: archive,
            INPUT_WORKSPACE: '@fixture/app',
            GITHUB_WORKSPACE: source,
            INPUT_RUNIMAGE: runImage,
            INPUT_PUBLISH: 'false',
            INPUT_TRUSTEXTRABUILDPACKS: 'true',
          },
          maxBuffer: 16 * 1024 * 1024,
        }
      ),
      (error: unknown) =>
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 1 &&
        'stdout' in error &&
        (String(error.stdout).includes(reason) ||
          ('stderr' in error && String(error.stderr).includes(reason)))
    )
    await assert.rejects(docker('image', 'inspect', image), (error: Error) =>
      String(error).includes('No such image'))
    return
  }
  await buildImage(options)
  if (scenario.repeat) await buildImage(options)
  assert.equal(await readFile(join(source, 'package.json'), 'utf8'), original)
  assert.equal(await readFile(join(source, '.yarnrc.yml'), 'utf8'), originalYarn)
  assert.equal(await readFile(join(source, 'yarn.lock'), 'utf8'), originalLock)
  const platform = await docker(
    'image',
    'inspect',
    '--format',
    '{{.Os}}/{{.Architecture}} {{.Config.User}}',
    image
  )
  assert.equal(platform.stdout.trim(), `linux/${architecture} heroku`)
  const labels = await docker(
    'image',
    'inspect',
    '--format',
    '{{ index .Config.Labels "io.buildpacks.build.metadata" }}',
    image
  )
  const metadata: unknown = JSON.parse(labels.stdout)
  assert.ok(
    metadata &&
      typeof metadata === 'object' &&
      'buildpacks' in metadata &&
      Array.isArray(metadata.buildpacks)
  )
  const ids = metadata.buildpacks.map((entry: unknown) => {
    assert.ok(entry && typeof entry === 'object' && 'id' in entry)
    return entry.id
  })
  assert.deepEqual(ids, [
    'tech.atls.buildpacks.yarn-compatibility',
    'heroku/nodejs',
    'tech.atls.buildpacks.yarn-workspace',
    'tech.atls.buildpacks.require-extension',
  ])
  await docker(
    'run',
    '--detach',
    '--name',
    container,
    '--label',
    'purpose=atls-buildpacks-native-check',
    '--publish',
    '127.0.0.1::3000',
    '--env',
    'PORT=3000',
    image
  )
  started = true
  const { stdout: port } = await docker('port', container, '3000/tcp')
  const response = await context.waitFor(
    async () => {
      const result = await fetch(`http://${port.trim()}`, { signal: AbortSignal.timeout(2_000) })
      assert.equal(result.status, 200)
      const body: unknown = await result.json()
      assert.ok(body && typeof body === 'object' && !Array.isArray(body))
      return body as Record<string, unknown>
    },
    { interval: 200, timeout: 30_000 }
  )
  assert.ok(response)
  const rootName = scenario.unnamed ? '<unnamed root>' : '@fixture/root'
  assert.equal(response.name, scenario.target === 'root' ? rootName : '@fixture/app')
  const built = scenario.noBuild ? 'prebuilt' : 'app-built'
  assert.equal(response.built, scenario.target === 'root' ? 'root-built' : built)
  assert.equal(response.rootRuntime, true)
  assert.equal(response.selectedRuntime, scenario.target === 'app')
  assert.equal(response.unusedRuntime, false)
  assert.equal(response.rootDev, false)
  assert.equal(response.selectedDev, false)
  assert.equal(Number(String(response.node).split('.')[0]), scenario.node)
  await docker('stop', '--time', '5', container)
  const state = await docker(
    'inspect',
    '--format',
    '{{.State.Running}} {{.State.OOMKilled}} {{.State.ExitCode}}',
    container
  )
  const [running, oom, exitCode] = state.stdout.trim().split(' ')
  assert.equal(running, 'false')
  assert.equal(oom, 'false')
  assert.match(exitCode, /^[0-9]+$/)
  assert.notEqual(exitCode, '137')
}

for (const scenario of scenarios)
  test(
    scenario.name,
    { skip: !builderFor(scenario.node) || !runImage, timeout: 300_000 },
    verifyScenario.bind(undefined, scenario)
  )
