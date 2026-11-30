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

test('a final frame completes a turn even when the connection and cancellation remain open', async () => {
  const originalFetch = globalThis.fetch
  let source!: ReadableStreamDefaultController<Uint8Array>
  let cancelled = false
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      source = controller
      controller.enqueue(new TextEncoder().encode([
        'event: delta\ndata: {"text":"partial"}\n\n',
        'event: final\ndata: {"ok":true,"reply":"complete"}\n\n',
        'event: delta\ndata: {"text":"late"}\n\n',
      ].join('')))
    },
    cancel() { cancelled = true; return new Promise<void>(() => undefined) },
  })
  globalThis.fetch = async () => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })
  const events: string[] = []
  try {
    const request = sendStreamingAgentTurn({
      agent: 'agent', message: 'hello', thinking: 'off', fastMode: 'auto', timeoutSeconds: 60, promptProfile: 'fast',
    }, {
      signal: new AbortController().signal,
      onFrame: (frame) => { events.push(frame.event) },
      onStreamComplete: () => ({ payload: { ok: true, reply: 'complete' }, responseOk: true, streamed: true }),
      fallbackPayload: () => ({ ok: false }),
    })
    const outcome = await Promise.race([
      request.then(() => 'completed'),
      new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 150)),
    ])
    // Close the synthetic source after a pre-fix timeout so the test leaves no
    // pending reader, but assert on the result observed before that cleanup.
    if (outcome === 'timeout') source.close()
    await request
    assert.equal(outcome, 'completed')
    assert.deepEqual(events, ['delta', 'final'])
    assert.equal(cancelled, true)
    assert.equal(body.locked, false)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('an error frame is followed by its final before the stream completes', async () => {
  const originalFetch = globalThis.fetch
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('event: error\ndata: {"message":"interrupted"}\n\nevent: final\ndata: {"ok":false}\n\n'))
      controller.close()
    },
  })
  globalThis.fetch = async () => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })
  const events: string[] = []
  try {
    await sendStreamingAgentTurn({
      agent: 'agent', message: 'hello', thinking: 'off', fastMode: 'auto', timeoutSeconds: 60, promptProfile: 'fast',
    }, {
      signal: new AbortController().signal,
      onFrame: (frame) => { events.push(frame.event) },
      onStreamComplete: () => ({ payload: { ok: false }, responseOk: true, streamed: true }),
      fallbackPayload: () => ({ ok: false }),
    })
    assert.deepEqual(events, ['error', 'final'])
    assert.equal(body.locked, false)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('a terminal frame survives every UTF-8 and CRLF byte split', async () => {
  const originalFetch = globalThis.fetch
  const finalData = '{"ok":true,"reply":"Completed 🌍"}'
  const finalBytes = new TextEncoder().encode(`event: final\r\ndata: ${finalData}\r\n\r\n`)
  const lateBytes = new TextEncoder().encode('event: delta\ndata: {"text":"late"}\n\n')
  try {
    for (let split = 0; split <= finalBytes.length; split += 1) {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(finalBytes.slice(0, split))
          controller.enqueue(finalBytes.slice(split))
          controller.enqueue(lateBytes)
          controller.close()
        },
      })
      globalThis.fetch = async () => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })
      const frames: Array<{ event: string; data: string }> = []
      await sendStreamingAgentTurn({
        agent: 'agent', message: 'hello', thinking: 'off', fastMode: 'auto', timeoutSeconds: 60, promptProfile: 'fast',
      }, {
        signal: new AbortController().signal,
        onFrame: (frame) => { frames.push(frame) },
        onStreamComplete: () => ({ payload: { ok: true }, responseOk: true, streamed: true }),
        fallbackPayload: () => ({ ok: false }),
      })
      assert.deepEqual(frames, [{ event: 'final', data: finalData }], `split at byte ${split}`)
      assert.equal(body.locked, false, `reader lock at byte ${split}`)
    }
  } finally {
    globalThis.fetch = originalFetch
  }
})
