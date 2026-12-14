import type * as cli    from '@yarnpkg/cli'
import type * as core   from '@yarnpkg/core'
import type * as fs     from 'node:fs/promises'
import type * as module from 'node:module'

export interface PluginRequire {
  (name: '@yarnpkg/cli'): typeof cli
  (name: '@yarnpkg/core'): typeof core
  (name: 'node:fs/promises'): typeof fs
  (name: 'node:module'): typeof module
}
