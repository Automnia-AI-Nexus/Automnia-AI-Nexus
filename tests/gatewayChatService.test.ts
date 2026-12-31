import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createChannelWork } from '../server/services/gateway/channelWork'
import { mergeConfigEdit } from '../server/services/filesystem/configMerge'
import { createAgentTurnExecutionGuard } from '../server/services/gateway/agentTurnExecutionGuard'
import {
  createGatewayChatService,
  gatewayPayloadChatState,
  type GatewayClientLike,
  type GatewayChatFailureKind,
  type GatewayChatRunStatus,
  type LightweightGatewayClientOptions,
} from '../server/services/gateway/gatewayChatService'

type RequestLog = {
  method: string
  params: unknown
  timeoutMs?: number | null
  signal?: AbortSignal
}

type FinishLog = {
  record: Record<string, unknown>
  status: GatewayChatRunStatus
  output: { stdout?: string; stderr?: string; code?: number; failureKind?: GatewayChatFailureKind }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function delay(ms = 0) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitUntil(predicate: () => boolean, timeoutMs = 2_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() <= deadline) {
    if (predicate()) return
    await delay(5)
  }
  throw new Error('condition was not met before timeout')
}

function createHarness(options: {
  pendingQuestions?: unknown[]
  hasConsoleSummaries?: boolean
  channelWork?: ReturnType<typeof createChannelWork>
  history?: unknown
  startup?: unknown | ((params: unknown) => unknown)
  messageGet?: unknown | ((params: unknown, requestOptions?: { timeoutMs?: number | null; signal?: AbortSignal }) => unknown)
  finalPayload?: Record<string, unknown> | ((runId: string) => Record<string, unknown>)
  suppressFinal?: boolean
  sendError?: Error | (() => Error | undefined)
  attachments?: Record<string, unknown>[]
  prepareAttachments?: (signal?: AbortSignal) => Promise<Record<string, unknown>[]>
  prepareDefaults?: (agentId?: string) => Promise<void>
  beginAgentTurnExecution?: () => () => void
  onChatSend?: () => void
  onBeginRun?: () => void
  defaultsReady?: boolean
  healthCheck?: () => Promise<boolean>
  waitForGatewayAdmission?: (signal?: AbortSignal) => Promise<void>
  startError?: () => Error | undefined
  holdFirstHello?: boolean
  hello?: unknown
  requestTimeoutMs?: number
  readyTimeoutMs?: number
  now?: () => number
  deltaText?: string
  execStartupTimeoutMs?: number
  pendingApprovals?: unknown[]
  compactResult?: unknown
  connectErrorOnStart?: () => Error | undefined
  onReconnectImmediately?: () => void
  reasoningPreferenceError?: Error
} = {}) {
  const requests: RequestLog[] = []
  const finishes: FinishLog[] = []
  const logs: Array<{ stream: string; message: string; level?: string }> = []
  let clientOptions: LightweightGatewayClientOptions | null = null
  let gatewayClient: GatewayClientLike | null = null
  let stopped = false
  let clientStarts = 0
  let reconnectWakeups = 0
  let ensuredGateway = 0
  let healthMonitorStarts = 0
  const ensureHealthHints: boolean[] = []
  let healthChecks = 0
  const ensuredAgentIds: string[] = []

  const service = createGatewayChatService({
    channelWork: options.channelWork,
    gatewayHttpPort: 18789,
    clientVersion: '0.0.6',
    gatewayAgentSessionsEnabled: true,
    gatewayChatClientEnabled: true,
    forceLocalAgentRuntime: false,
    toolsEffectiveDiagnostic: false,
    fastAutoOnSeconds: 60,
    getGatewayAuthEnv: () => ({ OPENCLAW_GATEWAY_TOKEN: 'test-token' }),
    isShuttingDown: () => false,
    ensureGatewayReady: async (initialHealthCheckResult) => {
      ensuredGateway += 1
      ensureHealthHints.push(initialHealthCheckResult === true)
      if (initialHealthCheckResult === true) return true
      healthChecks += 1
      return options.healthCheck ? options.healthCheck() : true
    },
    waitForGatewayAdmission: options.waitForGatewayAdmission,
    startGatewayHealthMonitor: () => { healthMonitorStarts += 1 },
    isGatewayHealthy: async () => {
      healthChecks += 1
      return options.healthCheck ? options.healthCheck() : true
    },
    getOpenClawAgentRunDefaultsReady: () => options.defaultsReady ?? true,
    beginAgentTurnExecution: options.beginAgentTurnExecution,
    ensureOpenclawAgentRunConfigDefaults: async (agentId) => {
      if (agentId) ensuredAgentIds.push(agentId)
      await options.prepareDefaults?.(agentId)
    },
    gatewayChatAttachmentsFromTurnAttachments: async (_attachments, signal) => options.prepareAttachments ? options.prepareAttachments(signal) : options.attachments || [],
    hasConsoleSummaries: () => options.hasConsoleSummaries === true,
    normalizeFastMode: (value) => value === 'auto' ? 'auto' : value === 'on' ? true : null,
    beginGatewayChatRun: (params) => { options.onBeginRun?.(); return { ...params } },
    finishGatewayChatRun: (record, status, output) => {
      finishes.push({ record, status, output })
    },
    classifyFailureKind: (text, status) => {
      if (status === 'aborted' || /aborted|abort/i.test(text)) return 'aborted'
      if (status === 'timeout' || /timeout|timed out/i.test(text)) return 'timeout'
      if (/gateway/i.test(text)) return 'gateway_disconnect'
      return 'unknown'
    },
    sanitizeUserVisibleRuntimeText: (text) => text.replace(/\[hidden\].*?\[\/hidden\]/gsu, '').trim(),
    redactHiddenReasoningAndSecrets: (text) => text.replace(/\[hidden\].*?\[\/hidden\]/gsu, ''),
    redactSensitiveText: (text) => text.replace(/secret-[a-z0-9-]+/giu, '[redacted]'),
    pushGatewayLog: (stream, message, level) => {
      logs.push({ stream, message, level })
    },
    now: options.now,
    readyTimeoutMs: options.readyTimeoutMs ?? 100,
    requestTimeoutMs: options.requestTimeoutMs ?? 100,
    finalExtraTimeoutMs: 25,
    execStartupTimeoutMs: options.execStartupTimeoutMs,
    clientFactory: (createdOptions) => {
      clientOptions = createdOptions
      const client: GatewayClientLike = {
        start: () => {
          clientStarts += 1
          const startError = options.startError?.()
          if (startError) throw startError
          const connectError = options.connectErrorOnStart?.()
          if (connectError) createdOptions.onConnectError?.(connectError)
          if (!options.holdFirstHello || clientStarts > 1) queueMicrotask(() => createdOptions.onHelloOk?.(options.hello ?? { ok: true }))
        },
        stop: () => {
          stopped = true
        },
        reconnectImmediately: () => {
          reconnectWakeups += 1
          options.onReconnectImmediately?.()
        },
        request: async (method, params, requestOptions) => {
          requests.push({ method, params, timeoutMs: requestOptions?.timeoutMs, signal: requestOptions?.signal })
          if (method === 'sessions.subscribe') return { ok: true }
          if (method === 'sessions.patch') {
            if (options.reasoningPreferenceError) throw options.reasoningPreferenceError
            return { ok: true }
          }
          if (method === 'sessions.compact') return options.compactResult ?? { ok: true, compacted: true }
          if (method === 'chat.send') {
            options.onChatSend?.()
            const sendError = typeof options.sendError === 'function' ? options.sendError() : options.sendError
            if (sendError) throw sendError
            const runId = isRecord(params) && typeof params.idempotencyKey === 'string' ? params.idempotencyKey : ''
            if (!options.suppressFinal) {
              setTimeout(() => {
                createdOptions.onEvent?.({
                  event: 'session.tool',
                  payload: { runId, toolName: 'files.search', state: 'started' },
                })
                createdOptions.onEvent?.({
                  event: 'chat',
                  payload: { runId, state: 'delta', deltaText: options.deltaText ?? 'Live ' },
                })
                createdOptions.onEvent?.({
                  event: 'chat',
                  payload: typeof options.finalPayload === 'function'
                    ? options.finalPayload(runId)
                    : options.finalPayload || { runId, state: 'final', message: { text: 'ok' } },
                })
              }, 0)
            }
            return { accepted: true }
          }
          if (method === 'chat.history') {
            if (typeof options.history === 'function') {
              return (options.history as (params: unknown, requestOptions?: { timeoutMs?: number | null; signal?: AbortSignal }) => unknown)(params, requestOptions)
            }
            return options.history ?? {
              messages: [
                { role: 'user', text: 'hello' },
                { role: 'assistant', text: 'History final' },
              ],
            }
          }
          if (method === 'chat.startup') {
            return typeof options.startup === 'function'
              ? options.startup(params)
              : options.startup ?? { messages: [] }
          }
          if (method === 'chat.message.get') {
            return typeof options.messageGet === 'function'
              ? options.messageGet(params, requestOptions)
              : options.messageGet ?? { ok: true, message: { text: 'Full final' } }
          }
          if (method === 'chat.abort') return { ok: true }
          if (method === 'question.list') return { questions: options.pendingQuestions }
          if (method === 'question.resolve') return { status: 'answered' }
          if (method === 'exec.approval.list') return options.pendingApprovals ?? []
          throw new Error(`unexpected method ${method}`)
        },
      }
      gatewayClient = client
      return client
    },
  })

  return {
    service,
    requests,
    finishes,
    logs,
    ensuredAgentIds,
    get clientOptions() {
      return clientOptions
    },
    get client() {
      return gatewayClient
    },
    get stopped() {
      return stopped
    },
    get clientStarts() {
      return clientStarts
    },
    get reconnectWakeups() {
      return reconnectWakeups
    },
    get ensuredGateway() {
      return ensuredGateway
    },
    ensureHealthHints,
    get healthChecks() {
      return healthChecks
    },
    get healthMonitorStarts() {
      return healthMonitorStarts
    },
  }
}

test('passive Gateway approval connections do not start an unhealthy Gateway', async () => {
  const harness = createHarness({ healthCheck: async () => false })

  assert.equal(await harness.service.ensureClientIfGatewayHealthy(), null)
  assert.equal(harness.healthChecks, 1)
  assert.equal(harness.ensuredGateway, 0)
  assert.equal(harness.healthMonitorStarts, 0)
  assert.equal(harness.clientStarts, 0)
})

test('passive Gateway approval connections can reach an externally started Gateway', async () => {
  const harness = createHarness({ healthCheck: async () => true })

  const state = await harness.service.ensureClientIfGatewayHealthy()

  assert.ok(state?.ready)
  assert.equal(harness.healthChecks, 1)
  assert.equal(harness.ensuredGateway, 0)
  assert.equal(harness.healthMonitorStarts, 0)
  assert.equal(harness.clientStarts, 1)
  harness.service.stopClient('test complete')
})

test('an explicit turn recovers if its shared passive Gateway connection fails', async () => {
  const harness = createHarness({ healthCheck: async () => true, holdFirstHello: true })
  const passiveConnection = harness.service.ensureClientIfGatewayHealthy()
  await waitUntil(() => harness.clientStarts === 1)

  const explicitConnection = harness.service.ensureClient()
  const [passiveState, explicitState] = await Promise.all([passiveConnection, explicitConnection])

  assert.equal(passiveState, null)
  assert.ok(explicitState.ready)
  assert.equal(harness.ensuredGateway, 1)
  assert.equal(harness.clientStarts, 2)
  harness.service.stopClient('test complete')
})

test('cancelling one Gateway connection wait leaves shared startup alive and records the receipt', async () => {
  const harness = createHarness({ holdFirstHello: true, readyTimeoutMs: 1_000 })
  const controller = new AbortController()
  const cancelledConnection = harness.service.ensureClient(controller.signal)
  await waitUntil(() => harness.clientStarts === 1)

  const joinedConnection = harness.service.ensureClient()
  await delay()
  controller.abort()

  await assert.rejects(cancelledConnection, { name: 'AbortError' })
  assert.equal(harness.stopped, false)
  assert.ok(harness.logs.some((entry) => entry.stream === 'lifecycle'
    && entry.message === 'Gateway client wait cancelled; the shared connection attempt continues for other callers.'))

  harness.clientOptions?.onHelloOk?.({ ok: true })
  const state = await joinedConnection
  assert.ok(state.ready)
  assert.equal(harness.clientStarts, 1)
  assert.equal(harness.ensuredGateway, 1)
  harness.service.stopClient('test complete')
})

test('compactSession uses the canonical Gateway session key', async () => {
  const harness = createHarness({ compactResult: { ok: true, compacted: true, result: { tokensBefore: 100, tokensAfter: 40 } } })
  const result = await harness.service.compactSession({
    agentId: 'agent-alpha',
    sessionId: 'session-compact',
    requestedSessionKey: 'control-center:console',
  })

  assert.equal(result.ok, true)
  assert.equal(result.compacted, true)
  const request = harness.requests.find((entry) => entry.method === 'sessions.compact')
  assert.equal(isRecord(request?.params) && request.params.key, 'agent:agent-alpha:control-center:console')
  assert.equal(isRecord(request?.params) && request.params.agentId, 'agent-alpha')
  harness.service.stopClient('test complete')
})

test('a stale session key cannot route a selected agent to another agent', async () => {
  const harness = createHarness({ compactResult: { ok: true, compacted: true } })
  await harness.service.compactSession({
    agentId: 'agent-alpha', sessionId: 'session-compact',
    requestedSessionKey: 'agent:agent-other:control-center:console',
  })
  const request = harness.requests.find((entry) => entry.method === 'sessions.compact')
  assert.equal(isRecord(request?.params) && request.params.key, 'agent:agent-alpha:control-center:console')
  harness.service.stopClient('test complete')
})

test('idle reconnect failures do not create unhandled readiness rejections and standby uses the existing client', async () => {
  const harness = createHarness()
  const original = await harness.service.ensureClient()
  for (let attempt = 0; attempt < 4; attempt += 1) {
    harness.clientOptions?.onClose?.(1006, 'connection lost while on standby')
    harness.clientOptions?.onConnectError?.(new Error('gateway websocket error: connection refused'))
    await delay()
  }
  harness.clientOptions?.onHelloOk?.({})
  assert.equal(await harness.service.ensureClient(), original)
  assert.equal(harness.ensuredGateway, 1)
  assert.equal(harness.healthChecks, 1)
  assert.equal(harness.stopped, false)
  harness.service.stopClient('test complete')
  await delay()
})
test('a cancelled request does not prepare or dispatch Gateway work', async () => {
  const harness = createHarness()
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(harness.service.runTurn({
    agentId: 'agent-alpha', message: 'do not send', sessionId: 'cancelled',
    thinking: 'off', timeoutMs: 1000, cwd: process.cwd(), signal: controller.signal,
  }), { name: 'AbortError' })
  assert.equal(harness.requests.length, 0)
  assert.equal(harness.ensuredGateway, 0)
  assert.deepEqual(harness.ensuredAgentIds, [])
  assert.equal(harness.finishes.length, 0)
})

test('cancelling during restart admission skips Gateway startup and attachment scanning', async () => {
  let admissionWaitStarted = false
  let attachmentScans = 0
  const harness = createHarness({
    waitForGatewayAdmission: async (signal) => {
      admissionWaitStarted = true
      await new Promise<void>((_resolve, reject) => {
        const abort = () => reject(Object.assign(new Error('Gateway admission wait aborted'), { name: 'AbortError' }))
        if (signal?.aborted) abort()
        else signal?.addEventListener('abort', abort, { once: true })
      })
    },
    prepareAttachments: async () => {
      attachmentScans += 1
      return []
    },
  })
  const controller = new AbortController()
  const run = harness.service.runTurn({
    agentId: 'agent-alpha', message: 'cancel during restart admission', attachments: [{ name: 'large-upload.zip' }],
    sessionId: 'cancel-during-admission', thinking: 'off', timeoutMs: 1000, cwd: process.cwd(), signal: controller.signal,
  })

  await waitUntil(() => admissionWaitStarted)
  controller.abort()
  await assert.rejects(run, { name: 'AbortError' })
  assert.equal(attachmentScans, 0)
  assert.equal(harness.ensuredGateway, 0)
  assert.equal(harness.requests.length, 0)
  harness.service.stopClient('test complete')
})

