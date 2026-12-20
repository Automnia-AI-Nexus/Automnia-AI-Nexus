export type McpTransport = 'stdio' | 'streamable-http' | 'sse'

export type McpDefinition = {
  transport: McpTransport
  url?: string
  auth?: 'oauth'
  oauth?: { scope: string }
  headers?: Record<string, string>
  command?: string
  args?: string[]
  cwd?: string
  env?: Record<string, string>
  connectionTimeoutMs?: number
  requestTimeoutMs?: number
  toolFilter: { include: string[]; exclude?: string[] }
}

export type McpServer = {
  name: string
  revision: string
  enabled: boolean
  transport: string
  auth: string
  definition?: McpDefinition
}
export type McpRegistry = { servers: McpServer[]; reloadRequired: boolean }
export type McpMutation =
  | { action: 'save'; name: string; revision?: string; definition: McpDefinition }
  | { action: 'enable'; name: string; revision: string; trusted: true }
  | { action: 'disable' | 'remove'; name: string; revision: string }
export type McpTool = { server: string; name: string; denied: boolean }

export function mcpEnvPrefix(name: string) {
  return 'MCP_' + name.toUpperCase().replace(/-/g, '_') + '__'
}
