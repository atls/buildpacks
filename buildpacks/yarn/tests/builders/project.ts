import type { Scenario } from '../interfaces.ts'

import { execFile }      from 'node:child_process'
import { copyFile }      from 'node:fs/promises'
import { mkdir }         from 'node:fs/promises'
import { writeFile }     from 'node:fs/promises'
import { join }          from 'node:path'
import { promisify }     from 'node:util'

const execute = promisify(execFile)
const writeJson = async (path: string, value: unknown) =>
  writeFile(path, JSON.stringify(value, null, 2))

export const createProject = async (directory: string, scenario: Scenario) => {
  const source = join(directory, 'source')
  await mkdir(join(source, '.yarn/releases'), { recursive: true })
  await mkdir(join(source, 'runtime'))
  await mkdir(join(source, 'services/app'), { recursive: true })
  await mkdir(join(source, 'services/other'))
  if (scenario.rootWorkspaceDependency) {
    const dependency = join(source, 'packages/raijin')
    await mkdir(dependency, { recursive: true })
    await writeJson(join(dependency, 'package.json'), {
      name: '@atls/raijin',
      type: 'module',
      exports: './index.js',
      bin: { 'raijin-hooks': './hooks.js' },
    })
    await writeFile(join(dependency, 'index.js'), 'export const runtime = "workspace-raijin"\n')
    await writeFile(join(dependency, 'hooks.js'), 'process.exit(0)\n')
  }
  const yarn = '.yarn/releases/yarn.js'
  await copyFile(new URL('../../../../.yarn/releases/yarn.js', import.meta.url), join(source, yarn))
  await copyFile(
    new URL('../fixtures/server.js', import.meta.url),
    join(source, 'runtime/server.js')
  )
  await writeJson(join(source, 'package.json'), {
    ...(scenario.unnamed ? {} : { name: '@fixture/root' }),
    private: true,
    type: 'module',
    packageManager: 'yarn@4.18.0',
    engines: { node: `${scenario.requestedNode ?? scenario.node}.x` },
    workspaces: scenario.rootWorkspaceDependency ? ['services/*', 'packages/*'] : ['services/*'],
    dependencies: {
      'is-number': '7.0.0',
      ...(scenario.rootWorkspaceDependency ? { '@atls/raijin': 'workspace:*' } : {}),
    },
    devDependencies: { 'is-even': '1.0.0' },
    ...(scenario.target === 'root'
      ? {
          scripts: {
            build:
              "node -e \"require('is-even')(2); require('node:fs').writeFileSync('built.txt', 'root-built', {flag:'wx'})\"",
            start: 'node runtime/server.js',
          },
        }
      : {}),
  })
  await writeJson(join(source, 'services/app/package.json'), {
    name: '@fixture/app',
    private: true,
    type: 'module',
    dependencies: { 'ansi-regex': '6.1.0' },
    devDependencies: { 'is-even': '1.0.0' },
    scripts: {
      ...(scenario.noBuild
        ? {}
        : {
            build: scenario.failBuild
              ? 'node -e "throw new Error(\'fixture build failed\')"'
              : "node -e \"require('is-even')(2); require('node:fs').writeFileSync('built.txt', 'app-built', {flag:'wx'})\"",
          }),
      ...(scenario.noStart ? {} : { start: 'node ../../runtime/server.js' }),
    },
  })
  if (scenario.noBuild) await writeFile(join(source, 'services/app/built.txt'), 'prebuilt')
  await writeJson(join(source, 'services/other/package.json'), {
    name: '@fixture/other',
    private: true,
    dependencies: { 'is-odd': '3.0.1' },
    scripts: { build: 'node -e "throw new Error(\'unselected workspace built\')"' },
  })
  await writeFile(
    join(source, '.yarnrc.yml'),
    [
      `yarnPath: ${yarn}`,
      'nodeLinker: pnp',
      `enableGlobalCache: ${scenario.cache === 'global'}`,
      ...(scenario.globalFolder ? [`globalFolder: ${scenario.globalFolder}`] : []),
      'cacheFolder: .yarn/cache',
      '',
    ].join('\n')
  )
  const environment: NodeJS.ProcessEnv = {
    ...process.env,
    YARN_GLOBAL_FOLDER: join(directory, 'host-global'),
  }
  delete environment.NODE_OPTIONS
  delete environment.NODE_PATH
  delete environment.YARN_IGNORE_PATH
  if (scenario.runtime === 'cjs')
    await execute(
      process.execPath,
      [join(source, yarn), 'set', 'version', '4.18.0', '--yarn-path'],
      { cwd: source, env: environment }
    )
  await execute('yarn', ['install', '--no-immutable'], {
    cwd: source,
    env: environment,
  })
  return source
}
