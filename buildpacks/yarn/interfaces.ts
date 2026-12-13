export type Architecture = 'amd64' | 'arm64'

export interface PackageOptions {
  directory: string
  version: string
  architectures?: ReadonlyArray<Architecture>
  environment?: NodeJS.ProcessEnv
  pack?: string
  regctl?: string
}

export interface PackageArtifact {
  architecture: Architecture
  path: string
}

export interface PackageResult {
  directory: string
  archives: Array<PackageArtifact>
  layout?: string
}
