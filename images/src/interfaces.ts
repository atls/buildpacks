import type { releaseTypes } from './versions.ts'

export type ReleaseType = keyof typeof releaseTypes

export interface ReleasePlan {
  type: ReleaseType
  version: string
  tag: string
  channels: ReadonlyArray<string>
}

export interface ReleaseRecord {
  repository: string
  digest: string
  type: ReleaseType
  version: string
  latest?: boolean
}

export interface ImageRelease {
  source: string
  version: string
  type: string
}

export interface RegistryImage {
  digest: string
  release: ImageRelease | null
  platforms: ReadonlyArray<string>
}

export interface ImageRegistry {
  inspect: (image: string) => Promise<RegistryImage | null>
  publishVersion: (image: string, source: string, plan: ReleasePlan) => Promise<void>
  updateChannel: (image: string, source: string) => Promise<void>
}

export interface BuildOptions {
  image?: string
  latestImage?: string
  workspace?: string
  builder: string
  buildpack?: string
  projectPath?: string
  runImage?: string
  dockerHost?: string
  trustExtraBuildpacks?: boolean
  publish?: boolean
  exportImage?: boolean
  buildEnv?: string
  source?: string
  revision?: string
  repository?: string
  releaseType?: string
  releaseVersion?: string
  stableLatest?: boolean
  client?: Pick<ImageRegistry, 'inspect'>
  environment?: NodeJS.ProcessEnv
  pack?: string
  docker?: string
  path?: string
  temporaryRoot?: string
}

export interface Workspace {
  name?: string
  location: string
  workspaceDependencies?: Array<string>
}

export interface WorkspaceManifest {
  name?: string
  scripts?: Record<string, unknown>
}

export interface ImageTarget {
  imageName: string
  pathsInclude: Array<string>
  pathsExclude: Array<string>
}
