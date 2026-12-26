import assert from 'node:assert/strict'
import test from 'node:test'

const localStorage = new Map<string, string>()
const storage = {
  getItem: (key: string) => localStorage.get(key) ?? null,
  setItem: (key: string, value: string) => { localStorage.set(key, value) },
  removeItem: (key: string) => { localStorage.delete(key) },
}
const fetchCalls: Array<{ input: RequestInfo | URL; init?: RequestInit }> = []
let nextResponse: Response | null = null
const mockFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  fetchCalls.push({ input, init })
  if (!nextResponse) throw new Error('Agent turn test has no queued response.')
  const response = nextResponse
  nextResponse = null
  return response
}

Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
Object.defineProperty(globalThis, 'window', {
  configurable: true,
  value: {
    clearTimeout,
    fetch: mockFetch,
    localStorage: storage,
    sessionStorage: storage,
    location: new URL('http://127.0.0.1:4050/'),
    setTimeout,
  },
})

const { useNexusStore } = await import('../src/store/nexusStore')

test('an accepted Gateway stream disconnect is surfaced without a buffered resend', async () => {
  fetchCalls.length = 0
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode('event: start\ndata: {"transport":"gateway-chat","sessionKey":"agent:alpha:main"}\n\n'))
      controller.error(new Error('socket hang up: Gateway websocket disconnected after acceptance'))
    },
  })
  nextResponse = new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  })

  const initial = useNexusStore.getState()
  const agentId = initial.agents[0]?.id
  assert.ok(agentId, 'the store should have a seeded agent for the turn')
  await initial.sendPromptToAgent(agentId, 'continue the active run')

  assert.equal(fetchCalls.length, 1, 'the accepted Gateway request must not be replayed through the buffered endpoint')
  assert.match(String(fetchCalls[0]?.input), /\/api\/openclaw\/agent-turn\/stream$/)
  const failedTurn = useNexusStore.getState().agentResponses.find((response) =>
    response.agentId === agentId && response.prompt.includes('continue the active run'),
  )
  assert.ok(failedTurn, 'the interrupted turn should remain visible in Agent Chat')
  assert.equal(failedTurn.ok, false)
  assert.equal(failedTurn.streaming, false)
  assert.match(failedTurn.response, /may still be running/i)
  assert.equal(useNexusStore.getState().busyAgentIds.includes(agentId), false)
})

test('a completed Gateway stream leaves the agent response finalized and ready for another turn', async () => {
  fetchCalls.length = 0
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode([
        'event: start\ndata: {"transport":"gateway-chat","sessionKey":"agent:alpha:main"}\n\n',
        'event: delta\ndata: {"text":"Gateway turn "}\n\n',
        'event: final\ndata: {"ok":true,"reply":"Gateway turn finished","runtimeTransport":"gateway-chat"}\n\n',
      ].join('')))
      controller.close()
    },
  })
  nextResponse = new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  })

  const initial = useNexusStore.getState()
  const agentId = initial.agents[0]?.id
  assert.ok(agentId, 'the store should have a seeded agent for the turn')
  await initial.sendPromptToAgent(agentId, 'finish the active run')

  assert.equal(fetchCalls.length, 1, 'a healthy Gateway stream should stay on the streaming route')
  const completedTurn = useNexusStore.getState().agentResponses.find((response) =>
    response.agentId === agentId && response.prompt.includes('finish the active run'),
  )
  assert.ok(completedTurn, 'the completed turn should remain visible in Agent Chat')
  assert.equal(completedTurn.ok, true)
  assert.equal(completedTurn.streaming, false)
  assert.equal(completedTurn.response, 'Gateway turn finished')
  assert.equal(completedTurn.sessionKey, 'agent:alpha:main')
  assert.equal(useNexusStore.getState().busyAgentIds.includes(agentId), false)
})

test('a setup failure settles the original queued Agent Chat turn instead of leaving it released', async t => {
  const state = useNexusStore.getState()
  const id = state.agents[0].id
  const turn = crypto.randomUUID()
  const before = fetchCalls.length
  const { WorkerTeam } = await import('../src/components/nuance/worker')
  const team = new WorkerTeam({
    coordinator: id, ids: [], store: useNexusStore, modelTools: true,
    share: true, followChat: false, fullAccess: async () => true, review() {}, progress() {},
  }, () => {})
  t.after(() => {
    team.close()
    useNexusStore.setState({ busyAgentIds: state.busyAgentIds, agentResponses: state.agentResponses })
  })
  team.start()
  useNexusStore.setState({ busyAgentIds: [id] })
  await team.run('ask_model', JSON.stringify({ task: 'Prepare briefing ' + turn }))
  const queued = useNexusStore.getState().agentResponses.find(r => r.prompt.includes(turn))
  assert.ok(queued?.userTurnId)
  assert.equal(queued.transport, 'command-console-queue')
  // Simulate a synchronous failure before the first live progress event.
  t.mock.method(globalThis, 'setInterval', () => { throw new Error('Working status unavailable') }, { times: 1 })
  useNexusStore.setState({ busyAgentIds: [] })
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => { unsubscribe(); reject(new Error('Queue did not drain')) }, 4000)
    const unsubscribe = useNexusStore.subscribe(next => {
      if (next.agentResponses.some(r => r.prompt.includes(turn) && !r.ok && !r.streaming)) {
        unsubscribe()
        clearTimeout(timer)
        resolve()
      }
    })
  })
  const completed = useNexusStore.getState().agentResponses.filter(r => r.prompt.includes(turn))
  assert.equal(completed.length, 1)
  assert.equal(completed[0].id, queued.id)
  assert.equal(completed[0].userTurnId, queued.userTurnId)
  assert.equal(completed[0].ok, false)
  const status = await team.run('get_task_status', JSON.stringify({ agent: id }))
  assert.ok('state' in status && status.state === 'Stopped or failed')
  assert.equal(fetchCalls.length, before)
})

