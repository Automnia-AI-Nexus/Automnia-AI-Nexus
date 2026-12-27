import { createHash, createHmac, randomBytes } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import path from 'node:path'
import ipaddr from 'ipaddr.js'
import { z } from 'zod'
import { mcpEnvPrefix, type McpDefinition, type McpRegistry, type McpServer, type McpTool } from '../../../src/types/mcp'

type Row = Record<string, unknown>
export type McpConfig = {
  mcp?: { servers?: Record<string, Row>; [key: string]: unknown }
  gateway?: { [key: string]: unknown }
}
type Options = {
  read: () => Promise<McpConfig>
  write: (config: McpConfig) => Promise<void>
  readDigests: () => Record<string, string> | null
  writeDigests: (digests: Record<string, string>) => boolean
  hasVariable: (key: string) => boolean
  reservedPorts: number[]
  effectiveTools: (agent: string) => Promise<unknown>
}

export class McpInputError extends Error {}
function requireInput(condition: unknown, message: string): asserts condition {
  if (!condition) throw new McpInputError(message)
}
const safeName = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/)
  .refine(name => !Object.hasOwn(Object.prototype, name) && !/[-_]{2}|[-_]$/.test(name))
const tools = z.array(z.string().trim().regex(/^[a-zA-Z0-9_.:*-]{1,128}$/)).min(1).max(128)
const text = z.string().max(2048).refine(value => !/[\p{Cc}\p{Cf}]|\$\{/u.test(value))
const refs = z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,80}$/), z.string().max(180))
const common = {
  toolFilter: z.strictObject({ include: tools, exclude: tools.optional() }),
  connectionTimeoutMs: z.number().int().min(100).max(120000).optional(),
  requestTimeoutMs: z.number().int().min(100).max(900000).optional(),
}
const definitionSchema = z.union([
  z.strictObject({
    ...common, transport: z.literal('stdio'), command: text, args: z.array(text).max(100).optional(),
    cwd: text.optional(), env: refs.optional(),
  }),
  z.strictObject({
    ...common, transport: z.enum(['streamable-http', 'sse']), url: text, auth: z.literal('oauth').optional(),
    oauth: z.strictObject({ scope: z.string().regex(/^[\w .:/-]{1,500}$/) }).optional(), headers: refs.optional(),
  }),
])
const identity = { name: safeName, revision: z.string().regex(/^[a-f0-9]{64}$/) }
const mutation = z.discriminatedUnion('action', [
  z.strictObject({ ...identity, revision: identity.revision.optional(), action: z.literal('save'), definition: definitionSchema }),
  z.strictObject({ ...identity, action: z.literal('enable'), trusted: z.literal(true) }),
  z.strictObject({ ...identity, action: z.enum(['disable', 'remove']) }),
])
const row = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
const list = (value: unknown) => Array.isArray(value) ? value : []
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value, (_key, item) =>
  item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item)).digest('hex')

function isPublic(address: string) {
  const ip = ipaddr.process(address)
  return ip.range() === 'unicast'
}

async function checkEndpoint(value: string, options: Options, enabling: boolean) {
  const url = URL.canParse(value) ? new URL(value) : null
  requireInput(url && /^https?:\/\//i.test(value) && !/[?#\\\s]/u.test(value) && !url.username && !url.password,
    'Use a server URL without credentials, query parameters or fragments. Put credentials in a header reference.')
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (['localhost', '127.0.0.1', '::1'].includes(host)) {
    requireInput(url.port && !options.reservedPorts.includes(Number(url.port)), 'Use a dedicated local MCP port outside Automnia and its gateway.')
    return
  }
  requireInput(url.protocol === 'https:' && !/(?:^|\.)(localhost|local|internal|home|lan)\.?$/i.test(host),
    'Use HTTPS for remote servers. Plain HTTP is limited to localhost with an explicit port.')
  if (ipaddr.isValid(host)) {
    requireInput(isPublic(host), 'Private, link-local and reserved destinations are blocked.')
  } else if (enabling) {
    const addresses = await lookup(host, { all: true }).catch(() => [])
    requireInput(addresses.length && addresses.every(item => isPublic(item.address)), 'This hostname must resolve only to public addresses.')
  }
}