test('a turn waits for a replacement Gateway client before it is counted or dispatched', async () => {
  let admissionCalls = 0
  let startedRuns = 0
  let releaseAdmission!: () => void
  const blocked = new Promise<void>((resolve) => { releaseAdmission = resolve })
  const harness = createHarness({
    onBeginRun: () => { startedRuns += 1 },
    waitForGatewayAdmission: async () => {
      admissionCalls += 1
      if (admissionCalls === 3) harness.service.stopClient('Gateway restarted during connection')
      if (admissionCalls === 4) await blocked
    },
  })
  const run = harness.service.runTurn({
    agentId: 'agent-alpha', message: 'hello', sessionId: 'restart-race',
    thinking: 'off', timeoutMs: 1000, cwd: process.cwd(),
  })

  await waitUntil(() => admissionCalls === 4)
  assert.equal(startedRuns, 0)
  assert.equal(harness.requests.some((request) => request.method === 'chat.send'), false)
  releaseAdmission()
  const result = await run
  assert.equal(result.code, 0)
  assert.equal(startedRuns, 1)
  assert.equal(harness.clientStarts, 2)
  assert.equal(harness.requests.filter((request) => request.method === 'chat.send').length, 1)
  harness.service.stopClient('test complete')
})

test('active Gateway turn defers config edits, preserves newer revisions, and dispatches once', async () => {
  const stateRoot = await mkdtemp(path.join(os.tmpdir(), 'automnia-active-turn-config-'))
  const configPath = path.join(stateRoot, 'openclaw.json')
  const initialConfig = {
    agents: { defaults: { model: 'openai/gpt-5.6', maxConcurrent: 1 } },
    ui: { compact: false },
  }

  try {
    await writeFile(configPath, JSON.stringify(initialConfig), 'utf8')
    const baseConfig = JSON.parse(await readFile(configPath, 'utf8')) as typeof initialConfig
    const desiredConfig = { ...baseConfig, ui: { ...baseConfig.ui, compact: true } }
    const guard = createAgentTurnExecutionGuard((work) => work.forEach((run) => run()))
    const successfulGuardEvents: string[] = []
    let guardWasActiveAtSend = false
    let configWriteWasDeferred = false
    let configStayedUneditedDuringTurn = false
    let deferredConfigWrite: Promise<void> | undefined
    const persistConfigEdit = async () => {
      const currentConfig = JSON.parse(await readFile(configPath, 'utf8')) as typeof initialConfig
      const rebasedConfig = mergeConfigEdit(baseConfig, desiredConfig, currentConfig)
      await writeFile(configPath, JSON.stringify(rebasedConfig), 'utf8')
    }
    const successful = createHarness({
      beginAgentTurnExecution: () => {
        successfulGuardEvents.push('begin')
        const finishTurn = guard.begin()
        return () => {
          finishTurn()
          successfulGuardEvents.push('end')
        }
      },
      onChatSend: () => {
        guardWasActiveAtSend = guard.isActive()
        configWriteWasDeferred = guard.defer(() => { deferredConfigWrite = persistConfigEdit() })
        writeFileSync(configPath, JSON.stringify({
          ...initialConfig,
          agents: { defaults: { ...initialConfig.agents.defaults, maxConcurrent: 2 } },
        }), 'utf8')
        const duringTurn = JSON.parse(readFileSync(configPath, 'utf8')) as typeof initialConfig
        configStayedUneditedDuringTurn = duringTurn.ui.compact === false
          && duringTurn.agents.defaults.maxConcurrent === 2
      },
    })

    const result = await successful.service.runTurn({
      agentId: 'agent-alpha', message: 'keep config stable for this turn', sessionId: 'guard-success',
      thinking: 'off', timeoutMs: 1000, cwd: process.cwd(),
    })

    assert.equal(result.code, 0)
    assert.equal(guardWasActiveAtSend, true)
    assert.equal(configWriteWasDeferred, true)
    assert.equal(configStayedUneditedDuringTurn, true)
    assert.equal(successful.requests.filter(({ method }) => method === 'chat.send').length, 1)
    assert.deepEqual(successfulGuardEvents, ['begin', 'end'])
    assert.equal(guard.isActive(), false)
    assert.ok(deferredConfigWrite, 'deferred config write should start after the Gateway turn finishes')
    await deferredConfigWrite

    const persistedConfig = JSON.parse(await readFile(configPath, 'utf8')) as typeof initialConfig
    assert.equal(persistedConfig.ui.compact, true)
    assert.equal(persistedConfig.agents.defaults.maxConcurrent, 2)
    assert.equal(persistedConfig.agents.defaults.model, 'openai/gpt-5.6')

    const failedGuardEvents: string[] = []
    let failedGuardDepth = 0
    const sendFailure = createHarness({
      sendError: new Error('chat.send failed before acceptance'),
      beginAgentTurnExecution: () => {
        failedGuardDepth += 1
        failedGuardEvents.push('begin')
        return () => {
          failedGuardDepth -= 1
          failedGuardEvents.push('end')
        }
      },
    })
    await assert.rejects(sendFailure.service.runTurn({
      agentId: 'agent-alpha', message: 'failure still releases config guard', sessionId: 'guard-failure',
      thinking: 'off', timeoutMs: 1000, cwd: process.cwd(),
    }))
    assert.deepEqual(failedGuardEvents, ['begin', 'end'])
    assert.equal(failedGuardDepth, 0)

    let startedBeforeClientAdmission = 0
    const connectionFailure = createHarness({
      startError: () => new Error('Gateway client could not connect'),
      beginAgentTurnExecution: () => {
        startedBeforeClientAdmission += 1
        return () => undefined
      },
    })
    await assert.rejects(connectionFailure.service.runTurn({
      agentId: 'agent-alpha', message: 'startup failure stays outside active turn', sessionId: 'guard-startup-failure',
      thinking: 'off', timeoutMs: 1000, cwd: process.cwd(),
    }))
    assert.equal(startedBeforeClientAdmission, 0)
  } finally {
    await rm(stateRoot, { recursive: true, force: true })
  }
})

test('cancelling during cold Gateway prewarm releases the turn without stopping shared startup', async () => {
  let healthCheckStarted = false
  let releaseHealthCheck!: (healthy: boolean) => void
  const harness = createHarness({
    healthCheck: () => new Promise<boolean>((resolve) => {
      healthCheckStarted = true
      releaseHealthCheck = resolve
    }),
  })
  const controller = new AbortController()
  const pending = harness.service.runTurn({
    agentId: 'agent-alpha', message: 'cancel during cold start', sessionId: 'cold-cancel',
    thinking: 'off', timeoutMs: 1000, cwd: process.cwd(), signal: controller.signal,
  })
  await waitUntil(() => healthCheckStarted)

  controller.abort()
  const outcome = await Promise.race([
    pending.then(() => 'resolved', (error: unknown) => error instanceof Error && error.name === 'AbortError' ? 'aborted' : 'failed'),
    delay(40).then(() => 'still-waiting'),
  ])

  releaseHealthCheck(true)
  await assert.rejects(pending, { name: 'AbortError' })
  await waitUntil(() => harness.service.ready())
  assert.equal(outcome, 'aborted')
  assert.equal(harness.requests.some((entry) => entry.method === 'chat.send'), false)
  harness.service.stopClient('test complete')
})

test('a disconnected Gateway client is replaced after its bounded reconnect wait expires', async () => {
  const harness = createHarness()
  const original = await harness.service.ensureClient()
  harness.clientOptions?.onClose?.(1006, 'Gateway stayed offline')

  const recovered = await harness.service.ensureClient()

  assert.notEqual(recovered.generation, original.generation)
  assert.equal(recovered.ready, true)
  assert.equal(harness.clientStarts, 2)
  assert.equal(harness.service.runtimeSnapshot().connection, 'connected')
  harness.service.stopClient('test complete')
})

test('an explicit Gateway request wakes the shared client from reconnect backoff', async () => {
  const harness = createHarness()
  const original = await harness.service.ensureClient()
  harness.clientOptions?.onClose?.(1006, 'Gateway restarted')

  const reconnecting = harness.service.ensureClient()
  await waitUntil(() => harness.reconnectWakeups === 1)
  harness.clientOptions?.onHelloOk?.({ ok: true })

  assert.equal(await reconnecting, original)
  assert.equal(harness.clientStarts, 1, 'the existing client reconnects without creating a duplicate transport owner')
  harness.service.stopClient('test complete')
})

test('transient reconnect handshake failures keep the client through the bounded readiness wait', async () => {
  const harness = createHarness()
  const original = await harness.service.ensureClient()
  const reconnectOptions = harness.clientOptions
  reconnectOptions?.onClose?.(1006, 'connection lost while on standby')

  const reconnecting = harness.service.ensureClient()
  reconnectOptions?.onConnectError?.(new Error('gateway websocket error: connection refused'))
  reconnectOptions?.onClose?.(1006, 'reconnect attempt failed')

  try {
    const earlyOutcome = await Promise.race([
      reconnecting.then(() => 'settled', () => 'rejected'),
      delay(25).then(() => 'pending'),
    ])
    assert.equal(earlyOutcome, 'pending')
    assert.equal(harness.clientStarts, 1)

    reconnectOptions?.onHelloOk?.({ ok: true })
    assert.equal(await reconnecting, original)
    assert.equal(harness.clientStarts, 1)
    assert.equal(harness.service.runtimeSnapshot().connection, 'connected')
  } finally {
    harness.service.stopClient('test complete')
  }
})

test('retryable startup-sidecar handshake failures use the shared five-minute admission window', async () => {
  const harness = createHarness({ holdFirstHello: true })

  const connecting = harness.service.ensureClient()
  try {
    await waitUntil(() => harness.clientOptions !== null)
    await delay(40)
    harness.clientOptions?.onConnectError?.(Object.assign(new Error('gateway sidecars are still starting'), {
      gatewayCode: 'UNAVAILABLE',
      code: 'UNAVAILABLE',
      retryable: true,
      retryAfterMs: 500,
      details: { reason: 'startup-sidecars' },
    }))

    const earlyOutcome = await Promise.race([
      connecting.then(() => 'connected', () => 'rejected'),
      delay(100).then(() => 'pending'),
    ])
    assert.equal(earlyOutcome, 'pending', 'the existing 100ms readiness timeout must extend when the structured startup error arrives asynchronously')

    harness.clientOptions?.onHelloOk?.({ ok: true })
    const state = await connecting
    assert.equal(state.ready, true)
    assert.equal(harness.clientStarts, 1)
  } finally {
    harness.service.stopClient('test complete')
  }
})

test('a cancelled compaction is not sent even when the Gateway is warm', async () => {
  const harness = createHarness()
  await harness.service.prewarm('test')
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(harness.service.compactSession({ agentId: 'agent-alpha', sessionId: 'cancelled', signal: controller.signal }), { name: 'AbortError' })
  assert.equal(harness.requests.some((entry) => entry.method === 'sessions.compact'), false)
  harness.service.stopClient('test complete')
})

test('an older prewarm finishing after reset cannot erase the newer prewarm', async () => {
  const releases: Array<() => void> = []
  const harness = createHarness({
    defaultsReady: false,
    prepareDefaults: () => new Promise<void>((resolve) => { releases.push(resolve) }),
  })
  const first = harness.service.prewarm('first')
  await waitUntil(() => releases.length === 1)
  harness.service.stopClient('reset')
  const second = harness.service.prewarm('second')
  await waitUntil(() => releases.length === 2)
  releases[0]()
  await first
  assert.equal(harness.service.prewarming(), true)
  assert.equal(harness.ensuredGateway, 0)
  assert.equal(harness.client, null)
  assert.equal(harness.service.prewarm('third'), second)
  releases[1]()
  await second
  assert.equal(harness.service.prewarming(), false)
  harness.service.stopClient('test complete')
})

test('healthy Gateway prewarm shares the client startup health probe', async () => {
  const harness = createHarness()
  await harness.service.prewarm('healthy')
  assert.equal(harness.healthChecks, 1)
  assert.equal(harness.ensuredGateway, 1, 'readiness still passes through lifecycle serialization')
  assert.ok(harness.client)
  harness.service.stopClient('test complete')
})

test('Gateway prewarm starts an offline Gateway and verifies it before connecting', async () => {
  let checks = 0
  const harness = createHarness({ healthCheck: async () => ++checks > 1 })
  await harness.service.prewarm('offline')
  assert.equal(harness.healthChecks, 2)
  assert.equal(harness.ensuredGateway, 1)
  assert.deepEqual(harness.ensureHealthHints, [false])
  assert.ok(harness.client)
  harness.service.stopClient('test complete')
})

test('a stopped startup cannot replace a newer Gateway client', async () => {
  const releases: Array<(healthy: boolean) => void> = []
  const harness = createHarness({ healthCheck: () => new Promise<boolean>((resolve) => { releases.push(resolve) }) })
  const first = harness.service.compactSession({ agentId: 'agent-alpha', sessionId: 'old' })
  const rejected = assert.rejects(first, { name: 'AbortError' })
  await waitUntil(() => releases.length === 1)
  harness.service.stopClient('reset')
  const second = harness.service.compactSession({ agentId: 'agent-alpha', sessionId: 'new' })
  await waitUntil(() => releases.length === 2)
  releases[0](true)
  await rejected
  assert.equal(harness.client, null)
  const third = harness.service.compactSession({ agentId: 'agent-alpha', sessionId: 'also-new' })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(releases.length, 2)
  releases[1](true)
  assert.equal((await second).ok, true)
  assert.equal((await third).ok, true)
  assert.equal(harness.requests.filter((entry) => entry.method === 'sessions.compact').length, 2)
  harness.service.stopClient('test complete')
})

test('a synchronous Gateway client startup failure is cleaned up and can be retried', async () => {
  let starts = 0
  const harness = createHarness({ startError: () => starts++ === 0 ? new Error('start failed') : undefined })
  await assert.rejects(harness.service.compactSession({ agentId: 'agent-alpha', sessionId: 'first' }), /start failed/)
  assert.equal(harness.stopped, true)
  assert.equal(harness.service.ready(), false)
  assert.equal((await harness.service.compactSession({ agentId: 'agent-alpha', sessionId: 'second' })).ok, true)
  harness.service.stopClient('test complete')
})

test('a synchronous Gateway WebSocket startup error is observed before the startup wait attaches', async () => {
  const harness = createHarness({
    holdFirstHello: true,
    connectErrorOnStart: () => new Error('global WebSocket is not available in this Node runtime'),
  })

  await assert.rejects(
    harness.service.compactSession({ agentId: 'agent-alpha', sessionId: 'sync-connect-error' }),
    /global WebSocket is not available/,
  )
  assert.equal(harness.stopped, true)
  assert.equal(harness.service.ready(), false)
})

test('cancellation during attachment preparation prevents Gateway dispatch', async () => {
  let preparing = false
  const harness = createHarness({ prepareAttachments: async (signal) => {
    preparing = true
    await new Promise<void>((_resolve, reject) => {
      const rejectOnAbort = () => reject(Object.assign(new Error('attachment preparation aborted'), { name: 'AbortError' }))
      if (signal?.aborted) rejectOnAbort()
      else signal?.addEventListener('abort', rejectOnAbort, { once: true })
    })
    return []
  } })
  const controller = new AbortController()
  const run = harness.service.runTurn({
    agentId: 'agent-alpha', message: 'do not send', sessionId: 'cancelled-during-preparation',
    thinking: 'off', timeoutMs: 1000, cwd: process.cwd(), signal: controller.signal,
  })
  await waitUntil(() => preparing)
  controller.abort()
  await assert.rejects(run, { name: 'AbortError' })
  assert.equal(harness.requests.some((entry) => entry.method === 'chat.send'), false)
  assert.equal(harness.finishes.length, 0)
  harness.service.stopClient('test complete')
})

