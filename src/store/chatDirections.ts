import type { AgentResponse, AgentActivityEvent } from '../types/nexus'
import { workCallId } from '../utils/workEventOutcome'

type Point = NonNullable<AgentResponse['steerPoints']>[number]

// Keep a compact marker rather than persisting copies of partial answers.
function prefixMark(text: string, end: number) {
  let mark = 0
  for (let i = 0; i < end; i++) mark = (Math.imul(mark, 31) + text.charCodeAt(i)) | 0
  return mark
}

export function steerPoint(row: AgentResponse, id: string, timestamp: string): Point {
  const offset = row.response.length
  return { id, timestamp, offset, mark: prefixMark(row.response, offset) }
}

export function recordDirection(rows: AgentResponse[], responseId: string, text: string, point: Point) {
  return rows.map(row => {
    if (row.id !== responseId || row.steerPoints?.some(p => p.id === point.id)) return row
    return { ...row, steers: [...(row.steers || []), text], steerPoints: [...(row.steerPoints || []), point] }
  })
}

type Row = { entry: AgentResponse; index: number }
type Part = { kind: 'user'; id: string; timestamp: string; text: string; targets: string[] }
  | { kind: 'agent'; row: Row; past: boolean }

// Keep the real response ID on the continuation so stop, retry and activity
// persistence still address the original Gateway run.
export function conversationParts(rows: Row[]): Part[] {
  if (!rows.some(r => r.entry.steers?.length)) return rows.map(row => ({ kind: 'agent', row, past: false }))
  const messages = new Map<string, Extract<Part, { kind: 'user' }>>()
  const before = new Map<string, Part[]>()
  const latest: Part[] = []
  for (const { entry, index } of rows) {
    const points = entry.steerPoints ?? []
    const texts = entry.steers ?? []
    const legacy = texts.length - points.length
    let offset = 0
    const groups: AgentActivityEvent[][] = Array.from({ length: points.length + 1 }, () => [])
    const calls = new Map<string, number>()
    for (const event of entry.activity ?? []) {
      const identity = workCallId(event.payload ?? {})
      const key = identity && JSON.stringify([event.runId, identity, event.type.startsWith('approval.')])
      let group = key ? calls.get(key) : undefined
      if (group === undefined) {
        group = points.findIndex(p => Date.parse(event.timestamp) <= Date.parse(p.timestamp))
        if (group < 0) group = points.length
        if (key) calls.set(key, group)
      }
      groups[group].push(event)
    }
    texts.forEach((text, i) => {
      const point = points[i - legacy]
      const id = point?.id ?? 'legacy-' + index + '-' + i
      const existing = messages.get(id)
      if (existing) existing.targets.push(entry.agentId)
      else messages.set(id, { kind: 'user', id, text, timestamp: point?.timestamp ?? entry.timestamp, targets: [entry.agentId] })
      if (!point) return
      // A provider can replace the whole answer on completion. Never cut a
      // replacement at an offset that belonged to a different text.
      const end = point.offset > offset && point.offset <= entry.response.length && prefixMark(entry.response, point.offset) === point.mark
        ? point.offset : offset
      const response = entry.response.slice(offset, end)
      offset = end
      const activity = groups[i - legacy]
      if (!response.trim() && !activity.some(event => /^(tool|browser|file|command|approval)\.|^message\.(block|preview|reasoning)$/.test(event.type))) return
      const parts = before.get(id) ?? []
      parts.push({ kind: 'agent', past: true, row: { index, entry: {
        ...entry, id: entry.id + ':' + id, response, activity, streaming: false, ok: true, durationMs: 0,
        completedAt: undefined, progressLines: undefined, steers: undefined, steerPoints: undefined,
      } } })
      before.set(id, parts)
    })
    const current = points.length ? { ...entry, response: entry.response.slice(offset), activity: groups[points.length], progressLines: undefined } : entry
    latest.push({ kind: 'agent', past: false, row: { entry: current, index } })
  }
  return [...Array.from(messages.values()).sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp))
    .flatMap(message => [...(before.get(message.id) ?? []), message]), ...latest]
}
