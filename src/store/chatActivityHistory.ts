import { workCallId, workEventOutcome } from '../utils/workEventOutcome'
import type { AgentActivityEvent } from '../types/nexus'
import { applyDiagnosticRedactions, safeDiagnosticPayload } from '../utils/diagnosticRedaction'

const key = 'automnia:chat-activity-history:v1'
const maxChars = 1_500_000
type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>
type Entry = { responseId: string; agentId: string; events: AgentActivityEvent[] }
const parsedHistory = new WeakMap<Storage, { raw: string; entries: Entry[] }>()

function sessionStorage(): Storage | undefined {
  try { return typeof window !== 'undefined' ? window.sessionStorage : undefined } catch { return undefined }
}

function normalizeEvents(input: unknown): AgentActivityEvent[] {
  if (!Array.isArray(input)) return []
  return input.slice(-256).flatMap((event): AgentActivityEvent[] => {
    if (!event || typeof event !== 'object' || typeof event.id !== 'string' || !event.id || typeof event.type !== 'string'
      || !/^(?:message|tool|command|file|browser|approval|agent|run|gateway)\.[\w.-]+$/.test(event.type)
      || typeof event.label !== 'string' || typeof event.timestamp !== 'string' || !Number.isFinite(Date.parse(event.timestamp))) return []
    const source = event.payload && typeof event.payload === 'object' && !Array.isArray(event.payload) ? event.payload as Record<string, unknown> : {}
    const target = source.path || source.file_path || source.filePath || source.filepath || source.filename || source.uri || source.url || source.target
    const toolInput = source.toolInput ?? source.args ?? source.arguments ?? source.input ?? source.params ?? (target ? { file_path: target } : undefined)
    const toolOutput = source.toolOutput ?? source.commandOutput ?? source.output ?? source.result
    const serialize = (value: unknown) => { try { return typeof value === 'string' ? value : value === undefined ? undefined : JSON.stringify(value, null, 2) } catch { return undefined } }
    const outcome = workEventOutcome(event)
    const approvalId = event.type.startsWith('approval.') ? source.approvalId || source.requestId : undefined
    const payload = safeDiagnosticPayload({ ...source,
      toolId: approvalId || workCallId(source),
      toolName: source.toolName || source.tool || source.name,
      toolAction: source.toolAction || source.action || source.operation || source.verb,
      command: source.command || source.cmd || source.commandLine || source.shellCommand,
      ...(toolInput !== undefined ? { toolInput: serialize(toolInput) } : {}),
      ...(toolOutput !== undefined ? { toolOutput: serialize(toolOutput) } : {}),
      ...(outcome === 'failed' ? { ok: false } : {}),
    })
    const label = applyDiagnosticRedactions(event.label)
    const limit = /^(?:message\.block|message\.preview|message\.reasoning)$/.test(event.type) ? 12_000 : 4000
    return [{
      id: event.id.slice(0, 256), type: event.type.slice(0, 100), label: label.slice(0, limit),
      timestamp: event.timestamp, rawSource: 'chat.session-history', severity: ['error', 'warning', 'success'].includes(event.severity) ? event.severity : 'info',
      surface: 'chat', collapsed: Boolean(event.collapsed), dedupeKey: typeof event.dedupeKey === 'string' ? event.dedupeKey.slice(0, 512) : event.id.slice(0, 256),
      ...(typeof event.runId === 'string' ? { runId: event.runId.slice(0, 200) } : {}), ...(label.length > limit ? { payload: { ...payload, truncated: true } } : payload ? { payload } : {}),
    }]
  })
}

function read(storage: Storage | undefined): Entry[] {
  try {
    const raw = storage?.getItem(key)
    if (!raw || raw.length > maxChars) return []
    const cached = storage && parsedHistory.get(storage)
    if (cached?.raw === raw) return cached.entries
    const entries: unknown = JSON.parse(raw)
    if (!Array.isArray(entries)) return []
    const normalized = entries.slice(-40).flatMap(entry => entry && typeof entry.responseId === 'string' && typeof entry.agentId === 'string'
      ? [{ responseId: entry.responseId, agentId: entry.agentId, events: normalizeEvents(entry.events) }] : [])
    if (storage) parsedHistory.set(storage, { raw, entries: normalized })
    return normalized
  } catch { return [] }
}

/** Read-only presentation data; never restores prompts, queued work, or runnable state. */
export function readChatActivity(responseId: string, agentId: string, storage = sessionStorage()): AgentActivityEvent[] {
  return read(storage).find(entry => entry.responseId === responseId && entry.agentId === agentId)?.events || []
}

export function saveChatActivity(responseId: string, agentId: string, events: AgentActivityEvent[], storage = sessionStorage()) {
  if (!responseId || !agentId || !events.length || !storage) return
  const clean = normalizeEvents(events)
  if (!clean.length) return
  const entries = [...read(storage).filter(entry => entry.responseId !== responseId || entry.agentId !== agentId), { responseId, agentId, events: clean }].slice(-40)
  // Serialize each retained entry once, newest first. A large tool result
  // must not force up to forty passes over the same megabyte of JSON.
  const parts: string[] = []
  let remaining = maxChars - 2
  for (let i = entries.length - 1; i >= 0; i--) {
    let part = JSON.stringify(entries[i])
    if (!parts.length && part.length > remaining) {
      // Keep the newest complete events even when one turn exceeds the entire budget.
      const entry = entries[i]
      let budget = remaining - JSON.stringify({ ...entry, events: [] }).length
      let start = entry.events.length
      while (start > 0) {
        budget -= JSON.stringify(entry.events[start - 1]).length + 1
        if (budget < 0) break
        start--
      }
      if (start === entry.events.length) return
      entries[i] = { ...entry, events: entry.events.slice(start) }
      part = JSON.stringify(entries[i])
    }
    if (part.length > remaining) break
    parts.push(part)
    remaining -= part.length + 1
  }
  if (!parts.length) return
  entries.splice(0, entries.length - parts.length)
  const serialized = '[' + parts.reverse().join(',') + ']'
  try { storage.setItem(key, serialized); parsedHistory.set(storage, { raw: serialized, entries }) } catch { /* Optional history must never block a response. */ }
}

export function clearChatActivity(storage = sessionStorage(), preserve?: ReadonlySet<string>) {
  if (storage && preserve?.size) {
    const entries = read(storage).filter(entry => preserve.has(entry.responseId))
    if (entries.length) {
      try {
        const raw = JSON.stringify(entries)
        storage.setItem(key, raw)
        parsedHistory.set(storage, { raw, entries })
        return
      } catch { /* If rewriting fails, clear the stale snapshot below. */ }
    }
  }
  if (storage) parsedHistory.delete(storage)
  try { storage?.removeItem(key) } catch { /* Storage may be unavailable. */ }
}

export function removeChatActivity(ids: ReadonlySet<string>, storage = sessionStorage()) {
  if (!storage || !ids.size) return
  const keep = read(storage).filter(row => !ids.has(row.responseId))
  if (!keep.length) {
    clearChatActivity(storage)
    return
  }
  const raw = JSON.stringify(keep)
  try {
    storage.setItem(key, raw)
    parsedHistory.set(storage, { raw, entries: keep })
  } catch {
    parsedHistory.delete(storage)
  }
}