test('Gateway Chat reports preparation, connection, and dispatch stages with bounded timings', async () => {
  let releaseAttachments!: () => void
  let attachmentsStarted = false
  const order: string[] = []
  const harness = createHarness({
    prepareAttachments: async () => {
      attachmentsStarted = true
      await new Promise<void>((resolve) => { releaseAttachments = resolve })
      return [{ type: 'image', data: 'private-attachment-marker' }]
    },
    onChatSend: () => order.push('chat.send'),
  })
  const progress: Array<Record<string, unknown>> = []
  const stream = harness.service.registerStreamObserver((event, data) => {
    if (event !== 'progress') return
    progress.push(data)
    if (data.phase === 'dispatch') order.push('dispatch-progress')
  })
  const run = harness.service.runTurn({
    agentId: 'agent-alpha', message: 'inspect this image', attachments: [{ name: 'private-attachment-marker' }],
    sessionId: 'staged-preparation', thinking: 'off', timeoutMs: 1000, cwd: process.cwd(),
    streamObserverId: stream.observer.id,
  })

  await waitUntil(() => attachmentsStarted)
  assert.equal(progress.some((entry) => entry.phase === 'gateway-admission'), false)
  assert.equal(progress.some((entry) => entry.phase === 'gateway-connection'), false)
  assert.equal(progress.some((entry) => entry.phase === 'dispatch'), false)

  releaseAttachments()
  await waitUntil(() => harness.requests.some((request) => request.method === 'chat.send'))
  const phases = progress.filter((entry) => typeof entry.phase === 'string').map((entry) => entry.phase)
  assert.deepEqual(phases, ['gateway-admission', 'gateway-connection', 'dispatch'])
  const connection = progress.find((entry) => entry.phase === 'gateway-connection')!
  const timings = connection.preparationTimingsMs as Record<string, unknown>
  assert.equal(typeof timings.prewarm, 'number')
  assert.equal(typeof timings.attachments, 'number')
  assert.equal(Number(timings.prewarm) >= 0 && Number(timings.prewarm) <= 3_600_000, true)
  assert.equal(Number(timings.attachments) >= 0 && Number(timings.attachments) <= 3_600_000, true)
  assert.deepEqual(order, ['dispatch-progress', 'chat.send'])
  assert.equal(JSON.stringify(progress).includes('private-attachment-marker'), false)
  assert.deepEqual(
    progress.map((entry) => entry.elapsedMs),
    [...progress.map((entry) => entry.elapsedMs)].sort((left, right) => Number(left) - Number(right)),
  )
  assert.equal((await run).code, 0)
  harness.service.stopClient('test complete')
})

test('orphaned exec startup is stopped without replaying the turn', async () => {
  const harness = createHarness({ suppressFinal: true, execStartupTimeoutMs: 15 })
  const run = harness.service.runTurn({ agentId: 'brandon', message: 'list files', sessionId: 'stalled', thinking: 'off', timeoutMs: 1000, cwd: process.cwd() })
  const rejected = assert.rejects(run, /Command startup timed out/)
  await waitUntil(() => harness.requests.some((r) => r.method === 'chat.send'))
  const send = harness.requests.find((r) => r.method === 'chat.send')!.params as { idempotencyKey: string }
  harness.clientOptions?.onEvent?.({ event: 'agent', payload: { runId: send.idempotencyKey, stream: 'tool', data: { phase: 'start', name: 'exec', toolCallId: 'stuck' } } })
  await rejected
  assert.equal(harness.requests.filter((r) => r.method === 'chat.send').length, 1)
  assert.equal(harness.requests.filter((r) => r.method === 'chat.abort').length, 1)
  assert.equal(harness.finishes.at(-1)?.status, 'timeout')
  harness.service.stopClient('test complete')
})

for (const kind of ['approval', 'process-progress'] as const) {
  test(`exec startup guard preserves ${kind}`, async () => {
    const harness = createHarness({ suppressFinal: true, execStartupTimeoutMs: 15,
      pendingApprovals: kind === 'approval' ? [{ request: { agentId: 'brandon' } }] : [] })
    const run = harness.service.runTurn({ agentId: 'brandon', message: 'list files', sessionId: kind, thinking: 'off', timeoutMs: 1000, cwd: process.cwd() })
    const rejected = assert.rejects(run, /Permissions changed/)
    await waitUntil(() => harness.requests.some((r) => r.method === 'chat.send'))
    const send = harness.requests.find((r) => r.method === 'chat.send')!.params as { idempotencyKey: string }
    const emit = (phase: string) => harness.clientOptions?.onEvent?.({ event: 'agent', payload: { runId: send.idempotencyKey, stream: 'tool', data: { phase, name: 'exec', toolCallId: 'active' } } })
    emit('start')
    if (kind === 'process-progress') emit('update')
    await new Promise((resolve) => setTimeout(resolve, 40))
    assert.equal(harness.requests.some((r) => r.method === 'chat.abort'), false)
    assert.equal(await harness.service.interruptAgent('someone-else'), 0)
    assert.equal(await harness.service.interruptAgent('brandon'), 1)
    await rejected
    harness.service.stopClient('test complete')
  })
}

test('runTurn waits through Gateway startup and retries with the same run identity', async () => {
  let attempts = 0
  const harness = createHarness({
    sendError: () => attempts++ === 0 ? new Error('chat.send unavailable during gateway startup') : undefined,
    finalPayload: (runId) => ({ runId, state: 'final', message: { text: 'Terminal reply after startup' } }),
  })
  const reports: string[] = []
  const stream = harness.service.registerStreamObserver((_event, data) => {
    reports.push(String(data.text ?? data.message ?? ''))
  })

  const result = await harness.service.runTurn({
    agentId: 'agent-alpha',
    message: 'hello',
    sessionId: 'session-1',
    timeoutMs: 2_000,
    cwd: process.cwd(),
    streamObserverId: stream.observer.id,
  })

  const sends = harness.requests.filter((request) => request.method === 'chat.send')
  assert.equal(JSON.parse(result.stdout).text, 'Terminal reply after startup')
  assert.equal(sends.length, 2)
  assert.deepEqual(sends[0].params, sends[1].params)
  assert.equal(reports.filter((text) => text.includes('Waiting to submit this turn')).length, 1)
  assert.equal(reports.filter((text) => text.includes('Gateway accepted the live chat run')).length, 1)
})

test('a rejected thinking level uses the nearest supported level once with the same turn identity', async () => {
  let attempts = 0
  const harness = createHarness({
    sendError: () => attempts++ === 0 ? Object.assign(new Error('Thinking level "off" is not supported for openai/gpt-6.3-astra. Use one of: low, medium, high, xhigh, max, ultra, persistent.'), {
      gatewayResponseRejected: true,
    }) : undefined,
    finalPayload: runId => ({ runId, state: 'final', message: { text: 'OK' } }),
  })
  try {
    await harness.service.runTurn({
      agentId: 'worker', message: 'Hello', sessionId: 'thinking', thinking: 'off', timeoutMs: 3000, cwd: process.cwd(),
    })
    const sends = harness.requests.filter(request => request.method === 'chat.send')
    assert.deepEqual(sends.map(send => send.params.thinking), ['off', 'low'])
    assert.equal(sends[0].params.idempotencyKey, sends[1].params.idempotencyKey)
  } finally {
    harness.service.stopClient('test complete')
  }
})

test('busy sessions retry a direct user turn with the same identity and report why it is waiting', async () => {
  let attempts = 0
  const harness = createHarness({
    sendError: () => attempts++ === 0 ? Object.assign(new Error('Busy'), {
      gatewayCode: 'UNAVAILABLE', retryable: true, retryAfterMs: 250,
      details: { reason: 'automnia-session-busy' }, gatewayResponseRejected: true,
    }) : undefined,
    finalPayload: runId => ({ runId, state: 'final', message: { text: 'Schedule confirmed.' } }),
  })
  const reports: string[] = []
  const stream = harness.service.registerStreamObserver((_event, data) => reports.push(String(data.text || '')))
  const result = await harness.service.runTurn({
    agentId: 'worker', message: 'Schedule a follow-up', sessionId: 'busy', timeoutMs: 3_000,
    cwd: process.cwd(), streamObserverId: stream.observer.id,
  })
  assert.ok(harness.clientOptions?.caps.includes('automnia-direct-turn'))
  const sends = harness.requests.filter(request => request.method === 'chat.send')
  assert.equal(sends.length, 2)
  assert.deepEqual(sends[0].params, sends[1].params)
  assert.equal(JSON.parse(result.stdout).text, 'Schedule confirmed.')
  assert.equal(reports.filter(text => text.includes('current task in this chat')).length, 1)
  assert.equal(harness.finishes.length, 1)
  stream.dispose()
  harness.service.stopClient('test complete')
})

test('runTurn retries retryable per-agent database admission using the Gateway delay hint', async () => {
  let attempts = 0
  const harness = createHarness({
    sendError: () => attempts++ === 0
      ? Object.assign(new Error('Agent database inspection is still pending'), {
          gatewayCode: 'UNAVAILABLE',
          retryable: true,
          retryAfterMs: 250,
          details: { reason: 'agent-database-inspection-pending' },
        })
      : undefined,
    finalPayload: (runId) => ({ runId, state: 'final', message: { text: 'Agent admitted' } }),
  })

  const result = await harness.service.runTurn({
    agentId: 'agent-pending-database',
    message: 'wait for my agent database',
    sessionId: 'agent-database-admission',
    timeoutMs: 2_000,
    cwd: process.cwd(),
  })

  const sends = harness.requests.filter((request) => request.method === 'chat.send')
  assert.equal(sends.length, 2)
  assert.deepEqual(sends[0].params, sends[1].params, 'the bounded admission retry must keep the original run id and payload')
  assert.equal(JSON.parse(result.stdout).text, 'Agent admitted')
  assert.equal(harness.finishes.at(-1)?.status, 'completed')
  harness.service.stopClient('test complete')
})

test('runTurn retries an explicit Gateway admission abort with the original idempotency key', async () => {
  let attempts = 0
  const harness = createHarness({
    sendError: () => attempts++ === 0
      ? Object.assign(new Error('AbortError: This operation was aborted: code=20'), {
          gatewayCode: 'UNAVAILABLE',
          gatewayResponseRejected: true,
        })
      : undefined,
    finalPayload: (runId) => ({ runId, state: 'final', message: { text: 'Admitted after abort' } }),
  })

  const result = await harness.service.runTurn({
    agentId: 'agent-aborted-admission',
    message: 'retry this admission abort safely',
    sessionId: 'aborted-admission',
    thinking: 'off',
    timeoutMs: 2_000,
    cwd: process.cwd(),
  })
  const sends = harness.requests.filter((request) => request.method === 'chat.send')

  assert.equal(attempts, 2)
  assert.equal(sends.length, 2)
  assert.deepEqual(sends[0].params, sends[1].params, 'the admission retry must keep the original idempotency key and payload')
  assert.equal(JSON.parse(result.stdout).text, 'Admitted after abort')
  assert.equal(harness.finishes.at(-1)?.status, 'completed')
  harness.service.stopClient('test complete')
})

for (const message of [
  'SessionMutationFactsUnavailableError: Session access facts are unavailable; retry after session storage is ready. <- Error: Session sharing acquisition is no longer current',
  'Error: Session preparation changed; retry.',
  'Session preparation changed; retry.',
]) {
  test('rejected first turn retries with unchanged admission data: ' + message, async () => {
    let attempts = 0
    const harness = createHarness({
      sendError: () => attempts++ === 0
        ? Object.assign(new Error(message), {
            gatewayCode: 'UNAVAILABLE', gatewayResponseRejected: true,
          })
        : undefined,
      finalPayload: runId => ({ runId, state: 'final', message: { text: 'Ready' } }),
    })
    const result = await harness.service.runTurn({
      agentId: 'cold', message: 'hello', sessionId: 'cold', timeoutMs: 2_000, cwd: process.cwd(),
    })
    const sends = harness.requests.filter(request => request.method === 'chat.send')
    assert.equal(sends.length, 2)
    assert.deepEqual(sends[0].params, sends[1].params)
    assert.equal(JSON.parse(result.stdout).text, 'Ready')
    harness.service.stopClient('test complete')
  })
}

for (const prefix of ['', 'SessionMutationAuthorizationChangedError: ']) {
  test('runTurn retries a rejected session mutation conflict with ' + (prefix ? 'typed' : 'plain') + ' error text', async () => {
    let attempts = 0
    const harness = createHarness({
      sendError: () => attempts++ === 0
        ? Object.assign(new Error(prefix + 'session changed before chat.send; retry the request'), {
            gatewayCode: 'INVALID_REQUEST', gatewayResponseRejected: true,
          })
        : undefined,
      finalPayload: (runId) => ({ runId, state: 'final', message: { text: 'Admitted' } }),
    })
    const result = await harness.service.runTurn({
      agentId: 'agent-session-conflict', message: 'retry after a rejected admission',
      sessionId: 'session-conflict', timeoutMs: 2_000, cwd: process.cwd(),
    })
    const sends = harness.requests.filter((request) => request.method === 'chat.send')
    assert.equal(sends.length, 2)
    assert.deepEqual(sends[0].params, sends[1].params)
    assert.equal(JSON.parse(result.stdout).text, 'Admitted')
    harness.service.stopClient('test complete')
  })
}

test('runTurn retries an uncertain chat.send through startup admission after reconnect', async () => {
  let attempts = 0
  const harness = createHarness({
    sendError: () => {
      attempts += 1
      if (attempts === 1) return new Error('gateway client disconnected: transport recovery')
      if (attempts === 2) return Object.assign(new Error('agent database inspection is still pending'), {
        gatewayCode: 'UNAVAILABLE',
        retryable: true,
        retryAfterMs: 250,
        details: { reason: 'agent-database-inspection-pending' },
      })
      return undefined
    },
    finalPayload: (runId) => ({ runId, state: 'final', message: { text: 'Recovered after startup' } }),
  })

  const result = await harness.service.runTurn({
    agentId: 'agent-reconnect',
    message: 'survive a reconnect during startup',
    sessionId: 'reconnect-startup',
    thinking: 'off',
    timeoutMs: 1000,
    cwd: process.cwd(),
  })
  const sends = harness.requests.filter((request) => request.method === 'chat.send')
  const parsed = JSON.parse(result.stdout) as Record<string, unknown>

  assert.equal(attempts, 3)
  assert.equal(sends.length, 3)
  assert.deepEqual(sends[0].params, sends[1].params)
  assert.deepEqual(sends[1].params, sends[2].params)
  assert.equal(parsed.status, 'ok')
  assert.equal(parsed.text, 'Recovered after startup')
  assert.equal(harness.finishes.at(-1)?.status, 'completed')
  harness.service.stopClient('test complete')
})

