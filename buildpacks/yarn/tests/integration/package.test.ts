import assert            from 'node:assert/strict'
import { execFile }      from 'node:child_process'
import { access }        from 'node:fs/promises'
import { mkdir }         from 'node:fs/promises'
import { mkdtemp }       from 'node:fs/promises'
import { realpath }      from 'node:fs/promises'
import { rm }            from 'node:fs/promises'
import { writeFile }     from 'node:fs/promises'
import { tmpdir }        from 'node:os'
import { basename }      from 'node:path'
import { dirname }       from 'node:path'
import { join }          from 'node:path'
import { test }          from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify }     from 'node:util'

const execute = promisify(execFile)
const repository = fileURLToPath(new URL('../../../../', import.meta.url))
const cli = fileURLToPath(new URL('../../package.ts', import.meta.url))

for (const mode of ['relative', 'absolute'])
  test(
    `packaging from another cwd uses the ${mode} output directory`,
    { skip: process.env.PACK_PACKAGE_TEST !== '1', timeout: 300_000 },
    async (context) => {
      const caller = await realpath(await mkdtemp(join(tmpdir(), 'atls-yarn-package-')))
      context.after(async () => rm(caller, { recursive: true, force: true }))
      const relativeDirectory = `${basename(caller)} output`
      const misplaced = join(repository, relativeDirectory)
      await assert.rejects(access(misplaced), { code: 'ENOENT' })
      context.after(async () => rm(misplaced, { recursive: true, force: true }))
      const expectedDirectory = join(caller, relativeDirectory)
      const destination = mode === 'relative' ? relativeDirectory : expectedDirectory
      const docker = join(caller, 'docker')
      await mkdir(docker)
      await writeFile(join(docker, 'config.json'), JSON.stringify({ auths: {} }))
      const environment = {
        ...process.env,
        RELEASE_VERSION: '2.0.0-test.1',
        DOCKER_CONFIG: docker,
        REGCTL_CONFIG: join(caller, 'regctl.json'),
      }
      const { stdout } = await execute(process.execPath, [cli, destination], {
        cwd: caller,
        env: environment,
        maxBuffer: 8 * 1024 * 1024,
      })
      const result: unknown = JSON.parse(stdout)
      assert.ok(
        result &&
          typeof result === 'object' &&
          'directory' in result &&
          typeof result.directory === 'string' &&
          'archives' in result &&
          Array.isArray(result.archives) &&
          'layout' in result &&
          typeof result.layout === 'string'
      )
      assert.equal(dirname(result.directory), expectedDirectory)
      assert.equal(result.archives.length, 2)
      await Promise.all(
        result.archives.map(async (artifact: unknown) => {
          assert.ok(
            artifact &&
              typeof artifact === 'object' &&
              'path' in artifact &&
              typeof artifact.path === 'string'
          )
          assert.equal(dirname(artifact.path), result.directory)
          await access(artifact.path)
        })
      )
      await execute('regctl', ['manifest', 'get', result.layout], { env: environment })
      await assert.rejects(access(misplaced), { code: 'ENOENT' })
      if (mode === 'relative') {
        const workspace = join(result.directory, 'workspace')
        await writeFile(join(workspace, 'src', 'required.ts'), 'export {}\n')
        await assert.rejects(
          execute('bash', [
            join(repository, 'buildpacks/verify.sh'),
            join(result.directory, 'yarn-amd64.cnb'),
            join(result.directory, 'group-amd64'),
            workspace,
          ]),
          /yarn\.workspace: packaged src\/required\.ts is missing/
        )
      }
    }
  )
