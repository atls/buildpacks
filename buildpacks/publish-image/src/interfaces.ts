import type { releaseTypes } from './releases.ts'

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
