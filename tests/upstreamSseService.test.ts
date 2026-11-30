import assert from 'node:assert/strict'
import test from 'node:test'
import { readCompatibleSseCompletion, readUpstreamSse } from '../server/services/agents/upstreamSseService'

function responseWithChunks(chunks: string[], close = true) {
  let cancelled = false
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk))
      if (close) controller.close()
    },
    cancel() { cancelled = true },
  })
  return { response: new Response(body), body, cancelled: () => cancelled }
}

test('upstream DONE completes without waiting for an open connection and releases its reader', async () => {
  const fixture = responseWithChunks(['data: hello\n\ndata: [DONE]\n\n'], false)
  const frames: string[] = []
  await readUpstreamSse(fixture.response, ({ data }) => { frames.push(data) })
  assert.deepEqual(frames, ['hello'])
  assert.equal(fixture.cancelled(), true)
  assert.equal(fixture.body.locked, false)
})

test('a terminal frame wins over oversized trailing unfinished data', async () => {
  const fixture = responseWithChunks([`data: [DONE]\n\n${'x'.repeat(30)}`], false)
  assert.equal(await readUpstreamSse(fixture.response, () => undefined, 8), 'done')
  assert.equal(fixture.cancelled(), true)
})

test('oversized completed frame metadata is rejected before a later terminal frame', async () => {
  for (const suffix of ['', '\ndata: ok']) {
    const oversized = `: ${'x'.repeat(270)}${suffix}\n\n`
    const fixture = responseWithChunks([`${oversized}data: [DONE]\n\n`], false)
    const frames: string[] = []
    await assert.rejects(readUpstreamSse(fixture.response, ({ data }) => { frames.push(data) }, 8), /frame.*exceeded/i)
    assert.deepEqual(frames, [])
    assert.equal(fixture.cancelled(), true)
    assert.equal(fixture.body.locked, false)
  }
})

test('valid metadata and data fit the completed-frame overhead allowance exactly', async () => {
  const dataLine = 'data: 12345678'
  const maxRawLength = 8 + 256
  const comment = ':' + 'x'.repeat(maxRawLength - dataLine.length - 2)
  const fixture = responseWithChunks([`${comment}\n${dataLine}\n\n`])
  const frames: string[] = []
  assert.equal(await readUpstreamSse(fixture.response, ({ data }) => { frames.push(data) }, 8), 'eof')
  assert.deepEqual(frames, ['12345678'])
  const overflow = responseWithChunks([`${comment}x\n${dataLine}\n\ndata: [DONE]\n\n`], false)
  await assert.rejects(readUpstreamSse(overflow.response, () => undefined, 8), /frame.*exceeded/i)
  assert.equal(overflow.cancelled(), true)
  assert.equal(overflow.body.locked, false)
})

test('valid data at the frame limit survives split headers, CRLF, and multiline fields', async () => {
  for (const chunks of [
    ['data: 12345678', '\n\n'],
    ['event: progress\r', '\ndata: 12345678\r', '\n\r\n'],
    ['data: 123\n', 'data: 4567\n', '\n'],
  ]) {
    const fixture = responseWithChunks(chunks)
    const frames: string[] = []
    assert.equal(await readUpstreamSse(fixture.response, ({ data }) => { frames.push(data) }, 8), 'eof')
    assert.equal(frames.length, 1)
    assert.equal(frames[0], chunks[0].startsWith('data: 123\n') ? '123\n4567' : '12345678')
    assert.equal(fixture.body.locked, false)
  }
})

test('an unfinished data-looking field is not counted until its name is complete', async () => {
  const fixture = responseWithChunks(['data: A\ndata', 'base: ignored\n\n'])
  const frames: string[] = []
  assert.equal(await readUpstreamSse(fixture.response, ({ data }) => { frames.push(data) }, 1), 'eof')
  assert.deepEqual(frames, ['A'])
  const actualData = responseWithChunks(['data: A\ndata', '\n\n'], false)
  await assert.rejects(readUpstreamSse(actualData.response, () => undefined, 1), /frame.*exceeded/i)
  assert.equal(actualData.cancelled(), true)
  const terminatedByCr = responseWithChunks(['data: A\ndata\r'], false)
  await assert.rejects(readUpstreamSse(terminatedByCr.response, () => undefined, 1), /frame.*exceeded/i)
  assert.equal(terminatedByCr.cancelled(), true)
})

