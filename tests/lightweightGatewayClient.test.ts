import assert from 'node:assert/strict'
import test from 'node:test'
import { LightweightGatewayClient, type LightweightGatewayClientOptions } from '../server/services/gateway/gatewayChatService'

class Socket {
  static instances: Socket[] = []
  readyState = 0
  sent: Array<{ id: string; method: string }> = []
  listeners = new Map<string, Array<(event: Record<string, unknown>) => void>>()
  closed = false
  constructor(readonly url: string) { Socket.instances.push(this) }
  addEventListener(name: string, listener: (event: Record<string, unknown>) => void) {
    const listeners = this.listeners.get(name) || []
    listeners.push(listener)
    this.listeners.set(name, listeners)
  }
  emit(name: string, event: Record<string, unknown> = {}) {
    for (const listener of this.listeners.get(name) || []) listener(event)
  }
  open() { this.readyState = 1; this.emit('open') }
  send(data: string) { this.sent.push(JSON.parse(data)) }
  close() { this.closed = true; this.readyState = 3 }
  response(method: string, payload: unknown = {}, error?: unknown) {
    const request = this.sent.findLast((entry) => entry.method === method)
    assert.ok(request, `missing request: ${method}`)
    this.emit('message', { data: JSON.stringify({ type: 'res', id: request.id, ok: !error, payload, error }) })
  }
  event(seq: number, event = 'tick') {
    this.emit('message', { data: JSON.stringify({ type: 'event', seq, event, payload: {} }) })
  }
}

function fixture(context: test.TestContext, overrides: Partial<LightweightGatewayClientOptions> = {}) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'WebSocket')
  Socket.instances = []
  Object.defineProperty(globalThis, 'WebSocket', { configurable: true, value: Socket })
  const errors: Error[] = []
  const closes: string[] = []
  const hellos: unknown[] = []
  const gaps: unknown[] = []
  const client = new LightweightGatewayClient({
    url: 'ws://127.0.0.1:18789', clientName: 'gateway-client', clientDisplayName: 'Automnia',
    clientVersion: 'test', platform: 'win32', mode: 'backend', role: 'operator',
    scopes: ['operator.admin'], caps: [], instanceId: 'test', minProtocol: 4, maxProtocol: 4,
    requestTimeoutMs: 5000, preauthHandshakeTimeoutMs: 1000,
    onHelloOk: (hello) => hellos.push(hello), onConnectError: (error) => errors.push(error),
    onClose: (_code, reason) => closes.push(reason), onGap: (gap) => gaps.push(gap), ...overrides,
  })
  context.after(() => {
    client.stop()
    if (original) Object.defineProperty(globalThis, 'WebSocket', original)
    else Reflect.deleteProperty(globalThis, 'WebSocket')
  })
  client.start()
  return { client, errors, closes, hellos, gaps, socket: Socket.instances[0] }
}

const flush = async () => { await Promise.resolve(); await Promise.resolve() }

test('standby stays connected for two simulated weeks while server ticks arrive; the next request uses the same socket', async (context) => {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] })
  const { client, socket, hellos, closes } = fixture(context)
  socket.open()
  socket.response('connect', { policy: { tickIntervalMs: 30_000 } })
  for (let tick = 1; tick <= 14 * 24 * 120; tick += 1) {
    context.mock.timers.tick(30_000)
    socket.event(tick)
  }
  const pending = client.request('chat.startup', {})
  socket.response('chat.startup', { messages: [] })
  assert.deepEqual(await pending, { messages: [] })
  assert.equal(Socket.instances.length, 1)
  assert.equal(hellos.length, 1)
  assert.equal(closes.length, 0)
  assert.equal(socket.closed, false)
})

test('a silent established socket reconnects without restarting the Gateway and ignores retired socket events', async (context) => {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] })
  const { client, socket, closes, hellos, gaps } = fixture(context)
  socket.open()
  socket.response('connect', { policy: { tickIntervalMs: 30_000 } })
  socket.event(100)
  const pending = client.request('chat.startup', {}, { timeoutMs: 300_000 })
  context.mock.timers.tick(150_000)
  await assert.rejects(pending, /transport recovery/)
  assert.equal(socket.closed, true)
  context.mock.timers.tick(500)
  const next = Socket.instances[1]
  assert.ok(next)
  next.open()
  next.response('connect', { policy: { tickIntervalMs: 30_000 } })
  next.event(1)
  socket.emit('close', { code: 1006 })
  socket.emit('error')
  assert.equal(hellos.length, 2)
  assert.equal(closes.length, 1)
  assert.deepEqual(gaps, [])
})

