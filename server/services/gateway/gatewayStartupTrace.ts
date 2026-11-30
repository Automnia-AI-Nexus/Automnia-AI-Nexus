type GatewayStartupTraceStream = 'stdout' | 'stderr'
type GatewayStartupTraceStatus = 'starting' | 'completed' | 'failed'

type GatewayStartupTraceMetrics = {
  phase: string
  status: Exclude<GatewayStartupTraceStatus, 'starting'>
  durationMs: number
  rssMb?: number
  heapUsedMb?: number
  workers?: number
  workerHeapSamples?: number
  workerHeapMb?: number
  eventLoopMaxMs?: number
}

type GatewayStartupTraceStart = {
  totalMs?: number
  atMs: number
}

type GatewayStartupTraceCollectorOptions = {
  nowMs?: () => number
  maxPhases?: number
}

const TRACE_MARKER = 'startup phase:'
const MAX_TRACE_LINE_LENGTH = 2_048
const MAX_TRACE_RECORDS = 256
const MAX_PHASE_DURATION_MS = 60 * 60 * 1000
const MAX_METRIC_VALUE = 10_000_000

function safeNumber(value: unknown) {
  const number = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(number) && number >= 0 && number <= MAX_METRIC_VALUE ? number : undefined
}

function structuredMessage(line: string) {
  const trimmed = line.trim()
  if (!trimmed.startsWith('{')) return trimmed
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>
    for (const key of ['message', 'msg', '1', '0']) {
      if (typeof parsed[key] === 'string') return parsed[key] as string
    }
  } catch {
    // Keep the original line so a malformed wrapper cannot hide a valid trace.
  }
  return trimmed
}

function startupPhaseName(value: string) {
  const safe = value.toLowerCase().replace(/[^a-z0-9._%-]/gu, '-')
  return safe.slice(0, 120)
}

function metricFields(text: string, record?: Record<string, unknown>) {
  const fields = new Map<string, { value: number; unit?: string }>()
  const matcher = /(?:^|\s)([a-z][a-z0-9_-]*)=([0-9]+(?:\.[0-9]+)?)(ms|mib|mb|s)?(?=\s|$)/giu
  for (const match of text.matchAll(matcher)) {
    const value = safeNumber(match[2])
    if (value !== undefined) fields.set(match[1].toLowerCase(), { value, ...(match[3] ? { unit: match[3].toLowerCase() } : {}) })
  }

  if (record) {
    for (const [key, value] of Object.entries(record)) {
      if (!/^(?:total|duration|durationms|elapsed|elapsedms|rssmb|heapusedmb|workers|workercount|workerheapsamples|workerheapmb|eventloopmax|eventloopmaxms|eventloopdelayms|eventloopstallms)$/iu.test(key)) continue
      const numeric = safeNumber(value)
      if (numeric !== undefined) fields.set(key.toLowerCase(), { value: numeric })
    }
  }
  return fields
}

function numericField(
  fields: Map<string, { value: number; unit?: string }>,
  aliases: string[],
  defaultUnit?: 'ms' | 'mb' | 'count',
) {
  for (const alias of aliases) {
    const field = fields.get(alias.toLowerCase())
    if (!field) continue
    const unit = field.unit || defaultUnit
    return unit === 's' ? field.value * 1000 : field.value
  }
  return undefined
}