test('the default one-million-character data limit remains usable across chunks', async () => {
  const data = 'x'.repeat(1_000_000)
  const fixture = responseWithChunks([`data: ${data.slice(0, 999_995)}`, `${data.slice(999_995)}\n\n`])
  let deliveredLength = 0
  assert.equal(await readUpstreamSse(fixture.response, (frame) => { deliveredLength = frame.data.length }), 'eof')
  assert.equal(deliveredLength, 1_000_000)
  assert.equal(fixture.body.locked, false)
})

test('all byte splits preserve UTF-8 and CRLF in a frame at its data limit', async () => {
  const bytes = new TextEncoder().encode('event: delta\r\ndata: α\r\ndata: 🌍\r\n\r\n')
  for (let split = 0; split <= bytes.length; split += 1) {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, split))
        controller.enqueue(bytes.slice(split))
        controller.close()
      },
    })
    const frames: Array<{ event?: string; data: string }> = []
    assert.equal(await readUpstreamSse(new Response(body), frame => { frames.push(frame) }, 4), 'eof')
    assert.deepEqual(frames, [{ event: 'delta', data: 'α\n🌍' }], `byte split ${split}`)
    assert.equal(body.locked, false)
  }
  const bytewise = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte))
      controller.close()
    },
  })
  const frames: Array<{ event?: string; data: string }> = []
  assert.equal(await readUpstreamSse(new Response(bytewise), frame => { frames.push(frame) }, 4), 'eof')
  assert.deepEqual(frames, [{ event: 'delta', data: 'α\n🌍' }])
  assert.equal(bytewise.locked, false)
})

test('oversized incomplete multiline data and fragmented metadata fail without waiting for EOF', async () => {
  for (const chunks of [
    ['data: 12345\n', 'data: 6789'],
    [`: ${'x'.repeat(150)}`, 'x'.repeat(150)],
    Array.from(`: ${'x'.repeat(300)}`),
  ]) {
    const fixture = responseWithChunks(chunks, false)
    await assert.rejects(readUpstreamSse(fixture.response, () => undefined, 8), /frame.*exceeded/i)
    assert.equal(fixture.cancelled(), true)
    assert.equal(fixture.body.locked, false)
  }
})

test('DONE and handler termination win over an oversized completed trailing frame', async () => {
  const oversized = `: ${'x'.repeat(270)}\ndata: ignored\n\n`
  const done = responseWithChunks([`data: [DONE]\n\n${oversized}`], false)
  assert.equal(await readUpstreamSse(done.response, () => { throw new Error('terminal must stop delivery') }, 8), 'done')
  assert.equal(done.cancelled(), true)
  assert.equal(done.body.locked, false)
  const handled = responseWithChunks([`data: ok\n\n${oversized}`], false)
  assert.equal(await readUpstreamSse(handled.response, () => false, 8), 'handler')
  assert.equal(handled.cancelled(), true)
  assert.equal(handled.body.locked, false)
})

test('stalled cancellation cannot hold a completed stream open', async () => {
  const body = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n')) },
    cancel() { return new Promise<void>(() => undefined) },
  })
  const result = await Promise.race([
    readUpstreamSse(new Response(body), () => undefined),
    new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 100)),
  ])
  assert.equal(result, 'done')
  assert.equal(body.locked, false)
})

test('frame handler failure cancels and unlocks the upstream body', async () => {
  const fixture = responseWithChunks(['data: hello\n\n'], false)
  await assert.rejects(readUpstreamSse(fixture.response, () => { throw new Error('handler failed') }), /handler failed/)
  assert.equal(fixture.cancelled(), true)
  assert.equal(fixture.body.locked, false)
})

