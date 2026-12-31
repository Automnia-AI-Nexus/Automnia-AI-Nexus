import { boundedHttpRequest, type BoundedHttpFetch, type BoundedHttpResponse } from '../http/boundedHttpRequest'

export type GatewayHealthPayload = {
  ok?: boolean
  status?: string
  plugins?: {
    loaded?: unknown[]
    errors?: unknown[]
  }
  [key: string]: unknown
}

export type GatewayReadinessEventLoop = {
  degraded: boolean
  reasons: string[]
  intervalMs?: number
  delayP99Ms?: number
  delayMaxMs?: number
  utilization?: number
  cpuCoreRatio?: number
}

export type GatewayReadinessPayload = {
  ready?: boolean
  coreReady?: boolean
  ok?: boolean
  status?: string
  failing?: unknown[]
  agentDatabases?: unknown[]
  uptimeMs?: unknown
  eventLoop?: unknown
  [key: string]: unknown
}

export type GatewayReadinessSummary = {
  reachable: boolean
  ready: boolean
  coreReady: boolean
  degraded: boolean
  checkedAt: string | null
  httpStatus?: number
  status?: string
  failing: string[]
  pendingAgentDatabaseIds?: string[]
  uptimeMs: number | null
  eventLoop: GatewayReadinessEventLoop | null
  error?: string
}

export type GatewayStabilityEventSnapshot = {
  seq?: number
  ts?: string
  type: string
  level?: string
  source?: string
  reason?: string
  outcome?: string
  action?: string
  phase?: string
  toolName?: string
  activeWorkKind?: string
  active?: number
  waiting?: number
  queued?: number
  queueDepth?: number
  queueSize?: number
  waitMs?: number
  ageMs?: number
  durationMs?: number
  eventLoopDelayP99Ms?: number
  eventLoopDelayMaxMs?: number
  eventLoopUtilization?: number
  cpuCoreRatio?: number
}

export type GatewayStabilityStatus = {
  available: boolean
  source: 'diagnostics.stability' | 'gateway-client-not-ready'
  generatedAt: string | null
  count: number
  dropped: number
  lastSeq: number | null
  summary: {
    byType: Record<string, number>
    active: number | null
    waiting: number | null
    queued: number | null
    maxQueueDepth: number | null
    warningCount: number
    latestEventType: string | null
    latestEventAt: string | null
    recentWarnings: string[]
  }
  events: GatewayStabilityEventSnapshot[]
  error?: string
}

export type GatewayDiagnosticsHttpResponse = BoundedHttpResponse
export type GatewayDiagnosticsFetch = BoundedHttpFetch

export type GatewayDiagnosticsClient = {
  request: (method: string, params?: unknown, options?: { timeoutMs?: number | null; signal?: AbortSignal }) => Promise<unknown>
}

export type GatewayDiagnosticsServiceOptions = {
  gatewayHttpPort: number
  fetch?: GatewayDiagnosticsFetch
  getGatewayClient: () => GatewayDiagnosticsClient | null
  sanitizeGatewayMessage: (message: string, max?: number) => string
  redactSensitiveText: (value: string) => string
  healthTimeoutMs?: number
  readinessTimeoutMs?: number
  stabilityTimeoutMs?: number
  healthMaxResponseBytes?: number
  readinessMaxResponseBytes?: number
}

const DEFAULT_GATEWAY_STABILITY_LIMIT = 12
const MAX_GATEWAY_STABILITY_LIMIT = 64

function isLooseRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function trimGatewayText(value: string, max: number) {
  return value.replace(/\s+/g, ' ').trim().slice(0, max)
}

