import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { access, mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'

import { buildImage, runBuildAction } from '../../src/build.ts'
import { createPublisher } from '../containers/pack.js'

const execute = promisify(execFile)

test('legacy publication passes the selected workspace and both explicit tags to Pack', async (context) => {
  const { options, readInvocation } = await createPublisher(context)
  await buildImage(options)
  const { args } = await readInvocation()
  assert.deepEqual(args.slice(0, 8), [
    'build',
    options.image,
    '--builder',
    options.builder,
    '--buildpack',
    options.buildpack,
    '--path',
    options.path,
  ])
  assert.equal(args[args.indexOf('--env') + 1], 'WORKSPACE=@example/app')
  assert.equal(args[args.indexOf('--tag') + 1], options.latestImage)
  assert.equal(args.filter((argument) => argument === '--tag').length, 1)
  assert.ok(args.includes('--publish'))
  assert.ok(!args.includes('--report-output-dir'))
})

test('ordinary image export returns the Pack digest without a release record', async (context) => {
  const { options, readInvocation } = await createPublisher(context)
  await symlink(options.pack, join(options.path, 'pack'))
  const output = join(options.path, 'github-output')
  const digest = `sha256:${'b'.repeat(64)}`
  await execute(process.execPath, [new URL('../../action.js', import.meta.url).pathname], {
    env: {
      PATH: `${options.path}:${process.env.PATH}`,
      GITHUB_WORKSPACE: options.path,
      GITHUB_OUTPUT: output,
      INPUT_IMAGE: 'localhost:5000/app:revision',
      INPUT_LATESTIMAGE: 'localhost:5000/app:latest',
      INPUT_BUILDER: options.builder,
      INPUT_BUILDPACK: options.buildpack,
      INPUT_WORKSPACE: options.workspace,
      INPUT_EXPORTIMAGE: 'true',
      PACK_LOG_FILE: options.environment.PACK_LOG_FILE,
      PACK_REPORT: `[image]\ndigest = "${digest}"\n`,
    },
  })
  assert.equal(await readFile(output, 'utf8'), `image=localhost:5000/app@${digest}\n`)
  const { args } = await readInvocation()
  await assert.rejects(access(args[args.indexOf('--report-output-dir') + 1]), { code: 'ENOENT' })
})

test('image export can publish just the versioned tag', async (context) => {
  const { options, readInvocation } = await createPublisher(context)
  const digest = `sha256:${'b'.repeat(64)}`
  const result = await buildImage({
    ...options,
    latestImage: undefined,
    exportImage: true,
    environment: { ...options.environment, PACK_REPORT: `[image]\ndigest = "${digest}"\n` },
  })
  const { args } = await readInvocation()
  assert.equal(args[1], options.image)
  assert.ok(args.includes('--publish'))
  assert.ok(!args.includes('--tag'))
  assert.deepEqual(result, { repository: options.image.replace(/:[^/:]+$/, ''), digest })
})

test('an image export cannot fall back to a tag when Pack omits the digest', async (context) => {
  const { options, readInvocation } = await createPublisher(context)
  await assert.rejects(buildImage({ ...options, exportImage: true }))
  const { args } = await readInvocation()
  await assert.rejects(access(args[args.indexOf('--report-output-dir') + 1]), { code: 'ENOENT' })
})

test('build inputs use a private file removed after successful Pack execution', async (context) => {
  const { options, readInvocation } = await createPublisher(context)
  await buildImage(options)
  const invocation = await readInvocation()
  assert.equal(invocation.contents, `${options.buildEnv}\n`)
  assert.equal(invocation.permissions, '600')
  assert.equal(invocation.inheritedBuildEnv, undefined)
  await assert.rejects(access(invocation.environmentFile), { code: 'ENOENT' })
})

test('a failed Pack process reports failure and removes the private build file', async (context) => {
  const { options, readInvocation } = await createPublisher(context)
  await assert.rejects(
    buildImage({ ...options, environment: { ...options.environment, PACK_FAIL: '1' } }),
    /Pack exited with code 7/
  )
  const invocation = await readInvocation()
  await assert.rejects(access(invocation.environmentFile), { code: 'ENOENT' })
})

test('an absent build environment does not create an environment file', async (context) => {
  const { options, readInvocation } = await createPublisher(context)
  await buildImage({ ...options, buildEnv: '' })
  const invocation = await readInvocation()
  assert.equal(invocation.args.includes('--env-file'), false)
  assert.equal(invocation.environmentFile, undefined)
})

test('publication with BP_REQUIRE preloads the run image before Pack starts the build', async (context) => {
  const { options, readInvocation } = await createPublisher(context)
  const commands = join(options.path, 'commands.jsonl')
  await buildImage({
    ...options,
    docker: options.pack,
    buildEnv: 'BP_REQUIRE=htop',
    environment: { ...options.environment, PACK_COMMAND_LOG: commands },
  })
  const calls = (await readFile(commands, 'utf8'))
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  assert.deepEqual(calls.slice(0, -1), [
    ['builder', 'inspect', options.builder, '--depth', '0', '--output', 'json'],
    ['pull', 'registry.invalid/run:24'],
    ['buildx', 'imagetools', 'inspect', '--raw', 'registry.invalid/run:24'],
    ['image', 'inspect', '--format', '{{.Architecture}}', 'registry.invalid/run:24'],
    ['pull', `registry.invalid/run@sha256:${'a'.repeat(64)}`],
  ])
  const invocation = await readInvocation()
  assert.equal(invocation.contents, 'BP_REQUIRE=htop\n')
  assert.equal(
    invocation.args[invocation.args.indexOf('--run-image') + 1],
    'registry.invalid/run:24'
  )
  assert.ok(invocation.args.includes('--publish'))
})

test('local verification passes BP_REQUIRE without invoking Docker pull or publishing', async (context) => {
  const { options, readInvocation } = await createPublisher(context)
  await buildImage({
    ...options,
    docker: 'unexpected-docker-invocation',
    latestImage: undefined,
    publish: false,
    buildEnv: 'BP_REQUIRE=htop',
  })
  const invocation = await readInvocation()
  assert.equal(invocation.contents, 'BP_REQUIRE=htop\n')
  assert.equal(invocation.args.includes('--publish'), false)
})

test('GitHub action inputs reach Pack without exposing INPUT_BUILDENV to its environment', async (context) => {
  const { options, readInvocation } = await createPublisher(context)
  await runBuildAction(
    {
      ...options.environment,
      INPUT_IMAGE: options.image,
      INPUT_LATESTIMAGE: options.latestImage,
      INPUT_WORKSPACE: options.workspace,
      INPUT_BUILDER: options.builder,
      INPUT_BUILDPACK: options.buildpack,
      INPUT_BUILDENV: options.buildEnv,
    },
    { pack: options.pack, path: options.path, temporaryRoot: options.temporaryRoot }
  )
  const invocation = await readInvocation()
  assert.equal(invocation.args[1], options.image)
  assert.equal(invocation.contents, `${options.buildEnv}\n`)
  assert.equal(invocation.inheritedActionBuildEnv, undefined)
  await assert.rejects(access(invocation.environmentFile), { code: 'ENOENT' })
})

test('a legacy call missing its second tag fails before invoking Pack', async (context) => {
  const { options, log } = await createPublisher(context)
  await assert.rejects(buildImage({ ...options, latestImage: '' }), /requires both image tags/)
  await assert.rejects(access(log), { code: 'ENOENT' })
})

test('invalid Yarn application identity is rejected before invoking Pack', async (context) => {
  const { options, log } = await createPublisher(context)
  const source = 'https://github.com/example/app'
  const revision = 'a'.repeat(40)
  await assert.rejects(buildImage({ ...options, source }), /full Git SHA/)
  await assert.rejects(buildImage({ ...options, revision }), /HTTPS URL/)
  await assert.rejects(buildImage({ ...options, source, revision: 'abcdef1' }), /full Git SHA/)
  await assert.rejects(
    buildImage({ ...options, source: 'https://app.example/app\nother=value', revision }),
    /HTTPS URL/
  )
  await assert.rejects(
    buildImage({ ...options, source: 'https://user:pass@app.example/app', revision }),
    /HTTPS URL/
  )
  await assert.rejects(access(log), { code: 'ENOENT' })
})

test('application identity does not override a prepared buildpack group', async (context) => {
  const { options, log } = await createPublisher(context)
  await writeFile(join(options.path, 'project.toml'), '[_]\nschema-version = "0.2"\n')
  await assert.rejects(
    buildImage({
      ...options,
      workspace: undefined,
      buildpack: undefined,
      projectPath: '.',
      source: 'https://github.com/example/app',
      revision: 'a'.repeat(40),
    }),
    /Application image labels require a Yarn build/
  )
  await assert.rejects(access(log), { code: 'ENOENT' })
})

test('release mode builds only a candidate and returns its registry digest', async (context) => {
  const { options, readInvocation } = await createPublisher(context)
  const digest = `sha256:${'a'.repeat(64)}`
  const inspected = []
  const result = await buildImage({
    ...options,
    image: undefined,
    latestImage: undefined,
    repository: 'registry.invalid/app',
    releaseType: 'beta',
    releaseVersion: '1.4.0-beta.1',
    client: {
      inspect: async (image) => {
        inspected.push(image)
        return { digest, release: null, platforms: [] }
      },
    },
  })
  assert.deepEqual(result, {
    repository: 'registry.invalid/app',
    digest,
    type: 'beta',
    version: '1.4.0-beta.1',
    latest: false,
  })
  const { args } = await readInvocation()
  assert.match(args[1], /^registry\.invalid\/app:candidate-/)
  assert.equal(args.includes('--tag'), false)
  assert.deepEqual(inspected, [args[1]])
})

test('an incompatible release version fails before Pack or registry access', async (context) => {
  const { options, log } = await createPublisher(context)
  let inspected = 0
  await assert.rejects(
    buildImage({
      ...options,
      image: undefined,
      latestImage: undefined,
      repository: 'registry.invalid/app',
      releaseType: 'beta',
      releaseVersion: '1.4.0',
      client: {
        inspect: async () => {
          inspected += 1
        },
      },
    }),
    /Version does not match release type/
  )
  await assert.rejects(access(log), { code: 'ENOENT' })
  assert.equal(inspected, 0)
})

test('a prepared project keeps its native group and run image during a local build', async (context) => {
  const { options, readInvocation } = await createPublisher(context)
  const project = join(options.path, 'prepared project')
  await mkdir(project)
  await writeFile(join(project, 'project.toml'), '[_]\nschema-version = "0.2"\n')
  await runBuildAction(
    {
      ...options.environment,
      INPUT_IMAGE: 'local/app:check',
      INPUT_PATH: 'prepared project',
      INPUT_RUNIMAGE: `registry.invalid/run@sha256:${'b'.repeat(64)}`,
      INPUT_TRUSTEXTRABUILDPACKS: 'true',
      INPUT_BUILDER: options.builder,
      INPUT_BUILDENV: 'BUILD_SETTING=from-action',
      INPUT_PUBLISH: 'false',
    },
    { pack: options.pack, path: options.path, temporaryRoot: options.temporaryRoot }
  )
  const { args, contents } = await readInvocation()
  assert.equal(args[1], 'local/app:check')
  assert.equal(args[args.indexOf('--path') + 1], project)
  assert.equal(
    args[args.indexOf('--run-image') + 1],
    `registry.invalid/run@sha256:${'b'.repeat(64)}`
  )
  assert.equal(args[args.indexOf('--builder') + 1], options.builder)
  assert.equal(args.includes('--buildpack'), false)
  assert.equal(args.includes('--env'), false)
  assert.equal(args.includes('--publish'), false)
  assert.equal(args.includes('--tag'), false)
  assert.equal(args.includes('--docker-host'), false)
  assert.ok(args.includes('--trust-builder'))
  assert.ok(args.includes('--trust-extra-buildpacks'))
  assert.equal(contents, 'BUILD_SETTING=from-action\n')
})

test('a local build uses the same explicit Docker socket for Pack and the lifecycle', async (context) => {
  const { options, readInvocation } = await createPublisher(context)
  const dockerHost = 'unix:///tmp/other-docker.sock'
  await runBuildAction(
    {
      ...options.environment,
      DOCKER_HOST: 'unix:///var/run/docker.sock',
      DOCKER_CONTEXT: 'unrelated',
      INPUT_IMAGE: options.image,
      INPUT_WORKSPACE: options.workspace,
      INPUT_BUILDER: options.builder,
      INPUT_BUILDPACK: options.buildpack,
      INPUT_PUBLISH: 'false',
      INPUT_DOCKERHOST: dockerHost,
    },
    { pack: options.pack, path: options.path, temporaryRoot: options.temporaryRoot }
  )
  const invocation = await readInvocation()
  assert.equal(invocation.dockerHost, dockerHost)
  assert.equal(invocation.dockerContext, undefined)
  assert.equal(invocation.args[invocation.args.indexOf('--docker-host') + 1], dockerHost)
})

test('an explicit Docker endpoint rejects registry publication and non-Unix endpoints', async (context) => {
  const { options, log } = await createPublisher(context)
  await assert.rejects(
    buildImage({ ...options, dockerHost: 'unix:///tmp/other-docker.sock' }),
    /dockerHost requires a Unix socket endpoint and a local build/
  )
  await assert.rejects(
    buildImage({
      ...options,
      latestImage: undefined,
      publish: false,
      dockerHost: 'tcp://localhost:2375',
    }),
    /dockerHost requires a Unix socket endpoint and a local build/
  )
  await assert.rejects(access(log), { code: 'ENOENT' })
})

test('a prepared project publishes a candidate through the existing release contract', async (context) => {
  const { options, readInvocation } = await createPublisher(context)
  await writeFile(join(options.path, 'project.toml'), '[_]\nschema-version = "0.2"\n')
  const digest = `sha256:${'c'.repeat(64)}`
  const release = await buildImage({
    ...options,
    image: undefined,
    latestImage: undefined,
    workspace: undefined,
    buildpack: undefined,
    projectPath: '.',
    runImage: 'registry.invalid/run:pinned',
    repository: 'registry.invalid/prepared',
    releaseType: 'stable',
    releaseVersion: '2.0.0',
    client: { inspect: async () => ({ digest }) },
  })
  assert.deepEqual(release, {
    repository: 'registry.invalid/prepared',
    digest,
    type: 'stable',
    version: '2.0.0',
    latest: false,
  })
  const { args } = await readInvocation()
  assert.ok(args.includes('--publish'))
  assert.equal(args.includes('--buildpack'), false)
  assert.equal(args.includes('--tag'), false)
})

test('mixed prepared and Yarn inputs fail without starting Pack', async (context) => {
  const { options, log } = await createPublisher(context)
  await assert.rejects(
    buildImage({ ...options, projectPath: '.' }),
    /cannot override its buildpack group/
  )
  await assert.rejects(access(log), { code: 'ENOENT' })
})

test('a missing prepared descriptor fails without starting Pack', async (context) => {
  const { options, log } = await createPublisher(context)
  await assert.rejects(
    buildImage({ ...options, projectPath: '.', workspace: undefined, buildpack: undefined }),
    { code: 'ENOENT' }
  )
  await assert.rejects(access(log), { code: 'ENOENT' })
})

test('local builds reject release and channel inputs before starting Pack', async (context) => {
  const { options, log } = await createPublisher(context)
  await assert.rejects(
    buildImage({ ...options, publish: false }),
    /cannot accept publication inputs/
  )
  await assert.rejects(
    buildImage({ ...options, publish: false, latestImage: undefined, releaseType: 'stable' }),
    /cannot accept publication inputs/
  )
  await assert.rejects(access(log), { code: 'ENOENT' })
})

test('the prepared-project action exposes the local image for subsequent verification', async (context) => {
  const { options, readInvocation } = await createPublisher(context)
  await writeFile(join(options.path, 'project.toml'), '[_]\nschema-version = "0.2"\n')
  await symlink(options.pack, join(options.path, 'pack'))
  const output = join(options.path, 'github-output')
  await execute(process.execPath, [new URL('../../action.js', import.meta.url).pathname], {
    env: {
      PATH: `${options.path}:${process.env.PATH}`,
      GITHUB_WORKSPACE: options.path,
      GITHUB_OUTPUT: output,
      INPUT_IMAGE: 'local/app:check',
      INPUT_PATH: '.',
      INPUT_BUILDER: options.builder,
      INPUT_PUBLISH: 'false',
      PACK_LOG_FILE: options.environment.PACK_LOG_FILE,
    },
  })
  assert.equal(await readFile(output, 'utf8'), 'image=local/app:check\n')
  const { args } = await readInvocation()
  assert.equal(args.includes('--publish'), false)
  assert.equal(args.includes('--buildpack'), false)
})
