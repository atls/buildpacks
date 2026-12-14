import type { PluginRequire } from './interfaces.ts'
import type * as eligibilityApi from './eligibility.ts'

module.exports = {
  name: '@atls/workspace',
  factory: (require: PluginRequire) => {
    const { BaseCommand } = require('@yarnpkg/cli')
    const { Configuration, Project, structUtils } = require('@yarnpkg/core')
    const { writeFile } = require('node:fs/promises')
    const { createRequire } = require('node:module')
    const eligibility = process.env.ATLS_WORKSPACE_ELIGIBILITY!
    const { hasStart }: typeof eligibilityApi = createRequire(eligibility)(eligibility)

    class Workspace extends BaseCommand {
      static paths = [['atls', 'workspace']]

      async execute() {
        const configuration = await Configuration.find(this.context.cwd, this.context.plugins)
        const { project } = await Project.find(configuration, this.context.cwd)
        const selected = process.env.WORKSPACE
          ? project.getWorkspaceByIdent(structUtils.parseIdent(process.env.WORKSPACE))
          : project.topLevelWorkspace
        const start = selected.manifest.scripts.get('start')
        if (!hasStart(start)) throw new Error('Selected workspace has no start script')

        if (selected.manifest.scripts.has('build')) {
          const code = await this.cli.run(['run', 'build'], { ...this.context, cwd: selected.cwd })
          if (code !== 0) return code
        }
        const names = [
          ...new Set(
            [project.topLevelWorkspace, selected].map((workspace) =>
              structUtils.stringifyIdent(workspace.anchoredLocator))
          ),
        ]
        const code = await this.cli.run(
          ['workspaces', 'focus', '--production', ...names],
          this.context
        )
        if (code !== 0) return code

        const args =
          selected === project.topLevelWorkspace
            ? ['run', 'start']
            : ['workspace', structUtils.stringifyIdent(selected.anchoredLocator), 'run', 'start']
        await writeFile(process.env.ATLS_WORKSPACE_OUTPUT!, JSON.stringify(args))
        return 0
      }
    }

    return { commands: [Workspace] }
  },
}
