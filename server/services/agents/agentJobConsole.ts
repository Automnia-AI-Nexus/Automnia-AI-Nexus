import { randomUUID } from 'node:crypto'
import { isMemoryDreamingJob } from '../../../src/utils/memoryDreaming'
import type { AgentResponse } from '../../../src/types/nexus'
import type { Shift } from '../../shiftContracts'
import type { Mission, MissionCronJob } from '../missions/missionStateService'
import { workLabel } from '../gateway/channelWork'

type Row = Record<string, unknown>
type Job = NonNullable<AgentResponse['job']>
type Request = { agentId: string; prompt: string; job: Job; userTurnId: string; missionId?: string }
type Frame = { id: string; event: 'job'; source: 'agent-job'; timestamp: string; agentId: string; entry: AgentResponse }
type Saved = { since: number; cleared: Record<string, number>; requests: Array<[string, Request]> }
type Database = {
  prepare: (sql: string) => { all: (...args: unknown[]) => Row[] }
  close?: () => void
}

type Options = {
  open: () => Database | undefined
  read: () => Saved | null
  save: (value: Saved) => void
  visible: (agentId: string) => boolean
  sanitize: (value: string) => string
  missions: Map<string, Mission>
  shifts: Map<string, Shift>
  publish: (frame: Frame) => void
  connected: () => boolean
  warn: (error: unknown) => void
}

const HISTORY = 80
const string = (value: unknown) => typeof value === 'string' ? value.trim() : ''
const object = (value: unknown): Row => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
const iso = (ms: number) => new Date(ms).toISOString()
const cronKey = (jobId: string, start: number) => `cron:${jobId}:${start}`

// Keep runtime instructions, profile paths, and prior memory out of the user bubble.
function assignment(value: string) {
  const text = /^Automnia (?:credits compact )?runtime context:/i.test(value)
    ? value.split('Use ![description](path) for images.\n')[1] || '' : value
  return text.split(/\nTEAM_SYNC logging contract \(required\):/i)[0].trim()
}

// A receipt is visible before the first token and survives removal of a one-shot job.
// Finished runs get their actual reply from task_runs, not from the CLI exit code.
const receiptsSql = `
  SELECT r.job_id AS source_id, r.started_at_ms AS started_at, r.agent_id,
         'cron' AS runtime, r.status, r.finished_at_ms AS ended_at, r.error_text AS error, j.name, j.description,
         json_extract(j.job_json, '$.payload.message') AS message,
         json_extract(j.job_json, '$.payload.text') AS system_message,
         json_extract(j.job_json, '$.declarationKey') AS declaration_key
    FROM cron_run_receipts r
    LEFT JOIN cron_jobs j ON j.store_key = r.store_key AND j.job_id = r.job_id
   WHERE r.status = 'running' OR r.finished_at_ms >= ?
   ORDER BY r.finished_at_ms IS NULL DESC, r.finished_at_ms DESC LIMIT ?`

const historySql = `
  SELECT t.task_id, t.runtime, t.source_id, t.agent_id, t.label, t.task, t.status,
         coalesce(t.started_at,t.created_at) AS started_at, t.ended_at, t.error,
         t.terminal_summary, t.terminal_outcome, t.last_tool_name, t.child_session_key, t.run_id,
         json_extract(t.detail_json, '$.completionStatus') AS completion_status,
         json_extract(t.detail_json, '$.status') AS result_status,
         json_extract(t.detail_json, '$.model') AS model,
         json_extract(t.detail_json, '$.provider') AS provider,
         j.name, j.description, json_extract(j.job_json, '$.payload.message') AS message,
         json_extract(j.job_json, '$.payload.text') AS system_message,
         json_extract(j.job_json, '$.declarationKey') AS declaration_key
    FROM task_runs t
    LEFT JOIN cron_jobs j ON t.runtime = 'cron' AND j.job_id = t.source_id
      AND j.store_key = json_extract(t.detail_json, '$.storeKey')
   WHERE (t.status = 'running' OR t.ended_at >= ?)
     AND (t.runtime != 'cron' OR json_extract(t.detail_json, '$.kind') = 'cron-run' OR t.status = 'running')
   ORDER BY t.ended_at IS NULL DESC, t.ended_at DESC LIMIT ?`

