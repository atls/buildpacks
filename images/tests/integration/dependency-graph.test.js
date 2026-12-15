import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'

import { selectImages } from '../../index.ts'

const execute = promisify(execFile)
const targets = ['api', 'web', 'worker'].map((name) => ({
  imageName: name,
  workspace: name,
  pathsInclude: [`apps/${name}/**`, '.yarnrc.yml', 'package.json', 'yarn.lock', '.pnp.*'],
  pathsExclude: ['**/*.md'],
}))

const workspace = (reference, dependencies = []) => ({
  locator: `workspace:${reference}`,
  packageLocation: `./${reference}/`,
  dependencies,
})

const shared = { locator: 'npm:1.0.0', packageLocation: './../cache/common.zip/', dependencies: [] }

const createFixture = async (context) => {
  const root = await mkdtemp(join(tmpdir(), 'atls-yarn-graph-'))
  context.after(() => rm(root, { force: true, recursive: true }))
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))
  )
  const git = async (...args) => (await execute('git', args, { cwd: root, env })).stdout.trim()
  await git('init', '-b', 'master')
  const write = async (path, contents) => {
    const destination = join(root, path)
    await mkdir(dirname(destination), { recursive: true })
    await writeFile(destination, contents)
  }
  const commit = async () => {
    await git('add', '-A')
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
    return git('rev-parse', 'HEAD')
  }
  const packages = {
    app: workspace('.', [
      ['common', shared.locator],
      ['app', 'workspace:.'],
    ]),
    api: workspace('apps/api', [['core', 'workspace:packages/core']]),
    web: workspace('apps/web', [['dropdown', 'workspace:packages/dropdown']]),
    worker: workspace('apps/worker'),
    core: workspace('packages/core', [['dropdown', 'workspace:packages/dropdown']]),
    dropdown: workspace('packages/dropdown'),
    common: shared,
  }
  const render = async (
    entries = packages,
    { checksum = 'common-old', grouped = false, split = false } = {}
  ) => {
    const records = Object.entries(entries).map(([name, entry]) => {
      const { locator, packageLocation, dependencies } = entry
      return [
        name,
        [[locator, { packageLocation, packageDependencies: dependencies, linkType: 'SOFT' }]],
      ]
    })
    const payload = {
      dependencyTreeRoots: Object.entries(entries)
        .filter(([, entry]) => entry.locator.startsWith('workspace:'))
        .map(([name, { locator }]) => ({ name, reference: locator })),
      fallbackExclusionList: [],
      packageRegistryData: [
        [null, [[null, { packageLocation: './', packageDependencies: entries.app.dependencies }]]],
        ...records,
      ],
    }
    const neverRun = 'require("node:fs").writeFileSync(process.env.EXECUTION_SENTINEL, "ran")\n'
    if (split) {
      await write('.pnp.cjs', neverRun)
      await write('.pnp.data.json', JSON.stringify(payload))
    } else {
      await write(
        '.pnp.cjs',
        `const RAW_RUNTIME_STATE = ${JSON.stringify(JSON.stringify(payload))};\n${neverRun}`
      )
    }
    const lock = Object.fromEntries(
      Object.entries(entries).map(([name, entry]) => {
        const locator = `${name}@${entry.locator}`
        const descriptor = grouped && name === 'common' ? `${locator}, common@npm:^1.0.0` : locator
        return [
          descriptor,
          {
            resolution: locator,
            ...(name === 'common' ? { checksum } : {}),
          },
        ]
      })
    )
    await write('yarn.lock', JSON.stringify({ __metadata: { version: 10 }, ...lock }))
  }
  await write('package.json', JSON.stringify({ name: 'app', packageManager: 'yarn@4.18.0' }))
  await write('packages/dropdown/index.ts', 'before')
  await render()
  const base = await commit()
  const select = async (override = {}) => {
    const sentinel = join(root, 'executed')
    const saved = process.env.EXECUTION_SENTINEL
    process.env.EXECUTION_SENTINEL = sentinel
    try {
      const result = await selectImages({
        GITHUB_WORKSPACE: root,
        BASE_SHA: base,
        TARGETS: JSON.stringify(targets),
        DEPENDENCY_GRAPH: 'yarn-pnp',
        ...override,
      })
      await assert.rejects(access(sentinel), { code: 'ENOENT' })
      return result.map(({ imageName }) => imageName)
    } finally {
      if (saved === undefined) delete process.env.EXECUTION_SENTINEL
      else process.env.EXECUTION_SENTINEL = saved
    }
  }
  return { write, commit, select, packages, render, root, base }
}

test('workspace edits reach direct and transitive consumers, not unrelated targets', async (context) => {
  const { write, commit, select } = await createFixture(context)
  assert.deepEqual(await select(), [])
  await write('packages/dropdown/index.ts', 'after')
  await commit()
  assert.deepEqual(await select(), ['api', 'web'])
  assert.deepEqual(await select({ DEPENDENCY_GRAPH: '' }), [])
})

