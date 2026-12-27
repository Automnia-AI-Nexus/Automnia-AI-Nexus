import type { AgentResponse, OpenClawAgent } from '../types/nexus'
import { chatTitle, recoverRequest, rosterKey, threadFor, type ChatThread } from './chatThreads'
import { foldedText } from './chatArchive'
import { statusFor } from './runMetrics'
import { workRollup } from './workArchive'
import type { TeamChoice } from './teamChat'

export type HistoryFilter = 'recent' | 'pinned' | 'unread' | 'archived'
export type ThreadPatch = Pick<ChatThread, 'pinned' | 'archived' | 'customTitle' | 'lastRead' | 'unreadAgentIds'>
export type ConversationGroup = {
  id: string
  ids: string[]
  members: OpenClawAgent[]
  name: string
  rows: ChatThread[]
  missing: string[]
}

export function displayTitle(thread: ChatThread) {
  return thread.customTitle || thread.title || 'Untitled conversation'
}

export function timestampOrder(a: string, b: string) {
  const millis = (value: string) => value === '0' ? 0 : Date.parse(value) || 0
  return millis(a) - millis(b)
}

export function unread(thread: ChatThread) {
  if (thread.unreadAgentIds) return thread.unreadAgentIds.length > 0
  if (thread.status === 'running' || thread.status === 'queued') return false
  return !!thread.lastRead && timestampOrder(thread.lastRead, thread.updated) < 0
}

export function latestUnreadByAgent(threads: ChatThread[]) {
  const result = new Map<string, ChatThread>()
  for (const thread of threads) {
    if (!thread.archived && unread(thread)) {
      for (const id of thread.unreadAgentIds ?? thread.ids) {
        const current = result.get(id)
        if (!current || byRecency(thread, current) < 0) result.set(id, thread)
      }
    }
  }
  return result
}

export function unreadAgents(threads: ChatThread[]) {
  return new Set(latestUnreadByAgent(threads).keys())
}

export function byRecency(a: ChatThread, b: ChatThread) {
  return timestampOrder(b.updated, a.updated) || a.id.localeCompare(b.id)
}

export function orderedThreads(threads: ChatThread[]) {
  return [...threads].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || byRecency(a, b))
}

export function threadStamp(value: string, now: Date) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  }
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday'
  return date.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  })
}

export function makeGroups(input: {
  threads: ChatThread[]
  agents: OpenClawAgent[]
  teams: { name: string; agentIds: string[] }[]
  filter: HistoryFilter
  query: string
  matches: Set<string>
  active?: string
}) {
  const names = new Map(input.teams.map(team => [rosterKey(team.agentIds), team.name]))
  const agents = new Map(input.agents.map(agent => [agent.id, agent]))
  const groups = new Map<string, ConversationGroup>()
  const search = foldedText(input.query)
  const directory = (ids: string[], fallback: Record<string, string> = {}) => {
    const id = rosterKey(ids)
    const existing = groups.get(id)
    if (existing) return existing
    const members = ids.flatMap(key => agents.get(key) ?? [])
    const missing = ids.filter(key => !agents.has(key))
    const labels = ids.map(key => agents.get(key)?.name || fallback[key] || key)
    const name = ids.length === 1 ? labels[0] : names.get(id)
      || labels.slice(0, 2).map(label => label.split(' ')[0]).join(' & ')
        + (labels.length > 2 ? ' +' + (labels.length - 2) : '')
    const group: ConversationGroup = { id, ids, members, name, rows: [], missing }
    groups.set(id, group)
    return group
  }
  for (const thread of orderedThreads(input.threads)) {
    if (!thread.ids.length) continue
    if (input.filter === 'archived' ? !thread.archived : thread.archived) continue
    if (input.filter === 'pinned' && !thread.pinned) continue
    if (input.filter === 'unread' && (thread.id === input.active || !unread(thread))) continue
    const group = directory(thread.ids, thread.members)
    if (search && !input.matches.has(thread.id)) {
      const fields = [group.name, displayTitle(thread), thread.preview || '', ...group.members.map(a => a.name), ...Object.values(thread.members ?? {})]
      if (!fields.some(value => foldedText(value).includes(search))) continue
    }
    group.rows.push(thread)
  }
  const visible = [...groups.values()].filter(group => group.rows.length)
  if (visible.length || input.threads.length || search || input.filter !== 'recent') return visible
  for (const agent of input.agents) directory([agent.id])
  for (const team of input.teams) {
    if (team.agentIds.length > 1 && team.agentIds.every(id => agents.has(id))) directory(team.agentIds)
  }
  return [...groups.values()]
}

