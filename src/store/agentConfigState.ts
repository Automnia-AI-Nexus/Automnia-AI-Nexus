import { RuntimeComposer } from '../engine/RuntimeComposer'
import { makeSeedAgents } from '../data/seeds'
import type { OpenClawAgent } from '../types/nexus'

export const MAX_PARTY_SIZE = 6

const DEFAULT_TEMPLATE_AGENT_ID = 'hn-coordinator'
const DEFAULT_ACTIVE_PARTY_IDS = [
  'hn-architect',
  'hn-coordinator',
  'hn-crypto-lead',
]
export const LEGACY_DEFAULT_PARTY_IDS = [
  'hn-netanyahu',
  'hn-commander',
  'hn-coordinator',
  'hn-builder',
  'hn-reviewer',
]
const MAX_PERSISTED_PORTRAIT_LENGTH = 2048

const BUILTIN_RETIRED_AGENT_IDS = new Set([
  'recruit-check-mps3678p',
  'no-such-agent',
  'hn-builder',
  'hn-commander',
  'hn-reviewer',
  'hn-fullstack',
  'hn-netanyahu',
  'hn-crypto-technical',
  'hn-crypto-onchain',
  'hn-crypto-quant',
  'hn-crypto-sentiment',
  'hn-buffett',
  'hn-devops',
  'hn-security',
  'hn-testing',
  'hn-ux',
  'hn-franklin',
  'hn-trump',
])
const RETIRED_AGENT_IDS = new Set(BUILTIN_RETIRED_AGENT_IDS)

const DEFAULT_AGENT_PORTRAIT_SUFFIXES: Record<string, string[]> = {
  'hn-architect': ['agents/elena-vasquez.svg', 'agents/generated/elena-vasquez.jpg'],
  'hn-coordinator': ['agents/sarah-cooper.jpg', 'agents/generated/sarah-cooper.jpg'],
  'hn-crypto-lead': ['agents/marcus-chen.jpg', 'agents/generated/marcus-chen.jpg'],
}

export interface NexusAgentConfigState {
  agents: OpenClawAgent[]
  retiredAgentIds: string[]
  activePartyIds: string[]
  confirmedPartyIds: string[]
}

export function withComputedRuntime(agent: OpenClawAgent): OpenClawAgent {
  const preview = RuntimeComposer.compose(agent)
  return { ...agent, runtime: { ...preview, ...agent.runtime } }
}

export function updateAgentInList(
  agents: OpenClawAgent[],
  agentId: string,
  updater: (agent: OpenClawAgent) => OpenClawAgent,
): OpenClawAgent[] {
  return agents.map((agent) => (agent.id === agentId ? withComputedRuntime(updater(agent)) : agent))
}

function normalizeRetiredAgentId(agentId: string | undefined): string {
  return agentId?.trim().toLowerCase() || ''
}

export function rememberRetiredAgentIds(ids: unknown): string[] {
  const input = Array.isArray(ids) ? ids : []
  for (const rawId of input) {
    if (typeof rawId !== 'string') continue
    const id = normalizeRetiredAgentId(rawId)
    if (/^[a-z0-9-]+$/.test(id)) RETIRED_AGENT_IDS.add(id)
  }
  return retiredAgentIdsForStore()
}

export function rememberRetiredAgentId(agentId: string): string[] {
  const id = normalizeRetiredAgentId(agentId)
  if (/^[a-z0-9-]+$/.test(id)) RETIRED_AGENT_IDS.add(id)
  return retiredAgentIdsForStore()
}

/** A retired id can be used again for a fresh agent incarnation. */
export function clearRetiredAgentId(agentId: string): string[] {
  const id = normalizeRetiredAgentId(agentId)
  if (/^[a-z0-9-]+$/.test(id)) RETIRED_AGENT_IDS.delete(id)
  return retiredAgentIdsForStore()
}

export function retiredAgentIdsForStore(): string[] {
  return [...RETIRED_AGENT_IDS]
    .filter((id) => !BUILTIN_RETIRED_AGENT_IDS.has(id))
    .sort((a, b) => a.localeCompare(b))
}

export function isRetiredAgentId(agentId: string | undefined): boolean {
  const id = normalizeRetiredAgentId(agentId)
  return Boolean(id && RETIRED_AGENT_IDS.has(id))
}

let seedCache: OpenClawAgent[] | null = null
export function getSeedAgents(): OpenClawAgent[] {
  if (!seedCache) seedCache = makeSeedAgents()
  return seedCache
}