function parseStartupPhaseLine(line: string, atMs: number): {
  phase: string
  status: GatewayStartupTraceStatus
  totalMs?: number
  durationMs?: number
  rssMb?: number
  heapUsedMb?: number
  workers?: number
  workerHeapSamples?: number
  workerHeapMb?: number
  eventLoopMaxMs?: number
  atMs: number
} | null {
  if (!line.includes(TRACE_MARKER)) return null
  let record: Record<string, unknown> | undefined
  const raw = line.trim()
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) record = parsed as Record<string, unknown>
    } catch {
      // The message parser below still handles plain text startup records.
    }
  }
  const message = structuredMessage(raw)
  const markerIndex = message.toLowerCase().indexOf(TRACE_MARKER)
  if (markerIndex < 0) return null
  const trace = message.slice(markerIndex + TRACE_MARKER.length).trim()
  const match = trace.match(/^([a-z0-9][a-z0-9._%-]{0,119})\s+(starting|completed|failed)\b(.*)$/iu)
  if (!match) return null
  const phase = startupPhaseName(match[1])
  if (!phase) return null
  const status = match[2].toLowerCase() as GatewayStartupTraceStatus
  const details = match[3] || ''
  const fields = metricFields(details, record)
  const totalMs = numericField(fields, ['totalms', 'total'], 'ms')
  let durationMs = numericField(fields, ['durationms', 'elapsedms'], 'ms')
  if (durationMs === undefined) durationMs = numericField(fields, ['duration', 'elapsed'], 'ms')
  if (durationMs === undefined) {
    const inDuration = details.match(/\bin\s+([0-9]+(?:\.[0-9]+)?)\s*(ms|s)\b/iu)
    if (inDuration) {
      const value = safeNumber(inDuration[1])
      if (value !== undefined) durationMs = inDuration[2].toLowerCase() === 's' ? value * 1000 : value
    }
  }
  const rssMb = numericField(fields, ['rssmb', 'rssmib'], 'mb')
  const heapUsedMb = numericField(fields, ['heapusedmb', 'heapusedmib'], 'mb')
  const workers = numericField(fields, ['workers', 'workercount'], 'count')
  const workerHeapSamples = numericField(fields, ['workerheapsamples'], 'count')
  const workerHeapMb = numericField(fields, ['workerheapmb', 'workerheapmib'], 'mb')
  const eventLoopMaxMs = numericField(fields, ['eventloopmaxms', 'eventloopdelayms', 'eventloopstallms', 'eventloopmax'], 'ms')
  return {
    phase,
    status,
    totalMs,
    durationMs,
    rssMb,
    heapUsedMb,
    workers,
    workerHeapSamples,
    workerHeapMb,
    eventLoopMaxMs,
    atMs,
  }
}

function formatMilliseconds(value: number) {
  return value >= 1_000 ? `${(value / 1_000).toFixed(1)}s` : `${Math.round(value)}ms`
}

function formatMetric(metric: GatewayStartupTraceMetrics) {
  const details = [`${metric.phase} ${formatMilliseconds(metric.durationMs)}`]
  if (metric.status === 'failed') details.push('failed')
  if (metric.rssMb !== undefined) details.push(`RSS ${Math.round(metric.rssMb)} MiB`)
  if (metric.heapUsedMb !== undefined) details.push(`heap ${Math.round(metric.heapUsedMb)} MiB`)
  if (metric.workers !== undefined) details.push(`${Math.round(metric.workers)} workers`)
  if (metric.workerHeapSamples !== undefined && metric.workers !== undefined) {
    details.push(`worker heap samples ${Math.round(metric.workerHeapSamples)}/${Math.round(metric.workers)}`)
  }
  if (metric.workerHeapMb !== undefined) details.push(`worker heap ${Math.round(metric.workerHeapMb)} MiB`)
  if (metric.eventLoopMaxMs !== undefined) details.push(`event-loop max ${formatMilliseconds(metric.eventLoopMaxMs)}`)
  return details.join(' · ')
}

function partialMarkerSuffix(value: string) {
  const suffix = value.slice(-(TRACE_MARKER.length - 1)).toLowerCase()
  for (let length = Math.min(TRACE_MARKER.length - 1, suffix.length); length > 0; length--) {
    if (suffix.endsWith(TRACE_MARKER.slice(0, length))) return suffix.slice(-length)
  }
  return ''
}