test('an explicit request wakes the client from reconnect backoff without creating a duplicate socket', async (context) => {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] })
  const { client, socket, hellos } = fixture(context)
  socket.open()
  socket.response('connect', { policy: { tickIntervalMs: 30_000 } })
  socket.emit('close', { code: 1006, reason: 'Gateway restarted' })

  client.reconnectImmediately()
  client.reconnectImmediately()
  const reconnected = Socket.instances[1]
  assert.ok(reconnected, 'an active request should wake the scheduled exponential backoff')
  reconnected.open()
  reconnected.response('connect', { policy: { tickIntervalMs: 30_000 } })
  context.mock.timers.tick(500)

  assert.equal(Socket.instances.length, 2, 'the cancelled backoff timer must not open a duplicate socket')
  assert.equal(hellos.length, 2)
})

test('no advertised tick policy leaves an idle socket open and request cancellation remains visible', async (context) => {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] })
  const { client, socket } = fixture(context)
  socket.open()
  socket.response('connect', {})
  context.mock.timers.tick(7 * 24 * 60 * 60_000)
  assert.equal(socket.closed, false)
  const controller = new AbortController()
  const pending = client.request('chat.startup', {}, { signal: controller.signal })
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  await assert.rejects(client.request('chat.startup', {}, { signal: controller.signal }), { name: 'AbortError' })
})

test('opening and handshake failures retry without leaving a permanently stuck client', async (context) => {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] })
  const { socket, errors, closes } = fixture(context)
  context.mock.timers.tick(1000)
  assert.equal(socket.closed, true)
  assert.match(errors[0].message, /handshake timed out/)
  assert.equal(closes.length, 1)
  context.mock.timers.tick(500)
  const next = Socket.instances[1]
  next.open()
  next.response('connect', {}, { code: 'AUTH', message: 'temporary authentication failure' })
  await flush()
  assert.equal(next.closed, true)
  context.mock.timers.tick(1000)
  assert.equal(Socket.instances.length, 3)
})

test('startup-sidecar refusal extends readiness and carries its retry delay to the replacement socket', async (context) => {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] })
  const { client, socket, hellos, closes, errors } = fixture(context)
  socket.open()
  socket.response('connect', {}, {
    code: 'UNAVAILABLE', message: 'retry shortly', retryable: true, retryAfterMs: 5000,
    details: { reason: 'startup-sidecars' },
  })
  await flush()
  assert.equal(errors.length, 1, 'the readiness owner must learn that startup admission is temporarily blocked')
  assert.equal((errors[0] as Error & { details?: { reason?: string } }).details?.reason, 'startup-sidecars')

  socket.emit('close', { code: 1006, reason: 'gateway restarted' })
  context.mock.timers.tick(4_999)
  assert.equal(Socket.instances.length, 1, 'the client should honor the Gateway retry hint after the socket closes')
  context.mock.timers.tick(1)

  const reconnected = Socket.instances[1]
  assert.ok(reconnected, 'a fresh WebSocket should open after the old socket closes')
  reconnected.open()
  reconnected.response('connect', { policy: { tickIntervalMs: 30_000 } })
  const request = client.request('chat.startup')
  reconnected.response('chat.startup', { ready: true })

  assert.equal(hellos.length, 1)
  assert.deepEqual(await request, { ready: true })
  assert.deepEqual(closes, ['gateway restarted'])
  context.mock.timers.tick(10_000)
  assert.equal(Socket.instances.length, 2, 'the retired retry timer must not create another socket')
  assert.equal(reconnected.closed, false)
})

test('an active WebSocket error retires the failed transport and reconnects promptly', async (context) => {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] })
  const { client, socket, errors, closes } = fixture(context)
  socket.open()
  socket.response('connect', { policy: { tickIntervalMs: 30_000 } })
  const pending = client.request('chat.startup', {}, { timeoutMs: 300_000 })

  socket.emit('error', { message: 'connection reset' })
  await assert.rejects(pending, /transport recovery/)
  assert.match(errors[0]?.message || '', /connection reset/)
  assert.equal(socket.closed, true, 'an errored WebSocket should be retired immediately')
  assert.deepEqual(closes, ['transport recovery'])

  context.mock.timers.tick(500)
  const reconnected = Socket.instances[1]
  assert.ok(reconnected, 'a failed transport should not wait for the long silence watchdog')
  reconnected.open()
  reconnected.response('connect', { policy: { tickIntervalMs: 30_000 } })
  assert.equal(reconnected.closed, false)
})

test('a WebSocket error cancels a delayed retry from the retired connect socket', async (context) => {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] })
  const { client, socket } = fixture(context)
  socket.open()
  socket.response('connect', {}, { code: 'UNAVAILABLE', message: 'retry shortly', retryable: true, retryAfterMs: 5000 })
  await flush()

  socket.emit('error', { message: 'connection reset' })
  context.mock.timers.tick(500)

  const reconnected = Socket.instances[1]
  assert.ok(reconnected, 'retiring an errored socket must release its delayed connect retry timer')
  reconnected.open()
  reconnected.response('connect', { policy: { tickIntervalMs: 30_000 } })
  context.mock.timers.tick(10_000)
  assert.equal(Socket.instances.length, 2, 'the stale retry must not run against a missing socket')
  assert.equal(reconnected.closed, false)
  client.stop()
})

