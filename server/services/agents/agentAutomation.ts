import { createHash } from 'node:crypto'
import { nocaSupported, nocaPluginPath } from './nocaSetup'

type Policy = { profile?: string; allow?: string[]; alsoAllow?: string[]; deny?: string[] }
export type Automation = { browser: boolean; computer: boolean; noca_computer?: boolean; noca_browser?: boolean; noca_terminal?: boolean }
type Profile = { cdpPort?: number; cdpUrl?: string; attachOnly?: boolean; headless?: boolean; driver?: string; userDataDir?: string }
export type BrowserConfig = { ssrfPolicy?: unknown; enabled?: boolean; profiles?: Record<string, Profile> }
type Runtime = {
  gateway?: Record<string, unknown>
  browser?: BrowserConfig
  tools?: Policy
  plugins?: { enabled?: boolean; deny?: string[]; allow?: string[]; entries?: Record<string, { enabled?: boolean }>; load?: { paths?: string[] } }
  agents?: { list?: { id: string; tools?: Policy }[]; entries?: Record<string, { tools?: Policy }> }
}

export function agentBrowserProfile(agentId: string) {
  return 'automnia-' + createHash('sha256').update(agentId.trim().toLowerCase()).digest('hex').slice(0, 20)
}

const group = (tool: keyof Automation) => tool === 'browser' || tool === 'noca_browser' ? 'group:ui' : tool === 'noca_terminal' ? 'group:runtime' : 'group:nodes'
const nocaTools = ['noca_computer', 'noca_browser', 'noca_terminal'] as const
export const names = ['browser', 'computer', ...nocaTools] as const
const nocaId = 'automnia-noca'
const includes = (rules: string[] | undefined, name: string) =>
  rules?.some(rule => rule.trim().toLowerCase() === name) ?? false

// Computer control always requires an explicit per-agent grant, even with full command access.
export function agentAutomation(policy: Policy = {}): Automation {
  const denied = (name: keyof Automation) => includes(policy.deny, '*') || includes(policy.deny, name) || includes(policy.deny, group(name))
  const explicit = (name: string) => includes(policy.allow, name) || includes(policy.alsoAllow, name)
  const granted = (tool: typeof nocaTools[number]) => !denied(tool) && !includes(policy.deny, nocaId)
    && !includes(policy.deny, 'group:plugins') && explicit(tool)
  return {
    browser: !granted('noca_browser') && !denied('browser') && (explicit('browser') || includes(policy.allow, '*') || includes(policy.allow, 'group:ui')
      || (!policy.allow?.length && (!policy.profile || policy.profile === 'full'))),
    computer: !denied('computer') && explicit('computer'),
    ...(granted('noca_computer') ? { noca_computer: true } : {}),
    ...(granted('noca_browser') ? { noca_browser: true } : {}),
    ...(granted('noca_terminal') ? { noca_terminal: true } : {}),
  }
}

// Keep one canonical OpenClaw tool policy. Never combine allow with alsoAllow.
// Removing the last grant must not turn an empty allowlist into unrestricted access.
export function setAgentAutomation<T extends Policy>(policy: T, desired: Automation): T {
  const next = { ...policy }
  const other = (list: string[] = []) => list.filter(item => !names.some(name => name === item.trim().toLowerCase()))
  const grants = names.filter(name => desired[name])
  const wasDisabled = includes(policy.deny, '*')
  const deny = other(policy.deny).filter(item => item.trim() !== '*')
  const add = (list: string[], items: string[]) => [...new Set([...list, ...items])]
  if (wasDisabled || policy.allow?.length) {
    const allow = add(wasDisabled ? [] : other([...(policy.allow || []), ...(policy.alsoAllow || [])]), grants)
    delete next.alsoAllow
    if (allow.length) next.allow = allow
    else {
      delete next.allow
      next.deny = ['*']
      return next
    }
  } else {
    const extra = add(other(policy.alsoAllow), grants)
    if (extra.length) next.alsoAllow = extra
    else delete next.alsoAllow
  }
  next.deny = add(deny, names.filter(name => !desired[name] && (!name.startsWith('noca_') || desired[name] === false || includes(policy.deny, name))))
  if (!next.deny.length) delete next.deny
  return next
}

export function automationSettings(config: Runtime, id: string, tools: Policy) {
  const profile = config.browser?.profiles?.[agentBrowserProfile(id)]
  return { ...agentAutomation(tools), showBrowser: profile?.headless === false }
}

