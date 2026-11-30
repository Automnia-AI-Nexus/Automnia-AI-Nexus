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