test('frame budgets apply per frame even when many frames arrive in one chunk', async () => {
  const fixture = responseWithChunks(['data: 12345\n\ndata: 67890\n\n'])
  const frames: string[] = []
  await readUpstreamSse(fixture.response, ({ data }) => { frames.push(data) }, 8)
  assert.deepEqual(frames, ['12345', '67890'])
  assert.equal(fixture.body.locked, false)
})

test('an oversized unfinished frame fails and releases the stream', async () => {
  const fixture = responseWithChunks(['data: 123456789'], false)
  await assert.rejects(readUpstreamSse(fixture.response, () => undefined, 8), /exceeded 8/)
  assert.equal(fixture.cancelled(), true)
  assert.equal(fixture.body.locked, false)
})

test('CRLF, Unicode and a final frame without a blank line survive chunk boundaries', async () => {
  const fixture = responseWithChunks(['event: delta\r', '\ndata: hello 🌍\r\n', '\r\ndata: last'])
  const frames: unknown[] = []
  await readUpstreamSse(fixture.response, (frame) => { frames.push(frame) })
  assert.deepEqual(frames, [{ event: 'delta', data: 'hello 🌍' }, { event: undefined, data: 'last' }])
})

test('upstream frames retain significant leading spaces and tabs in data lines', async () => {
  const fixture = responseWithChunks(['data:   indented\ndata:\twith tab\n\n'])
  const frames: string[] = []
  await readUpstreamSse(fixture.response, ({ data }) => { frames.push(data) })
  assert.deepEqual(frames, ['  indented\n\twith tab'])
})

test('many small frames cannot exceed the cumulative stream safety budget', async () => {
  const fixture = responseWithChunks(Array.from({ length: 10 }, () => 'data: abc\n\n'), false)
  await assert.rejects(readUpstreamSse(fixture.response, () => undefined, 30, 40), /safety limit/)
  assert.equal(fixture.cancelled(), true)
})

test('compatible provider error frames fail instead of becoming empty successful answers', async () => {
  const fixture = responseWithChunks(['data: {"error":{"message":"Provider quota exceeded"}}\n\n'], false)
  await assert.rejects(readCompatibleSseCompletion(fixture.response, () => undefined), /quota exceeded/)
  assert.equal(fixture.cancelled(), true)
})

test('compatible provider requires completion and a visible answer', async () => {
  const partial = responseWithChunks(['data: {"choices":[{"delta":{"content":"partial"}}]}\n\n'])
  await assert.rejects(readCompatibleSseCompletion(partial.response, () => undefined), /before confirming completion/)
  const empty = responseWithChunks(['data: [DONE]\n\n'])
  await assert.rejects(readCompatibleSseCompletion(empty.response, () => undefined), /without an answer/)
})

test('compatible provider preserves valid streamed text and bounds combined reasoning/output', async () => {
  const valid = responseWithChunks([
    'data: {"choices":[{"delta":{"reasoning_content":"reason"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"hello"}}]}\n\n',
    'data: [DONE]\n\n',
  ], false)
  const emitted: string[] = []
  assert.deepEqual(await readCompatibleSseCompletion(valid.response, (text) => emitted.push(text)), { content: 'hello', reasoningContent: 'reason' })
  assert.deepEqual(emitted, ['hello'])
  const oversized = responseWithChunks(['data: {"choices":[{"delta":{"content":"hello","reasoning_content":"reason"}}]}\n\n'], false)
  await assert.rejects(readCompatibleSseCompletion(oversized.response, () => undefined, 8), /output limit/)
  assert.equal(oversized.cancelled(), true)
})

test('truncated or filtered provider completions are not reported as successful', async () => {
  for (const [reason, expected] of [['length', /output limit/], ['content_filter', /content filtering/]] as const) {
    const fixture = responseWithChunks([
      'data: {"choices":[{"delta":{"content":"partial"}}]}\n\n',
      `data: {"choices":[{"delta":{},"finish_reason":"${reason}"}]}\n\n`,
      'data: [DONE]\n\n',
    ])
    const emitted: string[] = []
    await assert.rejects(readCompatibleSseCompletion(fixture.response, (text) => emitted.push(text)), expected)
    assert.deepEqual(emitted, ['partial'])
  }
})