export function automationBlocker(config: Runtime, tool: keyof Automation) {
  const noca = tool.startsWith('noca_')
  const id = tool === 'browser' ? 'browser' : noca ? nocaId : 'cua-computer'
  if (tool === 'noca_browser' && config.browser?.ssrfPolicy) return 'Use the built-in browser for custom network policies.'
  if (config.plugins?.enabled === false || config.plugins?.deny?.includes(id) || config.plugins?.entries?.[id]?.enabled === false
    || ((tool === 'browser' || tool === 'noca_browser') && config.browser?.enabled === false)) return `Enable ${id} in the shared OpenClaw settings first.`
  const { deny, allow } = config.tools || {}
  if (includes(deny, '*') || includes(deny, tool) || includes(deny, group(tool))
    || (noca && [tool === 'noca_terminal' ? 'exec' : tool.slice(5), 'group:plugins', nocaId].some(id => includes(deny, id)))
    || (allow?.length && !includes(allow, '*') && !includes(allow, tool) && (noca || !includes(allow, group(tool))))) {
    return `Shared OpenClaw tool policy blocks ${tool}.`
  }
  return ''
}

export function ensureAutomationRuntime(config: Runtime) {
  const agents = config.agents?.list ?? Object.entries(config.agents?.entries ?? {}).map(([id, agent]) => ({ id, tools: agent.tools }))
  const active = nocaTools.filter(name => agents.some(agent => agentAutomation(agent.tools)[name]) && !automationBlocker(config, name))
  // Load the adapter only when an agent needs it. Enabling the first grant
  // also passes through this function and updates the trusted plugin list.
  if (active.length && nocaSupported) {
    config.plugins ??= {}
    config.plugins.entries ??= {}
    config.plugins.entries[nocaId] = { ...config.plugins.entries[nocaId], enabled: true }
    if (config.plugins.allow?.length && !includes(config.plugins.allow, nocaId)) config.plugins.allow.push(nocaId)
    config.plugins.load ??= {}
    const paths = config.plugins.load.paths || []
    config.plugins.load.paths = [...paths.filter(p => !/[\\/]plugins[\\/]automnia-noca[\\/]?$/i.test(p)), nocaPluginPath()]
    if (config.tools?.profile && config.tools.profile !== 'full' && !config.tools.allow?.length) {
      config.tools.alsoAllow = [...new Set([...(config.tools.alsoAllow || []), ...active])]
    }
  }
  const profiles = config.browser?.profiles || {}
  const gatewayPort = Number(config.gateway?.port)
  const start = gatewayPort > 0 && gatewayPort <= 65425 ? gatewayPort + 11 : 18800
  const ports = new Set([start])
  for (const profile of Object.values(profiles)) {
    if (profile.cdpPort) ports.add(profile.cdpPort)
    if (profile.cdpUrl) {
      try { ports.add(Number(new URL(profile.cdpUrl).port)) } catch { /* OpenClaw validates custom URLs. */ }
    }
  }
  for (const agent of agents) {
    if (!agent.tools) continue
    const { browser, computer } = agentAutomation(agent.tools)
    if (!computer && !includes(agent.tools.deny, '*') && !includes(agent.tools.deny, 'computer')) {
      agent.tools.deny = [...(agent.tools.deny || []), 'computer']
    }
    if (computer && !automationBlocker(config, 'computer') && ['win32', 'linux', 'darwin'].includes(process.platform)) {
      config.plugins ??= {}
      config.plugins.entries ??= {}
      config.plugins.entries['cua-computer'] = { ...config.plugins.entries['cua-computer'], enabled: true }
      // Coding omits desktop tools. Each other agent remains explicitly denied.
      if (config.tools?.profile && config.tools.profile !== 'full' && !config.tools.allow?.length && !includes(config.tools.alsoAllow, 'computer')) {
        config.tools.alsoAllow = [...(config.tools.alsoAllow || []), 'computer']
      }
    }
    if (!browser || automationBlocker(config, 'browser')) continue
    const name = agentBrowserProfile(agent.id)
    if (profiles[name]) continue
    let port = start + 1
    while (ports.has(port) && port <= start + 99) port++
    if (port > start + 99) continue // The browser tool rejects missing profiles without falling back.
    ports.add(port)
    config.browser ??= {}
    config.browser.profiles = profiles
    profiles[name] = { cdpPort: port, cdpUrl: `http://127.0.0.1:${port}`, attachOnly: false, headless: true }
  }
}
