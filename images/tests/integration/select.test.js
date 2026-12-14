import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { access, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'

import { selectImages } from '../../index.ts'

const execute = promisify(execFile)
const actionDirectory = fileURLToPath(new URL('../../', import.meta.url))
const repositoryRoot = dirname(actionDirectory)
const yarnPath = join(repositoryRoot, '.yarn/releases/yarn.js')

test('action selects configured targets from committed file changes', async (context) => {
  const root = await mkdtemp(join(tmpdir(), 'atls-image-paths-'))
  context.after(async () => rm(root, { recursive: true, force: true }))
  const environment = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))
  )
  const git = (...args) => execute('git', args, { cwd: root, env: environment })
  await git('init', '-b', 'master')
  await writeFile(join(root, 'README.md'), 'before')
  await git('add', '.')
  await git(
    '-c',
    'user.name=ATLS Test',
    '-c',
    'user.email=test@example.invalid',
    'commit',
    '-m',
    'base'
  )
  const base = (await git('rev-parse', 'HEAD')).stdout.trim()
  await mkdir(join(root, 'api'))
  await writeFile(join(root, 'api', 'app.js'), 'change')
  await git('add', '.')
  await git(
    '-c',
    'user.name=ATLS Test',
    '-c',
    'user.email=test@example.invalid',
    'commit',
    '-m',
    'change'
  )
  const output = join(root, 'output')
  const targets = [
    { workspace: 'api', imageName: 'api', pathsInclude: ['api/**'], pathsExclude: ['**/*.md'] },
  ]
  assert.deepEqual(
    await selectImages({
      GITHUB_WORKSPACE: root,
      BASE_SHA: base,
      TARGETS: JSON.stringify(targets),
    }),
    targets
  )
  await execute(process.execPath, [join(actionDirectory, 'action.js')], {
    cwd: root,
    env: {
      ...environment,
      GITHUB_WORKSPACE: root,
      GITHUB_OUTPUT: output,
      INPUT_OPERATION: 'select',
      INPUT_BASE: base,
      INPUT_TARGETS: JSON.stringify(targets),
    },
  })
  assert.deepEqual(JSON.parse((await readFile(output, 'utf8')).slice('matrix='.length)), targets)

  const emptyOutput = join(root, 'empty-output')
  const head = (await git('rev-parse', 'HEAD')).stdout.trim()
  await execute(process.execPath, [join(actionDirectory, 'action.js')], {
    cwd: root,
    env: {
      ...environment,
      GITHUB_WORKSPACE: root,
      GITHUB_OUTPUT: emptyOutput,
      INPUT_OPERATION: 'select',
      INPUT_BASE: head,
      INPUT_TARGETS: JSON.stringify(targets),
    },
  })
  assert.deepEqual(JSON.parse((await readFile(emptyOutput, 'utf8')).slice('matrix='.length)), [])
  await git('mv', 'api/app.js', 'moved.js')
  await git(
    '-c',
    'user.name=ATLS Test',
    '-c',
    'user.email=test@example.invalid',
    'commit',
    '-m',
    'rename'
  )
  const renamedOutput = join(root, 'renamed-output')
  await execute(process.execPath, [join(actionDirectory, 'action.js')], {
    cwd: root,
    env: {
      ...environment,
      GITHUB_WORKSPACE: root,
      GITHUB_OUTPUT: renamedOutput,
      INPUT_OPERATION: 'select',
      INPUT_BASE: head,
      INPUT_TARGETS: JSON.stringify(targets),
    },
  })
  assert.deepEqual(
    JSON.parse((await readFile(renamedOutput, 'utf8')).slice('matrix='.length)),
    targets
  )
  await git('mv', 'moved.js', 'api/app.js')
  await git(
    '-c',
    'user.name=ATLS Test',
    '-c',
    'user.email=test@example.invalid',
    'commit',
    '-m',
    'restore path'
  )
  const beforeDeletion = (await git('rev-parse', 'HEAD')).stdout.trim()
  await git('rm', 'api/app.js')
  await git(
    '-c',
    'user.name=ATLS Test',
    '-c',
    'user.email=test@example.invalid',
    'commit',
    '-m',
    'delete'
  )
  const deletedOutput = join(root, 'deleted-output')
  await execute(process.execPath, [join(actionDirectory, 'action.js')], {
    cwd: root,
    env: {
      ...environment,
      GITHUB_WORKSPACE: root,
      GITHUB_OUTPUT: deletedOutput,
      INPUT_OPERATION: 'select',
      INPUT_BASE: beforeDeletion,
      INPUT_TARGETS: JSON.stringify(targets),
    },
  })
  assert.deepEqual(
    JSON.parse((await readFile(deletedOutput, 'utf8')).slice('matrix='.length)),
    targets
  )
})