export function resolveDefaultTemplateAgentId(agents: OpenClawAgent[]): string | null {
  const selectableAgents = agents.filter((agent) => !isRetiredAgentId(agent.id))
  if (selectableAgents.some((agent) => agent.id === DEFAULT_TEMPLATE_AGENT_ID)) return DEFAULT_TEMPLATE_AGENT_ID
  return selectableAgents[0]?.id ?? null
}

export function getDefaultTemplateAgent(): OpenClawAgent {
  const agents = getSeedAgents()
  const defaultId = resolveDefaultTemplateAgentId(agents)
  return agents.find((agent) => agent.id === defaultId) ?? agents[0]!
}

export function makeDefaultParty(agents: OpenClawAgent[]): string[] {
  const validIds = new Set(agents.map((agent) => agent.id).filter((id) => !isRetiredAgentId(id)))
  const preferred = DEFAULT_ACTIVE_PARTY_IDS.filter((id) => validIds.has(id))
  const preferredIds = new Set(preferred)
  const fillers = [...validIds].filter((id) => !preferredIds.has(id))
  return [...preferred, ...fillers].slice(0, MAX_PARTY_SIZE)
}

export function sameOrderedIds(left: unknown, right: string[]): boolean {
  return Array.isArray(left) && left.length === right.length && left.every((id, index) => id === right[index])
}

export function sanitizePartyIds(ids: unknown, agents: OpenClawAgent[]): string[] {
  if (!Array.isArray(ids)) return makeDefaultParty(agents)
  const validIds = new Set(agents.map((agent) => agent.id).filter((id) => !isRetiredAgentId(id)))
  const next: string[] = []
  for (const id of ids) {
    if (typeof id !== 'string' || !validIds.has(id) || next.includes(id)) continue
    next.push(id)
    if (next.length >= MAX_PARTY_SIZE) break
  }
  return next
}

export function isDefaultAgentPortrait(agentId: string, portrait: string | undefined): boolean {
  if (typeof portrait !== 'string' || !portrait.trim()) return false
  const normalized = portrait.trim().replace(/\\/g, '/').replace(/^https?:\/\/[^/]+/i, '')
  return Boolean(DEFAULT_AGENT_PORTRAIT_SUFFIXES[agentId]?.some((suffix) => normalized.endsWith(suffix)))
}

export function isUsablePortrait(value: string | undefined): value is string {
  if (typeof value !== 'string' || !value.trim()) return false
  if (value.startsWith('data:')) return /^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/]+=*$/i.test(value)
  return true
}

function isPersistablePortrait(value: string | undefined): value is string {
  if (!isUsablePortrait(value)) return false
  const portrait = value.trim()
  if (/^(data|blob):/i.test(portrait)) return false
  return portrait.length <= MAX_PERSISTED_PORTRAIT_LENGTH
}

function clampPercent(value: number | undefined, fallback: number): number {
  if (!Number.isFinite(value)) return fallback
  return Math.min(99, Math.max(1, Math.round(value as number)))
}

export function sanitizeAgentForStore(agent: OpenClawAgent): OpenClawAgent {
  const pct = (value: number, fallback: number) => clampPercent(value, fallback)
  const seedPortrait = getSeedAgents().find((seed) => seed.id === agent.id)?.portrait || ''
  return withComputedRuntime({
    ...agent,
    portrait: isUsablePortrait(agent.portrait)
      ? agent.portrait
      : isUsablePortrait(seedPortrait)
        ? seedPortrait
        : '',
    performance: {
      ...agent.performance,
      xp: Math.max(0, Math.round(agent.performance.xp || 0)),
      completedMissions: Math.max(0, Math.round(agent.performance.completedMissions || 0)),
      failedMissions: Math.max(0, Math.round(agent.performance.failedMissions || 0)),
      efficiencyAverage: pct(agent.performance.efficiencyAverage, 70),
      heartbeatStability: pct(agent.performance.heartbeatStability, 70),
      runtimeEfficiency: pct(agent.performance.runtimeEfficiency, 70),
      errors: Math.min(99, Math.max(0, Math.round(agent.performance.errors || 0))),
    },
  })
}

export function sanitizeAgentForPersistentStore(agent: OpenClawAgent): OpenClawAgent {
  const sanitized = sanitizeAgentForStore(agent)
  const seedPortrait = getSeedAgents().find((seed) => seed.id === agent.id)?.portrait || ''
  return {
    ...sanitized,
    portrait: isPersistablePortrait(sanitized.portrait)
      ? sanitized.portrait
      : isPersistablePortrait(seedPortrait)
        ? seedPortrait
        : '',
  }
}

