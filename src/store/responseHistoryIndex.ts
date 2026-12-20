import type { AgentResponse } from '../types/nexus'

export function selectTargetAgentRuns<T extends { agentId?: string | null }>(
  runs: T[],
  targetAgentIds: Iterable<string>,
): T[] {
  const targets = new Set(targetAgentIds)
  if (!targets.size) return []
  return runs.filter((run) => typeof run.agentId === 'string' && targets.has(run.agentId))
}

export type HistoryFilter = 'all' | 'active' | 'queued' | 'failed' | 'complete'

export function filterConversationHistory(responses: AgentResponse[], targets: ReadonlySet<string>, filter: HistoryFilter) {
  if (!targets.size && filter === 'all') return responses
  return responses.filter(entry => {
    if (targets.size && !targets.has(entry.agentId)) return false
    switch (filter) {
      case 'queued': return entry.streaming && entry.transport === 'command-console-queue'
      case 'active': return entry.streaming && entry.transport !== 'command-console-queue'
      case 'failed': return !entry.streaming && !entry.ok
      case 'complete': return !entry.streaming && entry.ok
      default: return true
    }
  })
}

type Match = (text: string, query: string) => boolean
const includes: Match = (text, query) => text.toLocaleLowerCase().includes(query)
const searchCache = new WeakMap<AgentResponse, { query: string; contains: Match; prompt: string; reply: string; matches: boolean }>()

export function responseMatchesQuery(entry: AgentResponse, query: string, agentName: string, contains: Match = includes) {
  if (contains(agentName, query) || contains(entry.agentId, query)) return true
  if (entry.job && [entry.job.source, entry.job.name, entry.job.role || ''].some(text => contains(text, query))) return true
  // Don't repeat locale-aware scans over long, unchanged answers on every
  // streaming update. Check both strings for in-place transport updates.
  const cached = searchCache.get(entry)
  if (cached && cached.query === query && cached.contains === contains && cached.prompt === entry.prompt && cached.reply === entry.response) return cached.matches
  const matches = contains(entry.prompt, query) || contains(entry.response, query)
  searchCache.set(entry, { query, contains, prompt: entry.prompt, reply: entry.response, matches })
  return matches
}

export function indexResponseActivity(responses: AgentResponse[]) {
  const queuedResponsesByAgent = new Map<string, number>()
  const activeResponseByAgent = new Map<string, AgentResponse>()
  let queuedResponseCount = 0
  for (const entry of responses) {
    if (!entry.streaming) continue
    if (entry.transport === 'command-console-queue') {
      queuedResponsesByAgent.set(entry.agentId, (queuedResponsesByAgent.get(entry.agentId) || 0) + 1)
      queuedResponseCount += 1
    } else if (!activeResponseByAgent.has(entry.agentId)) activeResponseByAgent.set(entry.agentId, entry)
  }
  return { queuedResponsesByAgent, activeResponseByAgent, queuedResponseCount }
}

/** Keep DOM work bounded even when a query matches the entire retained history. */
export function selectResponseHistory(
  responses: AgentResponse[],
  query: string,
  agentNameFor: (agentId: string) => string,
  limit: number,
  contains?: (text: string, query: string) => boolean,
) {
  const normalizedQuery = query.trim().toLocaleLowerCase()
  if (!normalizedQuery) return { entries: responses.slice(0, limit).reverse(), total: responses.length }
  const entries: AgentResponse[] = []
  let total = 0
  for (const entry of responses) {
    if (!responseMatchesQuery(entry, normalizedQuery, agentNameFor(entry.agentId), contains)) continue
    total += 1
    if (entries.length < limit) entries.push(entry)
  }
  return { entries: entries.reverse(), total }
}
