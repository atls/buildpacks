import type { TestContext } from 'node:test'

import type { Scenario }    from '../interfaces.ts'

import assert               from 'node:assert/strict'
import { execFile }         from 'node:child_process'
import { randomUUID }       from 'node:crypto'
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
const builderFor = (node: number) => process.env[`PACK_SMOKE_BUILDER_${node}`]
const runImageFor = (node: number) => process.env[`PACK_SMOKE_RUN_IMAGE_${node}`]
const lifecycleImage = process.env.PACK_SMOKE_LIFECYCLE_IMAGE
const network = process.env.PACK_SMOKE_NETWORK
const runId = randomUUID()
let directory: string
let archive: string
let architecture: string
let environment: NodeJS.ProcessEnv

before(async () => {
  if (![24, 26].some((node) => builderFor(node) && runImageFor(node))) return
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
  environment = {
    ...process.env,
    DOCKER_CONFIG: join(directory, 'docker'),
    PACK_HOME: join(directory, 'pack'),
    PACK_VOLUME_KEY: runId,
  }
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
  {
    name: 'workspace-local',
    target: 'app',
    cache: 'local',
    globalFolder: '../.yarn/berry',
    node: 24,
  },
  { name: 'workspace-global', target: 'app', cache: 'global', node: 26 },
  { name: 'workspace-unnamed-root', target: 'app', cache: 'global', node: 24, unnamed: true },
  {
    name: 'workspace-root-raijin',
    target: 'app',
    cache: 'global',
    globalFolder: '../.yarn/berry',
    node: 24,
    unnamed: true,
    rootWorkspaceDependency: true,
  },
  { name: 'workspace-cjs-runtime', target: 'app', cache: 'local', node: 24, runtime: 'cjs' },
  {
    name: 'without-extensions',
    target: 'app',
    cache: 'global',
    node: 24,
    extensionCheck: { installed: false },
  },
  {
    name: 'with-extensions',
    target: 'app',
    cache: 'global',
    node: 24,
    extensionCheck: { requested: 'curl, htop,htop graphql-hive', installed: true },
  },
  {
    name: 'extension-prefix-is-not-a-match',
    target: 'app',
    cache: 'global',
    node: 24,
    extensionCheck: { requested: 'nothtop, graphql-hive-extra', installed: false },
  },
  {
    name: 'builder-node-line',
    target: 'app',
    cache: 'global',
    node: 24,
    requestedNode: 26,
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
  const imageName = `atls-pack-smoke-${runId}-${scenario.name}`
  const image = `localhost/${imageName}:test`
  const runImage = runImageFor(scenario.node)
  const docker = async (...args: Array<string>) =>
    execute('docker', args, { env: environment, maxBuffer: 8 * 1024 * 1024 })
  let container: string | undefined
  context.after(async () => {
    if (container) await docker('rm', '--force', container)
    await docker('image', 'rm', '--no-prune', image).catch(() => undefined)
    const { stdout } = await docker(
      'volume',
      'ls',
      '--filter',
      `name=^pack-cache-(localhost_)?${imageName}_test-[0-9a-f]{12}\\.(build|launch|kaniko)$`,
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
    buildEnv: scenario.extensionCheck?.requested
      ? `BP_REQUIRE=${scenario.extensionCheck.requested}`
      : '',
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
  if (scenario.extensionCheck?.installed) {
    const operation = execute(
      'pack',
      [
        'build',
        image,
        '--builder',
        options.builder,
        '--buildpack',
        archive,
        '--path',
        source,
        '--run-image',
        runImage!,
        '--lifecycle-image',
        lifecycleImage!,
        '--env',
        'WORKSPACE=@fixture/app',
        '--env',
        `BP_REQUIRE=${scenario.extensionCheck.requested}`,
        ...(network ? ['--network', network] : []),
      ],
      { env: environment, maxBuffer: 8 * 1024 * 1024 }
    )
    operation.child.stdin?.end()
    await operation
  } else {
    await buildImage(options)
  }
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
  const [imagePlatform, user] = platform.stdout.trim().split(' ')
  assert.equal(imagePlatform, `linux/${architecture}`)
  if (!scenario.extensionCheck?.installed) assert.equal(user, 'heroku')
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
    'tech.atls.buildpacks.yarn.compatibility',
    'heroku/nodejs',
    'tech.atls.buildpacks.yarn.workspace',
    'tech.atls.buildpacks.require-extension',
  ])
  const launch = await docker(
    'run',
    '--detach',
    '--label',
    'purpose=atls-buildpacks-native-check',
    '--publish',
    '127.0.0.1::3000',
    '--env',
    'PORT=3000',
    image
  )
  container = launch.stdout.trim()
  if (scenario.globalFolder) {
    await docker('exec', container, 'sh', '-ec', 'test "$(id -u)" = 1000 && test ! -e /.yarn')
  }
  if (scenario.extensionCheck) {
    const { stdout } = await docker('exec', container, 'id', '-u')
    assert.equal(stdout.trim(), '1000')
    if (scenario.extensionCheck.installed) {
      await docker('exec', container, 'curl', '--version')
      await docker('exec', container, 'htop', '--version')
      await docker('exec', container, 'hive-gateway', '--version')
    } else {
      await docker('exec', container, 'sh', '-c', '! command -v htop && ! command -v hive-gateway')
    }
  }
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
  assert.equal(response.raijinRuntime, scenario.rootWorkspaceDependency ? 'workspace-raijin' : null)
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
    {
      skip:
        !builderFor(scenario.node) ||
        !runImageFor(scenario.node) ||
        (scenario.extensionCheck?.installed && !lifecycleImage),
      timeout: 300_000,
    },
    verifyScenario.bind(undefined, scenario)
  )