async function checkDefinition(name: string, definition: McpDefinition, options: Options, enabling: boolean) {
  const local = definition.transport === 'stdio'
  if (local) {
    const command = definition.command || ''
    requireInput((path.isAbsolute(command) || /^[a-zA-Z0-9_][\w.-]*$/.test(command)) &&
      !/[|;&$<>\x60"']/.test(command) &&
      !/^(?:ba|da|z|k|fi|c|tc)?sh$|^(?:cmd|powershell|pwsh|wscript|cscript)(?:\.exe)?$|\.(?:bat|cmd)$/i.test(path.basename(command)),
      'Choose a trusted executable or an absolute executable path. Enter each argument separately.')
    requireInput(!definition.cwd || path.isAbsolute(definition.cwd), 'The working directory must be an absolute path.')
    requireInput(!definition.args?.some(arg => /(?:^--?(?:eval|execute|e|c|command|api[-_]?key|token|password|secret|authorization)(?:=|$)|\b(?:bearer\s+|(?:token|password|api[-_]?key|secret)=)|:\/\/[^/ ]+@|^sk-[\w-]{10,})/i.test(arg)),
      'Avoid inline code and credential arguments. Use an environment reference for secrets.')
  } else {
    await checkEndpoint(definition.url || '', options, enabling)
    requireInput(!definition.oauth || definition.auth === 'oauth', 'Choose OAuth to set a scope.')
  }
  const pairs = Object.entries(definition.headers || definition.env || {})
  requireInput(pairs.length <= 24 && new Set(pairs.map(([key]) => key.toLowerCase())).size === pairs.length,
    'Use up to 24 unique header or environment names.')
  for (const [key, value] of pairs) {
    requireInput(!Object.hasOwn(Object.prototype, key), 'Reserved configuration key.')
    if (local) {
      requireInput(/^[A-Z][A-Z0-9_]*$/.test(key) && !/^(?:PATH$|HOME$|SHELL$|ENV$|NODE_OPTIONS|NODE_PATH|BASH_|LD_|DYLD_|PYTHON|RUBY|PERL|OPENCLAW_|CONTROL_CENTER_|ELECTRON_|AUTOMNIA_)/i.test(key),
        'Use uppercase server-specific environment names. Startup and runtime overrides are blocked.')
    } else {
      requireInput(!/^(?:host|cookie|content-|proxy-|connection|forwarded|x-forwarded-|transfer-encoding|origin|referer|upgrade|mcp-|accept|te$|sec-)/i.test(key),
        'Reserved transport, cookie and routing headers cannot be overridden.')
      requireInput(!(definition.auth && key.toLowerCase() === 'authorization'), 'Choose either OAuth or an Authorization header.')
    }
    const variable = (local ? /^\$\{([A-Z0-9_]+)\}$/ : /^(?:(?:Bearer|Basic) )?\$\{([A-Z0-9_]+)\}$/).exec(value)?.[1]
    const prefix = mcpEnvPrefix(name)
    requireInput(variable?.startsWith(prefix) && variable.length > prefix.length,
      'Use environment references starting with ' + prefix + '. Literal credentials are not accepted.')
    requireInput(variable && options.hasVariable(variable), 'Set ' + variable + ' in the gateway environment before saving.')
  }
}

// Keep hand-written settings opaque. Only definitions reviewed here can be sent
// back to this editor. Revisions also bind confirmation to the exact settings.
export function createMcpRegistryService(options: Options) {
  const key = randomBytes(32)
  const revision = (name: string, record: Row) => createHmac('sha256', key).update(JSON.stringify([name, record])).digest('hex')
  function describe(name: string, record: Row, digests: Record<string, string>): McpServer {
    const { enabled, codex, ...fields } = record
    const parsed = definitionSchema.safeParse(fields)
    const managed = parsed.success && digests[name] === digest([name, codex, fields])
    return {
      name, enabled: enabled !== false, revision: revision(name, record),
      transport: record.command ? 'stdio' : record.transport === 'streamable-http' ? 'streamable-http' : 'sse',
      auth: record.auth === 'oauth' ? 'OAuth' : record.headers ? 'Headers' : record.env ? 'Environment' : 'None',
      ...(managed ? { definition: parsed.data } : {}),
    }
  }
  async function inventory(): Promise<McpRegistry> {
    const config = await options.read()
    const digests = options.readDigests() || {}
    const servers = Object.entries(config.mcp?.servers || {}).map(([name, value]) => describe(name, row(value), digests))
    return { servers, reloadRequired: row(config.gateway?.reload).mode === 'off' }
  }
  let writing = false
  async function change(input: unknown) {
    requireInput(!writing, 'Another server change is saving. Refresh and try again.')
    const parsed = mutation.safeParse(input)
    requireInput(parsed.success, 'Check the server name, transport, tool names, timeout and environment references.')
    const operation = parsed.data
    const { name, action } = operation
    writing = true
    try {
      const config = await options.read()
      const servers = { ...config.mcp?.servers }
      const digests = options.readDigests() || {}
      const previous = Object.hasOwn(servers, name) ? describe(name, servers[name], digests) : null
      requireInput(previous?.revision === operation.revision, 'This name is taken or the server changed. Refresh before trying again.')
      if (action === 'save') {
        requireInput(!previous || (previous.definition && !previous.enabled), 'Disable a managed server before editing it. Use a new name for external settings.')
        requireInput(!Object.keys(servers).some(other => other !== name && mcpEnvPrefix(other) === mcpEnvPrefix(name)), 'This name overlaps another server’s environment prefix.')
        const fields = operation.definition
        await checkDefinition(name, fields, options, false)
        const codex = { defaultToolsApprovalMode: 'prompt' }
        servers[name] = { ...fields, codex, enabled: false }
        digests[name] = digest([name, codex, fields])
      } else {
        requireInput(previous?.definition, 'Externally configured servers can only be changed in OpenClaw.')
        if (action === 'enable') {
          requireInput(!previous.enabled, 'Only a reviewed, disabled server can be enabled here.')
          await checkDefinition(name, previous.definition, options, true)
          servers[name] = { ...servers[name], enabled: true }
        } else if (action === 'disable') {
          servers[name] = { ...servers[name], enabled: false }
        } else {
          requireInput(!previous.enabled, 'Disable this server before removing it.')
          delete servers[name]
          delete digests[name]
        }
      }
      config.mcp = { ...config.mcp, servers }
      await options.write(config)
      if (action === 'save' || action === 'remove') requireInput(options.writeDigests(digests),
        'Configuration changed but the review record could not be saved. Refresh to see the current state.')
      return await inventory()
    } finally {
      writing = false
    }
  }
  async function agentTools(agent: string): Promise<McpTool[]> {
    requireInput(/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(agent), 'Choose a valid agent.')
    const inventory = row(await options.effectiveTools(agent))
    const found = new Map<string, McpTool>()
    for (const group of list(inventory.groups)) {
      for (const item of list(row(group).tools)) {
        const tool = row(item)
        if (tool.source !== 'mcp' || typeof tool.mcpServer !== 'string' || typeof tool.mcpToolName !== 'string') continue
        const server = tool.mcpServer.trim()
        const name = tool.mcpToolName.trim()
        if (!server || !name) continue
        const key = JSON.stringify([server, name])
        const existing = found.get(key)
        if (!existing && found.size >= 500) continue
        found.set(key, { server: server.slice(0, 128), name: name.slice(0, 128),
          denied: tool.deniedBySession === true || existing?.denied === true })
      }
    }
    return [...found.values()]
  }
  return { inventory, change, agentTools }
}