test('root sources affect the root image and actual workspace consumers, not shared tooling users', async (context) => {
  const { write, commit, select, packages, render } = await createFixture(context)
  packages.core.dependencies = [['app', 'workspace:.']]
  await render()
  await write('src/index.ts', 'before')
  const base = await commit()
  const rootTarget = { ...targets[0], imageName: 'root', workspace: 'app', pathsInclude: [] }
  const options = { BASE_SHA: base, TARGETS: JSON.stringify([...targets, rootTarget]) }

  await write('README.md', 'documentation')
  await commit()
  assert.deepEqual(await select(options), [])

  await write('apps/worker/index.ts', 'child workspace')
  await commit()
  assert.deepEqual(await select(options), ['worker'])

  await write('src/index.ts', 'after')
  await commit()
  assert.deepEqual(await select(options), ['api', 'worker', 'root'])
})

test('a removed workspace is still reached through the base revision', async (context) => {
  const { root, commit, select, packages, render } = await createFixture(context)
  const { dropdown, ...remaining } = packages
  assert.ok(dropdown)
  remaining.web = workspace('apps/web')
  remaining.core = workspace('packages/core')
  await rm(join(root, 'packages/dropdown'), { recursive: true })
  await render(remaining)
  await commit()
  assert.deepEqual(await select(), ['api', 'web'])
})

test('a newly added workspace reaches its consumers from the head revision', async (context) => {
  const { write, commit, select, packages, render } = await createFixture(context)
  await write('packages/theme/index.ts', 'new')
  packages.theme = workspace('packages/theme')
  packages.dropdown.dependencies = [['theme', 'workspace:packages/theme']]
  await render()
  await commit()
  assert.deepEqual(await select(), ['api', 'web'])
})

test('lock descriptor regrouping alone does not rebuild but a root resolution checksum does', async (context) => {
  const { commit, select, packages, render } = await createFixture(context)
  await render(packages, { grouped: true })
  await commit()
  assert.deepEqual(await select(), [])
  assert.deepEqual(await select({ DEPENDENCY_GRAPH: '' }), ['api', 'web', 'worker'])
  await render(packages, { grouped: true, checksum: 'common-new' })
  await commit()
  assert.deepEqual(await select(), ['api', 'web', 'worker'])
})

test('changes to PnP peer resolution reach consumers even with an unchanged lockfile', async (context) => {
  const { commit, select, packages, render } = await createFixture(context)
  packages.dropdown.dependencies = [['common-alias', ['common', shared.locator]]]
  await render()
  await commit()
  assert.deepEqual(await select(), ['api', 'web'])
})

test('separate PnP data is read as JSON without running its loader', async (context) => {
  const { write, commit, select, packages, render } = await createFixture(context)
  await render(packages, { split: true })
  const base = await commit()
  await write('packages/dropdown/index.ts', 'after')
  await commit()
  assert.deepEqual(await select({ BASE_SHA: base }), ['api', 'web'])
})

test('documentation exclusions are honoured and explicit global paths still select all', async (context) => {
  const { write, commit, select } = await createFixture(context)
  await write('packages/dropdown/README.md', 'documentation')
  await write('README.md', 'root documentation')
  await write('.github/workflows/checks.yaml', 'name: Checks')
  await commit()
  assert.deepEqual(await select(), [])
  await write('.yarnrc.yml', 'nodeLinker: pnp\n')
  await commit()
  assert.deepEqual(await select(), ['api', 'web', 'worker'])
})

test('excluding a changed PnP loader does not hide a transitive workspace change', async (context) => {
  const { write, commit, select } = await createFixture(context)
  const mixedTargets = targets.map((target) =>
    target.imageName === 'api' || target.imageName === 'worker'
      ? { ...target, pathsExclude: [...target.pathsExclude, '.pnp.loader.mjs'] }
      : target
  )
  const options = { TARGETS: JSON.stringify(mixedTargets) }
  await write('.pnp.loader.mjs', 'export {}')
  await commit()
  assert.deepEqual(await select(options), ['web'])
  await write('packages/dropdown/index.ts', 'after')
  await commit()
  assert.deepEqual(await select(options), ['api', 'web'])
})

test('unsupported PnP data selects conservatively without executing consumer code', async (context) => {
  const { write, commit, select } = await createFixture(context)
  await write(
    '.pnp.cjs',
    'require("node:fs").writeFileSync(process.env.EXECUTION_SENTINEL, "ran")\n'
  )
  await commit()
  assert.deepEqual(await select(), ['api', 'web', 'worker'])
  await assert.rejects(select({ TARGETS: '', INCLUDE: 'api' }), /only with explicit targets/)
})
