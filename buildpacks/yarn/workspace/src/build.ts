import { execFile }      from 'node:child_process'
import { spawn }         from 'node:child_process'
import { mkdtemp }       from 'node:fs/promises'
import { mkdir }         from 'node:fs/promises'
import { readFile }      from 'node:fs/promises'
import { rm }            from 'node:fs/promises'
import { writeFile }     from 'node:fs/promises'
import { tmpdir }        from 'node:os'
import { join }          from 'node:path'
import { resolve }       from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify }     from 'node:util'

const execute = promisify(execFile)
const temporary = await mkdtemp(join(tmpdir(), 'atls-workspace-'))

try {
  const plugin = fileURLToPath(new URL('./plugin.cts', import.meta.url))
  const output = join(temporary, 'launch.json')
  await new Promise<void>((complete, fail) => {
    const child = spawn('yarn', ['atls', 'workspace'], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        YARN_PLUGINS: plugin,
        ATLS_WORKSPACE_OUTPUT: output,
        ATLS_WORKSPACE_ELIGIBILITY: fileURLToPath(new URL('./eligibility.ts', import.meta.url)),
      },
      stdio: 'inherit',
    })
    child.once('error', fail)
    child.once('close', (code, signal) => {
      if (code === 0) complete()
      else fail(new Error(`Yarn workspace exited with ${signal || `code ${code}`}`))
    })
  })

  const layers = resolve(process.argv[2])
  const args: unknown = JSON.parse(await readFile(output, 'utf8'))
  if (!Array.isArray(args) || args.some((value) => typeof value !== 'string'))
    throw new Error('Invalid workspace launch arguments')
  const metadata = JSON.stringify({
    processes: [{ type: 'web', command: ['yarn'], args, default: true }],
  })
  const rendering = execute('tomlq', [
    '--null-input',
    '--toml-output',
    '--argjson',
    'metadata',
    metadata,
    '$metadata',
  ])
  rendering.child.stdin?.end()
  const { stdout } = await rendering
  await writeFile(join(layers, 'launch.toml'), stdout)
  await mkdir(join(layers, 'node-options/env.launch'), { recursive: true })
  await writeFile(
    join(layers, 'node-options.toml'),
    '[types]\nbuild = false\nlaunch = true\ncache = false\n'
  )
  await writeFile(
    join(layers, 'node-options/env.launch/NODE_OPTIONS.append'),
    '--enable-source-maps'
  )
  await writeFile(join(layers, 'node-options/env.launch/NODE_OPTIONS.delim'), ' ')
} finally {
  await rm(temporary, { recursive: true, force: true })
}
