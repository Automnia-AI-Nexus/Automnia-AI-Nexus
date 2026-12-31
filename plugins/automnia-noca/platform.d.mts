export type Build = {
  supported: true
  version: string
  size: number
  archiveHash: string
  executableHash: string
  hashes: Record<'computer' | 'browser' | 'terminal', string>
  executable: string
  installDir: string
  release: string
  label: string
  hint: string
  issue?: string
}
export const version: string
export function platformInfo(platform?: string, arch?: string, env?: NodeJS.ProcessEnv, home?: string, kernel?: string): Build | { supported: false; version: string; issue: string }
export const host: ReturnType<typeof platformInfo>
export function readNocaSpeed(build?: Build): Promise<'standard' | 'fast'>
