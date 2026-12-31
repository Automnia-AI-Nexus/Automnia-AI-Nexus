// Tool authorization and model-visible schemas are separate. Full permission
// grants the catalog; Tool Search exposes schemas only when they are needed.
export type ToolSearchConfig = boolean | {
  enabled?: boolean
  mode?: 'tools' | 'directory'
  searchDefaultLimit?: number
  maxSearchLimit?: number
  include?: Array<{ source?: 'openclaw' | 'mcp' | 'client'; name?: string }>
  exclude?: Array<{ source?: 'openclaw' | 'mcp' | 'client'; name?: string }>
}

// Keep web, desktop and scheduler tools directly callable when the runtime provides them.
// This is presentation only: provider setup and the agent's policy still apply.
export const DYNAMIC_TOOL_SEARCH: Exclude<ToolSearchConfig, boolean> = {
  enabled: true,
  mode: 'tools',
  searchDefaultLimit: 3,
  maxSearchLimit: 8,
  exclude: ['web_search', 'web_fetch', 'automations', 'browser', 'computer', 'noca_computer', 'noca_browser', 'noca_terminal'].map(name => ({ source: 'openclaw' as const, name })),
}

export function resolveAutomniaToolSearch(existing?: ToolSearchConfig): ToolSearchConfig {
  const legacyDefault = existing && typeof existing === 'object'
    && (Object.keys(existing).length === 4 || (Object.keys(existing).length === 5
      && (existing.exclude?.length === 2 || existing.exclude?.length === 3 || existing.exclude?.length === 5 || existing.exclude?.length === 6) && existing.exclude.every((selector, i) =>
        selector.source === 'openclaw' && selector.name === DYNAMIC_TOOL_SEARCH.exclude?.[i].name)))
    && existing.enabled === true && existing.mode === 'tools'
    && existing.searchDefaultLimit === 3 && existing.maxSearchLimit === 8
  if (existing === undefined || legacyDefault) {
    return { ...DYNAMIC_TOOL_SEARCH, exclude: DYNAMIC_TOOL_SEARCH.exclude?.map((selector) => ({ ...selector })) }
  }
  return existing
}

export function applyToolSurfaceDefaults(config: { tools?: { toolSearch?: ToolSearchConfig; codeMode?: unknown } }) {
  config.tools ??= {}
  // OpenClaw's implicit automatic Code Mode takes precedence over Tool Search
  // and hides direct schemas. Preserve any explicit operator choice.
  config.tools.codeMode ??= false
  config.tools.toolSearch = resolveAutomniaToolSearch(config.tools.toolSearch)
}

// Agent permissions cannot silently rewrite deployment-wide restrictions.
export function sharedFullAccessConflict(tools?: {
  gatewayPolicy?: { automations?: { scope?: string } }
  allow?: string[]; deny?: string[]; byProvider?: unknown; toolsBySender?: unknown
}) {
  if (tools?.gatewayPolicy?.automations?.scope === 'caller') {
    return 'The shared Gateway automation policy limits all agents to their own jobs. Change that policy before enabling Full Access.'
  }
  if ((tools?.allow?.length && !tools.allow.includes('*')) || tools?.deny?.length
    || Object.keys(tools?.byProvider ?? {}).length || Object.keys(tools?.toolsBySender ?? {}).length) {
    return 'Shared Gateway tool restrictions prevent Full Access. Review the shared tool policy first.'
  }
  return ''
}

// The safe starting surface for a newly recruited or restricted agent. The
// operator can replace this list in Permissions; it is never re-applied once
// an explicit allow/deny policy exists.
export const BASIC_RESTRICTED_TOOLS = ['read', 'write', 'edit', 'apply_patch', 'session_status'] as const

export function isImplicitMainAgentId(agentId: string) {
  return agentId === 'main'
}

