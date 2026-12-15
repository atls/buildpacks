import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const execute = promisify(execFile)
const action = fileURLToPath(new URL('../../action.js', import.meta.url))
const yarn = fileURLToPath(new URL('../../../.yarn/releases/yarn.js', import.meta.url))

const setup = async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'atls-native-selection-'))
  context.after(() => rm(directory, { recursive: true, force: true }))
  const root = join(directory, 'project')
  const output = join(directory, 'output')
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) =>
        !name.startsWith('GIT_') &&
        !name.startsWith('YARN_') &&
        name !== 'NODE_OPTIONS' &&
        name !== 'NODE_PATH'
    )
  )
  const write = async (path, body) => {
    const file = join(root, path)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, body)
  }
  const git = (...args) => execute('git', args, { cwd: root, env })
  const commit = async () => {
    await git('add', '.')
    await git(
      '-c',
      'user.name=ATLS Test',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '--no-gpg-sign',
      '-m',
      'fixture revision'
    )
    return (await git('rev-parse', 'HEAD')).stdout.trim()
  }
  await write(
    'package.json',
    JSON.stringify({
      name: 'fixture',
      packageManager: 'yarn@4.18.0',
      workspaces: ['packages/*'],
    })
  )
  await write(
    '.yarnrc.yml',
    `yarnPath: ${JSON.stringify(yarn)}\nnodeLinker: node-modules\nchangesetIgnorePatterns: ['**/*.{generated,stamp}', '**/name,part.txt']\n`
  )
  await write('yarn.lock', '')
  await write('packages/core/package.json', '{"name":"@demo/core"}')
  await write(
    'packages/bridge/package.json',
    '{"name":"@demo/bridge","dependencies":{"@demo/core":"workspace:*"}}'
  )
  await write(
    'packages/api/package.json',
    '{"name":"@demo/api","dependencies":{"@demo/bridge":"workspace:*"}}'
  )
  await write('packages/site/package.json', '{"name":"@demo/site"}')
  await write('packages/worker/package.json', '{"name":"@demo/worker"}')
  await git('init', '-b', 'master')
  const base = await commit()
  const targets = ['api', 'site', 'worker'].map((name) => ({
    workspace: `@demo/${name}`,
    imageName: name,
    pathsInclude: [`packages/${name}/src/**`, 'build.config.js'],
    pathsExclude: ['**/*.md', 'yarn.lock', '.pnp.*'],
  }))
  const select = async (comparison = base, gitConfig = {}) => {
    await writeFile(output, '')
    await execute(process.execPath, [action], {
      cwd: root,
      env: {
        ...env,
        ...gitConfig,
        GITHUB_WORKSPACE: root,
        GITHUB_OUTPUT: output,
        INPUT_OPERATION: 'select',
        INPUT_BASE: comparison,
        INPUT_TARGETS: JSON.stringify(targets),
        INPUT_SELECTION: 'yarn-workspaces',
      },
    })
    return JSON.parse((await readFile(output, 'utf8')).slice('matrix='.length))
  }
  return { write, git, commit, select, targets, root }
}

test('matches native Yarn dependents alongside generated files, without installing', async (context) => {
  const { write, commit, select, targets, root } = await setup(context)
  assert.deepEqual(await select(), [])
  await write('yarn.lock', '# generated change\n')
  await write('.pnp.loader.mjs', '// generated change\n')
  await write('packages/site/README.md', 'documentation')
  await write('packages/site/example.generated', 'project ignores this')
  await write('packages/site/example.stamp', 'project ignores this too')
  await write('packages/site/name,part.txt', 'project ignores this as well')
  await write('packages/core/source.ts', 'export {}')
  await commit()
  assert.deepEqual(await select(), [targets[0]])
  await assert.rejects(access(join(root, 'node_modules')), { code: 'ENOENT' })
  await assert.rejects(access(join(root, '.yarn/install-state.gz')), { code: 'ENOENT' })
})

for (const path of ['yarn.lock', '.pnp.loader.mjs', 'packages/site/README.md']) {
  test(`an excluded change to ${path} alone selects nothing`, async (context) => {
    const { write, commit, select } = await setup(context)
    await write(path, '# fixture change\n')
    await commit()
    assert.deepEqual(await select(), [])
  })
}

test('moving a file between workspaces selects consumers of both paths', async (context) => {
  const { write, git, commit, select, targets } = await setup(context)
  const file = 'sourc\u00e9.ts'
  await write(`packages/core/${file}`, 'export {}')
  const beforeMove = await commit()
  await git('config', 'diff.renames', 'true')
  await git('mv', `packages/core/${file}`, `packages/site/${file}`)
  await commit()

  assert.deepEqual(
    await select(beforeMove, {
      GIT_CONFIG_COUNT: '2',
      GIT_CONFIG_KEY_0: 'core.quotePath',
      GIT_CONFIG_VALUE_0: 'false',
      GIT_CONFIG_KEY_1: 'diff.renames',
      GIT_CONFIG_VALUE_1: 'true',
    }),
    targets.slice(0, 2)
  )
})

test('changing a file with a Cyrillic name selects its workspace dependents', async (context) => {
  const { write, git, commit, select, targets } = await setup(context)
  const path = 'packages/core/\u043a\u043e\u0434.ts'
  await write(path, 'export const value = 1')
  const beforeChange = await commit()
  await git('config', 'core.quotePath', 'true')
  await write(path, 'export const value = 2')
  await commit()

  assert.deepEqual(await select(beforeChange), [targets[0]])
  assert.equal((await git('config', '--local', '--get', 'core.quotePath')).stdout.trim(), 'true')
})

test('only explicit masks select images for shared root inputs outside the Yarn workspaces', async (context) => {
  const { write, commit, select, targets } = await setup(context)
  await write('packages/core/README.md', 'documentation')
  await write('.github/workflows/checks.yml', 'name: Checks')
  await commit()
  assert.deepEqual(await select(), [])
  await write('build.config.js', 'export {}')
  await commit()
  assert.deepEqual(await select(), targets)
})
