export function npmVersionCommand(node: string, fallback: () => string, platform?: NodeJS.Platform): {
  command: string
  args: string[]
}
export function runtimeLayout(platform?: NodeJS.Platform, arch?: string): {
  nodeSuffix: string
  archiveExtension: string
  node: string
  npm: string
  npmCli: string
  codexPackage: string
  codexBinary: string
}
