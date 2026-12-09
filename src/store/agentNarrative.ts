import type { AgentActivityEvent } from '../types/nexus'
import { applyDiagnosticRedactions } from '../utils/diagnosticRedaction'

/** Apply full snapshots in place so a new token never moves narration past its tools. */
export function upsertAgentNarrative(events: AgentActivityEvent[], event: string, data: Record<string, unknown>, createId: () => string, timestamp: string): AgentActivityEvent[] {
  if (event !== 'commentary' && event !== 'reasoning_summary') return events
  if (typeof data.text !== 'string' || typeof data.itemId !== 'string' || !data.itemId) return events
  const text = applyDiagnosticRedactions(data.text).slice(0, 12_000)
  if (!text) return events
  const type = event === 'commentary' ? 'message.block' : 'message.reasoning'
  const runId = typeof data.runId === 'string' ? data.runId.slice(0, 200) : ''
  const dedupeKey = `${event}:${runId}:${data.itemId.slice(0, 200)}`
  const index = events.findIndex(entry => entry.dedupeKey === dedupeKey)
  const previous = events[index]
  const sequence = typeof data.sequence === 'number' && Number.isFinite(data.sequence) ? data.sequence : 0
  if (previous && sequence && Number(previous.payload?.sequence || 0) >= sequence) return events
  const payload = { narrativeKind: event, phase: data.phase === 'complete' ? 'complete' : 'update', sequence, truncated: data.truncated === true }
  if (previous?.label === text && previous.payload?.phase === payload.phase && previous.payload?.truncated === payload.truncated) return events
  const next: AgentActivityEvent = {
    ...(previous || { id: createId(), timestamp }),
    type, label: text, dedupeKey, payload, runId,
    rawSource: event === 'commentary' ? 'gateway.agent.preamble' : 'gateway.agent.thinking',
    severity: 'info', surface: 'chat', collapsed: event === 'reasoning_summary',
  }
  return index < 0 ? [...events, next].slice(-80) : events.map((entry, at) => at === index ? next : entry)
}
