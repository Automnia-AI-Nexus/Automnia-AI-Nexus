import assert from 'node:assert/strict'
import test from 'node:test'
import { readAnthropicSseCompletion } from '../server/services/agents/anthropicSseService'

function event(type: string, data: Record<string, unknown> = {}) {
  return `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`
}

function textDelta(text: string) {
  return event('content_block_delta', { delta: { type: 'text_delta', text } })
}

function finish(reason: string) {
  return [event('message_delta', { delta: { stop_reason: reason } }), event('message_stop')]
}

function fixture(chunks: string[], close = true) {
  let cancelled = false
  let controller: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({
    start(value) {
      controller = value
      for (const chunk of chunks) value.enqueue(new TextEncoder().encode(chunk))
      if (close) value.close()
    },
    cancel() { cancelled = true },
  })
  return { response: new Response(body), body, cancelled: () => cancelled, close: () => controller.close() }
}

test('Anthropic natural, stop-sequence, and refusal responses return visible text', async () => {
  for (const reason of ['end_turn', 'stop_sequence', 'refusal']) {
    const source = fixture([event('ping'), textDelta('Hello '), textDelta('world'), ...finish(reason)])
    const emitted: string[] = []
    assert.deepEqual(await readAnthropicSseCompletion(source.response, text => emitted.push(text)), { content: 'Hello world' })
    assert.deepEqual(emitted, ['Hello ', 'world'])
  }
})

test('Anthropic message_stop finishes without waiting for the connection to close', async () => {
  const source = fixture([textDelta('Done'), ...finish('end_turn')], false)
  const operation = readAnthropicSseCompletion(source.response, () => undefined)
  let timer: ReturnType<typeof setTimeout> | undefined
  const result = await Promise.race([operation, new Promise<'timeout'>((resolve) => { timer = setTimeout(() => resolve('timeout'), 500) })])
  clearTimeout(timer)
  if (result === 'timeout') { source.close(); await operation }
  assert.notEqual(result, 'timeout')
  assert.equal(source.cancelled(), true)
  assert.equal(source.body.locked, false)
})

test('Anthropic interruption preserves emitted partial text without reporting completion', async () => {
  const source = fixture([textDelta('Partial answer')])
  const emitted: string[] = []
  await assert.rejects(readAnthropicSseCompletion(source.response, text => emitted.push(text)), /before confirming completion/i)
  assert.deepEqual(emitted, ['Partial answer'])
  assert.equal(source.body.locked, false)
})

test('Anthropic output limits, pauses, and unresolved tool turns do not become success', async () => {
  for (const reason of ['max_tokens', 'model_context_window_exceeded', 'pause_turn', 'tool_use', 'unknown-secret-marker']) {
    const source = fixture([textDelta('Partial answer'), ...finish(reason), 'data: [DONE]\n\n'], false)
    const emitted: string[] = []
    await assert.rejects(readAnthropicSseCompletion(source.response, text => emitted.push(text)), (error: Error) => {
      assert.match(error.message, /limit|paused|stopped|complete/i)
      assert.doesNotMatch(error.message, /unknown-secret-marker/)
      return true
    })
    assert.deepEqual(emitted, ['Partial answer'])
    assert.equal(source.cancelled(), true)
    assert.equal(source.body.locked, false)
  }
})

test('Anthropic in-stream errors are surfaced without leaking provider details', async () => {
  const source = fixture([
    textDelta('Partial answer'),
    event('error', { error: { type: 'overloaded_error', message: 'secret-token-from-provider' } }),
    'data: [DONE]\n\n',
  ], false)
  const emitted: string[] = []
  await assert.rejects(readAnthropicSseCompletion(source.response, text => emitted.push(text)), (error: Error) => {
    assert.match(error.message, /overloaded|busy/i)
    assert.doesNotMatch(error.message, /secret-token-from-provider/)
    return true
  })
  assert.deepEqual(emitted, ['Partial answer'])
  assert.equal(source.cancelled(), true)
  assert.equal(source.body.locked, false)
})

test('Anthropic recognizes named events without a type field and ignores trailing frames', async () => {
  const source = fixture([
    'event: content_block_delta\ndata: {"delta":{"type":"text_delta","text":"Done"}}\n\n',
    'event: message_delta\ndata: {"delta":{"stop_reason":"end_turn"}}\n\n',
    'event: message_stop\ndata: {}\n\n' + event('error', { error: { message: 'late failure' } }),
  ], false)
  const emitted: string[] = []
  assert.deepEqual(await readAnthropicSseCompletion(source.response, text => emitted.push(text)), { content: 'Done' })
  assert.deepEqual(emitted, ['Done'])
  assert.equal(source.cancelled(), true)
})

test('Anthropic handles malformed error events and known rate-limit errors safely', async () => {
  const invalid = fixture(['event: error\ndata: not-json\n\n'], false)
  await assert.rejects(readAnthropicSseCompletion(invalid.response, () => undefined), /streaming error/i)
  assert.equal(invalid.cancelled(), true)
  const limited = fixture([event('error', { error: { type: 'rate_limit_error', message: 'secret marker' } })], false)
  await assert.rejects(readAnthropicSseCompletion(limited.response, () => undefined), (error: Error) => {
    assert.match(error.message, /rate limit/i)
    assert.doesNotMatch(error.message, /secret marker/)
    return true
  })
  assert.equal(limited.cancelled(), true)
})

test('Anthropic ignores thinking deltas and unknown events', async () => {
  const source = fixture([
    event('unknown_future_event'),
    event('content_block_delta', { delta: { type: 'thinking_delta', thinking: 'private thought' } }),
    textDelta('Visible answer'),
    ...finish('end_turn'),
  ])
  const emitted: string[] = []
  assert.deepEqual(await readAnthropicSseCompletion(source.response, text => emitted.push(text)), { content: 'Visible answer' })
  assert.deepEqual(emitted, ['Visible answer'])
})

test('Anthropic rejects missing completion reason, empty answers, and bare DONE', async () => {
  await assert.rejects(readAnthropicSseCompletion(fixture([textDelta('Partial'), event('message_stop')]).response, () => undefined), /completion reason/i)
  await assert.rejects(readAnthropicSseCompletion(fixture(finish('end_turn')).response, () => undefined), /without.*answer/i)
  await assert.rejects(readAnthropicSseCompletion(fixture(['data: [DONE]\n\n']).response, () => undefined), /before confirming completion/i)
})

test('an output callback failure cancels the Anthropic stream instead of being swallowed', async () => {
  const source = fixture([textDelta('Some text'), 'data: [DONE]\n\n'], false)
  await assert.rejects(readAnthropicSseCompletion(source.response, () => { throw new Error('renderer disconnected') }), /renderer disconnected/)
  assert.equal(source.cancelled(), true)
  assert.equal(source.body.locked, false)
})