/** Read-only projection of work owned by OpenClaw. It never submits another turn. */
export function createAgentJobConsole(options: Options) {
  const frames = new Map<string, Frame>()
  const active = new Map<string, string>()
  const missingSince = new Map<string, number>()
  const runs = new Map<string, string>()
  const lastTool = new Map<string, string>()
  const requests = new Map<string, Request>()
  // A finish event can omit the job metadata present on its start or receipt.
  const dreamingIds = new Set<string>()
  function skipDreaming(cronId: string, row: Row) {
    if (!cronId) return false
    if (dreamingIds.has(cronId)) return true
    if (row.declaration_key !== 'memory-core:memory-dreaming-promotion'
      && !string(row.description).includes('[managed-by=memory-core.short-term-promotion]')
      && !isMemoryDreamingJob('Cron', row.name || row.label, row.system_message || row.message)) return false
    dreamingIds.add(cronId)
    if (dreamingIds.size > HISTORY) dreamingIds.delete(dreamingIds.values().next().value!)
    return true
  }

  let cleared: Record<string, number> = {}
  let timer: NodeJS.Timeout | undefined
  let loaded = false
  let enabledAt = Date.now()
  let lastRead = 0
  let schemaReady = false
  let lastWarning = 0
  let dirty = false

  function clean(value: unknown, max = 4000) {
    const visible = options.sanitize(string(value)).trim()
    return visible.length <= max ? visible : visible.slice(0, max - 1).trimEnd() + '…'
  }

  function load() {
    if (loaded) return
    const saved = options.read()
    enabledAt = saved?.since ?? enabledAt
    dirty = !saved
    cleared = saved?.cleared ?? {}
    for (const [key, request] of saved?.requests || []) {
      if (isMemoryDreamingJob(request.job.source, request.job.name, request.prompt)) {
        if (key.startsWith('cron:')) dreamingIds.add(key.slice(5, key.lastIndexOf(':')))
        dirty = true
      } else requests.set(key, request)
    }
    loaded = true
  }

  function save() {
    if (!dirty) return
    while (requests.size > HISTORY * 2) requests.delete(requests.keys().next().value!)
    options.save({ since: enabledAt, cleared, requests: [...requests] })
    dirty = false
  }

  function describe(row: Row, id: string, agentId: string, cronId: string): Request {
    const base = { agentId, userTurnId: id }
    if (!cronId) {
      const name = clean(row.label, 140) || 'Agent task'
      return { ...base, job: { source: 'Task', name }, prompt: clean(assignment(string(row.task))) || name }
    }

    const description = string(row.description)
    const missionId = /\bcontrol-center mission=(\S+)/.exec(description)?.[1]
    let mission = missionId ? options.missions.get(missionId) : undefined
    let job: MissionCronJob | undefined
    // Completed one-shot jobs may already be absent from cron_jobs during recovery.
    for (const candidate of mission ? [mission] : options.missions.values()) {
      job = candidate.scheduler?.jobs?.find(item => item.cronId === cronId)
      if (job) { mission = candidate; break }
    }
    if (mission) {
      const round = job?.round || Number(/\bround=(\d+)/.exec(description)?.[1]) || undefined
      const role = job?.role || /\brole=(leader|worker|reviewer)\b/.exec(description)?.[1]
      const name = clean(mission.title, 140)
      return {
        ...base, missionId: mission.id, prompt: clean(mission.brief) || name,
        job: { source: 'Teamwork', name, role, round },
        // Recurring pulses can have the same round number but independent executions.
        userTurnId: round && job?.scheduleKind !== 'recurring' ? `team:${mission.id}:${round}` : id,
      }
    }

    const shift = [...options.shifts.values()].find(item => item.cronId === cronId)
    const calendar = /\bcalendar=true\b/.test(description) || shift?.endsAt === null
    const name = clean(row.name || shift?.name, 140) || 'Scheduled task'
    const raw = string(row.message) || string(row.system_message) || shift?.message || ''
    const prompt = /\/new Mission cron (?:run|pulse):/.test(raw) ? name : clean(assignment(raw)) || name
    return { ...base, job: { source: calendar ? 'Calendar' : 'Cron', name }, prompt }
  }

  function publish(entry: AgentResponse) {
    const frame: Frame = {
      id: randomUUID(), source: 'agent-job', event: 'job', agentId: entry.agentId,
      timestamp: entry.completedAt || entry.progressUpdatedAt || entry.timestamp, entry,
    }
    frames.set(entry.id, frame)
    options.publish(frame)
  }

  function progress(entry: AgentResponse, label: string) {
    if (!entry.streaming || entry.progressLabel === label) return
    publish({
      ...entry, progressLabel: label, progressUpdatedAt: iso(Date.now()),
      progressLines: [...(entry.progressLines || []).slice(-11), label],
    })
  }

  function key(row: Row) {
    return row.runtime === 'cron' ? cronKey(string(row.source_id), Number(row.started_at)) : 'task:' + string(row.task_id)
  }

  function apply(row: Row) {
    const start = Number(row.started_at)
    const cronId = row.runtime === 'cron' ? string(row.source_id) : ''
    if (cronId ? skipDreaming(cronId, row) : isMemoryDreamingJob('Task', row.label, row.task)) return
    const id = key(row)
    const previous = frames.get(id)?.entry
    const agentId = string(row.agent_id) || previous?.agentId || requests.get(id)?.agentId
      || /^agent:([^:]+):/.exec(string(row.child_session_key))?.[1] || ''
    if (!options.visible(agentId) || !Number.isSafeInteger(start) || start <= 0 || start > 8.64e15) return
    if (start <= Math.max(cleared['*'] || 0, cleared[agentId] || 0)) return
    const completion = string(row.completion_status)
    const status = row.terminal_outcome === 'blocked' ? 'blocked'
      : /^(failed|blocked|cancelled|canceled|timed_out|skipped|interrupted)$/.test(completion) ? completion
      : (cronId && string(row.result_status)) || string(row.status)
    const streaming = status === 'running'
    if (previous && !previous.streaming && streaming) return

    let request = requests.get(id)
    if (!request) {
      request = describe(row, id, agentId, cronId)
      // Import recognizable scheduled work on first launch, without flooding an
      // empty chat with the runtime's old maintenance runs or deleted jobs.
      if (!streaming && Number(row.ended_at) < enabledAt && request.job.source === 'Cron'
        && !string(row.description).includes('control-center shift=')) return
      requests.set(id, request)
      dirty = true
    }
    if (streaming) {
      if (cronId) active.set(cronId, id)
      if (string(row.run_id)) runs.set(string(row.run_id), id)
      const tool = string(row.last_tool_name)
      const label = tool ? workLabel('Using ' + tool) : 'Working'
      if (previous && tool && lastTool.get(id) !== tool) progress(previous, label)
      if (tool) lastTool.set(id, tool)
      if (!previous) publish({
        ...request, id, ok: true, timestamp: iso(start), startedAt: iso(start), durationMs: 0,
        transport: 'agent-job', streaming: true, response: '', progressLabel: label,
        progressUpdatedAt: iso(start), progressLines: [label],
      })
      return
    }

    if (active.get(cronId) === id) active.delete(cronId)
    for (const [run, owner] of runs) if (owner === id) runs.delete(run)
    missingSince.delete(id)
    lastTool.delete(id)
    const skipped = status === 'skipped'
    const mission = request.missionId && options.missions.get(request.missionId)
    const job = mission ? mission.scheduler.jobs.find(item => item.cronId === cronId && item.scheduleKind === 'one-shot') : undefined
    const summary = clean(row.terminal_summary, 24000)
    const reply = (/^(NO_REPLY|HEARTBEAT_OK)$/i.test(summary) ? '' : summary) || clean(job?.summary)
    // A worker can return a blocked verdict even though the scheduler exited normally.
    const outcome = job?.status === 'failed' ? 'failed'
      : mission && /\bFINAL_VERDICT\s*:\s*(?:FAIL|BLOCKED)\b/i.test(reply) ? 'blocked' : status
    const ok = ['succeeded', 'ok', 'completed'].includes(outcome)
    const failure = clean(row.error) || reply
    const response = skipped ? failure || 'Job skipped.' : ok ? reply || 'Completed without a message.'
      : failure || (status === 'interrupted' ? 'Job interrupted.' : 'Job did not complete.')
    const end = Number(row.ended_at) || Date.now()
    const modelId = [string(row.provider), string(row.model)].filter(Boolean).join('/') || undefined
    if (previous && !previous.streaming && previous.response === response && previous.ok === ok && previous.modelId === modelId) return
    publish({
      ...request, id, ok, timestamp: iso(start), startedAt: iso(start), durationMs: Math.max(0, end - start),
      transport: 'agent-job', streaming: false, completedAt: iso(end), response, modelId,
      failureKind: ok ? undefined : outcome, progressLines: previous?.progressLines,
    })
  }

  function warn(error: unknown) {
    if (Date.now() - lastWarning < 60_000) return
    lastWarning = Date.now()
    options.warn(error)
  }

  function refresh() {
    let db: Database | undefined
    try {
      load()
      db = options.open()
      if (!db) return
      // The gateway creates the file before its first migration finishes.
      // A partial schema cannot establish that a running job disappeared.
      if (!schemaReady) {
        const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('cron_jobs','cron_run_receipts','task_runs')").all()
        if (tables.length !== 3) return
        schemaReady = true
      }
      const now = Date.now()
      const since = Math.max(0, lastRead - 15_000)
      const rows = new Map<string, Row>()
      for (const row of db.prepare(receiptsSql).all(since, HISTORY)) rows.set(key(row), row)
      // Prefer the actual task outcome when the gateway has finished writing it.
      for (const row of db.prepare(historySql).all(since, HISTORY)) {
        const receipt = rows.get(key(row))
        if (receipt && receipt.status !== 'running' && row.status === 'running') continue
        rows.set(key(row), receipt ? {
          ...receipt, ...row, declaration_key: row.declaration_key || receipt.declaration_key,
          name: row.name || receipt.name, description: row.description || receipt.description,
          message: row.message || receipt.message, system_message: row.system_message || receipt.system_message,
          agent_id: row.agent_id || receipt.agent_id, error: row.error || receipt.error,
        } : row)
      }
      for (const row of [...rows.values()].sort((a, b) => Number(a.started_at) - Number(b.started_at))) apply(row)
      // A cancelled or removed task can disappear without a final gateway event.
      for (const { entry } of frames.values()) {
        if (!entry.streaming) continue
        if (rows.has(entry.id)) missingSince.delete(entry.id)
        else if (!missingSince.has(entry.id)) missingSince.set(entry.id, now)
        else if (now - missingSince.get(entry.id)! > 30_000) {
          const jobId = entry.id.slice(5, entry.id.lastIndexOf(':'))
          apply({ runtime: entry.id.startsWith('cron:') ? 'cron' : 'task', source_id: jobId,
            task_id: entry.id.slice(5), started_at: Date.parse(entry.timestamp), status: 'interrupted' })
        }
      }
      lastRead = now
      const finished = [...frames.values()].filter(frame => !frame.entry.streaming)
        .sort((a, b) => b.entry.timestamp.localeCompare(a.entry.timestamp))
      for (const frame of finished.slice(HISTORY)) frames.delete(frame.entry.id)
      save()
    } catch (error) {
      warn(error)
    } finally {
      db?.close?.()
    }
  }

  function observe(event: string, payload: Row) {
    if (event === 'cron') {
      if (payload.action !== 'started' && payload.action !== 'finished') return
      const job = object(payload.job)
      const cronId = string(payload.jobId)
      const body = object(job.payload)
      if (skipDreaming(cronId, {
        name: job.name, description: job.description, declaration_key: job.declarationKey,
        system_message: body.text, message: body.message,
      })) return
      refresh()
      const start = Number(payload.runAtMs || object(job.state).runningAtMs)
      if (!cronId || !start) return
      const previous = frames.get(cronKey(cronId, start))?.entry
      if (previous && (!previous.streaming || payload.action === 'started')) return
      try {
        apply({
          source_id: cronId, runtime: 'cron', started_at: start, agent_id: job.agentId || payload.agentId,
          name: job.name, status: payload.action === 'started' ? 'running' : payload.status,
          ended_at: start + Number(payload.durationMs), error: payload.error,
        })
        save()
      } catch (error) { warn(error) }
      return
    }

    const route = /^agent:([^:]+):cron:([^:]+)(?::|$)/i.exec(string(payload.sessionKey))
    const run = string(payload.runId)
    const id = runs.get(run) || (route && active.get(route[2]))
    if (!id) return
    const entry = frames.get(id)?.entry
    if (!entry?.streaming || (route && route[1] !== entry.agentId)) return
    if (run) runs.set(run, id)
    const data = object(payload.data)
    const phase = string(data.phase || data.state || payload.phase || payload.state)
    // Only show public phases and validated tool names. Never forward the arguments or reasoning.
    if (event === 'session.tool' || payload.stream === 'tool') {
      const name = string(data.name || data.toolName || payload.toolName || payload.name)
      progress(entry, /^(result|end|error|complete|completed|finished|failed|done)$/.test(phase)
        ? 'Reviewing results' : name ? workLabel('Using ' + name) : 'Running a tool')
    } else if (payload.stream === 'thinking' || (payload.stream === 'lifecycle' && phase === 'start')) {
      progress(entry, 'Thinking')
    } else if (payload.stream === 'assistant' || (event === 'chat' && phase === 'delta')) {
      progress(entry, 'Writing reply')
    }
  }

  return {
    observe,
    start() {
      if (timer) return
      refresh()
      timer = setInterval(() => {
        if (options.connected() || active.size || runs.size || Date.now() - lastRead > 15_000) refresh()
      }, 3000)
      timer.unref()
    },
    stop() { clearInterval(timer); timer = undefined },
    values: () => [...frames.values()],
    clear(agentId?: string) {
      load()
      if (agentId) cleared[agentId] = Date.now()
      else cleared = { '*': Date.now() }
      for (const [id, entry] of requests) if (!agentId || entry.agentId === agentId) requests.delete(id)
      for (const [id, frame] of frames) {
        if (agentId && frame.agentId !== agentId) continue
        frames.delete(id)
        missingSince.delete(id)
        lastTool.delete(id)
      }
      for (const map of [active, runs]) for (const [key, id] of map) if (!frames.has(id)) map.delete(key)
      dirty = true
      save()
    },
  }
}