test('malformed frames retire a stale transport and reconnect', async (context) => {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] })
  const { client, socket, errors, closes, hellos } = fixture(context)
  socket.open()
  socket.response('connect')

  socket.emit('message', { data: 'bad json' })

  assert.equal(errors.length, 1)
  assert.match(errors[0].message, /non-JSON frame/)
  assert.equal(socket.closed, true)
  assert.deepEqual(closes, ['transport recovery'])
  context.mock.timers.tick(500)
  const reconnected = Socket.instances[1]
  assert.ok(reconnected)
  reconnected.open()
  reconnected.response('connect')
  assert.equal(hellos.length, 2)
  assert.equal(reconnected.closed, false)
  client.stop()
})

test('a timed out chat.send retires its half-open socket before the idempotent retry', async (context) => {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] })
  const { client, socket, closes, hellos } = fixture(context)
  socket.open()
  socket.response('connect')

  const pending = client.request('chat.send', { idempotencyKey: 'run-1' }, { timeoutMs: 10 })
  context.mock.timers.tick(10)
  await assert.rejects(pending, { name: 'TimeoutError' })
  assert.equal(socket.closed, true)
  assert.deepEqual(closes, ['transport recovery'])

  context.mock.timers.tick(500)
  const reconnected = Socket.instances[1]
  assert.ok(reconnected)
  reconnected.open()
  reconnected.response('connect')
  assert.equal(hellos.length, 2)
  assert.equal(reconnected.closed, false)
  client.stop()
})

test('a timed out recovery snapshot retires its half-open socket', async (context) => {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] })
  const { client, socket, closes } = fixture(context)
  socket.open()
  socket.response('connect')

  const pending = client.request('chat.startup', {}, { timeoutMs: 10 })
  context.mock.timers.tick(10)
  await assert.rejects(pending, { name: 'TimeoutError' })

  assert.equal(socket.closed, true, 'a missing recovery snapshot must not keep a half-open socket marked ready')
  assert.deepEqual(closes, ['transport recovery'])
  context.mock.timers.tick(500)

  const reconnected = Socket.instances[1]
  assert.ok(reconnected, 'the accepted run should be reconciled over a replacement socket')
  reconnected.open()
  reconnected.response('connect')
  assert.equal(reconnected.closed, false)
  client.stop()
})

test('requests handle responses, timeouts, event gaps, and socket closures', async (context) => {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] })
  const { client, socket, errors, gaps } = fixture(context)
  socket.open()
  socket.response('connect')
  const failed = client.request('chat.send')
  socket.response('chat.send', {}, { code: 'UNAVAILABLE', message: 'try again', retryable: true, retryAfterMs: 500 })
  await assert.rejects(failed, /try again/)
  const timed = client.request('tools.effective', {}, { timeoutMs: 10 })
  context.mock.timers.tick(10)
  await assert.rejects(timed, { name: 'TimeoutError' })
  socket.emit('message', { data: '  ' })
  socket.event(1)
  socket.event(3)
  assert.equal(errors.length, 0)
  assert.deepEqual(gaps, [{ expected: 2, received: 3 }])
  const interrupted = client.request('chat.startup')
  socket.emit('close', { code: 1006, reason: 'network lost' })
  await assert.rejects(interrupted, /network lost/)
  context.mock.timers.tick(500)
  assert.equal(Socket.instances.length, 2)
  client.stop()
  context.mock.timers.tick(60_000)
  assert.equal(Socket.instances.length, 2)
})

test('an admitted startup retry outlives the initial handshake timeout on the same socket', async context => {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] })
  const { socket, hellos } = fixture(context)
  socket.open()
  socket.response('connect', {}, { code: 'UNAVAILABLE', message: 'starting', retryable: true, retryAfterMs: 5000 })
  await flush()
  context.mock.timers.tick(4999)
  assert.equal(socket.closed, false)
  assert.equal(socket.sent.length, 1)
  context.mock.timers.tick(1)
  assert.equal(socket.sent.length, 2)
  socket.response('connect', {})
  context.mock.timers.tick(10000)
  assert.equal(hellos.length, 1)
  assert.equal(Socket.instances.length, 1)
})

test('the fresh handshake still times out if the retry is never acknowledged', async context => {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] })
  const { socket } = fixture(context)
  socket.open()
  socket.response('connect', {}, { code: 'UNAVAILABLE', message: 'starting', retryable: true, retryAfterMs: 3000 })
  await flush()
  context.mock.timers.tick(3000)
  assert.equal(socket.closed, false)
  context.mock.timers.tick(1000)
  assert.equal(socket.closed, true)
})

test('whitespace traffic cannot hide a missing heartbeat', context => {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] })
  const { socket } = fixture(context)
  socket.open()
  socket.response('connect', { policy: { tickIntervalMs: 30000 } })
  for (let i = 0; i < 5; i++) {
    socket.emit('message', { data: ' ' })
    context.mock.timers.tick(30000)
  }
  assert.equal(socket.closed, true)
})