test('an uncertain chat.send stays active when its resend exhausts startup admission', async () => {
  let attempts = 0
  let sends = 0
  let now = 0
  let startupAdmissionExpired = false
  const harness = createHarness({
    suppressFinal: true,
    now: () => startupAdmissionExpired ? (now += 5 * 60_000) : now,
    onChatSend: () => {
      sends += 1
      if (sends === 2) startupAdmissionExpired = true
    },
    sendError: () => {
      attempts += 1
      if (attempts === 1) return new Error('gateway client disconnected: transport recovery')
      if (attempts === 2) return Object.assign(new Error('AbortError: This operation was aborted: code=20'), {
        gatewayCode: 'UNAVAILABLE',
        gatewayResponseRejected: true,
      })
      return undefined
    },
  })

  const pending = harness.service.runTurn({
    agentId: 'agent-reconnect-startup-expiry',
    message: 'keep the original uncertain run recoverable',
    sessionId: 'reconnect-startup-expiry',
    thinking: 'off',
    timeoutMs: 1000,
    cwd: process.cwd(),
  })
  const outcome = pending.then(
    (value) => ({ status: 'resolved' as const, value }),
    (error: unknown) => ({ status: 'rejected' as const, error }),
  )

  await waitUntil(() => attempts === 2)
  await delay(0)
  assert.equal(harness.finishes.length, 0, 'startup rejection of the resend must not settle the possibly accepted original run')
  const firstSend = harness.requests.find((request) => request.method === 'chat.send')!
  const runId = String((firstSend.params as { idempotencyKey: string }).idempotencyKey)
  harness.clientOptions?.onEvent?.({
    event: 'chat',
    payload: { runId, state: 'final', message: { text: 'Original send completed' } },
  })

  const settled = await outcome
  assert.equal(settled.status, 'resolved')
  if (settled.status === 'rejected') throw settled.error
  assert.equal(JSON.parse(settled.value.stdout).text, 'Original send completed')
  assert.equal(harness.finishes.at(-1)?.status, 'completed')
  assert.equal(harness.requests.filter((request) => request.method === 'chat.send').length, 2)
  harness.service.stopClient('test complete')
})

test('an uncertain chat.send remains recoverable when the idempotent resend is rejected', async () => {
  let attempts = 0
  const harness = createHarness({
    suppressFinal: true,
    sendError: () => {
      attempts += 1
      if (attempts === 1) return new Error('gateway client disconnected: transport recovery')
      if (attempts === 2) return Object.assign(new Error('request rejected during idempotent recovery'), {
        gatewayResponseRejected: true,
        gatewayCode: 'INVALID_REQUEST',
      })
      return undefined
    },
  })

  const pending = harness.service.runTurn({
    agentId: 'agent-reconnect-rejected-resend',
    message: 'recover the original accepted run',
    sessionId: 'reconnect-rejected-resend',
    thinking: 'off',
    timeoutMs: 1_000,
    cwd: process.cwd(),
  })
  const outcome = pending.then(
    (value) => ({ status: 'resolved' as const, value }),
    (error: unknown) => ({ status: 'rejected' as const, error }),
  )

  await waitUntil(() => attempts === 2)
  await delay(0)
  assert.equal(harness.finishes.length, 0, 'a resend rejection must not settle a possibly accepted original run')
  const firstSend = harness.requests.find((request) => request.method === 'chat.send')!
  const runId = String((firstSend.params as { idempotencyKey: string }).idempotencyKey)
  harness.clientOptions?.onEvent?.({
    event: 'chat',
    payload: { runId, state: 'final', message: { text: 'Recovered original result' } },
  })

  const settled = await outcome
  assert.equal(settled.status, 'resolved')
  if (settled.status === 'rejected') throw settled.error
  assert.equal(JSON.parse(settled.value.stdout).text, 'Recovered original result')
  assert.equal(harness.finishes.at(-1)?.status, 'completed')
  assert.equal(harness.requests.filter((request) => request.method === 'chat.send').length, 2)
  harness.service.stopClient('test complete')
})

test('runTurn sends Gateway chat payloads and preserves its visible reply when tool-history ownership is unavailable', async () => {
  const harness = createHarness({
    attachments: [{ type: 'image', content: 'abc', mimeType: 'image/png' }],
    finalPayload: (runId) => ({ runId, state: 'final', message: { text: 'Terminal final' } }),
  })
  const events: Array<{ event: string; data: Record<string, unknown> }> = []
  const stream = harness.service.registerStreamObserver((event, data) => events.push({ event, data }))

  const result = await harness.service.runTurn({
    agentId: 'agent-alpha',
    agentName: 'Marcus',
    message: 'hello',
    attachments: [{ id: 'upload-1' }],
    sessionId: 'session-1',
    requestedSessionKey: 'console',
    thinking: 'low',
    fastMode: 'auto',
    timeoutMs: 100,
    cwd: process.cwd(),
    agentRunDefaultsReady: true,
    streamObserverId: stream.observer.id,
  })

  const send = harness.requests.find((request) => request.method === 'chat.send')
  assert.ok(send)
  assert.deepEqual(harness.ensuredAgentIds, [], 'Gateway chat should reuse the defaults prepared by the agent-turn layer')
  assert.equal(harness.ensuredGateway, 1, 'a healthy Gateway still passes through lifecycle serialization')
  assert.equal(harness.healthChecks, 1, 'first-message prewarm and client startup share one health probe')
  assert.equal(harness.clientOptions?.clientName, 'gateway-client')
  assert.equal(harness.clientOptions?.mode, 'backend')
  assert.ok(harness.clientOptions?.scopes.includes('operator.talk.secrets'))
  assert.equal(isRecord(send.params) && send.params.sessionKey, 'agent:agent-alpha:console')
  assert.equal(isRecord(send.params) && 'sessionId' in send.params, false, 'Gateway owns the physical session id')
  assert.equal(isRecord(send.params) && send.params.message, 'hello')
  assert.equal(isRecord(send.params) && send.params.fastMode, 'auto')
  assert.equal(isRecord(send.params) && send.params.fastAutoOnSeconds, 60)
  assert.equal(isRecord(send.params) && 'deliver' in send.params, false)
  assert.equal(isRecord(send.params) && 'suppressCommandInterpretation' in send.params, false)
  assert.equal(Array.isArray(isRecord(send.params) && send.params.attachments), true)

  assert.equal(harness.requests.some((request) => request.method === 'chat.history'), true)

  const parsed = JSON.parse(result.stdout) as Record<string, unknown>
  assert.equal(result.code, 0)
  assert.equal(result.runtimeTransport, 'gateway-chat')
  assert.equal(parsed.text, 'Terminal final')
  assert.equal(parsed.toolEventCount, 1)
  assert.equal(harness.finishes.at(-1)?.status, 'completed')
  assert.equal(harness.finishes.at(-1)?.output.stdout, 'Terminal final')
  assert.equal(events.some((entry) => entry.event === 'delta' && entry.data.text === 'Live '), false, 'Generic chat snapshots are not final-answer tokens')
  assert.deepEqual(events.filter(entry => entry.event === 'delta').map(entry => entry.data.text), ['Terminal final'])
  assert.equal(events.some((entry) => entry.event === 'progress' && entry.data.text === 'Marcus is using files.search.'), true)
  assert.equal(events.some((entry) => entry.event === 'progress' && entry.data.agentName === 'Marcus'), true)
  assert.equal(events.some((entry) => entry.event === 'progress' && /Gateway agent event/.test(String(entry.data.text))), false)
})

test('Gateway receipts distinguish usage metadata from possible tool activity', async () => {
  for (const [stream, data, expected] of [
    ['usage', { inputTokens: 12 }, 0],
    ['tool', { phase: 'start', name: 'exec', toolCallId: 'call-1' }, 1],
    ['unknown', { phase: 'start' }, 1],
    ['lifecycle', { toolName: 'exec' }, 1],
    ['assistant', { kind: 'toolCall' }, 1],
    ['assistant', { message: { content: [{ type: 'toolCall' }] } }, 1],
  ] as const) {
    const harness = createHarness({ suppressFinal: true })
    const pending = harness.service.runTurn({
      agentId: 'agent-alpha', message: 'check files', sessionId: `session-${stream}`,
      timeoutMs: 1000, cwd: process.cwd(),
    })
    await waitUntil(() => harness.requests.some((request) => request.method === 'chat.send'))
    const send = harness.requests.find((request) => request.method === 'chat.send')!
    const runId = String((send.params as { idempotencyKey: string }).idempotencyKey)
    harness.clientOptions?.onEvent?.({ event: 'agent', payload: { runId, stream, data } })
    harness.clientOptions?.onEvent?.({ event: 'chat', payload: { runId, state: 'final', message: { text: 'Done' } } })
    const receipt = JSON.parse((await pending).stdout)
    assert.equal(receipt.toolEventCount, 1)
    assert.equal(receipt.possibleActionEventCount, expected)
    assert.equal(receipt.eventStreamMayBeIncomplete, false)
    harness.service.stopClient('test complete')
  }
})

test('tool stream forwards command input and output with its call identity', async () => {
  const harness = createHarness({ suppressFinal: true })
  const events: Array<{ event: string; data: Record<string, unknown> }> = []
  const stream = harness.service.registerStreamObserver((event, data) => events.push({ event, data }))
  const turn = harness.service.runTurn({
    agentId: 'agent-tool-stream', agentName: 'Agent', message: 'inspect', sessionId: 'tool-stream',
    timeoutMs: 1000, cwd: process.cwd(), streamObserverId: stream.observer.id,
  })
  await waitUntil(() => harness.requests.some((request) => request.method === 'chat.send'))
  const send = harness.requests.find((request) => request.method === 'chat.send')
  const runId = isRecord(send?.params) && typeof send.params.idempotencyKey === 'string' ? send.params.idempotencyKey : ''
  harness.clientOptions?.onEvent?.({ event: 'agent', payload: { runId, stream: 'tool', data: {
    phase: 'start', name: 'exec', toolCallId: 'call-1', args: { command: 'echo hello', token: 'secret-123' },
  } } })
  harness.clientOptions?.onEvent?.({ event: 'agent', payload: { runId, stream: 'tool', data: {
    phase: 'result', name: 'exec', toolCallId: 'call-1', result: 'hello',
  } } })
  const steps = events.filter((entry) => entry.event === 'progress' && entry.data.toolId === 'call-1')
  assert.equal(steps.length, 2)
  assert.equal(steps[0].data.command, 'echo hello')
  assert.match(String(steps[0].data.toolInput), /\[redacted\]/)
  assert.equal(steps[1].data.toolOutput, 'hello')
  assert.equal(steps[0].data.activityType, 'tool.started')
  assert.equal(steps[1].data.activityType, 'tool.finished')
  assert.equal(harness.service.abortRun(runId, 'test complete'), true)
  await assert.rejects(turn, /stopped by operator/)
  stream.dispose()
  harness.service.stopClient('test complete')
})

test('tool-heavy Gateway runs retain a bounded count instead of raw tool-event bodies', async () => {
  const harness = createHarness({ suppressFinal: true })
  const turn = harness.service.runTurn({
    agentId: 'agent-tool-burst', message: 'inspect', sessionId: 'tool-burst', thinking: 'off', timeoutMs: 1_000, cwd: process.cwd(),
  })
  await waitUntil(() => harness.requests.some((request) => request.method === 'chat.send'))
  const send = harness.requests.find((request) => request.method === 'chat.send')!
  const runId = isRecord(send.params) && typeof send.params.idempotencyKey === 'string' ? send.params.idempotencyKey : ''
  const rawOutput = 'diagnostic-output-'.repeat(4_000)
  for (let index = 0; index < 300; index += 1) {
    harness.clientOptions?.onEvent?.({ event: 'session.tool', payload: {
      runId, toolName: 'files.search', toolCallId: `call-${index}`, state: 'running', output: rawOutput,
    } })
  }
  harness.clientOptions?.onEvent?.({ event: 'chat', payload: { runId, state: 'final', message: { text: 'finished' } } })

  const result = await turn
  assert.equal(JSON.parse(result.stdout).toolEventCount, 256)
  harness.service.stopClient('test complete')
})

test('Gateway command activity redacts diagnostic text before it becomes a visible progress label', async () => {
  const harness = createHarness({ suppressFinal: true })
  const events: Array<{ event: string; data: Record<string, unknown> }> = []
  const stream = harness.service.registerStreamObserver((event, data) => events.push({ event, data }))
  const turn = harness.service.runTurn({
    agentId: 'agent-redaction', agentName: 'Agent', message: 'inspect', sessionId: 'tool-redaction',
    timeoutMs: 1_000, cwd: process.cwd(), streamObserverId: stream.observer.id,
  })
  await waitUntil(() => harness.requests.some((request) => request.method === 'chat.send'))
  const send = harness.requests.find((request) => request.method === 'chat.send')
  const runId = isRecord(send?.params) && typeof send.params.idempotencyKey === 'string' ? send.params.idempotencyKey : ''

  harness.clientOptions?.onEvent?.({ event: 'agent', payload: { runId, stream: 'command', data: {
    phase: 'failed', name: 'exec', toolCallId: 'call-redaction',
    message: 'Remote command failed: secret-123 must not reach the activity timeline.',
    result: 'token=secret-123',
  } } })

  const progress = events.find((entry) => entry.event === 'progress' && entry.data.toolId === 'call-redaction')
  assert.ok(progress)
  assert.doesNotMatch(String(progress.data.text), /secret-123/)
  assert.doesNotMatch(String(progress.data.toolOutput), /secret-123/)
  assert.match(String(progress.data.text), /\[redacted\]/)
  assert.equal(progress.data.toolOutputTruncated, undefined)

  harness.clientOptions?.onEvent?.({ event: 'session.tool', payload: {
    runId,
    state: 'running',
    toolName: `secret-123-${'x'.repeat(500)}`,
    toolCallId: 'call-long-name',
  } })
  const longNameProgress = events.find((entry) => entry.event === 'progress' && entry.data.toolId === 'call-long-name')
  assert.ok(longNameProgress)
  assert.doesNotMatch(String(longNameProgress.data.text), /secret-123/)
  assert.doesNotMatch(String(longNameProgress.data.toolName), /secret-123/)
  assert.equal(String(longNameProgress.data.toolName).length <= 160, true)
  assert.equal(String(longNameProgress.data.text).length <= 220, true)

  assert.equal(harness.service.abortRun(runId, 'test complete'), true)
  await assert.rejects(turn, /stopped by operator/)
  stream.dispose()
  harness.service.stopClient('test complete')
})

test('Gateway usage and lifecycle telemetry never appear as agent progress text', async () => {
  const harness = createHarness({ suppressFinal: true })
  const events: Array<{ event: string; data: Record<string, unknown> }> = []
  const stream = harness.service.registerStreamObserver((event, data) => events.push({ event, data }))
  const turn = harness.service.runTurn({
    agentId: 'agent-status-filter',
    agentName: 'Sarah Cooper',
    message: 'previous task',
    sessionId: 'session-status-filter',
    thinking: 'low',
    timeoutMs: 1000,
    cwd: process.cwd(),
    streamObserverId: stream.observer.id,
  })

  await waitUntil(() => harness.requests.some((request) => request.method === 'chat.send'))
  const send = harness.requests.find((request) => request.method === 'chat.send')
  const runId = isRecord(send?.params) && typeof send.params.idempotencyKey === 'string' ? send.params.idempotencyKey : ''
  for (const name of ['run_status', 'usage', 'heartbeat', 'lifecycle']) {
    harness.clientOptions?.onEvent?.({ event: 'agent', payload: { runId, stream: name, data: { status: 'running', inputTokens: 12 } } })
    harness.clientOptions?.onEvent?.({ event: 'agent', payload: { runId, data: { stream: name, status: 'running', inputTokens: 12 } } })
  }

  assert.equal(runId.length > 0, true)
  assert.equal(events.some((entry) => /working in (?:run_status|usage|heartbeat|lifecycle)/i.test(String(entry.data.text))), false)
  assert.equal(events.some((entry) => entry.event === 'progress' && entry.data.activityType === 'agent.working'), false)

  assert.equal(harness.service.abortRun(runId, 'test complete'), true)
  await assert.rejects(turn, /stopped by operator/)
  stream.dispose()
  harness.service.stopClient('test complete')
})