function numberFromRecord(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function finiteGatewayStabilityNumber(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  return value
}

function normalizeGatewayStabilityLimit(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_GATEWAY_STABILITY_LIMIT
  return Math.max(1, Math.min(MAX_GATEWAY_STABILITY_LIMIT, Math.floor(value)))
}

function gatewayStabilityTimestamp(value: unknown): string | undefined {
  const parsed = typeof value === 'number'
    ? value
    : typeof value === 'string'
      ? Date.parse(value)
      : NaN
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : undefined
}

export function createGatewayDiagnosticsService(options: GatewayDiagnosticsServiceOptions) {
  const fetchImpl: GatewayDiagnosticsFetch = options.fetch ?? (async (url, init) => fetch(url, init))
  const healthTimeoutMs = options.healthTimeoutMs ?? 3_000
  const readinessTimeoutMs = options.readinessTimeoutMs ?? 3_000
  const stabilityTimeoutMs = options.stabilityTimeoutMs ?? 2_500
  const healthMaxResponseBytes = options.healthMaxResponseBytes ?? 64 * 1024
  const readinessMaxResponseBytes = options.readinessMaxResponseBytes ?? 128 * 1024
  let healthInFlight: Promise<{ healthy: boolean; payload: GatewayHealthPayload | null }> | undefined
  let readinessInFlight: Promise<GatewayReadinessSummary> | undefined
  const stabilityInFlight = new Map<number, Promise<GatewayStabilityStatus>>()

  function sanitize(message: string, max = 180) {
    return options.sanitizeGatewayMessage(message, max)
  }

  function gatewayReadinessEventLoop(payload: GatewayReadinessPayload | null): GatewayReadinessEventLoop | null {
    const eventLoop = isLooseRecord(payload?.eventLoop) ? payload.eventLoop : null
    if (!eventLoop) return null
    const reasons = Array.isArray(eventLoop.reasons)
      ? eventLoop.reasons.map((reason) => sanitize(String(reason), 120)).filter(Boolean).slice(0, 6)
      : []
    return {
      degraded: eventLoop.degraded === true,
      reasons,
      ...(numberFromRecord(eventLoop, 'intervalMs') !== undefined ? { intervalMs: numberFromRecord(eventLoop, 'intervalMs') } : {}),
      ...(numberFromRecord(eventLoop, 'delayP99Ms') !== undefined ? { delayP99Ms: numberFromRecord(eventLoop, 'delayP99Ms') } : {}),
      ...(numberFromRecord(eventLoop, 'delayMaxMs') !== undefined ? { delayMaxMs: numberFromRecord(eventLoop, 'delayMaxMs') } : {}),
      ...(numberFromRecord(eventLoop, 'utilization') !== undefined ? { utilization: numberFromRecord(eventLoop, 'utilization') } : {}),
      ...(numberFromRecord(eventLoop, 'cpuCoreRatio') !== undefined ? { cpuCoreRatio: numberFromRecord(eventLoop, 'cpuCoreRatio') } : {}),
    }
  }

  function gatewayReadinessFailures(payload: GatewayReadinessPayload | null): string[] {
    const failing = Array.isArray(payload?.failing) ? payload.failing : []
    return failing.map((entry) => sanitize(
      typeof entry === 'string' ? entry : JSON.stringify(entry),
      160,
    )).filter(Boolean).slice(0, 8)
  }

  function gatewayPendingAgentDatabaseIds(payload: GatewayReadinessPayload | null): string[] {
    const databases = Array.isArray(payload?.agentDatabases) ? payload.agentDatabases : []
    const ids = new Set<string>()
    for (const database of databases) {
      if (!isLooseRecord(database) || database.code !== 'agent-database-inspection-pending') continue
      const id = typeof database.agentId === 'string' ? sanitize(database.agentId.trim(), 120) : ''
      if (id) ids.add(id)
    }
    return Array.from(ids).slice(0, 8)
  }

  function gatewayReadinessUnavailable(error?: string): GatewayReadinessSummary {
    return {
      reachable: false,
      ready: false,
      coreReady: false,
      degraded: false,
      checkedAt: null,
      failing: [],
      uptimeMs: null,
      eventLoop: null,
      ...(error ? { error: sanitize(error, 180) } : {}),
    }
  }

  function gatewayStabilityUnavailable(source: GatewayStabilityStatus['source'], error?: string): GatewayStabilityStatus {
    return {
      available: false,
      source,
      generatedAt: null,
      count: 0,
      dropped: 0,
      lastSeq: null,
      summary: {
        byType: {},
        active: null,
        waiting: null,
        queued: null,
        maxQueueDepth: null,
        warningCount: 0,
        latestEventType: null,
        latestEventAt: null,
        recentWarnings: [],
      },
      events: [],
      ...(error ? { error } : {}),
    }
  }

  function safeGatewayStabilityText(value: unknown, max = 140): string | undefined {
    if (typeof value !== 'string') return undefined
    const clean = options.redactSensitiveText(value).replace(/\s+/g, ' ').trim()
    return clean ? trimGatewayText(clean, max) : undefined
  }

  function gatewayStabilityEventSnapshot(value: unknown): GatewayStabilityEventSnapshot | null {
    if (!isLooseRecord(value)) return null
    const type = safeGatewayStabilityText(value.type, 120)
    if (!type) return null
    const event: GatewayStabilityEventSnapshot = { type }
    const ts = gatewayStabilityTimestamp(value.ts)
    const assignNumber = (key: keyof GatewayStabilityEventSnapshot) => {
      const next = finiteGatewayStabilityNumber(value[key])
      if (next !== undefined) event[key] = next as never
    }
    const assignText = (key: keyof GatewayStabilityEventSnapshot) => {
      const next = safeGatewayStabilityText(value[key])
      if (next) event[key] = next as never
    }

    assignNumber('seq')
    if (ts) event.ts = ts
    assignText('level')
    assignText('source')
    assignText('reason')
    assignText('outcome')
    assignText('action')
    assignText('phase')
    assignText('toolName')
    assignText('activeWorkKind')
    assignNumber('active')
    assignNumber('waiting')
    assignNumber('queued')
    assignNumber('queueDepth')
    assignNumber('queueSize')
    assignNumber('waitMs')
    assignNumber('ageMs')
    assignNumber('durationMs')
    assignNumber('eventLoopDelayP99Ms')
    assignNumber('eventLoopDelayMaxMs')
    assignNumber('eventLoopUtilization')
    assignNumber('cpuCoreRatio')
    return event
  }

  function gatewayStabilityEventWarning(event: GatewayStabilityEventSnapshot) {
    const warningType = /(?:stalled|stuck|liveness|memory\.pressure|payload\.large|recovery|dropped)/iu.test(event.type)
    return event.level === 'warning' || warningType
  }

  function gatewayStabilityWarningLabel(event: GatewayStabilityEventSnapshot) {
    return [
      event.type,
      event.reason ? `reason ${event.reason}` : '',
      event.queueDepth !== undefined ? `queue ${event.queueDepth}` : '',
      event.queued !== undefined ? `queued ${event.queued}` : '',
    ].filter(Boolean).join(' / ')
  }

  function normalizeGatewayStabilityPayload(payload: unknown, limit: number): GatewayStabilityStatus {
    if (!isLooseRecord(payload)) return gatewayStabilityUnavailable('diagnostics.stability', 'empty diagnostics response')
    const normalizedLimit = normalizeGatewayStabilityLimit(limit)
    const rawEvents = Array.isArray(payload.events) ? payload.events : []
    const events = rawEvents
      .map(gatewayStabilityEventSnapshot)
      .filter((event): event is GatewayStabilityEventSnapshot => Boolean(event))
      .slice(-normalizedLimit)
    const summary = isLooseRecord(payload.summary) ? payload.summary : {}
    const rawByType = isLooseRecord(summary.byType) ? summary.byType : {}
    const byType: Record<string, number> = {}
    for (const [key, value] of Object.entries(rawByType)) {
      const count = finiteGatewayStabilityNumber(value)
      if (count !== undefined) byType[key] = count
    }
    for (const event of events) {
      byType[event.type] ??= 0
    }

    const workloadEvent = [...events].reverse().find((event) => (
      event.active !== undefined || event.waiting !== undefined || event.queued !== undefined
    ))
    const latestEvent = events.at(-1)
    const warningEvents = events.filter(gatewayStabilityEventWarning)
    const queueDepths = events
      .flatMap((event) => [event.queueDepth, event.queueSize, event.queued])
      .filter((value): value is number => value !== undefined && Number.isFinite(value))
    const generatedAtMs = typeof payload.generatedAt === 'string' ? Date.parse(payload.generatedAt) : NaN
    const generatedAt = Number.isFinite(generatedAtMs) ? new Date(generatedAtMs).toISOString() : null

    return {
      available: true,
      source: 'diagnostics.stability',
      generatedAt,
      count: finiteGatewayStabilityNumber(payload.count) ?? events.length,
      dropped: finiteGatewayStabilityNumber(payload.dropped) ?? 0,
      lastSeq: finiteGatewayStabilityNumber(payload.lastSeq) ?? latestEvent?.seq ?? null,
      summary: {
        byType,
        active: workloadEvent?.active ?? null,
        waiting: workloadEvent?.waiting ?? null,
        queued: workloadEvent?.queued ?? null,
        maxQueueDepth: queueDepths.length ? Math.max(...queueDepths) : null,
        warningCount: warningEvents.length,
        latestEventType: latestEvent?.type ?? null,
        latestEventAt: latestEvent?.ts ?? null,
        recentWarnings: warningEvents.slice(-3).map(gatewayStabilityWarningLabel),
      },
      events,
    }
  }

  async function fetchGatewayHealthPayloadUnshared(): Promise<{ healthy: boolean; payload: GatewayHealthPayload | null }> {
    // OpenClaw 2026.10.x exposes the liveness probe at /healthz. Keep a
    // narrow /health fallback for older bundled runtimes, but never make the
    // legacy path the primary probe: on newer runtimes it is a protected
    // Gateway route that can leave a plain HTTP client waiting until timeout.
    for (const path of ['/healthz', '/health']) {
      try {
        const { response: res, text } = await boundedHttpRequest(
          `http://127.0.0.1:${options.gatewayHttpPort}${path}`,
          {},
          { timeoutMs: healthTimeoutMs, maxResponseBytes: healthMaxResponseBytes, fetch: fetchImpl },
        )
        if (!res.ok) {
          // Only a missing/unsupported /healthz route identifies an older
          // runtime. A timeout, overload, or other failure must not pay for a
          // second full probe against the protected legacy /health route.
          if (path === '/healthz' && (res.status === 404 || res.status === 405)) continue
          return { healthy: false, payload: null }
        }
        try {
          const body = JSON.parse(text) as GatewayHealthPayload
          const healthy = body?.ok === true || (body?.ok === undefined && /^ok$/i.test(String(body?.status || '')))
          return { healthy, payload: body }
        } catch {
          const healthy = /^ok$/i.test(text.trim())
          return { healthy, payload: null }
        }
      } catch {
        // Only an explicit missing-route response is safe evidence for trying
        // the legacy path. A timeout or connection failure is already the
        // useful liveness result and should not double the probe deadline.
        return { healthy: false, payload: null }
      }
    }
    return { healthy: false, payload: null }
  }

  function fetchGatewayHealthPayload() {
    if (healthInFlight) return healthInFlight
    const request = fetchGatewayHealthPayloadUnshared()
    healthInFlight = request
    void request.then(
      () => { if (healthInFlight === request) healthInFlight = undefined },
      () => { if (healthInFlight === request) healthInFlight = undefined },
    )
    return request
  }

  async function fetchGatewayReadinessPayloadUnshared(): Promise<GatewayReadinessSummary> {
    const checkedAt = new Date().toISOString()
    try {
      const { response: res, text } = await boundedHttpRequest(
        `http://127.0.0.1:${options.gatewayHttpPort}/readyz`,
        {},
        { timeoutMs: readinessTimeoutMs, maxResponseBytes: readinessMaxResponseBytes, fetch: fetchImpl },
      )
      let payload: GatewayReadinessPayload | null = null
      try {
        payload = JSON.parse(text) as GatewayReadinessPayload
      } catch {
        payload = null
      }
      const status = typeof payload?.status === 'string' ? payload.status : undefined
      const eventLoop = gatewayReadinessEventLoop(payload)
      const failing = gatewayReadinessFailures(payload)
      const pendingAgentDatabaseIds = gatewayPendingAgentDatabaseIds(payload)
      const uptimeMs = typeof payload?.uptimeMs === 'number' && Number.isFinite(payload.uptimeMs) ? payload.uptimeMs : null
      const bodyReady = typeof payload?.ready === 'boolean'
        ? payload.ready
        : typeof payload?.ok === 'boolean'
          ? payload.ok
          : /^(ready|ok)$/iu.test(String(status || ''))
      const ready = res.ok && bodyReady
      const coreReady = (res.ok || res.status === 503) && (typeof payload?.coreReady === 'boolean' ? payload.coreReady : ready)
      return {
        reachable: true,
        ready,
        coreReady,
        degraded: Boolean(eventLoop?.degraded) || failing.length > 0,
        checkedAt,
        httpStatus: res.status,
        ...(status ? { status } : {}),
        failing,
        ...(pendingAgentDatabaseIds.length ? { pendingAgentDatabaseIds } : {}),
        uptimeMs,
        eventLoop,
      }
    } catch (error) {
      return gatewayReadinessUnavailable(String(error))
    }
  }

  function fetchGatewayReadinessPayload() {
    if (readinessInFlight) return readinessInFlight
    const request = fetchGatewayReadinessPayloadUnshared()
    readinessInFlight = request
    void request.then(
      () => { if (readinessInFlight === request) readinessInFlight = undefined },
      () => { if (readinessInFlight === request) readinessInFlight = undefined },
    )
    return request
  }

  async function readGatewayStabilitySnapshotUnshared(limit: number): Promise<GatewayStabilityStatus> {
    try {
      const client = options.getGatewayClient()
      if (!client) return gatewayStabilityUnavailable('gateway-client-not-ready')
      const payload = await client.request('diagnostics.stability', { limit }, { timeoutMs: stabilityTimeoutMs })
      return normalizeGatewayStabilityPayload(payload, limit)
    } catch (error) {
      return gatewayStabilityUnavailable('diagnostics.stability', options.redactSensitiveText(String(error)))
    }
  }

  function readGatewayStabilitySnapshot(limit = DEFAULT_GATEWAY_STABILITY_LIMIT): Promise<GatewayStabilityStatus> {
    const normalizedLimit = normalizeGatewayStabilityLimit(limit)
    const existing = stabilityInFlight.get(normalizedLimit)
    if (existing) return existing

    const request = readGatewayStabilitySnapshotUnshared(normalizedLimit)
    stabilityInFlight.set(normalizedLimit, request)
    void request.then(
      () => { if (stabilityInFlight.get(normalizedLimit) === request) stabilityInFlight.delete(normalizedLimit) },
      () => { if (stabilityInFlight.get(normalizedLimit) === request) stabilityInFlight.delete(normalizedLimit) },
    )
    return request
  }

  return {
    fetchGatewayHealthPayload,
    fetchGatewayReadinessPayload,
    gatewayReadinessUnavailable,
    gatewayStabilityUnavailable,
    normalizeGatewayStabilityPayload,
    readGatewayStabilitySnapshot,
  }
}

export type GatewayDiagnosticsService = ReturnType<typeof createGatewayDiagnosticsService>
