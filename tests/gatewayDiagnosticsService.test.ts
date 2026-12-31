import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createGatewayDiagnosticsService,
  type GatewayDiagnosticsClient,
  type GatewayDiagnosticsFetch,
} from '../server/services/gateway/gatewayDiagnosticsService'

function response(status: number, body: string) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
  }
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((nextResolve) => { resolve = nextResolve })
  return { promise, resolve }
}

function createService(options: {
  fetch?: GatewayDiagnosticsFetch
  client?: GatewayDiagnosticsClient | null
} = {}) {
  return createGatewayDiagnosticsService({
    gatewayHttpPort: 19998,
    fetch: options.fetch || (async () => response(404, 'not found')),
    getGatewayClient: () => options.client ?? null,
    sanitizeGatewayMessage: (message, max = 180) => message.replace(/secret-[a-z0-9-]+/giu, '[redacted]').slice(0, max),
    redactSensitiveText: (value) => value.replace(/secret-[a-z0-9-]+/giu, '[redacted]'),
    healthTimeoutMs: 50,
    readinessTimeoutMs: 50,
    stabilityTimeoutMs: 50,
  })
}

test('fetchGatewayHealthPayload identifies a live Gateway without marking agent readiness', async () => {
  const urls: string[] = []
  const service = createService({
    fetch: async (url) => {
      urls.push(url)
      return response(200, JSON.stringify({ ok: true, plugins: { loaded: ['sms'] } }))
    },
  })

  const result = await service.fetchGatewayHealthPayload()

  assert.equal(urls[0], 'http://127.0.0.1:19998/healthz')
  assert.equal(result.healthy, true)
  assert.deepEqual(result.payload?.plugins?.loaded, ['sms'])
})

test('fetchGatewayReadinessPayload normalizes degraded readiness details', async () => {
  const service = createService({
    fetch: async () => response(503, JSON.stringify({
      ready: false,
      coreReady: true,
      status: 'starting',
      uptimeMs: 1234,
      failing: ['provider secret-alpha failed'],
      agentDatabases: [
        { agentId: 'hn-architect', code: 'agent-database-inspection-pending' },
        { agentId: 'optional-agent', code: 'agent-database-inspection-failed' },
      ],
      eventLoop: {
        degraded: true,
        reasons: ['queue secret-beta pressure'],
        intervalMs: 100,
        delayP99Ms: 42,
      },
    })),
  })

  const result = await service.fetchGatewayReadinessPayload()

  assert.equal(result.reachable, true)
  assert.equal(result.ready, false)
  assert.equal(result.coreReady, true)
  assert.equal(result.degraded, true)
  assert.equal(result.httpStatus, 503)
  assert.deepEqual(result.failing, ['provider [redacted] failed'])
  assert.deepEqual(result.pendingAgentDatabaseIds, ['hn-architect'])
  assert.equal(result.eventLoop?.degraded, true)
  assert.deepEqual(result.eventLoop?.reasons, ['queue [redacted] pressure'])
  assert.equal(result.eventLoop?.delayP99Ms, 42)
})

test('an explicit not-ready response wins over a generic ok flag', async () => {
  const service = createService({
    fetch: async () => response(200, JSON.stringify({ ok: true, ready: false, status: 'starting' })),
  })

  const result = await service.fetchGatewayReadinessPayload()

  assert.equal(result.reachable, true)
  assert.equal(result.ready, false)
  assert.equal(result.coreReady, false)
})

test('older Gateway readiness responses fall back to the overall ready flag', async () => {
  const service = createService({
    fetch: async () => response(200, JSON.stringify({ ready: true })),
  })

  const result = await service.fetchGatewayReadinessPayload()

  assert.equal(result.ready, true)
  assert.equal(result.coreReady, true)
})

test('Gateway HTTP probes reject responses over their configured byte budget', async () => {
  const urls: string[] = []
  const service = createGatewayDiagnosticsService({
    gatewayHttpPort: 19998,
    fetch: async (url) => {
      urls.push(url)
      return new Response('x'.repeat(32))
    },
    getGatewayClient: () => null,
    sanitizeGatewayMessage: (message, max = 180) => message.slice(0, max),
    redactSensitiveText: (value) => value,
    healthTimeoutMs: 50,
    readinessTimeoutMs: 50,
    stabilityTimeoutMs: 50,
    healthMaxResponseBytes: 8,
    readinessMaxResponseBytes: 8,
  })

  const health = await service.fetchGatewayHealthPayload()
  const readiness = await service.fetchGatewayReadinessPayload()

  assert.equal(health.healthy, false)
  assert.equal(urls.filter((url) => url.endsWith('/healthz')).length, 1)
  assert.equal(urls.filter((url) => url.endsWith('/health')).length, 0)
  assert.equal(readiness.reachable, false)
  assert.match(readiness.error || '', /response exceeded its size limit/)
})

test('Gateway health uses the legacy route only when /healthz is unsupported', async () => {
  const urls: string[] = []
  const service = createService({
    fetch: async (url) => {
      urls.push(url)
      return url.endsWith('/healthz')
        ? response(404, 'not found')
        : response(200, JSON.stringify({ status: 'ok' }))
    },
  })

  const result = await service.fetchGatewayHealthPayload()

  assert.equal(result.healthy, true)
  assert.deepEqual(urls, [
    'http://127.0.0.1:19998/healthz',
    'http://127.0.0.1:19998/health',
  ])
})