test('action selects changed dependents and delegates include/exclude globs to Yarn', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'atls-image-targets-fixture-'))
  const root = join(directory, 'project')
  const inheritedIndex = join(directory, 'inherited.index')

  await writeFile(inheritedIndex, 'fixture must not write here')

  const fixtureEnvironment = Object.fromEntries(
    Object.entries({ ...process.env, GIT_INDEX_FILE: inheritedIndex }).filter(
      ([name]) => !name.startsWith('GIT_')
    )
  )
  const git = (args) =>
    execute('git', args, {
      cwd: root,
      env: fixtureEnvironment,
    })

  context.after(async () => rm(directory, { recursive: true, force: true }))

  await mkdir(root)

  await Promise.all(
    ['core', 'app', 'site'].map(async (workspace) =>
      mkdir(join(root, 'packages', workspace), { recursive: true })
    )
  )

  await writeFile(
    join(root, '.yarnrc.yml'),
    `yarnPath: ${JSON.stringify(yarnPath)}\nnodeLinker: node-modules\n`
  )
  await writeFile(
    join(root, 'package.json'),
    JSON.stringify({
      name: 'fixture',
      private: true,
      packageManager: 'yarn@4.14.1',
      workspaces: ['packages/*'],
    })
  )
  await writeFile(join(root, 'packages/core/package.json'), JSON.stringify({ name: '@demo/core' }))
  await writeFile(
    join(root, 'packages/app/package.json'),
    JSON.stringify({
      name: '@demo/app',
      dependencies: { '@demo/core': 'workspace:*' },
      scripts: { start: 'node app.js' },
    })
  )
  await writeFile(
    join(root, 'packages/site/package.json'),
    JSON.stringify({
      name: '@demo/site',
      scripts: { start: 'node site.js' },
    })
  )

  await execute('yarn', ['install'], {
    cwd: root,
    env: { ...fixtureEnvironment, YARN_ENABLE_IMMUTABLE_INSTALLS: 'false' },
  })
  await rm(join(root, 'node_modules'), { recursive: true, force: true })
  await rm(join(root, '.yarn', 'install-state.gz'), { force: true })
  await assert.rejects(access(join(root, 'node_modules', '.yarn-state.yml')), { code: 'ENOENT' })
  await git(['init', '-b', 'master'])
  await git(['add', '.'])
  await git([
    '-c',
    'user.name=ATLS Test',
    '-c',
    'user.email=test@example.invalid',
    'commit',
    '-m',
    'base',
  ])
  const { stdout: base } = await git(['rev-parse', 'HEAD'])

  await writeFile(join(root, 'packages/core/changed.txt'), 'changed\n')
  assert.deepEqual(await selectImages({ GITHUB_WORKSPACE: root, INCLUDE: '@demo/app' }), [
    { workspace: '@demo/app', imageName: 'demo-app' },
  ])

  const select = async ({ baseSha = base.trim(), include = '', exclude = '' } = {}) => {
    const output = join(directory, 'action-output.txt')
    await writeFile(output, '')
    await execute(process.execPath, [join(actionDirectory, 'action.js')], {
      cwd: root,
      env: {
        ...fixtureEnvironment,
        INPUT_OPERATION: 'select',
        INPUT_BASE: baseSha,
        GITHUB_WORKSPACE: root,
        GITHUB_OUTPUT: output,
        INPUT_INCLUDE: include,
        INPUT_EXCLUDE: exclude,
      },
    })

    const contents = await readFile(output, 'utf8')

    return JSON.parse(contents.slice('matrix='.length))
  }

  assert.deepEqual(await select(), [{ workspace: '@demo/app', imageName: 'demo-app' }])
  assert.deepEqual(await select({ include: '@demo/*' }), [
    { workspace: '@demo/app', imageName: 'demo-app' },
    { workspace: '@demo/site', imageName: 'demo-site' },
  ])
  assert.deepEqual(await select({ exclude: '@demo/site' }), [
    { workspace: '@demo/app', imageName: 'demo-app' },
  ])
  assert.deepEqual(await select({ baseSha: '', include: '@demo/*' }), [
    { workspace: '@demo/app', imageName: 'demo-app' },
    { workspace: '@demo/site', imageName: 'demo-site' },
  ])
  assert.deepEqual(await select({ baseSha: '', include: 'packages/app' }), [
    { workspace: '@demo/app', imageName: 'demo-app' },
  ])
  await assert.rejects(select({ baseSha: '' }), {
    message: /requires a nonzero comparison SHA/,
  })
  await assert.rejects(select({ baseSha: '0'.repeat(40) }), {
    message: /requires a nonzero comparison SHA/,
  })
  await assert.rejects(select({ include: '@demo/*', exclude: '@demo/site' }), {
    message: /include and exclude cannot be combined/,
  })
  assert.equal(await readFile(inheritedIndex, 'utf8'), 'fixture must not write here')
})