test('streamed terminal reply matches chat.history for the same Gateway session', async () => {
  const streamedFinal = 'The task completed with verified output.'
  const sessionKey = 'agent:agent-consistency:consistency'
  const harness = createHarness({
    finalPayload: (runId) => ({ runId, state: 'final', message: { text: streamedFinal } }),
    history: (params: unknown) => isRecord(params) && params.sessionKey === sessionKey
      ? { messages: [
          { role: 'user', text: 'Check the current task.' },
          { role: 'assistant', text: streamedFinal },
        ] }
      : { messages: [{ role: 'assistant', text: 'Reply from a different session.' }] },
  })

  const result = await harness.service.runTurn({
    agentId: 'agent-consistency',
    message: 'Check the current task.',
    sessionId: 'consistency-session',
    requestedSessionKey: 'consistency',
    thinking: 'off',
    timeoutMs: 100,
    cwd: process.cwd(),
  })

  const send = harness.requests.find((request) => request.method === 'chat.send')
  assert.ok(send)
  assert.equal(isRecord(send.params) && send.params.sessionKey, sessionKey)
  const streamed = JSON.parse(result.stdout) as { text: string; sessionKey: string }
  assert.equal(streamed.sessionKey, sessionKey)

  const client = harness.client
  assert.ok(client)
  const history = await client.request('chat.history', {
    sessionKey: streamed.sessionKey,
    agentId: 'agent-consistency',
    limit: 2,
    maxChars: 12_000,
  })
  const historyParams = harness.requests.at(-1)?.params
  assert.equal(isRecord(historyParams) && historyParams.sessionKey, streamed.sessionKey)
  const historyMessages = isRecord(history) && Array.isArray(history.messages) ? history.messages : []
  const historyFinal = [...historyMessages].reverse().find((message) => isRecord(message) && message.role === 'assistant')
  assert.ok(isRecord(historyFinal))
  assert.equal(streamed.text, historyFinal.text, 'streamed final diverged from chat.history for the same session')
  harness.service.stopClient('consistency check complete')
})

test('runTurn falls back to chat.message.get for placeholder history rows', async () => {
  const harness = createHarness({
    finalPayload: (runId) => ({ runId, state: 'final' }),
    history: {
      messages: [
        {
          role: 'assistant',
          text: '[chat.history omitted: message too large]',
          __openclaw: { id: 'msg-123' },
        },
      ],
    },
    messageGet: { ok: true, message: { text: 'Expanded final text' } },
  })

  const result = await harness.service.runTurn({
    agentId: 'agent-beta',
    message: 'summarize',
    sessionId: 'session-2',
    thinking: 'off',
    // This path performs the send, history lookup, and placeholder expansion
    // round trips; keep enough headroom for the full suite's event-loop load.
    timeoutMs: 1_000,
    cwd: process.cwd(),
  })

  const messageGet = harness.requests.find((request) => request.method === 'chat.message.get')
  assert.ok(messageGet)
  assert.equal(isRecord(messageGet.params) && messageGet.params.messageId, 'msg-123')
  assert.equal(isRecord(messageGet.params) && messageGet.params.maxChars, 1_000_000)
  assert.equal(JSON.parse(result.stdout).text, 'Expanded final text')
  assert.equal(harness.finishes.at(-1)?.status, 'completed')
})

test('a requester disconnect after a visible terminal event keeps the Gateway result settled', async () => {
  const controller = new AbortController()
  const harness = createHarness({ suppressFinal: true })

  const pending = harness.service.runTurn({
    agentId: 'agent-history-abort',
    message: 'disconnect after terminal reply',
    sessionId: 'session-history-abort',
    thinking: 'off',
    timeoutMs: 1000,
    cwd: process.cwd(),
    signal: controller.signal,
  })

  await waitUntil(() => harness.requests.some((request) => request.method === 'chat.send'))
  const send = harness.requests.find((request) => request.method === 'chat.send')!
  const runId = String((send.params as { idempotencyKey: string }).idempotencyKey)
  harness.clientOptions?.onEvent?.({
    event: 'chat',
    payload: { runId, state: 'final', message: { text: 'Gateway completed before disconnect.' } },
  })
  // The terminal event removes the request-abort listener before the
  // continuation projects and persists the authoritative Gateway result.
  controller.abort()

  const result = await pending
  assert.equal(result.code, 0)
  assert.equal(JSON.parse(result.stdout).text, 'Gateway completed before disconnect.')
  assert.equal(harness.finishes.at(-1)?.status, 'completed')
  assert.equal(harness.finishes.at(-1)?.output.stdout, 'Gateway completed before disconnect.')
  assert.match(harness.logs.map((entry) => entry.message).join('\n'), /Requester disconnected after Gateway run .* terminal receipt is in Runtime Monitor/)
})

test('runTurn isolates fresh Gateway chat turns from stable requested session keys', async () => {
  const harness = createHarness()

  await harness.service.runTurn({
    agentId: 'agent-fresh',
    message: 'who are you?',
    sessionId: 'fresh-session-1',
    requestedSessionKey: 'control-center:console',
    freshSession: true,
    thinking: 'off',
    timeoutMs: 100,
    cwd: process.cwd(),
  })

  const send = harness.requests.find((request) => request.method === 'chat.send')
  assert.ok(send)
  assert.equal(
    isRecord(send.params) && send.params.sessionKey,
    'agent:agent-fresh:control-center:console:fresh:fresh-session-1',
  )
  assert.equal(isRecord(send.params) && 'sessionId' in send.params, false, 'fresh session sends must not precondition on a client session id')
  for (const [sessionId, freshSession] of [
    ['fresh-session-1', false],
    ['permission-reset-2', true],
    ['permission-reset-2', false],
  ] as const) {
    await harness.service.runTurn({
      agentId: 'agent-fresh', message: 'follow up', sessionId,
      requestedSessionKey: 'control-center:console', freshSession,
      thinking: 'off', timeoutMs: 1000, cwd: process.cwd(),
    })
    const latest = harness.requests.findLast((request) => request.method === 'chat.send')!
    assert.equal(isRecord(latest.params) && latest.params.sessionKey,
      `agent:agent-fresh:control-center:console:fresh:${sessionId}`)
    assert.equal(isRecord(latest.params) && 'sessionId' in latest.params, false)
  }
})

test('runTurn aborts pending Gateway chat when the request signal is cancelled', async () => {
  const harness = createHarness({ suppressFinal: true })
  const controller = new AbortController()
  const pending = harness.service.runTurn({
    agentId: 'agent-gamma',
    message: 'wait',
    sessionId: 'session-3',
    thinking: 'low',
    timeoutMs: 500,
    cwd: process.cwd(),
    signal: controller.signal,
  })

  await waitUntil(() => harness.requests.some((request) => request.method === 'chat.send'))
  controller.abort()

  await assert.rejects(pending, /gateway chat run aborted/)
  assert.ok(harness.requests.some((request) => request.method === 'chat.abort'))
  assert.equal(harness.finishes.at(-1)?.status, 'aborted')
  assert.equal(harness.finishes.at(-1)?.output.failureKind, 'aborted')
})

test('runTurn redacts Gateway send failures before recording or throwing them', async () => {
  const harness = createHarness({
    sendError: new Error('Gateway rejected token secret-send-token'),
  })

  await assert.rejects(
    harness.service.runTurn({
      agentId: 'agent-delta',
      message: 'fail before accept',
      sessionId: 'session-4',
      thinking: 'low',
      timeoutMs: 100,
      cwd: process.cwd(),
    }),
    (error: unknown) => {
      assert.equal(error instanceof Error, true)
      assert.equal(String((error as Error).message).includes('secret-send-token'), false)
      assert.equal(String((error as Error).message).includes('[redacted]'), true)
      assert.equal((error as { gatewayDispatchState?: string }).gatewayDispatchState, 'uncertain')
      assert.equal(typeof (error as { gatewayRunId?: string }).gatewayRunId, 'string')
      return true
    },
  )

  const finish = harness.finishes.at(-1)
  assert.equal(finish?.status, 'failed')
  assert.equal(finish?.output.stderr?.includes('secret-send-token'), false)
  assert.equal(finish?.output.stderr?.includes('[redacted]'), true)
})

test('an explicit Gateway chat.send rejection is classified as not dispatched', async () => {
  const harness = createHarness({
    sendError: Object.assign(new Error('Gateway rejected the request before dispatch'), {
      gatewayResponseRejected: true,
      gatewayCode: 'INVALID_REQUEST',
    }),
  })

  await assert.rejects(
    harness.service.runTurn({
      agentId: 'agent-delta',
      message: 'recover a rejected turn safely',
      sessionId: 'session-explicit-rejection',
      thinking: 'low',
      timeoutMs: 100,
      cwd: process.cwd(),
    }),
    (error: unknown) => {
      assert.equal((error as { gatewayDispatchState?: string }).gatewayDispatchState, 'not-dispatched')
      assert.equal(typeof (error as { gatewayRunId?: string }).gatewayRunId, 'string')
      return true
    },
  )

  assert.equal(harness.finishes.at(-1)?.status, 'failed')
  harness.service.stopClient('test complete')
})

test('runTurn redacts terminal Gateway error payloads returned to callers', async () => {
  const harness = createHarness({
    history: { messages: [] },
    finalPayload: (runId) => ({
      runId,
      state: 'error',
      errorMessage: 'provider failed with secret-final-token',
      details: {
        authorization: 'Bearer secret-authorization-token',
        nested: ['secret-nested-token'],
      },
    }),
  })

  const result = await harness.service.runTurn({
    agentId: 'agent-epsilon',
    message: 'fail after accept',
    sessionId: 'session-5',
    thinking: 'low',
    timeoutMs: 100,
    cwd: process.cwd(),
  })
  const parsed = JSON.parse(result.stdout) as Record<string, unknown>

  assert.equal(result.code, 1)
  assert.equal(result.stderr.includes('secret-final-token'), false)
  assert.equal(result.stderr.includes('[redacted]'), true)
  assert.equal(JSON.stringify(parsed).includes('secret-final-token'), false)
  assert.equal(JSON.stringify(parsed).includes('secret-authorization-token'), false)
  assert.equal(JSON.stringify(parsed).includes('secret-nested-token'), false)
  assert.equal(harness.finishes.at(-1)?.output.stderr?.includes('secret-final-token'), false)
})

test('abortStaleWaiters aborts aged Gateway chat runs and records recovery evidence', async () => {
  let now = 1_000
  const harness = createHarness({
    suppressFinal: true,
    now: () => now,
  })
  const pending = harness.service.runTurn({
    agentId: 'agent-zeta',
    message: 'hang',
    sessionId: 'session-6',
    thinking: 'low',
    timeoutMs: 500,
    cwd: process.cwd(),
  })

  await waitUntil(() => harness.requests.some((request) => request.method === 'chat.send'))
  now = 32_000
  const recovery = harness.service.abortStaleWaiters(30_000, 'operator stale cleanup')

  await assert.rejects(pending, /operator/)
  assert.equal(recovery.aborted.length, 1)
  assert.equal(recovery.minAgeMs, 30_000)
  assert.ok(harness.requests.some((request) => request.method === 'chat.abort'))
  assert.equal(harness.service.runtimeSnapshot(now).recentRecoveries[0]?.reason, 'operator stale cleanup')
  assert.equal(harness.finishes.at(-1)?.status, 'aborted')
})

test('abortRun closes an active Gateway waiter for an explicit operator stop', async () => {
  const harness = createHarness({ suppressFinal: true })
  const pending = harness.service.runTurn({
    agentId: 'agent-stop',
    message: 'stop me',
    sessionId: 'session-stop',
    thinking: 'low',
    timeoutMs: 500,
    cwd: process.cwd(),
  })

  await waitUntil(() => harness.requests.some((request) => request.method === 'chat.send'))
  const send = harness.requests.find((request) => request.method === 'chat.send')
  const runId = isRecord(send?.params) && typeof send.params.idempotencyKey === 'string'
    ? send.params.idempotencyKey
    : ''
  assert.equal(runId.length > 0, true)
  assert.equal(harness.service.abortRun(runId, 'operator button stop'), true)

  await assert.rejects(pending, /stopped by operator/)
  assert.ok(harness.requests.some((request) => request.method === 'chat.abort'))
  assert.equal(harness.service.runtimeSnapshot().activeRuns, 0)
  assert.equal(harness.finishes.at(-1)?.status, 'aborted')
})

test('Gateway reconnect recovers a completed run from saved history', async () => {
  let acceptedRunId = ''
  const harness = createHarness({
    suppressFinal: true,
    startup: () => ({
      messages: [
        { role: 'user', idempotencyKey: acceptedRunId, text: 'disconnect me' },
        { role: 'assistant', __openclaw: { runId: acceptedRunId }, text: 'Recovered answer' },
      ],
      sessionInfo: { hasActiveRun: false, activeRunIds: [] },
    }),
  })
  const events: Array<{ event: string; data: Record<string, unknown> }> = []
  const stream = harness.service.registerStreamObserver((event, data) => events.push({ event, data }))
  const pending = harness.service.runTurn({
    agentId: 'agent-disconnect',
    message: 'disconnect me',
    sessionId: 'session-disconnect',
    thinking: 'low',
    timeoutMs: 500,
    cwd: process.cwd(),
    streamObserverId: stream.observer.id,
  })

  await waitUntil(() => harness.requests.some((request) => request.method === 'chat.send'))
  const send = harness.requests.find((request) => request.method === 'chat.send')!
  acceptedRunId = String((send.params as { idempotencyKey: string }).idempotencyKey)
  harness.clientOptions?.onClose?.(1006, 'gateway starting')
  await delay(0)

  assert.equal(harness.service.runtimeSnapshot().activeRuns, 1)
  assert.equal(harness.finishes.length, 0)
  assert.equal(events.some((entry) => entry.event === 'status' && entry.data.type === 'interrupted'), false)
  harness.clientOptions?.onHelloOk?.({ ok: true })
  await waitUntil(() => harness.requests.some((request) => request.method === 'chat.startup'))
  const result = await pending
  assert.equal(result.code, 0)
  assert.match(String(result.stdout), /Recovered answer/)
  assert.equal(harness.service.runtimeSnapshot().activeRuns, 0)
  assert.equal(harness.finishes.at(-1)?.status, 'completed')
  assert.equal(events.some((entry) => entry.event === 'status' && entry.data.type === 'reconnecting'), true)
})

test('Gateway reconnect records that tool-event history may be incomplete before settling a recovered no-reply run', async () => {
  for (const recoveryTrigger of ['disconnect', 'event-gap'] as const) {
    let acceptedRunId = ''
    const harness = createHarness({
      suppressFinal: true,
      history: { messages: [] },
      startup: () => ({
        messages: [
          { role: 'user', idempotencyKey: acceptedRunId, text: 'perform one action' },
          { role: 'assistant', __openclaw: { runId: acceptedRunId }, content: [] },
        ],
        sessionInfo: { hasActiveRun: false, activeRunIds: [] },
      }),
    })
    const pending = harness.service.runTurn({
      agentId: 'agent-disconnect',
      message: 'perform one action',
      sessionId: `session-disconnect-no-reply-${recoveryTrigger}`,
      thinking: 'low',
      timeoutMs: 500,
      cwd: process.cwd(),
    })

    await waitUntil(() => harness.requests.some((request) => request.method === 'chat.send'))
    const send = harness.requests.find((request) => request.method === 'chat.send')!
    acceptedRunId = String((send.params as { idempotencyKey: string }).idempotencyKey)
    if (recoveryTrigger === 'disconnect') {
      harness.clientOptions?.onClose?.(1006, 'gateway reconnect during tool activity')
      await delay(0)
      harness.clientOptions?.onHelloOk?.({ ok: true })
    } else {
      harness.clientOptions?.onGap?.({ expected: 5, received: 7 })
    }

    const result = await pending
    const payload = JSON.parse(result.stdout) as Record<string, unknown>
    assert.equal(result.code, 1)
    assert.equal(payload.toolEventCount, 0, 'the tool event was not observed on the interrupted stream')
    assert.equal(payload.eventStreamMayBeIncomplete, true, `${recoveryTrigger} must mark the event stream as incomplete`)
  }
})

