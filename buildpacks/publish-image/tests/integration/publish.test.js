import assert from 'node:assert/strict'
import { access } from 'node:fs/promises'
import { test } from 'node:test'

import { publishImage, runAction } from '../../publish.js'
import { createPublisher } from '../containers/pack.js'

test('legacy publication passes the selected workspace and both explicit tags to Pack', async (context) => {
  const { options, readInvocation } = await createPublisher(context)
  await publishImage(options)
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
})

test('build inputs use a private file removed after successful Pack execution', async (context) => {
  const { options, readInvocation } = await createPublisher(context)
  await publishImage(options)
  const invocation = await readInvocation()
  assert.equal(invocation.contents, `${options.buildEnv}\n`)
  assert.equal(invocation.permissions, '600')
  assert.equal(invocation.inheritedBuildEnv, undefined)
  await assert.rejects(access(invocation.environmentFile), { code: 'ENOENT' })
})

test('a failed Pack process reports failure and removes the private build file', async (context) => {
  const { options, readInvocation } = await createPublisher(context)
  await assert.rejects(
    publishImage({ ...options, environment: { ...options.environment, PACK_FAIL: '1' } }),
    /Pack exited with code 7/
  )
  const invocation = await readInvocation()
  await assert.rejects(access(invocation.environmentFile), { code: 'ENOENT' })
})

test('an absent build environment does not create an environment file', async (context) => {
  const { options, readInvocation } = await createPublisher(context)
  await publishImage({ ...options, buildEnv: '' })
  const invocation = await readInvocation()
  assert.equal(invocation.args.includes('--env-file'), false)
  assert.equal(invocation.environmentFile, undefined)
})

test('GitHub action inputs reach Pack without exposing INPUT_BUILDENV to its environment', async (context) => {
  const { options, readInvocation } = await createPublisher(context)
  await runAction(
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
  await assert.rejects(publishImage({ ...options, latestImage: '' }), /requires both image tags/)
  await assert.rejects(access(log), { code: 'ENOENT' })
})

test('release mode builds only a candidate and returns its registry digest', async (context) => {
  const { options, readInvocation } = await createPublisher(context)
  const digest = `sha256:${'a'.repeat(64)}`
  const inspected = []
  const result = await publishImage({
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
    publishImage({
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