export function createGatewayStartupTraceCollector(options: GatewayStartupTraceCollectorOptions = {}) {
  const nowMs = options.nowMs || Date.now
  const maxPhases = Math.max(1, Math.min(128, Math.floor(options.maxPhases || 64)))
  const partialByStream = new Map<GatewayStartupTraceStream, string>()
  const starts = new Map<string, GatewayStartupTraceStart>()
  const completed = new Map<string, GatewayStartupTraceMetrics>()

  function recordLine(line: string) {
    const atMs = nowMs()
    const event = parseStartupPhaseLine(line, atMs)
    if (!event) return
    if (event.status === 'starting') {
      if (!starts.has(event.phase) && starts.size >= maxPhases) starts.delete(starts.keys().next().value as string)
      starts.set(event.phase, { totalMs: event.totalMs, atMs })
      return
    }

    const start = starts.get(event.phase)
    const totalDurationMs = start?.totalMs !== undefined && event.totalMs !== undefined
      ? Math.max(0, event.totalMs - start.totalMs)
      : undefined
    const wallDurationMs = start ? Math.max(0, atMs - start.atMs) : undefined
    const durationMs = Math.min(
      MAX_PHASE_DURATION_MS,
      Math.max(0, event.durationMs ?? totalDurationMs ?? wallDurationMs ?? 0),
    )
    starts.delete(event.phase)
    if (!durationMs) return

    const metric: GatewayStartupTraceMetrics = {
      phase: event.phase,
      status: event.status,
      durationMs,
      ...(event.rssMb !== undefined ? { rssMb: event.rssMb } : {}),
      ...(event.heapUsedMb !== undefined ? { heapUsedMb: event.heapUsedMb } : {}),
      ...(event.workers !== undefined ? { workers: event.workers } : {}),
      ...(event.workerHeapSamples !== undefined ? { workerHeapSamples: event.workerHeapSamples } : {}),
      ...(event.workerHeapMb !== undefined ? { workerHeapMb: event.workerHeapMb } : {}),
      ...(event.eventLoopMaxMs !== undefined ? { eventLoopMaxMs: event.eventLoopMaxMs } : {}),
    }
    const existing = completed.get(metric.phase)
    if (!existing || metric.durationMs >= existing.durationMs) completed.set(metric.phase, metric)
    if (completed.size > maxPhases) {
      const shortest = [...completed.entries()].sort((left, right) => left[1].durationMs - right[1].durationMs)[0]
      if (shortest) completed.delete(shortest[0])
    }
  }

  function ingest(stream: GatewayStartupTraceStream, chunk: string) {
    const previous = partialByStream.get(stream) || ''
    const combined = previous ? previous + chunk : chunk
    if (!combined.includes(TRACE_MARKER)) {
      partialByStream.set(stream, partialMarkerSuffix(combined))
      return
    }
    let cursor = 0
    let processed = 0
    while (processed < MAX_TRACE_RECORDS) {
      const markerIndex = combined.indexOf(TRACE_MARKER, cursor)
      if (markerIndex < 0) break
      const lineStart = combined.lastIndexOf('\n', markerIndex) + 1
      const newlineIndex = combined.indexOf('\n', markerIndex)
      const lineEnd = newlineIndex < 0 ? combined.length : newlineIndex
      recordLine(combined.slice(lineStart, Math.min(lineEnd, lineStart + MAX_TRACE_LINE_LENGTH)))
      cursor = newlineIndex < 0 ? combined.length : newlineIndex + 1
      processed += 1
    }
    const trailing = combined.slice(combined.lastIndexOf('\n') + 1)
    const markerIndex = trailing.indexOf(TRACE_MARKER)
    partialByStream.set(
      stream,
      markerIndex >= 0
        ? trailing.slice(markerIndex, markerIndex + MAX_TRACE_LINE_LENGTH)
        : partialMarkerSuffix(trailing),
    )
  }

  function finish() {
    for (const [stream, line] of partialByStream) {
      if (line.toLowerCase().includes(TRACE_MARKER)) recordLine(line)
      partialByStream.set(stream, '')
    }
  }

  function summary() {
    const top = [...completed.values()]
      .sort((left, right) => right.durationMs - left.durationMs)
      .slice(0, 3)
    if (!top.length) return null
    return `OpenClaw startup phase summary (top ${top.length}; nested timings can overlap): ${top.map(formatMetric).join(' | ')}`
  }

  function reset() {
    partialByStream.clear()
    starts.clear()
    completed.clear()
  }

  return { finish, ingest, reset, summary }
}
