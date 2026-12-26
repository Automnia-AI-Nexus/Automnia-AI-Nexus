import type { AgentResponse } from '../types/nexus'
import { runOutcomeLabel } from '../utils/runOutcome'

export type RunSource = 'chat' | 'team' | 'scheduled'
export type RunStatus = 'running' | 'queued' | 'complete' | 'cancelled' | 'failed' | 'timeout' | 'blocked'
export type RunSample = {
  id: string
  thread: string
  agentId: string
  timestamp: number
  status: RunStatus
  source: RunSource
  runtime: number | null
  firstOutput: number | null
  wait: number | null
  model?: string
  route?: string
  fallback?: boolean
  failure?: string
}

export function intervalMs(from?: string, to?: string) {
  if (!from || !to) return null
  const elapsed = Date.parse(to) - Date.parse(from)
  return Number.isFinite(elapsed) && elapsed >= 0 ? elapsed : null
}

export function measuredRuntime(row: AgentResponse) {
  const elapsed = intervalMs(row.startedAt, row.completedAt)
  if (elapsed !== null && elapsed > 0) return elapsed
  if (Number.isFinite(row.durationMs) && row.durationMs > 0) return row.durationMs
  return null
}

export function statusFor(row: AgentResponse): RunStatus {
  if (row.streaming) return row.transport === 'command-console-queue' ? 'queued' : 'running'
  if (row.ok) return 'complete'
  const label = runOutcomeLabel(row)
  if (label === 'Cancelled' || /^(?:expired|interrupted|stopped|queue_cancelled)$/i.test(row.failureKind || '')) return 'cancelled'
  if (label === 'Timed out') return 'timeout'
  if (label === 'Blocked') return 'blocked'
  return 'failed'
}

export function makeRunSample(row: AgentResponse, thread: string, team: boolean): RunSample {
  const status = statusFor(row)
  return {
    id: row.id,
    thread,
    agentId: row.agentId,
    timestamp: Date.parse(row.completedAt || '') || Date.parse(row.timestamp) || 0,
    status,
    source: row.job ? 'scheduled' : team ? 'team' : 'chat',
    runtime: row.streaming ? null : measuredRuntime(row),
    firstOutput: intervalMs(row.startedAt || row.timestamp, row.firstTokenAt),
    wait: intervalMs(row.queuedAt, row.startedAt),
    model: row.modelId,
    route: row.billingRoute,
    fallback: row.fallbackUsed,
    failure: row.failureKind,
  }
}

export function isPending(status: RunStatus) {
  return status === 'running' || status === 'queued'
}

export function isFailure(status: RunStatus) {
  return status === 'failed' || status === 'blocked' || status === 'timeout'
}

export const runStatusLabels: Record<RunStatus, string> = {
  running: 'Working',
  queued: 'Queued',
  complete: 'Completed',
  cancelled: 'Stopped',
  failed: 'Failed',
  timeout: 'Timed out',
  blocked: 'Blocked',
}

export const sourceLabels: Record<RunSource, string> = {
  chat: 'Individual chat',
  team: 'Team chat',
  scheduled: 'Scheduled work',
}

export function uniqueRuns(saved: RunSample[], live: RunSample[]) {
  const index = new Map(saved.map(sample => [sample.id, sample]))
  for (const sample of live) {
    const previous = index.get(sample.id)
    if (previous && !isPending(previous.status) && isPending(sample.status)) continue
    if (previous && previous.status === sample.status) {
      index.set(sample.id, {
        ...sample,
        runtime: sample.runtime ?? previous.runtime,
        firstOutput: sample.firstOutput ?? previous.firstOutput,
        wait: sample.wait ?? previous.wait,
        model: sample.model || previous.model,
        route: sample.route || previous.route,
        fallback: sample.fallback ?? previous.fallback,
        timestamp: sample.timestamp || previous.timestamp,
      })
      continue
    }
    index.set(sample.id, sample)
  }
  return [...index.values()].sort((a, b) => b.timestamp - a.timestamp || a.id.localeCompare(b.id))
}

export function timeSummary(values: (number | null)[]) {
  const times = values.filter((ms): ms is number => ms !== null && Number.isFinite(ms) && ms >= 0)
    .sort((a, b) => a - b)
  const count = times.length
  if (!count) return { count, median: null, p95: null, mean: null, longest: null }
  const middle = Math.floor(count / 2)
  const median = count % 2 === 1 ? times[middle] : (times[middle - 1] + times[middle]) / 2
  return {
    count,
    median,
    p95: times[Math.ceil(count * .95) - 1],
    mean: times.reduce((sum, value) => sum + value, 0) / count,
    longest: times[count - 1],
  }
}

export function summarizeRuns(rows: RunSample[]) {
  const completed = rows.filter(row => row.status === 'complete')
  const failures = rows.filter(row => isFailure(row.status))
  const decisions = completed.length + failures.length
  const counts = {
    complete: completed.length,
    failed: failures.length,
    blocked: failures.filter(row => row.status === 'blocked').length,
    timeout: failures.filter(row => row.status === 'timeout').length,
    cancelled: rows.filter(row => row.status === 'cancelled').length,
    running: rows.filter(row => row.status === 'running').length,
    queued: rows.filter(row => row.status === 'queued').length,
  }
  return {
    ...counts,
    decisions,
    success: decisions ? 100 * completed.length / decisions : null,
    runtime: timeSummary(completed.map(row => row.runtime)),
    response: timeSummary(completed.map(row => row.firstOutput)),
    queue: timeSummary(rows.filter(row => !isPending(row.status)).map(row => row.wait)),
    fallbacks: rows.filter(row => row.fallback && !isPending(row.status)).length,
    lastRun: rows.reduce((latest, row) => Math.max(latest, row.timestamp), 0),
  }
}