export function restrictedToolDefaults<T extends { allow?: string[]; alsoAllow?: string[]; deny?: string[]; profile?: string }>(policy: T): T {
  const next = policy.allow?.length || policy.deny?.length
    ? policy : { ...policy, profile: policy.profile || 'full', allow: [...BASIC_RESTRICTED_TOOLS] }
  // OpenClaw 2026.12.25 requires a single allow list per scope.
  if (!next.allow?.length || !next.alsoAllow?.length) return next
  const combined = { ...next, allow: [...new Set([...next.allow, ...next.alsoAllow])] }
  delete combined.alsoAllow
  return combined
}

export function fullAccessToolPolicy<T extends { exec?: { security?: string; ask?: string }; profile?: string; allow?: string[]; alsoAllow?: string[]; deny?: string[]; byProvider?: unknown; sandbox?: unknown }>(policy: T): T {
  if (policy.exec?.security !== 'full' || policy.exec?.ask !== 'off') return policy
  const next = { ...policy, profile: 'full' }
  const deviceTool = (id: string) => id === 'browser' || id === 'computer' || id === 'noca_computer' || id === 'noca_browser' || id === 'noca_terminal'
  const automationGrants = next.allow?.filter(deviceTool) || []
  if (automationGrants.length) next.alsoAllow = [...new Set([...(next.alsoAllow || []), ...automationGrants])]
  const automationDenials = next.deny?.map(id => id.trim().toLowerCase()).filter(deviceTool)
  delete next.allow
  if (automationDenials?.length) next.deny = automationDenials
  else delete next.deny
  delete next.byProvider
  delete next.sandbox
  return next
}

export function namedAgentToolPolicyForAccess<T extends { exec?: { security?: string; ask?: string }; allow?: string[]; alsoAllow?: string[]; deny?: string[] }>(
  policy: T,
  access: { host: 'gateway'; security: 'allowlist' | 'full'; ask: 'on-miss' | 'always' | 'off' },
): T {
  // Switching command approvals back to Ask must not silently remove all
  // non-command capabilities granted by the prior Full setting.
  const wasFull = policy.exec?.security === 'full' && policy.exec.ask === 'off'
  const isFull = access.security === 'full' && access.ask === 'off'
  // Full access drops broad rules. Preserve their device restrictions explicitly.
  const denied = new Set(policy.deny?.map(id => id.trim().toLowerCase()))
  const allowed = policy.allow?.map(id => id.trim().toLowerCase())
  const blocked = (group: string) => denied.has('*') || denied.has(group)
  const devices = new Set(policy.deny)
  if (blocked('group:ui') || denied.has('browser')
    || (allowed?.length && !allowed.some(id => ['*', 'group:ui', 'browser'].includes(id)))) devices.add('browser')
  if (blocked('group:nodes')) devices.add('computer')
  for (const [tool, group] of [['noca_browser', 'group:ui'], ['noca_computer', 'group:nodes'], ['noca_terminal', 'group:runtime']]) {
    if (blocked(group) || denied.has('group:plugins') || denied.has('automnia-noca')) devices.add(tool)
  }
  return {
    ...policy,
    ...(isFull && devices.size ? { deny: [...devices] } : {}),
    ...(!isFull && wasFull && !policy.allow?.length ? { allow: ['*', ...(policy.alsoAllow || [])], alsoAllow: undefined } : {}),
    profile: 'full',
    exec: access,
  }
}

type MainAgentToolPolicy = {
  exec?: { host?: string; security?: string; ask?: string; [key: string]: unknown }
  profile?: string
  allow?: string[]
  alsoAllow?: string[]
  deny?: string[]
  byProvider?: unknown
  sandbox?: unknown
}

export function mainAgentToolPolicyForAccess<T extends MainAgentToolPolicy>(
  policy: T,
  access: { host: 'gateway'; security: 'allowlist' | 'full'; ask: 'on-miss' | 'always' | 'off' },
): T {
  const fullAccess = access.security === 'full' && access.ask === 'off'
  const next = {
    ...policy,
    ...(fullAccess ? { profile: 'full' } : {}),
    exec: { ...policy.exec, ...access },
  } as T
  return fullAccessToolPolicy(next)
}
