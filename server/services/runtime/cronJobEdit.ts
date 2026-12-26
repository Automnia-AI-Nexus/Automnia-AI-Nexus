import type { GatewayClientLike } from '../gateway/gatewayChatService'

export type CronJobEdit = {
  resume?: true
  name?: string
  scheduleKind?: 'every' | 'cron' | 'at'
  schedule?: string
  timezone?: string
  message?: string
  /** Omit to preserve the override, or send null to inherit the agent model. */
  model?: string | null
}

function durationMs(value: string) {
  const units: Record<string, number> = { s: 1000, m: 60000, h: 3600000, d: 86400000, w: 604800000 }
  const ms = Number(value.slice(0, -1)) * units[value.slice(-1)]
  if (!Number.isSafeInteger(ms) || ms <= 0) throw new Error('Invalid schedule duration')
  return ms
}

// Only send the changed fields. The persisted job owns its payload kind,
// delivery policy, interval anchor, enabled state and execution permissions.
export async function editGatewayCronJob(client: Pick<GatewayClientLike, 'request'>, id: string, edit: CronJobEdit) {
  const current = await client.request('cron.get', { id }, { timeoutMs: 10_000 }) as {
    id: string; configRevision: string; declarationKey?: string
    payload: { kind: string }; schedule: { kind: string; expr?: string; tz?: string; staggerMs?: number }
  }
  if (current?.id !== id || !current.configRevision) throw new Error('Refresh the selected automation before editing it.')
  if (/^(heartbeat|skill-collection-review|memory-core):/.test(current.declarationKey ?? '')) {
    throw new Error('System-owned jobs cannot be edited here.')
  }
  const patch: Record<string, unknown> = {}
  if (edit.name) patch.name = edit.name
  if (edit.message || edit.model !== undefined) {
    const kind = current.payload.kind
    if (kind === 'agentTurn') patch.payload = {
      kind,
      ...(edit.message ? { message: edit.message } : {}),
      ...(edit.model !== undefined ? { model: edit.model } : {}),
    }
    else if (edit.model !== undefined) throw new Error('Only agent runs support a model override.')
    else if (kind === 'systemEvent') patch.payload = { kind, text: edit.message }
    else throw new Error('This job does not accept instruction edits.')
  }
  if (edit.scheduleKind === 'every' && edit.schedule) {
    patch.schedule = { kind: 'every', everyMs: durationMs(edit.schedule) }
  } else if (edit.scheduleKind === 'at' && edit.schedule) {
    const when = edit.schedule.startsWith('+') ? Date.now() + durationMs(edit.schedule) : Date.parse(edit.schedule)
    if (edit.resume) {
      if (!Number.isFinite(when) || when <= Date.now()) throw new Error('Choose a future start time.')
      patch.enabled = true
    }
    patch.schedule = { kind: 'at', at: new Date(when).toISOString() }
  } else if (edit.scheduleKind === 'cron' || edit.timezone) {
    const saved = current.schedule.kind === 'cron' ? current.schedule : undefined
    const expr = edit.schedule || saved?.expr
    if (!expr) throw new Error('The schedule has changed. Refresh it before editing its timezone.')
    patch.schedule = { ...saved, kind: 'cron', expr, ...(edit.timezone ? { tz: edit.timezone } : {}) }
  }
  if (!Object.keys(patch).length) throw new Error('No changes supplied.')
  await client.request('cron.update', { id, patch, expectedConfigRevision: current.configRevision }, { timeoutMs: 25_000 })
}