export type RunSummary = ReturnType<typeof summarizeRuns>
export type RunSort = 'recent' | 'slowest' | 'attention' | 'name' | 'completed' | 'success' | 'fastest'
export type RunScope = 'all' | 'party' | 'active' | 'attention'

type Identity = { id: string; name: string; portrait?: string }
export type AgentPerformance = Identity & {
  busy: boolean
  rows: RunSample[]
  summary: RunSummary
}

export function comparePerformance(a: AgentPerformance, b: AgentPerformance, sort: RunSort) {
  const recent = b.summary.lastRun - a.summary.lastRun
  const byName = a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
  if (sort === 'name') return byName
  if (sort === 'completed') return b.summary.complete - a.summary.complete || recent || byName
  if (sort === 'success') return (b.summary.success ?? -1) - (a.summary.success ?? -1) || b.summary.complete - a.summary.complete || byName
  if (sort === 'fastest') return (a.summary.response.median ?? Infinity) - (b.summary.response.median ?? Infinity) || byName
  if (sort === 'attention') return b.summary.failed - a.summary.failed || recent || byName
  if (sort === 'slowest') return (b.summary.runtime.median ?? -1) - (a.summary.runtime.median ?? -1) || recent || byName
  return Number(b.busy) - Number(a.busy) || recent || byName
}

export function performanceReport(input: {
  agents: Identity[]
  rows: RunSample[]
  busy: string[]
  party: string[]
  scope: RunScope
  sort: RunSort
  source: RunSource | 'all'
  since: number
  query: string
  model?: string
  outcome?: RunStatus | 'fallback' | ''
  route?: string
}) {
  const busy = new Set(input.busy)
  const party = new Set(input.party)
  const query = input.query.toLocaleLowerCase().trim()
  const buckets = new Map<string, RunSample[]>()
  for (const row of input.rows) {
    if (input.source !== 'all' && row.source !== input.source) continue
    if (input.model && input.model !== row.model) continue
    if (input.route && input.route !== row.route) continue
    if (input.outcome === 'fallback' ? !row.fallback : input.outcome && row.status !== input.outcome) continue
    if (!Number.isFinite(row.timestamp)) continue
    if (row.timestamp < input.since && !isPending(row.status)) continue
    const existing = buckets.get(row.agentId)
    if (existing) existing.push(row)
    else buckets.set(row.agentId, [row])
  }
  const list: AgentPerformance[] = []
  for (const agent of input.agents) {
    if (input.scope === 'party' && !party.has(agent.id)) continue
    const matchesAgent = [agent.name, agent.id].some(field => field.toLocaleLowerCase().includes(query))
    const candidates = buckets.get(agent.id) ?? []
    const rows = matchesAgent ? candidates : candidates.filter(row => row.model?.toLocaleLowerCase().includes(query))
    if (!rows.length && (!matchesAgent || input.model || input.route || input.outcome)) continue
    const summary = summarizeRuns(rows)
    const working = summary.running > 0 || (input.source === 'all' && !input.model && !input.route && !input.outcome && matchesAgent && busy.has(agent.id))
    if (input.scope === 'active' && !working && !summary.queued) continue
    if (input.scope === 'attention' && !summary.failed) continue
    list.push({ ...agent, busy: working, summary, rows })
  }
  const rows = list.flatMap(agent => agent.rows)
  return {
    agents: list.sort((a, b) => comparePerformance(a, b, input.sort)),
    summary: summarizeRuns(rows),
    rows,
  }
}

export function bucketRuns(rows: RunSample[], from: number, now: number, count = 12) {
  if (!Number.isInteger(count) || count < 1 || count > 100 || !(now > from)) return []
  const step = (now - from) / count
  const buckets = Array.from({ length: count }, (_, i) => ({
    from: from + step * i,
    to: from + step * (i + 1),
    complete: 0,
    failed: 0,
    stopped: 0,
  }))
  for (const row of rows) {
    if (!Number.isFinite(row.timestamp) || row.timestamp < from || row.timestamp > now || isPending(row.status)) continue
    const index = Math.min(count - 1, Math.floor((row.timestamp - from) / step))
    if (row.status === 'complete') buckets[index].complete++
    else if (isFailure(row.status)) buckets[index].failed++
    else buckets[index].stopped++
  }
  return buckets
}

export function prettyTime(ms: number | null) {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return '—'
  if (ms < 999.5) return Math.round(ms) + ' ms'
  if (ms < 9950) return (ms / 1000).toFixed(1) + ' s'
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return seconds + ' s'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return minutes + 'm ' + seconds % 60 + 's'
  return Math.floor(minutes / 60) + 'h ' + minutes % 60 + 'm'
}

export function prettyRate(value: number | null) {
  if (value === null || !Number.isFinite(value)) return '—'
  if (value > 0 && value < .1) return '<0.1%'
  if (value > 99.9 && value < 100) return '>99.9%'
  return Math.max(0, Math.min(100, Number(value.toFixed(1)))) + '%'
}
