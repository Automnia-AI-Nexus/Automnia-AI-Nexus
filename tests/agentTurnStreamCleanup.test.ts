import assert from 'node:assert/strict'
import test from 'node:test'
import { sendStreamingAgentTurn } from '../src/api/agentTurns'

test('a failed frame handler does not hang when stream cancellation stalls', async () => {
  const originalFetch = globalThis.fetch
  const body = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new TextEncoder().encode('event: delta\ndata: {"text":"hello"}\n\n')) },
    cancel() { return new Promise<void>(() => undefined) },
  })
  globalThis.fetch = async () => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })
  try {
    const request = sendStreamingAgentTurn({
      agent: 'agent', message: 'hello', thinking: 'off', fastMode: 'auto', timeoutSeconds: 60, promptProfile: 'fast',
    }, {
      signal: new AbortController().signal,
      onFrame: () => { throw new Error('frame handler failed') },
      onStreamComplete: () => { throw new Error('unexpected completion') },
      fallbackPayload: () => ({ ok: false }),
    })
    const result = await Promise.race([
      request.then(() => 'resolved', (error: Error) => error.message),
      new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 100)),
    ])
    assert.equal(result, 'frame handler failed')
    assert.equal(body.locked, false)
  } finally {
    globalThis.fetch = originalFetch
  }
})
