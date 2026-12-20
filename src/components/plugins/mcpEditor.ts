import type { McpDefinition, McpTransport } from '../../types/mcp'

export const transportNames: Record<McpTransport, string> = {
  'streamable-http': 'Streamable HTTP', stdio: 'Local stdio', sse: 'Legacy SSE',
}

export function mcpDraft(name = '', definition?: McpDefinition) {
  return {
    name,
    transport: definition?.transport || 'streamable-http' as McpTransport,
    url: definition?.url || '', command: definition?.command || '', cwd: definition?.cwd || '',
    args: definition?.args?.join('\n') || '',
    mappings: Object.entries(definition?.headers || definition?.env || {}).map(([key, value]) => key + '=' + value).join('\n'),
    oauth: definition?.auth === 'oauth', scope: definition?.oauth?.scope || '',
    include: definition?.toolFilter?.include?.join(', ') || '',
    exclude: definition?.toolFilter?.exclude?.join(', ') || '',
    connection: String(definition?.connectionTimeoutMs || 15000), timeout: String(definition?.requestTimeoutMs || 60000),
  }
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a JSON object.')
  return value as Record<string, unknown>
}

export function importMcp(text: string) {
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { throw new Error('Paste valid JSON for one server.') }
  const root = record(parsed)
  const servers = root.mcpServers || root.servers || (root.mcp && record(root.mcp).servers)
  const entries = servers ? Object.entries(record(servers)) : [['', root] as const]
  if (entries.length !== 1) throw new Error('Import one server at a time so you can review its access.')
  const [name, raw] = entries[0]
  const value = record(raw)
  const supported = ['enabled','command','args','cwd','env','transport','type','url','headers','auth','oauth','toolFilter','connectionTimeoutMs','requestTimeoutMs']
  if (Object.keys(value).some(key => !supported.includes(key))) throw new Error('Unsupported configuration field. Use the form to review the server settings.')
  const type = value.transport ?? value.type ?? (value.command ? 'stdio' : 'streamable-http')
  const transport = type === 'http' ? 'streamable-http' : type
  if (typeof transport !== 'string' || !Object.hasOwn(transportNames, transport) || (value.transport && value.type)) throw new Error('Choose one supported transport.')
  const local = transport === 'stdio'
  if (local ? (!value.command || value.url || value.headers || value.auth || value.oauth) : (!value.url || value.command || value.args || value.env || value.cwd)) {
    throw new Error('Provide a local command or remote URL with the matching transport settings.')
  }
  const fields = record(value.toolFilter ?? {})
  const oauth = record(value.oauth ?? {})
  if (Object.keys(fields).some(key => !['include','exclude'].includes(key)) || Object.keys(oauth).some(key => key !== 'scope') ||
    (value.auth !== undefined && value.auth !== 'oauth') || (value.oauth && value.auth !== 'oauth')) throw new Error('Use the form for these authentication or tool settings.')
  if ([value.command, value.url, value.cwd, oauth.scope].some(item => item !== undefined && typeof item !== 'string') ||
    [value.args, fields.include, fields.exclude].some(items => items !== undefined && (!Array.isArray(items) || items.some(s => typeof s !== 'string' || /[\r\n]/.test(s)))) ||
    [value.requestTimeoutMs,value.connectionTimeoutMs].some(item => item !== undefined && !Number.isInteger(item))) {
    throw new Error('Check the command, arguments, timeouts and tool lists.')
  }
  const mappings = record(value.env ?? value.headers ?? {})
  if (Object.entries(mappings).some(([key, entry]) => !/^[a-zA-Z][\w-]*$/.test(key) || typeof entry !== 'string' ||
    !/^(?:(?:Bearer|Basic) )?\$\{MCP_[A-Z0-9_]+\}$/.test(entry))) throw new Error('Replace literal credentials with dedicated MCP environment references before importing.')
  return mcpDraft(name, { ...value, transport } as McpDefinition)
}

export function mcpDefinition(draft: ReturnType<typeof mcpDraft>): McpDefinition {
  const mappings: Array<[string,string]> = []
  for (const line of draft.mappings.split('\n').map(s => s.trim()).filter(Boolean)) {
    const i = line.indexOf('=')
    const key = line.slice(0, i).trim()
    if (i < 1 || mappings.some(([k]) => k.toLowerCase() === key.toLowerCase())) throw new Error('Use one unique name and reference per line, separated by =.')
    mappings.push([key, line.slice(i + 1).trim()])
  }
  const split = (value: string) => [...new Set(value.split(',').map(s => s.trim()).filter(Boolean))]
  const include = split(draft.include)
  const exclude = split(draft.exclude)
  if (!include.length) throw new Error('Choose allowed tools, or enter * to explicitly allow all.')
  const common = {
    connectionTimeoutMs: Number(draft.connection), requestTimeoutMs: Number(draft.timeout),
    toolFilter: { include, ...(exclude.length ? { exclude } : {}) },
  }
  if (draft.transport === 'stdio') return {
    ...common, transport: 'stdio', command: draft.command.trim(), args: draft.args === '' ? [] : draft.args.split('\n'),
    ...(draft.cwd.trim() ? { cwd: draft.cwd.trim() } : {}), ...(mappings.length ? { env: Object.fromEntries(mappings) } : {}),
  }
  return {
    ...common, transport: draft.transport, url: draft.url.trim(),
    ...(draft.oauth ? { auth: 'oauth' as const, ...(draft.scope.trim() ? { oauth: { scope: draft.scope.trim() } } : {}) } : {}),
    ...(mappings.length ? { headers: Object.fromEntries(mappings) } : {}),
  }
}