test('Gateway reconnect waits for the parent turn after a subagent result and records one recovery receipt', async () => {
  let acceptedRunId = ''
  let startupCalls = 0
  const harness = createHarness({
    suppressFinal: true,
    startup: () => {
      startupCalls += 1
      return {
        messages: [
          { role: 'user', idempotencyKey: acceptedRunId, text: 'research and report back' },
          {
            role: 'assistant',
            __openclaw: { runId: 'subagent-run-1', agentId: 'researcher' },
            text: 'Subagent result: the service recovered successfully.',
          },
          ...(startupCalls >= 2 ? [{
            role: 'assistant',
            __openclaw: { runId: acceptedRunId },
            text: 'Parent answer: the researcher verified the service recovered successfully.',
          }] : []),
        ],
      }
    },
  })
  const pending = harness.service.runTurn({
    agentId: 'agent-subagent-recovery',
    message: 'research and report back',
    sessionId: 'session-subagent-recovery',
    thinking: 'low',
    timeoutMs: 5_000,
    cwd: process.cwd(),
  })

  await waitUntil(() => harness.requests.some((request) => request.method === 'chat.send'))
  const send = harness.requests.find((request) => request.method === 'chat.send')!
  acceptedRunId = String((send.params as { idempotencyKey: string }).idempotencyKey)
  harness.clientOptions?.onEvent?.({
    event: 'agent',
    payload: {
      runId: acceptedRunId,
      stream: 'tool',
      data: { phase: 'start', name: 'sessions_spawn', toolCallId: 'spawn-researcher' },
    },
  })
  harness.clientOptions?.onClose?.(1006, 'gateway restarting')
  await delay(0)
  harness.clientOptions?.onHelloOk?.({ ok: true })

  await waitUntil(() => startupCalls === 1)
  await delay(20)
  assert.equal(harness.finishes.length, 0, 'a child result must not settle its parent turn')
  assert.equal(harness.service.runtimeSnapshot().activeRuns, 1)

  const result = await pending
  assert.equal(startupCalls, 2, 'the parent result is recovered after it reaches saved history')
  assert.equal(result.code, 0)
  assert.match(String(result.stdout), /Parent answer: the researcher verified the service recovered successfully/)
  assert.equal(harness.requests.filter((request) => request.method === 'chat.send').length, 1)
  assert.equal(harness.finishes.length, 1)
  assert.equal(harness.finishes[0]?.status, 'completed')
  assert.equal(harness.finishes[0]?.output.stdout, 'Parent answer: the researcher verified the service recovered successfully.')
  assert.equal(harness.service.runtimeSnapshot().activeRuns, 0)
  assert.equal(harness.logs.filter((entry) => /recovered the terminal result for chat run/iu.test(entry.message)).length, 1)
})

test('Gateway reconnect does not alias an active run to a queued input from the same session', async () => {
  let firstRunId = ''
  let secondRunId = ''
  let startupCalls = 0
  const harness = createHarness({
    suppressFinal: true,
    startup: () => {
      startupCalls += 1
      return {
        messages: [
          { role: 'user', idempotencyKey: firstRunId, text: 'first accepted input' },
          { role: 'user', idempotencyKey: secondRunId, text: 'queued second input' },
        ],
        inFlightRun: { runId: firstRunId },
      }
    },
  })

  const firstTurn = harness.service.runTurn({
    agentId: 'agent-queued-reconnect',
    message: 'first accepted input',
    sessionId: 'session-queued-reconnect',
    thinking: 'low',
    timeoutMs: 5_000,
    cwd: process.cwd(),
  })
  let firstSettled = false
  const firstResult = firstTurn.then((result) => {
    firstSettled = true
    return result
  })
  let secondSettled = false
  let secondResult: Awaited<typeof firstTurn> | undefined
  const secondTurn = harness.service.runTurn({
    agentId: 'agent-queued-reconnect',
    message: 'queued second input',
    sessionId: 'session-queued-reconnect',
    thinking: 'low',
    timeoutMs: 5_000,
    cwd: process.cwd(),
  }).then((result) => {
    secondSettled = true
    secondResult = result
    return result
  })

  try {
    await waitUntil(() => harness.requests.filter((request) => request.method === 'chat.send').length >= 1)
    firstRunId = String((harness.requests.find((request) => request.method === 'chat.send')!.params as { idempotencyKey: string }).idempotencyKey)
    await waitUntil(() => harness.requests.filter((request) => request.method === 'chat.send').length >= 2)
    secondRunId = String((harness.requests.filter((request) => request.method === 'chat.send')[1]!.params as { idempotencyKey: string }).idempotencyKey)

    harness.clientOptions?.onClose?.(1006, 'gateway restarted with one queued input')
    await delay(0)
    harness.clientOptions?.onHelloOk?.({ ok: true })
    await waitUntil(() => startupCalls === 2)
    await delay(0)

    harness.clientOptions?.onEvent?.({
      event: 'chat',
      payload: { runId: firstRunId, state: 'final', message: { text: 'First run response' } },
    })
    await waitUntil(() => firstSettled || secondSettled)
    assert.equal(firstSettled, true, 'the first run event must settle only the first turn')
    assert.match(String((await firstResult).stdout), /First run response/)
    assert.equal(secondSettled, false, 'the queued input remains pending until its own run event')

    harness.clientOptions?.onEvent?.({
      event: 'chat',
      payload: { runId: secondRunId, state: 'final', message: { text: 'Second run response' } },
    })
    await secondTurn
    assert.match(String(secondResult?.stdout), /Second run response/)
    assert.equal(harness.service.runtimeSnapshot().activeRuns, 0)
  } finally {
    harness.service.abortRun(firstRunId, 'test cleanup')
    harness.service.abortRun(secondRunId, 'test cleanup')
    harness.service.stopClient('test cleanup')
    await Promise.allSettled([firstResult, secondTurn])
  }
})

test('a requester disconnect after Gateway completion does not erase the settled result', async () => {
  const controller = new AbortController()
  let resolveHistory!: (value: unknown) => void
  let signalPassedToHistory: AbortSignal | undefined
  let markHistoryStarted!: () => void
  const historyStarted = new Promise<void>((resolve) => { markHistoryStarted = resolve })
  const harness = createHarness({
    suppressFinal: true,
    history: (_params: unknown, requestOptions?: { signal?: AbortSignal }) => {
      signalPassedToHistory = requestOptions?.signal
      markHistoryStarted()
      return new Promise((resolve) => { resolveHistory = resolve })
    },
  })
  const pending = harness.service.runTurn({
    agentId: 'agent-disconnect-after-final',
    message: 'disconnect after completion',
    sessionId: 'session-disconnect-after-final',
    thinking: 'low',
    timeoutMs: 500,
    cwd: process.cwd(),
    signal: controller.signal,
  })

  await waitUntil(() => harness.requests.some((request) => request.method === 'chat.send'))
  const send = harness.requests.find((request) => request.method === 'chat.send')!
  const runId = String((send.params as { idempotencyKey: string }).idempotencyKey)
  harness.clientOptions?.onEvent?.({ event: 'chat', payload: { runId, state: 'final', message: { text: '' } } })
  await historyStarted
  controller.abort()
  resolveHistory({ messages: [
    { role: 'user', idempotencyKey: runId, text: 'disconnect after completion' },
    { role: 'assistant', __openclaw: { runId }, text: 'Recovered completed answer' },
  ] })

  const result = await pending
  assert.equal(result.code, 0)
  assert.equal(JSON.parse(result.stdout).text, 'Recovered completed answer')
  assert.equal(signalPassedToHistory, undefined)
  assert.equal(harness.requests.filter((request) => request.method === 'chat.send').length, 1)
  assert.equal(harness.finishes.at(-1)?.status, 'completed')
  assert.equal(harness.finishes.at(-1)?.output.stdout, 'Recovered completed answer')
})

test('a requester disconnect during bounded message expansion keeps the Gateway result visible', async () => {
  const controller = new AbortController()
  let resolveMessage!: (value: unknown) => void
  let signalPassedToMessageGet: AbortSignal | undefined
  let markMessageGetStarted!: () => void
  const messageGetStarted = new Promise<void>((resolve) => { markMessageGetStarted = resolve })
  const harness = createHarness({
    suppressFinal: true,
    history: { messages: [
      { role: 'user', text: 'disconnect during message expansion' },
      { role: 'assistant', text: '[chat.history omitted: message too large]', __openclaw: { id: 'large-final' } },
    ] },
    messageGet: (_params: unknown, requestOptions?: { signal?: AbortSignal }) => {
      signalPassedToMessageGet = requestOptions?.signal
      markMessageGetStarted()
      return new Promise((resolve) => { resolveMessage = resolve })
    },
  })
  const pending = harness.service.runTurn({
    agentId: 'agent-message-expansion-disconnect',
    message: 'disconnect during message expansion',
    sessionId: 'session-message-expansion-disconnect',
    thinking: 'low',
    timeoutMs: 500,
    cwd: process.cwd(),
    signal: controller.signal,
  })

  await waitUntil(() => harness.requests.some((request) => request.method === 'chat.send'))
  const send = harness.requests.find((request) => request.method === 'chat.send')!
  const runId = String((send.params as { idempotencyKey: string }).idempotencyKey)
  harness.clientOptions?.onEvent?.({ event: 'chat', payload: { runId, state: 'final', message: { text: '' } } })
  await messageGetStarted
  controller.abort()
  resolveMessage({ ok: true, message: { text: 'Expanded Gateway answer' } })

  const result = await pending
  assert.equal(result.code, 0)
  assert.equal(JSON.parse(result.stdout).text, 'Expanded Gateway answer')
  assert.equal(signalPassedToMessageGet, undefined)
  assert.equal(harness.requests.filter((request) => request.method === 'chat.send').length, 1)
  assert.equal(harness.finishes.at(-1)?.status, 'completed')
  assert.equal(harness.finishes.at(-1)?.output.stdout, 'Expanded Gateway answer')
})

test('Gateway reconnect retries a transient terminal-history read failure', async () => {
  let acceptedRunId = ''
  let startupCalls = 0
  const harness = createHarness({
    suppressFinal: true,
    startup: () => {
      startupCalls += 1
      if (startupCalls === 1) throw new Error('temporary startup snapshot failure')
      return {
        messages: [
          { role: 'user', idempotencyKey: acceptedRunId, text: 'recover a transient snapshot error' },
          { role: 'assistant', __openclaw: { runId: acceptedRunId }, text: 'Recovered after retry' },
        ],
      }
    },
  })
  const pending = harness.service.runTurn({
    agentId: 'agent-reconnect-retry',
    message: 'recover a transient snapshot error',
    sessionId: 'session-reconnect-retry',
    thinking: 'low',
    timeoutMs: 500,
    cwd: process.cwd(),
  })

  await waitUntil(() => harness.requests.some((request) => request.method === 'chat.send'))
  const send = harness.requests.find((request) => request.method === 'chat.send')!
  acceptedRunId = String((send.params as { idempotencyKey: string }).idempotencyKey)
  harness.clientOptions?.onClose?.(1006, 'gateway starting')
  await delay(0)
  harness.clientOptions?.onHelloOk?.({ ok: true })

  const result = await pending
  assert.equal(startupCalls, 2)
  assert.equal(result.code, 0)
  assert.match(String(result.stdout), /Recovered after retry/)
  assert.equal(harness.service.runtimeSnapshot().activeRuns, 0)
  assert.equal(harness.finishes.at(-1)?.status, 'completed')
  assert.equal(harness.logs.some((entry) => entry.message.includes('temporary startup snapshot failure')), true)
})

test('Gateway reconnect honors the server retry delay for unavailable history snapshots', async (context) => {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  let acceptedRunId = ''
  let startupCalls = 0
  const harness = createHarness({
    suppressFinal: true,
    startup: () => {
      startupCalls += 1
      if (startupCalls === 1) {
        throw Object.assign(new Error('agent database inspection is still pending'), {
          gatewayCode: 'UNAVAILABLE',
          retryable: true,
          retryAfterMs: 5_000,
        })
      }
      return {
        messages: [
          { role: 'user', idempotencyKey: acceptedRunId, text: 'recover after the database is ready' },
          { role: 'assistant', __openclaw: { runId: acceptedRunId }, text: 'Recovered after admission' },
        ],
      }
    },
  })
  const pending = harness.service.runTurn({
    agentId: 'agent-reconnect-admission-delay',
    message: 'recover after the database is ready',
    sessionId: 'session-reconnect-admission-delay',
    thinking: 'low',
    timeoutMs: 500,
    cwd: process.cwd(),
  })

  await new Promise<void>((resolve) => setImmediate(resolve))
  const send = harness.requests.find((request) => request.method === 'chat.send')
  assert.ok(send)
  acceptedRunId = String((send.params as { idempotencyKey: string }).idempotencyKey)
  harness.clientOptions?.onGap?.({ expected: 12, received: 14 })
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(startupCalls, 1)

  context.mock.timers.tick(4_999)
  assert.equal(startupCalls, 1, 'a retryable admission response must not be polled before the Gateway hint')
  context.mock.timers.tick(1)
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(startupCalls, 2)

  const result = await pending
  assert.equal(result.code, 0)
  assert.match(String(result.stdout), /Recovered after admission/)
  assert.equal(harness.service.runtimeSnapshot().activeRuns, 0)
})

test('Gateway event gaps reconcile saved terminal history without waiting for a disconnect', async () => {
  let acceptedRunId = ''
  const harness = createHarness({
    suppressFinal: true,
    startup: () => ({
      messages: [
        { role: 'user', idempotencyKey: acceptedRunId, text: 'recover the missing event' },
        { role: 'assistant', __openclaw: { runId: acceptedRunId }, text: 'Recovered after event gap' },
      ],
      sessionInfo: { hasActiveRun: false, activeRunIds: [] },
    }),
  })
  const pending = harness.service.runTurn({
    agentId: 'agent-event-gap',
    message: 'recover the missing event',
    sessionId: 'session-event-gap',
    thinking: 'low',
    timeoutMs: 500,
    cwd: process.cwd(),
  })

  await waitUntil(() => harness.requests.some((request) => request.method === 'chat.send'))
  const send = harness.requests.find((request) => request.method === 'chat.send')!
  acceptedRunId = String((send.params as { idempotencyKey: string }).idempotencyKey)
  harness.clientOptions?.onGap?.({ expected: 12, received: 14 })

  await waitUntil(() => harness.requests.some((request) => request.method === 'chat.startup'))
  const result = await pending
  assert.equal(result.code, 0)
  assert.match(String(result.stdout), /Recovered after event gap/)
  assert.equal(harness.service.runtimeSnapshot().activeRuns, 0)
  assert.equal(harness.finishes.at(-1)?.status, 'completed')
})

test('a second Gateway gap during reconciliation schedules one fresh history read', async () => {
  let acceptedRunId = ''
  let releaseFirstRead: ((value: unknown) => void) | undefined
  let startupCalls = 0
  const harness = createHarness({
    suppressFinal: true,
    startup: () => {
      startupCalls += 1
      if (startupCalls === 1) return new Promise((resolve) => { releaseFirstRead = resolve })
      return {
        messages: [
          { role: 'user', idempotencyKey: acceptedRunId, text: 'recover after two gaps' },
          { role: 'assistant', __openclaw: { runId: acceptedRunId }, text: 'Recovered after second gap' },
        ],
        sessionInfo: { hasActiveRun: false, activeRunIds: [] },
      }
    },
  })
  const pending = harness.service.runTurn({
    agentId: 'agent-repeated-gap',
    message: 'recover after two gaps',
    sessionId: 'session-repeated-gap',
    thinking: 'low',
    timeoutMs: 500,
    cwd: process.cwd(),
  })

  await waitUntil(() => harness.requests.some((request) => request.method === 'chat.send'))
  const send = harness.requests.find((request) => request.method === 'chat.send')!
  acceptedRunId = String((send.params as { idempotencyKey: string }).idempotencyKey)
  harness.clientOptions?.onGap?.({ expected: 30, received: 32 })
  await waitUntil(() => startupCalls === 1)
  harness.clientOptions?.onGap?.({ expected: 32, received: 34 })
  releaseFirstRead?.({
    messages: [{ role: 'user', idempotencyKey: acceptedRunId, text: 'recover after two gaps' }],
    inFlightRun: { runId: acceptedRunId },
  })

  await waitUntil(() => startupCalls === 2)
  const result = await pending
  assert.equal(result.code, 0)
  assert.match(String(result.stdout), /Recovered after second gap/)
  assert.equal(startupCalls, 2)
})

