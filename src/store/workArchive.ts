import type { AgentActivityEvent } from '../types/nexus'
import { applyDiagnosticRedactions } from '../utils/diagnosticRedaction'
import { activityField, workCallId, workEventOutcome } from '../utils/workEventOutcome'

const allowed = /^(?:approval|tool|file|browser|command)\.[a-z_-]+$/
const labelLimit = 180
const stepLimit = 240
const maxBytes = 48 * 1024

function publicField(value: string, limit = labelLimit) {
  return applyDiagnosticRedactions(value.slice(0, limit * 4))
    .replace(/https?:\/\/[^\s]+/gi, raw => {
      try { return new URL(raw).hostname } catch { return '[link]' }
    })
    .replace(/\s+/g, ' ')
    .slice(0, limit)
}

function publicTarget(value: string) {
  if (!value) return ''
  if (/^https?:/i.test(value)) {
    try { return new URL(value).hostname } catch { return '' }
  }
  return publicField(value.split(/[\\/]/).at(-1) || '', 100)
}

// Preserve a display-only timeline. Omit command text, arguments, raw output,
// provider reasoning, absolute paths and approval tokens from durable storage.
export function archiveWork(events: AgentActivityEvent[] | undefined) {
  if (!events?.length) return undefined
  const result: AgentActivityEvent[] = []
  const calls = new Map<string, string>()
  const seen = new Set<string>()
  let remaining = maxBytes - 4
  // Spend the storage budget on the most recent calls first, so a long
  // sequence never drops its final failure or completion from the summary.
  for (const event of events.slice(-stepLimit).reverse()) {
    if (!allowed.test(event.type) || !Number.isFinite(Date.parse(event.timestamp))) continue
    const token = JSON.stringify([event.runId, event.id])
    if (event.id && seen.has(token)) continue
    if (event.id) seen.add(token)
    const payload = event.payload ?? {}
    const approval = event.type.startsWith('approval.')
    const identity = (approval && activityField(payload, 'approvalId', 'requestId')) || workCallId(payload)
    const call = JSON.stringify([event.runId, approval, identity])
    if (identity && !calls.has(call)) calls.set(call, 'step-' + calls.size)
    const toolName = publicField(activityField(payload, 'toolName', 'name', 'tool'), 60)
    const action = publicField(activityField(payload, 'toolAction', 'action', 'operation'), 60)
    const target = publicTarget(activityField(payload, 'path', 'file_path', 'filePath', 'target', 'url', 'filename'))
    const outcome = workEventOutcome(event)
    const id = 'history-' + result.length
    const item: AgentActivityEvent = {
      id,
      type: event.type,
      label: [toolName, action, target].filter(Boolean).join(' · ') || event.type.split('.')[0],
      timestamp: event.timestamp,
      severity: outcome === 'failed' ? 'error' : 'info',
      surface: 'chat',
      rawSource: 'chat.archive',
      collapsed: true,
      dedupeKey: id,
      payload: {
        toolName,
        toolAction: action,
        target,
        toolId: identity ? calls.get(call) : undefined,
        state: outcome,
        summaryOnly: true,
      },
    }
    remaining -= (JSON.stringify(item).length + 1) * 2
    if (remaining < 0) break
    result.push(item)
  }
  return result.length ? result.reverse() : undefined
}

export function workRollup(events: AgentActivityEvent[]) {
  const outcomes = new Map<string, ReturnType<typeof workEventOutcome>>()
  const seen = new Set<string>()
  for (const event of events) {
    const token = JSON.stringify([event.runId, event.id])
    if (!allowed.test(event.type) || (event.id && seen.has(token))) continue
    if (event.id) seen.add(token)
    const payload = event.payload || {}
    const approval = event.type.startsWith('approval.')
    const raw = (approval && activityField(payload, 'approvalId', 'requestId')) || workCallId(payload)
    const key = JSON.stringify([event.runId, approval, raw || event.id || outcomes.size])
    const previous = outcomes.get(key)
    const next = workEventOutcome(event)
    if (!previous || previous === 'active' || next === 'failed') outcomes.set(key, next)
  }
  return {
    steps: outcomes.size,
    failures: [...outcomes.values()].filter(outcome => outcome === 'failed').length,
  }
}
