import type { ImageTarget } from '../interfaces.ts'

export interface Target extends ImageTarget {
  workspace: string
}

export interface Package {
  locator: string
  state: string
  dependencies: ReadonlyArray<string>
}

export interface Snapshot {
  packages: ReadonlyMap<string, Package>
  roots: ReadonlyMap<string, string>
  locations: ReadonlyMap<string, string>
  projectRoot: string
  settings: string
  resolutions: ReadonlyMap<string, string>
}