export function makeAgentConfigState(): NexusAgentConfigState {
  const agents = getSeedAgents().filter((agent) => !isRetiredAgentId(agent.id)).map(withComputedRuntime)
  return {
    agents,
    retiredAgentIds: retiredAgentIdsForStore(),
    // A fresh install starts with a roster, not a deployed party. Once the
    // operator chooses agents, the explicit arrays are persisted and restored
    // on later launches.
    activePartyIds: [],
    confirmedPartyIds: [],
  }
}

function isObject(value: unknown) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []
}

// Validate each row before composing runtime defaults. Older installs may have
// only part of a seed, or a single broken entry among many healthy custom agents.
function restoredAgent(row: OpenClawAgent, seed?: OpenClawAgent): OpenClawAgent | undefined {
  const agent = seed ? { ...seed, ...row } : row
  if (![agent.name, agent.role, agent.className, agent.behaviorProfile].every(v => typeof v === 'string')
    || ![agent.attributes, agent.soul, agent.mds, agent.heartbeat, agent.performance].every(isObject)
    || !isObject(agent.mds.capabilities)) return
  const model = (value: OpenClawAgent['model']) => isObject(value) ? {
    primary: typeof value?.primary === 'string' ? value.primary : undefined,
    fallbacks: strings(value?.fallbacks),
  } : undefined
  const library = agent.mds.skillLibrary
  return sanitizeAgentForStore({
    ...agent,
    portrait: seed && isDefaultAgentPortrait(seed.id, row.portrait) ? seed.portrait : agent.portrait,
    level: Number.isFinite(agent.level) ? agent.level : seed?.level ?? 1,
    workspace: typeof agent.workspace === 'string' ? agent.workspace : undefined,
    model: model(agent.model),
    effectiveModel: model(agent.effectiveModel),
    unlockedSkills: strings(agent.unlockedSkills),
    mds: {
      ...agent.mds, toolAccess: strings(agent.mds.toolAccess),
      skillLibrary: library ? {
        ...library, preferredSkills: strings(library.preferredSkills),
        knownSkills: Array.isArray(library.knownSkills) ? library.knownSkills.filter(skill =>
          skill && typeof skill.id === 'string' && typeof skill.name === 'string' && typeof skill.description === 'string') : [],
      } : undefined,
    },
  })
}

export function mergeAgentConfigState(data: Partial<NexusAgentConfigState>): NexusAgentConfigState {
  const seeds = getSeedAgents()
  const byId = new Map(seeds.map(seed => [seed.id, seed]))
  const restored = new Map<string, OpenClawAgent>()
  for (const row of data.agents || []) {
    if (typeof row?.id !== 'string' || !row.id.trim() || restored.has(row.id)) continue
    const agent = restoredAgent(row, byId.get(row.id))
    if (agent) restored.set(row.id, agent)
  }
  if (data.agents?.length && !restored.size) throw new Error('No readable agent records')
  // Do not mutate retirement state until the snapshot has been validated.
  rememberRetiredAgentIds(data.retiredAgentIds)
  for (const [id, agent] of restored) byId.set(id, agent)
  const agents = [...byId.values()].filter(agent => !isRetiredAgentId(agent.id))
    .map(agent => restored.has(agent.id) ? agent : sanitizeAgentForStore(agent))
  const party = (ids?: string[]) => sameOrderedIds(ids, LEGACY_DEFAULT_PARTY_IDS)
    ? makeDefaultParty(agents) : sanitizePartyIds(ids ?? [], agents)
  const activePartyIds = party(data.activePartyIds)
  return {
    agents,
    retiredAgentIds: retiredAgentIdsForStore(),
    activePartyIds,
    confirmedPartyIds: party(data.confirmedPartyIds).filter(id => activePartyIds.includes(id)),
  }
}

export function partializeAgentConfigState(state: NexusAgentConfigState): NexusAgentConfigState {
  const agents = state.agents.filter((agent) => !isRetiredAgentId(agent.id)).map(sanitizeAgentForPersistentStore)
  return {
    retiredAgentIds: state.retiredAgentIds,
    agents,
    activePartyIds: sanitizePartyIds(state.activePartyIds, agents),
    confirmedPartyIds: sanitizePartyIds(state.confirmedPartyIds, agents),
  }
}
