export interface Scenario {
  name: string
  target: 'app' | 'root'
  cache: 'global' | 'local'
  node: number
  requestedNode?: number
  builderNode?: number
  unnamed?: boolean
  noStart?: boolean
  noBuild?: boolean
  failBuild?: boolean
  repeat?: boolean
  runtime?: 'cjs'
}
