type ManagedState = {
  data: string
  state: string
  config: string
  workspace: string
  log: string
  sessions: string
  port: number
  relay: number
  fixture: boolean
}
export function managedState(env?: NodeJS.ProcessEnv): ManagedState
export function configureManagedState(env?: NodeJS.ProcessEnv): ManagedState
export function assertSeparateProfile(env: NodeJS.ProcessEnv, paths: string[]): void