test('gatewayPayloadChatState normalizes Gateway terminal and delta states', () => {
  assert.equal(gatewayPayloadChatState({ state: 'chat.delta' }), 'delta')
  assert.equal(gatewayPayloadChatState({ status: 'completed' }), 'final')
  assert.equal(gatewayPayloadChatState({ phase: 'failed' }), 'error')
  assert.equal(gatewayPayloadChatState({ canceled: true }), 'aborted')
  assert.equal(gatewayPayloadChatState({ status: 'working' }), '')
})

test('a streamed reply survives an empty terminal event and unavailable history without an observer', async () => {
  const harness = createHarness({ history: { messages: [] }, messageGet: { message: {} } })
  const result = await harness.service.runTurn({
    agentId: 'agent-stream', message: 'hello', sessionId: 'stream-session', thinking: 'low', timeoutMs: 100, cwd: process.cwd(),
  })
  assert.equal(result.code, 0)
  assert.equal(JSON.parse(result.stdout).text, 'Live')
  assert.ok(harness.clientOptions?.caps.includes('exec-approvals'))
  assert.ok(harness.clientOptions?.scopes.includes('operator.approvals'))
})

test('Gateway failure placeholders are failures, not successful replies or stale previous answers', async () => {
  const placeholder = 'The agent run failed before producing a reply.'
  const harness = createHarness({ deltaText: '', history: { messages: [
    { role: 'assistant', text: 'Old response' }, { role: 'user', text: 'New task' }, { role: 'assistant', text: placeholder },
  ] }, messageGet: { message: { text: placeholder } }, finalPayload: (runId) => ({ runId, state: 'final', message: { text: placeholder } }) })
  const result = await harness.service.runTurn({ agentId: 'brandon', message: 'New task', sessionId: 'failed-session', thinking: 'low', timeoutMs: 100, cwd: process.cwd() })
  assert.equal(result.code, 1)
  assert.equal(JSON.parse(result.stdout).text, '')
  assert.match(result.stderr, /without a visible assistant transcript/)
})

test('forwards public preamble snapshots and does not expose other item streams', async () => {
  const harness = createHarness({ suppressFinal: true })
  const events: Array<{ event: string; data: Record<string, unknown> }> = []
  const stream = harness.service.registerStreamObserver((event, data) => events.push({ event, data }))
  const turn = harness.service.runTurn({
    agentId: 'agent-commentary', agentName: 'Agent', message: 'inspect', sessionId: 'commentary',
    timeoutMs: 1000, cwd: process.cwd(), streamObserverId: stream.observer.id,
  })
  await waitUntil(() => harness.requests.some((request) => request.method === 'chat.send'))
  const send = harness.requests.find((request) => request.method === 'chat.send')
  const runId = isRecord(send?.params) && typeof send.params.idempotencyKey === 'string' ? send.params.idempotencyKey : ''
  harness.clientOptions?.onEvent?.({ event: 'agent', payload: { runId, stream: 'item', data: {
    kind: 'preamble', itemId: 'item-1', phase: 'update', progressText: 'I will inspect it. [hidden]private[/hidden]',
  } } })
  harness.clientOptions?.onEvent?.({ event: 'agent', payload: { runId, stream: 'item', data: {
    kind: 'reasoning', itemId: 'item-2', progressText: 'private reasoning',
  } } })
  const commentary = events.filter((entry) => entry.event === 'commentary')
  assert.deepEqual(commentary.map((entry) => entry.data), [{ text: 'I will inspect it.', itemId: 'item-1', phase: 'update', sequence: 1, truncated: false, runId, agent: 'agent-commentary', sessionKey: isRecord(send?.params) ? send.params.sessionKey : '' }])
  assert.equal(harness.service.abortRun(runId, 'test complete'), true)
  await assert.rejects(turn, /stopped by operator/)
  stream.dispose()
  harness.service.stopClient('test complete')
})

test('provider summaries and commentary stay ordered, scoped to their run, and outside final answer tokens', async () => {
  const harness = createHarness({ suppressFinal: true })
  const events: Array<{ event: string; data: Record<string, unknown> }> = []
  const stream = harness.service.registerStreamObserver((event, data) => events.push({ event, data }))
  const turn = harness.service.runTurn({ agentId: 'narrator', message: 'inspect', sessionId: 'narrative', thinking: 'low', timeoutMs: 1000, cwd: process.cwd(), streamObserverId: stream.observer.id })
  await waitUntil(() => harness.requests.some(request => request.method === 'chat.send'))
  const send = harness.requests.find(request => request.method === 'chat.send')!
  assert.ok(isRecord(send.params))
  const runId = String(send.params.idempotencyKey)
  assert.deepEqual(harness.requests.find(request => request.method === 'sessions.patch')?.params, { key: send.params.sessionKey, agentId: 'narrator', reasoningLevel: 'on' })
  const emit = (stream: string, data: Record<string, unknown>, eventRunId = runId) => harness.clientOptions?.onEvent?.({ event: 'agent', payload: { runId: eventRunId, stream, data } })
  emit('thinking', { itemId: 'thought-1', text: 'Do not show another run.' }, 'unrelated-run')
  emit('item', { kind: 'preamble', itemId: 'intro', progressText: 'I will inspect the configuration.' })
  emit('thinking', { itemId: 'thought-1', text: 'Compare configuration and logs. secret-token' })
  emit('thinking', { itemId: 'thought-1', text: 'Compare configuration and logs. secret-token' })
  emit('tool', { phase: 'start', toolCallId: 'read-1', name: 'read' })
  emit('thinking', { itemId: 'thought-1', phase: 'persisted', messageId: 'saved-message' })
  emit('item', { kind: 'preamble', itemId: 'after', phase: 'end', progressText: 'The configuration is valid.' })
  harness.clientOptions?.onEvent?.({ event: 'chat', payload: { runId, state: 'final', message: { text: 'Final answer.' } } })
  const result = await turn
  assert.equal(JSON.parse(result.stdout).text, 'Final answer.')
  const narratives = events.filter(event => event.event === 'commentary' || event.event === 'reasoning_summary')
  assert.deepEqual(narratives.map(event => [event.event, event.data.itemId, event.data.phase]), [
    ['commentary', 'intro', 'update'], ['reasoning_summary', 'thought-1', 'update'], ['reasoning_summary', 'thought-1', 'complete'], ['commentary', 'after', 'complete'],
  ])
  assert.doesNotMatch(JSON.stringify(narratives), /secret-token|another run/)
  assert.ok(events.findIndex(event => event.event === 'commentary') < events.findIndex(event => event.event === 'progress' && event.data.toolName === 'read'))
  assert.doesNotMatch(JSON.stringify(events.filter(event => event.event === 'delta')), /configuration|Compare/)
  emit('thinking', { itemId: 'late', text: 'Late event after completion.' })
  assert.equal(events.filter(event => event.event === 'reasoning_summary').length, 2)
  stream.dispose()
  harness.service.stopClient('test complete')
})

test('only inline-capable console sessions skip the separate preference mutation', async () => {
  for (const [hasConsoleSummaries, route, patches] of [
    [true, 'console', 0], [true, 'console:thread:fresh:id', 0],
    [true, 'console-other', 1], [false, 'console:thread', 1],
  ] as const) {
    const harness = createHarness({ hasConsoleSummaries, hello: { features: { methods: ['chat.send', 'sessions.patch'] } } })
    const stream = harness.service.registerStreamObserver(() => {})
    try {
      const result = await harness.service.runTurn({
        agentId: 'narrator', message: 'hello', sessionId: 'new', timeoutMs: 2000, cwd: process.cwd(),
        requestedSessionKey: 'agent:narrator:control-center:' + route, streamObserverId: stream.observer.id,
      })
      assert.equal(result.code, 0)
      assert.equal(harness.requests.filter(request => request.method === 'sessions.patch').length, patches)
      assert.equal(harness.requests.filter(request => request.method === 'chat.send').length, 1)
    } finally {
      stream.dispose()
      harness.service.stopClient('test complete')
    }
  }
})

test('streamed chat skips absent optional methods and caps preference setup on supported gateways', async () => {
  for (const supported of [false, true]) {
    const methods = supported ? ['chat.send', 'sessions.patch'] : ['chat.send']
    const harness = createHarness({ hello: { features: { methods } }, requestTimeoutMs: 30_000 })
    const stream = harness.service.registerStreamObserver(() => {})
    try {
      const result = await harness.service.runTurn({
        agentId: 'narrator', message: 'hello', sessionId: 'fresh', thinking: 'low',
        timeoutMs: 1000, cwd: process.cwd(), streamObserverId: stream.observer.id,
      })
      assert.equal(result.code, 0)
      const patches = harness.requests.filter(request => request.method === 'sessions.patch')
      assert.equal(patches.length, supported ? 1 : 0)
      if (supported) assert.equal(patches[0].timeoutMs, 1500)
      assert.equal(harness.requests.filter(request => request.method === 'chat.send').length, 1)
    } finally {
      stream.dispose()
      harness.service.stopClient('test complete')
    }
  }
})

test('unsupported reasoning visibility does not prevent a streamed agent turn from completing', async () => {
  const harness = createHarness({ reasoningPreferenceError: new Error('unsupported preference') })
  const stream = harness.service.registerStreamObserver(() => {})
  const result = await harness.service.runTurn({ agentId: 'narrator', message: 'hello', sessionId: 'old-gateway', thinking: 'low', timeoutMs: 1000, cwd: process.cwd(), streamObserverId: stream.observer.id })
  assert.equal(result.code, 0)
  assert.equal(harness.requests.filter(request => request.method === 'chat.send').length, 1)
  assert.ok(harness.logs.some(log => /summaries are unavailable/.test(log.message)))
  stream.dispose()
  harness.service.stopClient('test complete')
})

test('hosted text and tool calls become chronological public progress without repeating parallel tools', async () => {
  const harness = createHarness({ suppressFinal: true })
  const events: Array<{ event: string; data: Record<string, unknown> }> = []
  const stream = harness.service.registerStreamObserver((event, data) => events.push({ event, data }))
  const turn = harness.service.runTurn({ agentId: 'swift', message: 'inspect', sessionId: 'public-tools', thinking: 'off', timeoutMs: 1000, cwd: process.cwd(), streamObserverId: stream.observer.id })
  await waitUntil(() => harness.requests.some(request => request.method === 'chat.send'))
  const send = harness.requests.find(request => request.method === 'chat.send')!
  assert.ok(isRecord(send.params))
  const runId = String(send.params.idempotencyKey)
  const emit = (stream: string, data: Record<string, unknown>) => harness.clientOptions?.onEvent?.({ event: 'agent', payload: { runId, stream, data } })
  emit('assistant', { itemId: 'a', text: 'I will inspect the files.' })
  harness.clientOptions?.onEvent?.({ event: 'chat', payload: { runId, state: 'delta', message: { text: 'I will inspect the files.' } } })
  emit('tool', { phase: 'start', toolCallId: 'ls', name: 'exec', args: { command: 'ls' } })
  emit('tool', { phase: 'start', toolCallId: 'read', name: 'read', args: { path: 'README.md' } })
  emit('assistant', { itemId: 'b', text: 'Now I will run the checks.' })
  emit('tool', { phase: 'start', toolCallId: 'test', name: 'exec', args: { command: 'npm test' } })
  emit('tool', { phase: 'result', toolCallId: 'test', name: 'exec', isError: true, result: { content: [{ type: 'text', text: 'Tests failed' }], isError: true } })
  harness.clientOptions?.onEvent?.({ event: 'chat', payload: { runId, state: 'final', message: { text: 'I will inspect the files.\nNow I will run the checks.\n\nOne check failed.' } } })
  const result = await turn
  assert.equal(result.code, 0)
  assert.equal(JSON.parse(result.stdout).text, 'One check failed.', 'The API final answer excludes public progress already emitted beside tools')
  const publicEvents = events.filter(event => event.event === 'commentary')
  assert.deepEqual(publicEvents.map(event => event.data.text), ['I will inspect the files.', 'Now I will run the checks.'])
  assert.ok(events.indexOf(publicEvents[0]) < events.findIndex(event => event.event === 'progress' && event.data.toolId === 'ls'))
  assert.ok(events.indexOf(publicEvents[1]) < events.findIndex(event => event.event === 'progress' && event.data.toolId === 'test'))
  assert.ok(events.some(event => event.event === 'progress' && event.data.toolId === 'test' && event.data.activityType === 'tool.error' && event.data.ok === false))
  stream.dispose()
  harness.service.stopClient('test complete')
})

test('explicit progress is recorded even without a live stream observer', async () => {
  const harness = createHarness({ suppressFinal: true })
  const turn = harness.service.runTurn({ agentId: 'narrator', message: 'inspect', sessionId: 'no-observer', timeoutMs: 1000, cwd: process.cwd() })
  await waitUntil(() => harness.requests.some(request => request.method === 'chat.send'))
  const send = harness.requests.find(request => request.method === 'chat.send')!
  assert.ok(isRecord(send.params))
  const runId = String(send.params.idempotencyKey)
  harness.clientOptions?.onEvent?.({ event: 'agent', payload: { runId, stream: 'item', data: { kind: 'preamble', itemId: 'one', progressText: 'I will inspect the files.' } } })
  harness.clientOptions?.onEvent?.({ event: 'chat', payload: { runId, state: 'final', message: { text: 'I will inspect the files.\n\nThe check passed.' } } })
  const result = await turn
  assert.equal(JSON.parse(result.stdout).text, 'The check passed.')
  harness.service.stopClient('test complete')
})

test('progress matches final transcript after the same redaction is applied', async () => {
  const harness = createHarness({ suppressFinal: true })
  const stream = harness.service.registerStreamObserver(() => {})
  const turn = harness.service.runTurn({ agentId: 'narrator', message: 'inspect', sessionId: 'redacted-progress', timeoutMs: 1000, cwd: process.cwd(), streamObserverId: stream.observer.id })
  await waitUntil(() => harness.requests.some(request => request.method === 'chat.send'))
  const send = harness.requests.find(request => request.method === 'chat.send')!
  assert.ok(isRecord(send.params))
  const runId = String(send.params.idempotencyKey)
  harness.clientOptions?.onEvent?.({ event: 'agent', payload: { runId, stream: 'assistant', data: { itemId: 'one', text: 'I will inspect secret-example.' } } })
  harness.clientOptions?.onEvent?.({ event: 'agent', payload: { runId, stream: 'tool', data: { phase: 'start', toolCallId: 'read', name: 'read' } } })
  harness.clientOptions?.onEvent?.({ event: 'chat', payload: { runId, state: 'final', message: { text: 'I will inspect secret-example.\n\nThe check passed.' } } })
  const result = await turn
  assert.equal(JSON.parse(result.stdout).text, 'The check passed.')
  stream.dispose()
  harness.service.stopClient('test complete')
})

test('a terminal transcript containing only tool progress is not reported as a final answer', async () => {
  const harness = createHarness({ suppressFinal: true })
  const stream = harness.service.registerStreamObserver(() => {})
  const turn = harness.service.runTurn({ agentId: 'narrator', message: 'inspect', sessionId: 'progress-only', timeoutMs: 1000, cwd: process.cwd(), streamObserverId: stream.observer.id })
  await waitUntil(() => harness.requests.some(request => request.method === 'chat.send'))
  const send = harness.requests.find(request => request.method === 'chat.send')!
  assert.ok(isRecord(send.params))
  const runId = String(send.params.idempotencyKey)
  harness.clientOptions?.onEvent?.({ event: 'agent', payload: { runId, stream: 'assistant', data: { itemId: 'one', text: 'I will inspect the files.' } } })
  harness.clientOptions?.onEvent?.({ event: 'agent', payload: { runId, stream: 'tool', data: { phase: 'start', toolCallId: 'read', name: 'read' } } })
  harness.clientOptions?.onEvent?.({ event: 'chat', payload: { runId, state: 'final', message: { text: 'I will inspect the files.' } } })
  const result = await turn
  assert.equal(result.code, 1)
  assert.equal(JSON.parse(result.stdout).text, '')
  assert.match(result.stderr, /without a visible assistant transcript/)
  stream.dispose()
  harness.service.stopClient('test complete')
})

