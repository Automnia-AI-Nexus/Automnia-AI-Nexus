import assert from 'node:assert/strict'
import test from 'node:test'

type FetchResult = Response | Error | ((input: RequestInfo | URL, init?: RequestInit) => Promise<Response>)

const responseBody = JSON.stringify({
  ok: false,
  error: {
    code: 'oauth_operation_failed',
    message: 'No active Automnia license is linked to this Google account email.',
    status: 400,
  },
  requestId: 'request-id-for-diagnostics-only',
})

const queuedFetchResults: FetchResult[] = []
const fetchCalls: Array<{ input: RequestInfo | URL; init?: RequestInit }> = []

function queueFetchResult(...results: FetchResult[]): void {
  queuedFetchResults.push(...results)
}

async function mockFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  fetchCalls.push({ input, init })
  const result = queuedFetchResults.shift()
  if (!result) throw new Error('The API client test fetch queue is empty.')
  if (result instanceof Error) throw result
  if (typeof result === 'function') return result(input, init)
  return result
}

Object.defineProperty(globalThis, 'window', {
  configurable: true,
  value: {
    clearTimeout,
    fetch: mockFetch,
    location: new URL('http://127.0.0.1:4050/'),
    setTimeout,
  },
})

const { apiErrorMessage, apiRequest } = await import('../src/api/client')
const { patchTelegramSettings, savePluginSetup, setupClawTalkPlugin } = await import('../src/api/plugins')
const agentTurnApi = await import('../src/api/agentTurns')
const partyApi = await import('../src/api/party')

test('invalid successful responses become a safe contract failure without automatic retries', async () => {
  queueFetchResult(new Response(JSON.stringify({ ok: true, data: { private: 'never display this' } }), { status: 200 }))
  const before = fetchCalls.length
  const result = await apiRequest('/api/shifts/start', { method: 'POST', validate: (value) => Boolean(value && typeof value === 'object' && 'shift' in value) })
  assert.equal(result.ok, false)
  if (result.ok) return
  assert.equal(result.error.code, 'invalid_response')
  assert.equal(result.error.status, 200)
  assert.equal(result.error.detail, undefined)
  assert.doesNotMatch(result.error.message, /private|never display/)
  assert.equal(fetchCalls.length, before + 1)
})

test('structured API failures keep login errors human-readable', async () => {
  queueFetchResult(new Response(responseBody, {
    status: 400,
    headers: { 'Content-Type': 'application/json', 'x-request-id': 'server-request-id' },
  }))
  const result = await apiRequest('/api/auth/account/google/session/test', { authToken: '' })

  assert.equal(result.ok, false)
  if (result.ok) return
  assert.equal(result.error.detail, undefined)
  assert.equal(result.requestId, 'server-request-id')
  assert.equal(apiErrorMessage(result.error), 'No active Automnia license is linked to this Google account email.')
})

test('legacy provider and model failures never display raw Node loader details', () => {
  for (const code of ['oauth_operation_failed', 'auth_provider_failed', 'model_catalog_failed', 'model_operation_failed']) {
    const message = apiErrorMessage({
      code, message: 'Failed to start sign-in', status: 500, url: '/api/auth/providers/openai/oauth/start', requestId: 'test',
      detail: JSON.stringify({ provider: 'openai', detail: "Error [ERR_MODULE_NOT_FOUND]: Cannot find module '%USERPROFILE%/private/vendor/openclaw/dist/missing.js'" }),
    })
    assert.match(message, /Restart Automnia/)
    assert.doesNotMatch(message, /private|MODULE_NOT_FOUND|USERPROFILE|missing\.js|[{}]/)
  }
})

test('legacy raw API envelopes are also hidden from user-facing messages', () => {
  assert.equal(apiErrorMessage({
    code: 'oauth_operation_failed',
    message: 'No active Automnia license is linked to this Google account email.',
    detail: responseBody,
    status: 400,
    requestId: 'request-id',
    url: '/api/auth/account/google/session/test',
  }), 'No active Automnia license is linked to this Google account email.')
})

