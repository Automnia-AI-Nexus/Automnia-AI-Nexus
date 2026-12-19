import type { AgentActivityEvent } from '../types/nexus'

export type WorkOutcome = 'active' | 'done' | 'failed' | 'cancelled' | 'skipped'

export function activityField(payload: Record<string, unknown>, ...keys: string[]) {
  for (const key of keys) if (typeof payload[key] === 'string' && (payload[key] as string).trim()) return (payload[key] as string).trim()
  return ''
}

export function workCallId(payload: Record<string, unknown>) {
  return activityField(payload, 'toolId', 'toolCallId', 'tool_call_id', 'callId')
}

export function workEventOutcome(event: AgentActivityEvent): WorkOutcome {
  const type = event.type.toLowerCase()
  const state = activityField(event.payload || {}, 'state', 'status', 'phase').toLowerCase()
  // Stopped and skipped calls often include ok:false. They are still distinct outcomes.
  if (/\.(?:cancelled|canceled|aborted)$/.test(type) || /^(?:cancelled|canceled|aborted)$/.test(state)) return 'cancelled'
  if (/\.skipped$/.test(type) || state === 'skipped') return 'skipped'
  const exitCode = event.payload?.exitCode ?? event.payload?.exit_code
  const nonzero = typeof exitCode === 'number' ? exitCode !== 0 : typeof exitCode === 'string' && /^-?\d+$/.test(exitCode.trim()) && Number(exitCode) !== 0
  if (event.severity === 'error' || event.payload?.ok === false || event.payload?.isError === true || nonzero
    || /\.(?:error|fail|failed|failure|blocked|denied|timeout|timed_out|expired)$/.test(type)
    || /^(?:error|fail|failed|failure|blocked|denied|timeout|timed_out|expired)$/.test(state)) return 'failed'
  if (/\.(?:finished|complete|completed|done|succeeded|success|allowed|result|end|approved)$/.test(type) || /^(?:done|complete|completed|finished|success|successful|succeeded|ok|result|end|allowed|approved)$/.test(state)) return 'done'
  return 'active'
}
