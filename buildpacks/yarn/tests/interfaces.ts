export interface Scenario {
  name: string
  target: 'app' | 'root'
  cache: 'global' | 'local'
  globalFolder?: string
  node: number
  requestedNode?: number
  rootWorkspaceDependency?: boolean
  unnamed?: boolean
  noStart?: boolean
  noBuild?: boolean
  failBuild?: boolean
  repeat?: boolean
  runtime?: 'cjs'
  extensionCheck?: { requested?: string; installed: boolean }
}