test('successful API envelopes unwrap data and serialize JSON request bodies', async () => {
  queueFetchResult(new Response(JSON.stringify({ ok: true, data: { saved: true } }), {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'x-request-id': 'server-success-id' },
  }))

  const result = await apiRequest<{ saved: boolean }>('/api/settings', {
    method: 'POST',
    body: { enabled: true },
    authToken: 'test-token',
    requestId: 'client-request-id',
  })

  assert.equal(result.ok, true)
  if (!result.ok) return
  assert.deepEqual(result.data, { saved: true })
  assert.equal(result.requestId, 'server-success-id')
  const request = fetchCalls.at(-1)
  assert.equal(request?.init?.body, JSON.stringify({ enabled: true }))
  assert.equal(new Headers(request?.init?.headers).get('Content-Type'), 'application/json')
  assert.equal(new Headers(request?.init?.headers).get('Authorization'), 'Bearer test-token')
  assert.equal(new Headers(request?.init?.headers).get('X-Request-Id'), 'client-request-id')
})

test('successful API responses preserve raw payloads and empty bodies', async () => {
  queueFetchResult(
    new Response('plain response', { status: 200 }),
    new Response(null, { status: 204 }),
  )

  const raw = await apiRequest<string>('/api/raw', { body: null })
  const empty = await apiRequest('/api/empty')

  assert.equal(raw.ok, true)
  if (raw.ok) assert.equal(raw.data, 'plain response')
  assert.equal(empty.ok, true)
  if (empty.ok) assert.equal(empty.data, undefined)
  assert.equal(fetchCalls.at(-2)?.init?.body, null)
})

