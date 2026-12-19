import type { WorkerTeam } from './worker'

export type ToolCall = { type: 'function_call'; call_id: string; name: string; arguments: string }
export type ToolEvent = {
  type: string
  response?: { id?: string; status?: string; error?: { code?: string } }
  item?: ToolCall | { type: 'message'; phase?: string }
}

type Result = Awaited<ReturnType<WorkerTeam['run']>>

// Nuance treats arbitrary JSON (even a failure string) as success. A handoff
// needs a result for protocol continuity, but no second spoken acknowledgement.
export function toolReply(call: ToolCall, result: Result) {
  const state = 'state' in result ? result.state : undefined
  const silent = ('pending' in result && result.pending === true) || ('duplicate' in result && result.duplicate === true)
  const success = ('ok' in result && result.ok) || 'workers' in result || 'updates' in result ||
    (call.name === 'get_task_status' && 'name' in result)
  let output = JSON.stringify(success ? result : { ok: false, message: state || 'Automnia could not complete this request.' })
  if (output.length > 24000) output = JSON.stringify({ ok: false, message: 'The result is too large. Request a narrower result.' })
  return { type: 'function_call_output', call_id: call.call_id, output, ...(silent && { reply: false }) }
}