export function updateDirectoryEntry(input: {
  row: AgentResponse
  previous?: ChatThread
  pending?: { ids: string[]; choice?: TeamChoice | null }
  mission?: { selectedAgents: string[]; title: string } | null
  names: Map<string, string>
  active: boolean
  additional: boolean
}) {
  const { previous, row, mission, pending } = input
  const ids = [...new Set([...(pending?.ids ?? previous?.ids ?? mission?.selectedAgents ?? []), row.agentId])]
  const id = threadFor(row)
  const latest = !previous || timestampOrder(row.timestamp, previous.updated) >= 0
  const title = previous?.generatedTitle || (latest ? chatTitle(mission?.title || row.job?.name || row.prompt, previous?.title) : previous.title)
  const updated = latest ? row.timestamp : previous.updated
  // A stream can start in the foreground and finish elsewhere with the same
  // timestamp. Track the actual authors of unseen completions, including teams.
  const unseen = new Set(previous && unread(previous) ? previous.unreadAgentIds ?? previous.ids : [])
  if (input.active) unseen.clear()
  else if (!row.streaming && input.additional && statusFor(row) !== 'cancelled' && row.response.trim()) unseen.add(row.agentId)
  const members = Object.fromEntries(ids.map(key => [key, input.names.get(key) || previous?.members?.[key] || key]))
  const steps = input.additional && !row.streaming ? workRollup(row.activity || []).steps : 0
  const replies = (previous?.replies ?? 0) + Number(!row.streaming && input.additional)
  return {
    ...previous,
    id,
    ids,
    members,
    title,
    updated,
    preview: undefined,
    unreadAgentIds: [...unseen],
    replies,
    steps: (previous?.steps ?? 0) + steps,
    source: latest ? row.job?.source ?? previous?.source : previous.source,
    status: latest ? statusFor(row) : previous.status,
    choice: pending && latest ? pending.choice : previous?.choice,
    lastRead: input.active ? updated : previous?.lastRead || '0',
  } satisfies ChatThread
}

export function combineReplies(live: AgentResponse[], saved: AgentResponse[]) {
  const byId = new Map(saved.map(row => [row.id, row]))
  for (const row of live) {
    const previous = byId.get(row.id)
    if (previous && row.transport === 'chat-checkpoint') continue
    if (previous?.transport === 'chat-checkpoint') {
      byId.set(row.id, recoverRequest(row, previous))
      continue
    }
    if (previous && !previous.streaming && row.streaming) continue
    if (previous?.userTurnId && !row.userTurnId) continue
    if (previous?.response?.trim() && !row.response?.trim() && !row.streaming) continue
    byId.set(row.id, row)
  }
  return [...byId.values()].sort((a, b) => timestampOrder(b.timestamp, a.timestamp))
}

// A token can replace a streaming row without changing the ordering of
// thousands of archived messages. Rebuild for edits that affect merging,
// checkpoint recovery, settled rows, or a different archive snapshot.
export function createTranscriptMerger() {
  let previous: { live: AgentResponse[]; saved: AgentResponse[]; rows: AgentResponse[] } | undefined
  return (live: AgentResponse[], saved: AgentResponse[]) => {
    let rows: AgentResponse[] | undefined
    if (previous?.saved === saved && previous.live.length === live.length) {
      const prior = previous
      rows = prior.rows
      for (let i = 0; i < live.length; i++) {
        const next = live[i]
        const old = prior.live[i]
        if (next === old) continue
        const index = prior.rows.indexOf(old)
        if (index < 0 || !old.streaming || !next.streaming || next.id !== old.id ||
          next.timestamp !== old.timestamp || next.userTurnId !== old.userTurnId ||
          next.transport !== old.transport || next.transport === 'chat-checkpoint') {
          rows = undefined
          break
        }
        if (rows === prior.rows) rows = rows.slice()
        rows[index] = next
      }
    }
    rows ??= combineReplies(live, saved)
    previous = { live, saved, rows }
    return rows
  }
}

export function formatTranscript(thread: ChatThread, rows: AgentResponse[]) {
  const lines = ['# ' + displayTitle(thread), '']
  const sent = new Set<string>()
  // The console supplies newest first. Preserve its inverse order for tied team replies.
  for (const row of [...rows].reverse().sort((a, b) => timestampOrder(a.timestamp, b.timestamp))) {
    const turn = row.userTurnId || row.id
    if (!sent.has(turn) && row.prompt.trim()) {
      lines.push('## You', '', row.prompt.trim(), '')
      sent.add(turn)
    }
    for (const update of row.steers ?? []) lines.push('## You · Follow-up', '', update, '')
    const label = thread.members?.[row.agentId] || row.agentId
    lines.push('## ' + label, '', row.completedAt || row.timestamp, '', row.response.trim(), '')
  }
  return lines.join('\n')
}

export function transcriptFileName(title: string) {
  const safe = Array.from(title.replace(/\p{Cc}/gu, ' ').replace(/[<>:"/\\|?*]/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, 75).join('')
  return 'Automnia - ' + (safe || 'Chat') + '.md'
}