test('API failures use nested and plain-text error details without exposing envelopes', async () => {
  queueFetchResult(
    new Response(JSON.stringify({
      ok: false,
      error: { detail: { reason: 'invalid setting' } },
      message: 'Settings request failed',
      code: 'settings_failed',
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    new Response('upstream unavailable', { status: 502, statusText: 'Bad Gateway' }),
  )

  const explicitFailure = await apiRequest('/api/settings')
  const plainFailure = await apiRequest('/api/upstream', {
    body: new URLSearchParams({ source: 'gateway' }),
  })

  assert.equal(explicitFailure.ok, false)
  if (!explicitFailure.ok) {
    assert.equal(explicitFailure.error.code, 'settings_failed')
    assert.equal(explicitFailure.error.message, 'Settings request failed')
    assert.equal(explicitFailure.error.detail, '{"reason":"invalid setting"}')
  }
  assert.equal(plainFailure.ok, false)
  if (!plainFailure.ok) {
    assert.equal(plainFailure.error.code, 'http_error')
    assert.equal(plainFailure.error.message, 'Bad Gateway')
    assert.equal(plainFailure.error.detail, 'upstream unavailable')
  }
})

test('API client preserves supported body types and caller content types', async () => {
  const bodies: BodyInit[] = [
    'raw text',
    new Blob(['blob body'], { type: 'text/plain' }),
    new FormData(),
    new URLSearchParams({ q: 'test' }),
    new TextEncoder().encode('binary body').buffer,
  ]
  queueFetchResult(...bodies.map(() => new Response('{}', { status: 200 })))

  for (const body of bodies) {
    const result = await apiRequest('/api/body', { body })
    assert.equal(result.ok, true)
  }

  queueFetchResult(new Response('{}', { status: 200 }))
  await apiRequest('/api/body', {
    body: { already: 'typed' },
    headers: { 'Content-Type': 'application/custom+json' },
  })
  assert.equal(new Headers(fetchCalls.at(-1)?.init?.headers).get('Content-Type'), 'application/custom+json')
})

test('API client reports network, cancellation, and timeout failures distinctly', async () => {
  queueFetchResult(new Error('gateway connection refused'))
  const networkFailure = await apiRequest('/api/network')
  assert.equal(networkFailure.ok, false)
  if (!networkFailure.ok) {
    assert.equal(networkFailure.error.code, 'network_error')
    assert.equal(networkFailure.error.message, 'gateway connection refused')
  }

  const pendingFetch: FetchResult = async (_input, init) => new Promise<Response>((_resolve, reject) => {
    const rejectAborted = () => reject(init?.signal?.reason || new DOMException('The request was aborted.', 'AbortError'))
    if (init?.signal?.aborted) rejectAborted()
    else init?.signal?.addEventListener('abort', rejectAborted, { once: true })
  })
  const callsBeforeAbort = fetchCalls.length
  const controller = new AbortController()
  controller.abort()
  const aborted = await apiRequest('/api/aborted', { signal: controller.signal })
  assert.equal(aborted.ok, false)
  if (!aborted.ok) assert.equal(aborted.error.code, 'aborted')
  assert.equal(fetchCalls.length, callsBeforeAbort)

  queueFetchResult(pendingFetch)
  const inFlight = new AbortController()
  const pending = apiRequest('/api/in-flight', { signal: inFlight.signal })
  inFlight.abort()
  const cancelled = await pending
  assert.equal(cancelled.ok, false)
  if (!cancelled.ok) assert.equal(cancelled.error.code, 'aborted')

  queueFetchResult(pendingFetch)
  const timedOut = await apiRequest('/api/timeout', { timeoutMs: 1 })
  assert.equal(timedOut.ok, false)
  if (!timedOut.ok) assert.equal(timedOut.error.code, 'timeout')
})

test('apiErrorMessage handles auth recovery, useful detail, and envelope-shaped detail', () => {
  const base = {
    code: 'request_failed',
    message: 'Request failed',
    status: 500,
    requestId: 'request-id',
    url: '/api/test',
  }

  assert.match(apiErrorMessage({ ...base, code: 'auth_required' }), /local runtime session needs to reconnect/)
  assert.equal(apiErrorMessage({ ...base, detail: '' }), 'Request failed')
  assert.equal(apiErrorMessage({ ...base, detail: 'Request failed' }), 'Request failed')
  assert.equal(apiErrorMessage({ ...base, detail: 'try again later' }), 'Request failed: try again later')
  assert.equal(apiErrorMessage({ ...base, detail: '{not valid json' }), 'Request failed: {not valid json')
  assert.equal(apiErrorMessage({ ...base, detail: '{"ok":false}' }), 'Request failed')
  assert.equal(apiErrorMessage({ ...base, detail: '{"ok":true}' }), 'Request failed')
  assert.equal(apiErrorMessage({ ...base, detail: '{"requestId":"server-id"}' }), 'Request failed')
  assert.equal(apiErrorMessage({ ...base, detail: '{"error":{"code":"bad_request"}}' }), 'Request failed')
  assert.equal(apiErrorMessage({ ...base, detail: '["not an envelope"]' }), 'Request failed: ["not an envelope"]')
})

test('apiErrorMessage turns browser transport failures into an actionable local-runtime message', () => {
  const base = {
    message: 'TypeError: Failed to fetch',
    status: 0,
    requestId: 'request-id',
    url: 'http://127.0.0.1:4050/api/auth/account/google/start',
  }

  assert.match(apiErrorMessage({ ...base, code: 'network_error' }), /could not reach the local Control Center/)
  assert.match(apiErrorMessage({ ...base, code: 'timeout' }), /took too long to respond/)
})

test('body-stream AbortError retains the timeout that actually caused it', async () => {
  queueFetchResult(async (_input, init) => new Response(new ReadableStream({
    start(controller) {
      init?.signal?.addEventListener('abort', () => {
        controller.error(new DOMException('Body aborted', 'AbortError'))
      }, { once: true })
    },
  })))
  const result = await apiRequest('/api/slow-body', { timeoutMs: 5 })
  assert.equal(result.ok, false)
  if (!result.ok) assert.equal(result.error.code, 'timeout')
})

test('Telegram settings apply timeout covers the bounded config revision retry', async () => {
  const observedTimeouts: number[] = []
  const originalSetTimeout = window.setTimeout
  window.setTimeout = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
    if (typeof timeout === 'number') observedTimeouts.push(timeout)
    return originalSetTimeout(handler, timeout, ...args)
  }) as typeof window.setTimeout
  queueFetchResult(new Response(JSON.stringify({ ok: true, data: { saved: true } }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  }))
  try {
    await patchTelegramSettings({ streamingMode: 'partial' }, ['streamingMode'])
  } finally {
    window.setTimeout = originalSetTimeout
  }
  assert.ok(observedTimeouts.includes(620_000))
})

test('plugin setup requests do not ask for a Gateway restart', async () => {
  const before = fetchCalls.length
  queueFetchResult(
    new Response(JSON.stringify({ ok: true, data: { saved: true } }), { status: 200 }),
    new Response(JSON.stringify({ ok: true, data: { configured: true } }), { status: 200 }),
  )

  await savePluginSetup('demo plugin', { enabled: true }, { provider: 'test' })
  await setupClawTalkPlugin('clawtalk-test-key')

  const [configRequest, clawTalkRequest] = fetchCalls.slice(before)
  assert.equal(String(configRequest?.input), '/api/plugins/demo%20plugin/config')
  assert.deepEqual(JSON.parse(String(configRequest?.init?.body)), {
    values: { enabled: true },
    providerAuth: { provider: 'test' },
  })
  assert.equal(String(clawTalkRequest?.input), '/api/plugins/clawtalk/setup')
  assert.deepEqual(JSON.parse(String(clawTalkRequest?.init?.body)), {
    apiKey: 'clawtalk-test-key',
    install: true,
  })
})

test('agent-turn API wrappers preserve preflight, send, clear, and cancellation routes', async () => {
  const before = fetchCalls.length
  queueFetchResult(...Array.from({ length: 5 }, () => new Response(JSON.stringify({ ok: true, data: { ready: true } }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })))
  const body = {
    agent: 'agent-1',
    message: 'keep working',
    thinking: 'off',
    fastMode: 'auto',
    timeoutSeconds: 30,
    promptProfile: 'fast',
  } as const
  const signal = new AbortController().signal

  await agentTurnApi.preflightAgentRuntime('agent-1')
  await agentTurnApi.prewarmAgentTurn('agent-2')
  await agentTurnApi.sendBufferedAgentTurn(body, { signal, timeoutMs: 45_000 })
  await agentTurnApi.clearAgentTurnSessions()
  await agentTurnApi.cancelRecoverableAgentTurn('turn/one')

  const calls = fetchCalls.slice(before)
  assert.deepEqual(calls.map((call) => String(call.input)), [
    '/api/openclaw/agent-preflight',
    '/api/openclaw/agent-preflight',
    '/api/openclaw/agent-turn',
    '/api/openclaw/agent-turn/sessions/clear',
    '/api/openclaw/agent-turn/turn%2Fone',
  ])
  assert.equal(JSON.parse(String(calls[0]?.init?.body)).agent, 'agent-1')
  assert.equal(JSON.parse(String(calls[1]?.init?.body)).agent, 'agent-2')
  assert.deepEqual(JSON.parse(String(calls[2]?.init?.body)), body)
  assert.equal(calls[2]?.init?.signal instanceof AbortSignal, true)
  assert.deepEqual(JSON.parse(String(calls[3]?.init?.body)), {})
  assert.equal(calls[4]?.init?.method, 'DELETE')
})

test('agent-turn streaming falls back to response payload or safe text when SSE is unavailable', async () => {
  const before = fetchCalls.length
  queueFetchResult(
    new Response(JSON.stringify({ ok: true, reply: 'buffered reply' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
    new Response('upstream response unavailable', {
      status: 503,
      headers: { 'Content-Type': 'text/plain' },
    }),
    new Response(null, { status: 204 }),
  )
  const body = {
    agent: 'agent-1', message: 'hello', thinking: 'off', fastMode: 'auto', timeoutSeconds: 30, promptProfile: 'fast',
  } as const
  const options = {
    signal: new AbortController().signal,
    onFrame: () => assert.fail('non-SSE responses must not emit frames'),
    onStreamComplete: () => assert.fail('non-SSE responses must use the fallback payload'),
    fallbackPayload: (_response: Response, text: string) => ({ ok: false, stderr: text }),
  }

  const buffered = await agentTurnApi.sendStreamingAgentTurn(body, options)
  const textFallback = await agentTurnApi.sendStreamingAgentTurn(body, options)
  const emptyFallback = await agentTurnApi.sendStreamingAgentTurn(body, options)

  assert.deepEqual(buffered, { payload: { ok: true, reply: 'buffered reply' }, responseOk: true, streamed: false })
  assert.deepEqual(textFallback, {
    payload: { ok: false, stderr: 'upstream response unavailable' }, responseOk: false, streamed: false,
  })
  assert.deepEqual(emptyFallback, { payload: { ok: false, stderr: '' }, responseOk: true, streamed: false })
  assert.equal(fetchCalls.length, before + 3)
})

test('party agent API helpers encode path segments and preserve request deadlines', async () => {
  const before = fetchCalls.length
  queueFetchResult(...Array.from({ length: 9 }, () => new Response(JSON.stringify({ ok: true, data: { saved: true } }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })))
  const recruitBody = { agentId: 'agent-1', name: 'Agent One' } as never

  assert.equal(partyApi.partyAvatarUrl('agent one', 'rev/2'), '/api/party/avatar/agent%20one?v=rev%2F2')
  await partyApi.fetchPartyOverview()
  await partyApi.fetchRecruitAgentTemplates()
  await partyApi.fetchRecruitAgentTemplates(true)
  await partyApi.fetchRecruitAgentTemplate('template/one')
  await partyApi.saveAgentConfig('agent/one', { enabled: true })
  await partyApi.saveAgentConfig('agent-two', { enabled: false }, { timeoutMs: 31_000 })
  await partyApi.recruitPartyAgent(recruitBody)
  await partyApi.saveAgentResource('agent/one', 'notes/IDENTITY.md', 'agent identity')
  await partyApi.retirePartyAgent('agent/one', 12_000)

  const calls = fetchCalls.slice(before)
  assert.deepEqual(calls.map((call) => String(call.input)), [
    '/api/party/overview',
    '/api/party/recruit/templates',
    '/api/party/recruit/templates?refresh=1',
    '/api/party/recruit/templates/template%2Fone',
    '/api/party/agent/agent%2Fone/config',
    '/api/party/agent/agent-two/config',
    '/api/party/recruit',
    '/api/party/resources/agent%2Fone/notes%2FIDENTITY.md',
    '/api/party/agent/agent%2Fone',
  ])
  assert.equal(calls[4]?.init?.timeoutMs, 18_000)
  assert.equal(calls[5]?.init?.timeoutMs, 31_000)
  assert.equal(calls[6]?.init?.timeoutMs, 120_000)
  assert.equal(calls[7]?.init?.method, 'PUT')
  assert.equal(calls[8]?.init?.method, 'DELETE')
})

test('unserializable request bodies return a failure without leaking a deadline timer', async () => {
  const body: Record<string, unknown> = {}
  body.self = body
  const before = fetchCalls.length
  const result = await apiRequest('/api/body', { method: 'POST', body })
  assert.equal(result.ok, false)
  assert.equal(fetchCalls.length, before)
})