test('Cursor Live can restart after a failed call in the same popup but never after dismissal', async t => {
  const { CursorLive } = await import('../src/components/nuance/cursorLive')
  const { NuanceCall } = await import('../src/components/nuance/live')
  const globals = { AudioContext: globalThis.AudioContext, Audio: globalThis.Audio, document: globalThis.document }
  const original = window.automniaDesktop
  t.after(() => {
    Object.assign(globalThis, globals)
    Object.assign(window, { automniaDesktop: original })
  })
  Object.assign(globalThis, {
    AudioContext: class {
      createMediaStreamDestination() { return {} }
      createConstantSource() { return { offset: {}, connect() {}, start() {} } }
    },
    Audio: class {},
    document: { createElement: () => ({}) },
  })
  Object.assign(window, { automniaDesktop: { nuance: {}, quickAgentRuntime: { live() {} } } })
  let attempts = 0
  t.mock.method(NuanceCall.prototype, 'start', async function (this: { view: { ready(): void; ended(message: string): void } }) {
    if (++attempts === 1) this.view.ended('Simulated disconnect')
    else this.view.ready()
  })
  t.mock.method(NuanceCall.prototype, 'close', () => {})
  const cursor = new CursorLive()
  const settings = { agentId: useNexusStore.getState().agents[0].id, enabled: true, nuanceMode: 'voice' as const, includeClipboard: false }
  await assert.rejects(cursor.open(12, settings), /Simulated disconnect/)
  const restarted = await cursor.open(12, settings)
  assert.equal(await cursor.open(12, settings), restarted)
  await cursor.control({ session: 12, action: 'close' }, settings)
  await assert.rejects(cursor.open(12, settings), /Reopen Cursor Agent/)
  assert.equal(attempts, 2)
})

test('empty stop selection leaves unrelated running agents alone and scoped stop releases the lane', async () => {
  fetchCalls.length = 0
  const initial = useNexusStore.getState()
  const id = initial.agents[0].id
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('event: start\ndata: {"transport":"gateway-chat"}\n\nevent: delta\ndata: {"text":"Draft so far"}\n\n'))
    },
  })
  nextResponse = new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })
  const turn = initial.sendPromptToAgent(id, 'stop this run')
  for (let i = 0; i < 50 && !fetchCalls.length; i++) await new Promise(resolve => setTimeout(resolve, 5))
  const signal = fetchCalls[0]?.init?.signal
  assert.ok(signal)
  await new Promise(resolve => setTimeout(resolve, 30))
  assert.equal(initial.stopActiveAgentRuns([]), 0)
  assert.equal(signal.aborted, false)
  assert.equal(initial.stopActiveAgentRuns([id]), 1)
  assert.equal(signal.aborted, true)
  await turn
  const entry = useNexusStore.getState().agentResponses.find(item => item.prompt.includes('stop this run'))
  assert.equal(entry?.failureKind, 'aborted')
  assert.equal(entry?.streaming, false)
  assert.match(entry?.response || '', /Draft so far/)
  assert.equal(useNexusStore.getState().busyAgentIds.includes(id), false)
})

test('same agent runs in two chats, receives a live steer and stops independently', async t => {
  fetchCalls.length = 0
  const state = useNexusStore.getState()
  const id = state.agents[0].id
  const threads = [crypto.randomUUID(), crypto.randomUUID()]
  t.after(() => { state.stopActiveAgentRuns([id]) })
  const runs = []
  for (const thread of threads) {
    nextResponse = new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('event: start\ndata: {"transport":"gateway-chat"}\n\n'))
      },
    }), { headers: { 'Content-Type': 'text/event-stream' } })
    runs.push(state.sendPromptToAgent(id, 'Work ' + thread, undefined, 'chat:' + thread + ':' + crypto.randomUUID()))
    await new Promise(resolve => setTimeout(resolve, 30))
  }
  assert.equal(fetchCalls.length, 2)
  const requests = fetchCalls.map(call => JSON.parse(String(call.init?.body)))
  assert.deepEqual(requests.map(row => row.sessionKey), threads.map(thread => 'agent:' + id + ':control-center:console:' + thread))
  nextResponse = Response.json({ ok: true, accepted: true })
  await state.sendPromptToAgent(id, 'Change direction', undefined, 'chat:' + threads[0] + ':' + crypto.randomUUID())
  assert.ok(String(fetchCalls[2]?.input).endsWith('/' + requests[0].responseId + '/steer'))
  assert.equal(state.stopActiveAgentRuns([id], threads[0]), 1)
  await runs[0]
  assert.equal(fetchCalls[1].init?.signal?.aborted, false)
  assert.ok(useNexusStore.getState().busyAgentIds.includes(id))
  assert.deepEqual(useNexusStore.getState().agentResponses.find(row => row.id === requests[0].responseId)?.steers, ['Change direction'])
  assert.equal(state.stopActiveAgentRuns([id], threads[1]), 1)
  await runs[1]
  assert.ok(!useNexusStore.getState().busyAgentIds.includes(id))
})