test('typed thoughts and flattened reasoning cannot enter the streamed or stored final answer', async () => {
  const harness = createHarness({ finalPayload: runId => ({ runId, state: 'final', message: {
    role: 'assistant', text: 'PRIVATE_FLATTENED_TRACE The check passed.',
    content: [
      { type: 'thinking', text: 'PRIVATE_THINKING_TRACE' },
      { type: 'reasoning', text: 'PRIVATE_REASONING_TRACE' },
      { type: 'text', channel: 'analysis', text: 'PRIVATE_ANALYSIS_TRACE' },
      { type: 'text', thought: true, text: 'PRIVATE_THOUGHT_TRACE' },
      { type: 'text', display: false, text: 'PRIVATE_HIDDEN_TRACE' },
      { type: 'text', text: 'The check passed.' },
    ],
  } }) })
  const events: Array<{event: string; data: Record<string, unknown>}> = []
  const stream = harness.service.registerStreamObserver((event, data) => events.push({event, data}))
  const result = await harness.service.runTurn({agentId:'narrator',message:'check',sessionId:'typed-final',timeoutMs:1000,cwd:process.cwd(),streamObserverId:stream.observer.id})
  assert.equal(JSON.parse(result.stdout).text, 'The check passed.')
  assert.equal(harness.finishes.at(-1)?.output.stdout, 'The check passed.')
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE_/)
  stream.dispose(); harness.service.stopClient('test complete')
})

test('long tool runs publish the owned final message once without streaming their cumulative work transcript', async () => {
  let runId = ''
  const answer = 'The requested tests passed. The workspace is clean.'
  const harness = createHarness({suppressFinal:true,history:() => ({messages:[
    {role:'assistant',__openclaw:{runId:'previous-run'},text:'An unrelated previous answer.'},
    {role:'assistant',__openclaw:{runId},stopReason:'stop',content:[{type:'text',text:answer}]},
    {role:'assistant',__openclaw:{runId:'queued-other-run'},text:'An unrelated queued answer.'},
  ]})})
  const events: Array<{event:string;data:Record<string,unknown>}> = []
  const stream = harness.service.registerStreamObserver((event,data) => events.push({event,data}))
  const turn = harness.service.runTurn({agentId:'narrator',message:'test',sessionId:'long-final',timeoutMs:5000,cwd:process.cwd(),streamObserverId:stream.observer.id})
  await waitUntil(() => harness.requests.some(request=>request.method==='chat.send'))
  const send=harness.requests.find(request=>request.method==='chat.send')!
  assert.ok(isRecord(send.params)); runId=String(send.params.idempotencyKey)
  const emit=(event:string,payload:Record<string,unknown>)=>harness.clientOptions?.onEvent?.({event,payload:{runId,...payload}})
  const updates=Array.from({length:100},(_,index)=>['Searching the workspace','Polling the test process','Waiting for command output','Checking if the test exists'][index%4]+` (${index}).`)
  for(const [index,text] of updates.entries()) {
    emit('agent',{stream:'assistant',data:{itemId:'shared-native-id',occurrenceId:String(index),text}})
    emit('chat',{state:'delta',message:{text:updates.slice(0,index+1).join('\n')}})
    emit('agent',{stream:'tool',data:{phase:'start',toolCallId:`call-${index}`,name:'read'}})
    emit('agent',{stream:'tool',data:{phase:'result',toolCallId:`call-${index}`,name:'read',result:{content:[{type:'text',text:'Checked.'}]}}})
  }
  assert.equal(events.filter(event=>event.event==='delta').length,0,'Tool progress never enters the answer body while the run is active')
  assert.equal(events.filter(event=>event.event==='commentary').length,100)
  emit('chat',{state:'final',message:{text:`${updates.join('\n')}\nAn unrecorded provider planning fragment.\n${answer}`}})
  const result=await turn
  assert.equal(JSON.parse(result.stdout).text,answer)
  assert.equal(harness.finishes.at(-1)?.output.stdout,answer,'Restored console receipts contain only the final answer')
  assert.deepEqual(events.filter(event=>event.event==='delta').map(event=>[event.data.text,event.data.replace]),[[answer,true]])
  stream.dispose(); harness.service.stopClient('test complete')
})

test('canonical final lookup respects a current input marker and stops before a queued user turn', async () => {
  let runId=''
  const answer='Current turn complete.'
  const harness=createHarness({suppressFinal:true,history:()=>({messages:[
    {role:'user',idempotencyKey:runId,text:'Current input'},
    {role:'assistant',stopReason:'toolUse',text:'Working on the current input.'},
    {role:'assistant',stopReason:'stop',text:answer},
    {role:'user',idempotencyKey:'next-input',text:'Queued input'},
    {role:'assistant',text:'Queued answer must not replace the current one.'},
  ]})})
  const turn=harness.service.runTurn({agentId:'narrator',message:'test',sessionId:'scoped-final',timeoutMs:1000,cwd:process.cwd()})
  await waitUntil(()=>harness.requests.some(request=>request.method==='chat.send'))
  const send=harness.requests.find(request=>request.method==='chat.send')!
  assert.ok(isRecord(send.params));runId=String(send.params.idempotencyKey)
  harness.clientOptions?.onEvent?.({event:'agent',payload:{runId,stream:'item',data:{kind:'preamble',itemId:'intro',progressText:'Checking the current input.'}}})
  harness.clientOptions?.onEvent?.({event:'chat',payload:{runId,state:'final',message:{text:'Checking the current input.\nAn unrecorded progress fragment.\n'+answer}}})
  assert.equal(JSON.parse((await turn).stdout).text,answer)
  harness.service.stopClient('test complete')
})

test('tool activity verifies the owned final message even when all public progress events were lost', async () => {
  let runId=''
  const answer='The two checks passed.'
  const harness=createHarness({suppressFinal:true,history:()=>({messages:[{role:'assistant',__openclaw:{runId},stopReason:'stop',text:answer}]})})
  const events: Array<{event:string;data:Record<string,unknown>}> = []
  const stream=harness.service.registerStreamObserver((event,data)=>events.push({event,data}))
  const turn=harness.service.runTurn({agentId:'narrator',message:'check',sessionId:'lost-progress-final',timeoutMs:1000,cwd:process.cwd(),streamObserverId:stream.observer.id})
  await waitUntil(()=>harness.requests.some(request=>request.method==='chat.send'))
  const send=harness.requests.find(request=>request.method==='chat.send')!
  assert.ok(isRecord(send.params));runId=String(send.params.idempotencyKey)
  harness.clientOptions?.onEvent?.({event:'agent',payload:{runId,stream:'tool',data:{phase:'start',toolCallId:'check',name:'read'}}})
  harness.clientOptions?.onEvent?.({event:'chat',payload:{runId,state:'delta',message:{text:'Searching files.\nPolling a process.\nWaiting for output.'}}})
  assert.equal(events.filter(event=>event.event==='delta').length,0)
  harness.clientOptions?.onEvent?.({event:'chat',payload:{runId,state:'final',message:{text:'Searching files.\nPolling a process.\nWaiting for output.\n'+answer}}})
  const result=await turn
  assert.equal(JSON.parse(result.stdout).text,answer)
  assert.equal(harness.finishes.at(-1)?.output.stdout,answer)
  assert.deepEqual(events.filter(event=>event.event==='delta').map(event=>event.data.text),[answer])
  stream.dispose();harness.service.stopClient('test complete')
})

test('model fallback and restoration notices never replace the answer from the same run', async () => {
  for (const text of [
    'Model switched from openai/gpt-6-luna to automnia-cloud/gemini-3.8-flash (rate_limit).',
    'Selected model openai/gpt-6-luna restored (was automnia-cloud/gemini-3.8-flash).',
  ]) {
    let runId = ''
    const harness = createHarness({
      finalPayload: id => {
        runId = id
        return { runId, state: 'final', message: { text } }
      },
      history: () => ({ messages: [
        { role: 'assistant', text: 'Other run', __openclaw: { runId: 'other' } },
        { role: 'assistant', text: 'Hello!', __openclaw: { runId } },
        { role: 'assistant', model: 'delivery-mirror', text, openclawDeliveryMirror: { kind: 'model-fallback', runId }, __openclaw: { runId } },
        { role: 'assistant', text: 'Newer run', __openclaw: { runId: 'newer' } },
      ] }),
    })
    const result = await harness.service.runTurn({ agentId: 'demo', message: 'hello', sessionId: 'switch', timeoutMs: 1000, cwd: process.cwd() })
    assert.equal(JSON.parse(result.stdout).text, 'Hello!')
    harness.service.stopClient('test complete')
  }
})

test('a text-only final answer settles without an unnecessary history lookup', async () => {
  const harness=createHarness({suppressFinal:true})
  const turn=harness.service.runTurn({agentId:'narrator',message:'hello',sessionId:'simple-final',timeoutMs:1000,cwd:process.cwd()})
  await waitUntil(()=>harness.requests.some(request=>request.method==='chat.send'))
  const send=harness.requests.find(request=>request.method==='chat.send')!
  assert.ok(isRecord(send.params))
  harness.clientOptions?.onEvent?.({event:'chat',payload:{runId:String(send.params.idempotencyKey),state:'final',message:{text:'Hello.'}}})
  assert.equal(JSON.parse((await turn).stdout).text,'Hello.')
  assert.equal(harness.requests.some(request=>request.method==='chat.history'),false)
  harness.service.stopClient('test complete')
})

test('external tool events are scoped to their channel and cleared on reconnect', async () => {
  let now = 1000
  const work = createChannelWork(() => now)
  const harness = createHarness({ channelWork: work })
  await harness.service.ensureClient()
  const client = harness.clientOptions!
  const payload = { sessionKey: 'agent:ava:discord:channel:private', runId: 'sensitive-run', stream: 'tool', data: { phase: 'start', name: 'browser', args: { token: 'secret' } } }
  client.onEvent?.({ event: 'session.tool', payload })
  assert.deepEqual(work.list('discord')[0].tools, ['Using browser'])
  assert.equal(work.list('slack').length, 0)
  assert.doesNotMatch(JSON.stringify(work.list()), /secret|private|sensitive/)
  client.onEvent?.({ event: 'agent', payload: { ...payload, stream: 'lifecycle', data: { phase: 'end' } } })
  assert.equal(work.list().length, 0)
  client.onEvent?.({ event: 'session.tool', payload: { ...payload, sessionKey: 'agent:ava:control-center:abcd' } })
  assert.equal(work.list().length, 0)
  client.onEvent?.({ event: 'session.tool', payload })
  client.onClose?.(1006, 'disconnect')
  assert.equal(work.list().length, 0)
  client.onHelloOk?.({})
  assert.equal(harness.requests.filter(r => r.method === 'sessions.subscribe').length, 2)
  for (let i = 0; i < 2000; i++) client.onEvent?.({ event: 'session.tool', payload: { ...payload, runId: String(i) } })
  assert.equal(work.list().length, 12)
  now += 301000
  assert.equal(work.list().length, 0)
  harness.service.stopClient('done')
})

test('steering binds to a live request and preserves its fresh session generation', async t => {
  const harness = createHarness({ suppressFinal: true })
  const controller = new AbortController()
  t.after(() => harness.service.stopClient('test complete'))
  const turn = harness.service.runTurn({
    agentId: 'mira', message: 'start', sessionId: 'one', freshSession: true,
    requestedSessionKey: 'agent:mira:control-center:console:first',
    timeoutMs: 1000, cwd: process.cwd(), signal: controller.signal,
  })
  await waitUntil(() => harness.requests.some(req => req.method === 'chat.send'))
  await assert.rejects(harness.service.steerTurn(new AbortController().signal, 'other', 'wrong'))
  await harness.service.steerTurn(controller.signal, 'Use the other file', 'steer-id')
  const sends = harness.requests.filter(req => req.method === 'chat.send').map(req => req.params as Record<string, unknown>)
  assert.equal(sends.length, 2)
  assert.equal(sends[1].sessionKey, sends[0].sessionKey)
  assert.equal(sends[1].queueMode, 'steer')
  assert.equal(sends[1].message, 'Use the other file')
  assert.equal(sends[1].idempotencyKey, 'steer-id')
  harness.clientOptions?.onEvent?.({ event: 'chat', payload: { runId: sends[0].idempotencyKey, state: 'final', message: { text: 'Done' } } })
  await turn
  await assert.rejects(harness.service.steerTurn(controller.signal, 'late', 'late'))
  assert.equal(harness.requests.filter(req => req.method === 'chat.send').length, 2)
})

test('command bar only answers ordinary questions from the admitted run and session', async t => {
  const pendingQuestions: unknown[] = []
  const harness = createHarness({ suppressFinal: true, pendingQuestions })
  const controller = new AbortController()
  t.after(() => harness.service.stopClient('test complete'))
  const turn = harness.service.runTurn({
    agentId: 'mira', message: 'start', sessionId: 'one', freshSession: true,
    requestedSessionKey: 'agent:mira:control-center:console:first',
    timeoutMs: 5000, cwd: process.cwd(), signal: controller.signal,
  })
  await waitUntil(() => harness.requests.some(req => req.method === 'chat.send'))
  const send = harness.requests.find(req => req.method === 'chat.send')!.params as Record<string, unknown>
  const item = { questionId: 'month', question: 'Which month?', options: [] }
  const q = { id: 'ask_1', questions: [item], sessionKey: send.sessionKey, runId: send.idempotencyKey,
    agentId: 'mira', status: 'pending', expiresAtMs: Date.now() + 60000 }
  pendingQuestions.push({ ...q, runId: 'other' }, { ...q, agentId: 'other' }, { ...q, sessionKey: 'other' },
    { ...q, questions: [{ ...item, isSecret: true }] }, { ...q, expiresAtMs: 1 })
  const read = () => harness.service.commandQuestion(controller.signal)
  assert.equal(await read(), null)
  pendingQuestions.push(q)
  assert.equal((await read())?.items[0].text, 'Which month?')
  await assert.rejects(harness.service.commandQuestion(controller.signal, { id: 'wrong', values: [['May']] }))
  await harness.service.commandQuestion(controller.signal, { id: 'ask_1', values: [['May']] })
  assert.deepEqual(harness.requests.filter(req => req.method === 'question.resolve').map(req => req.params),
    [{ id: 'ask_1', answers: { answers: { month: ['May'] } } }])
  harness.clientOptions?.onEvent?.({ event: 'chat', payload: { runId: send.idempotencyKey, state: 'final', message: { text: 'Done' } } })
  await turn
  await assert.rejects(read())
})

test('a card-only final preserves ClawHub metadata without borrowing other turns', async () => {
  const card = { type: 'clawhub', kind: 'plugin', id: 'ch_demo', name: 'YouTube API', pluginId: 'agntdata-youtube', official: false, installed: false }
  const harness = createHarness({
    finalPayload: runId => ({ runId, state: 'final', message: { role: 'assistant', displayContent: [card] } }),
    history: { messages: [{ role: 'assistant', runId: 'other', displayContent: [{ ...card, id: 'ch_old' }] }] },
  })
  try {
    const result = await harness.service.runTurn({
      agentId: 'worker', message: 'Show the plugin', sessionId: 'plugin', timeoutMs: 3000, cwd: process.cwd(),
    })
    assert.equal(result.code, 0)
    assert.deepEqual(result.pluginOffers, [{ id: 'ch_demo', pluginId: 'agntdata-youtube', name: 'YouTube API', official: false }])
  } finally {
    harness.service.stopClient('test complete')
  }
})