test('Gateway health does not probe the protected legacy route after timeout or overload', async () => {
  for (const healthzResult of [
    Promise.reject(new Error('health check timed out')),
    Promise.resolve(response(503, 'starting')),
  ]) {
    const urls: string[] = []
    const service = createService({
      fetch: async (url) => {
        urls.push(url)
        return healthzResult
      },
    })

    const result = await service.fetchGatewayHealthPayload()

    assert.equal(result.healthy, false)
    assert.deepEqual(urls, ['http://127.0.0.1:19998/healthz'])
  }
})

test('concurrent Gateway health and readiness diagnostics share one live probe without caching the next probe', async () => {
  const health = deferred<ReturnType<typeof response>>()
  const readiness = deferred<ReturnType<typeof response>>()
  let healthCalls = 0
  let readinessCalls = 0
  const service = createService({
    fetch: async (url) => {
      if (url.endsWith('/healthz')) {
        healthCalls += 1
        return health.promise
      }
      if (url.endsWith('/readyz')) {
        readinessCalls += 1
        return readiness.promise
      }
      throw new Error(`unexpected diagnostic path: ${url}`)
    },
  })

  const firstHealth = service.fetchGatewayHealthPayload()
  const secondHealth = service.fetchGatewayHealthPayload()
  const firstReadiness = service.fetchGatewayReadinessPayload()
  const secondReadiness = service.fetchGatewayReadinessPayload()

  assert.strictEqual(firstHealth, secondHealth)
  assert.strictEqual(firstReadiness, secondReadiness)
  assert.equal(healthCalls, 1)
  assert.equal(readinessCalls, 1)

  health.resolve(response(200, JSON.stringify({ ok: true })))
  readiness.resolve(response(200, JSON.stringify({ ready: true })))
  await Promise.all([firstHealth, firstReadiness])
  await Promise.resolve()

  const laterHealth = service.fetchGatewayHealthPayload()
  const laterReadiness = service.fetchGatewayReadinessPayload()
  assert.equal(healthCalls, 2)
  assert.equal(readinessCalls, 2)
  health.resolve(response(200, JSON.stringify({ ok: true })))
  readiness.resolve(response(200, JSON.stringify({ ready: true })))
  await Promise.all([laterHealth, laterReadiness])
})

test('readGatewayStabilitySnapshot returns unavailable when the Gateway client is missing', async () => {
  const service = createService()

  const result = await service.readGatewayStabilitySnapshot()

  assert.equal(result.available, false)
  assert.equal(result.source, 'gateway-client-not-ready')
  assert.deepEqual(result.summary.recentWarnings, [])
})

test('readGatewayStabilitySnapshot redacts warning details and request failures', async () => {
  const requested: Array<{ method: string; params: unknown; timeoutMs?: number | null }> = []
  const service = createService({
    client: {
      request: async (method, params, options) => {
        requested.push({ method, params, timeoutMs: options?.timeoutMs })
        return {
          generatedAt: '2026-06-30T00:00:00.000Z',
          count: 2,
          lastSeq: 2,
          events: [
            { type: 'ready', seq: 1, active: 1 },
            { type: 'payload.large', seq: 2, level: 'warning', reason: 'secret-gateway-token', queueDepth: 5, queued: 3 },
          ],
        }
      },
    },
  })

  const result = await service.readGatewayStabilitySnapshot(8)

  assert.equal(requested[0]?.method, 'diagnostics.stability')
  assert.deepEqual(requested[0]?.params, { limit: 8 })
  assert.equal(requested[0]?.timeoutMs, 50)
  assert.equal(result.available, true)
  assert.equal(result.summary.latestEventType, 'payload.large')
  assert.equal(result.summary.active, null)
  assert.equal(result.summary.queued, 3)
  assert.equal(result.summary.maxQueueDepth, 5)
  assert.deepEqual(result.summary.recentWarnings, ['payload.large / reason [redacted] / queue 5 / queued 3'])

  const failingService = createService({
    client: {
      request: async () => {
        throw new Error('secret-gateway-token failed')
      },
    },
  })
  const failure = await failingService.readGatewayStabilitySnapshot()
  assert.equal(failure.available, false)
  assert.equal(failure.error, 'Error: [redacted] failed')
})

test('Gateway stability diagnostics coalesce matching requests and enforce a bounded event limit', async () => {
  const result = deferred<unknown>()
  const requestedLimits: number[] = []
  const service = createService({
    client: {
      request: async (_method, params) => {
        requestedLimits.push((params as { limit: number }).limit)
        return result.promise
      },
    },
  })

  const first = service.readGatewayStabilitySnapshot(999_999)
  const second = service.readGatewayStabilitySnapshot(999_999)
  assert.strictEqual(first, second)
  assert.deepEqual(requestedLimits, [64])

  result.resolve({
    count: 100,
    events: Array.from({ length: 100 }, (_value, index) => ({ type: 'queue.sample', seq: index + 1 })),
  })
  const snapshot = await first
  assert.equal(snapshot.events.length, 64)
  await Promise.resolve()

  const minimumService = createService({
    client: {
      request: async (_method, params) => ({
        events: Array.from({ length: 3 }, (_value, index) => ({ type: 'queue.sample', seq: index + 1 })),
        requestedLimit: (params as { limit: number }).limit,
      }),
    },
  })
  const minimum = await minimumService.readGatewayStabilitySnapshot(-4)
  assert.equal(minimum.events.length, 1)
})

test('negative or contradictory health checks and rejected readiness cannot admit turns', async () => {
  for (const text of ['not ok', '<html>ok</html>', '{"ok":false,"status":"ok"}', 'null']) {
    const service = createService({ fetch: async () => response(200, text) })
    assert.equal((await service.fetchGatewayHealthPayload()).healthy, false)
  }
  const denied = createService({ fetch: async () => response(403, '{"coreReady":true}') })
  assert.equal((await denied.fetchGatewayReadinessPayload()).coreReady, false)
})
