import assert from 'node:assert/strict'
import test from 'node:test'
import { readGeminiSseCompletion } from '../server/services/agents/geminiSseService'

function frame(data: unknown) {
  return `data: ${JSON.stringify(data)}\n\n`
}

function candidate(text: string, finishReason?: string) {
  return { candidates: [{ content: { parts: [{ text }] }, ...(finishReason ? { finishReason } : {}) }] }
}

function fixture(chunks: string[], close = true) {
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

test('Gemini STOP completes streaming without waiting for the connection to close', async () => {
  const source = fixture([frame(candidate('Hello ')), frame(candidate('world', 'STOP'))], false)
  const emitted: string[] = []
  assert.deepEqual(await readGeminiSseCompletion(source.response, text => emitted.push(text)), { content: 'Hello world' })
  assert.deepEqual(emitted, ['Hello ', 'world'])
  assert.equal(source.cancelled(), true)
  assert.equal(source.body.locked, false)
})

test('an interrupted Gemini stream keeps emitted partial text but does not claim completion', async () => {
  const source = fixture([frame(candidate('Partial answer'))])
  const emitted: string[] = []
  await assert.rejects(readGeminiSseCompletion(source.response, text => emitted.push(text)), /before confirming completion/i)
  assert.deepEqual(emitted, ['Partial answer'])
  assert.equal(source.body.locked, false)
})

test('Gemini output limits, continuation, and blocked responses are not successful completions', async () => {
  for (const reason of ['MAX_TOKENS', 'CONTINUATION', 'SAFETY', 'RECITATION', 'UNRECOGNIZED_SECRET_MARKER']) {
    const source = fixture([frame(candidate('Partial answer')), frame(candidate('', reason))], false)
    const emitted: string[] = []
    await assert.rejects(readGeminiSseCompletion(source.response, text => emitted.push(text)), (error: Error) => {
      assert.match(error.message, /stopped|limit|filter|continuation/i)
      assert.doesNotMatch(error.message, /UNRECOGNIZED_SECRET_MARKER/)
      return true
    })
    assert.deepEqual(emitted, ['Partial answer'])
    assert.equal(source.cancelled(), true)
    assert.equal(source.body.locked, false)
  }
})

test('Gemini errors and prompt blocks are surfaced without leaking provider error details', async () => {
  for (const data of [
    { error: { message: 'secret-token-from-provider' } },
    { promptFeedback: { blockReason: 'SAFETY' } },
  ]) {
    const source = fixture([frame(data), frame(candidate('should not be used', 'STOP'))], false)
    await assert.rejects(readGeminiSseCompletion(source.response, () => undefined), (error: Error) => {
      assert.match(error.message, /error|blocked/i)
      assert.doesNotMatch(error.message, /secret-token-from-provider/)
      return true
    })
    assert.equal(source.cancelled(), true)
    assert.equal(source.body.locked, false)
  }
})

test('Gemini ignores thought parts and unspecified finish reasons while waiting for an answer', async () => {
  const source = fixture([
    'event: ping\ndata: not-json\n\n',
    frame({ candidates: [{ content: { parts: [{ text: 'private thought', thought: true }, { text: 'Visible ' }] }, finishReason: 'FINISH_REASON_UNSPECIFIED' }] }),
    frame(candidate('answer', 'STOP')),
  ])
  const emitted: string[] = []
  assert.deepEqual(await readGeminiSseCompletion(source.response, text => emitted.push(text)), { content: 'Visible answer' })
  assert.deepEqual(emitted, ['Visible ', 'answer'])
})

test('Gemini preserves text from a limited final frame and reports continuation distinctly', async () => {
  for (const reason of ['MAX_TOKENS', 'CONTINUATION']) {
    const source = fixture([frame(candidate('Last partial words', reason))], false)
    const emitted: string[] = []
    await assert.rejects(readGeminiSseCompletion(source.response, text => emitted.push(text)),
      reason === 'MAX_TOKENS' ? /output limit/i : /continuation/i)
    assert.deepEqual(emitted, ['Last partial words'])
    assert.equal(source.cancelled(), true)
  }
})

test('Gemini handles prefixed STOP and ignores frames after the terminal answer', async () => {
  const source = fixture([frame(candidate('Done', 'FINISH_REASON_STOP')) + frame({ error: { message: 'late error' } })], false)
  const emitted: string[] = []
  assert.deepEqual(await readGeminiSseCompletion(source.response, text => emitted.push(text)), { content: 'Done' })
  assert.deepEqual(emitted, ['Done'])
  assert.equal(source.cancelled(), true)
})

test('Gemini turns recognized provider failures into safe actionable errors', async () => {
  for (const [status, expected] of [
    ['RESOURCE_EXHAUSTED', /quota/i],
    ['PERMISSION_DENIED', /provider access/i],
    ['UNAUTHENTICATED', /provider access/i],
  ] as const) {
    const source = fixture([frame({ error: { status, message: 'secret-token-from-provider' } })], false)
    await assert.rejects(readGeminiSseCompletion(source.response, () => undefined), (error: Error) => {
      assert.match(error.message, expected)
      assert.doesNotMatch(error.message, /secret-token-from-provider/)
      return true
    })
    assert.equal(source.cancelled(), true)
  }
  const invalidError = fixture(['event: error\ndata: not-json\n\n'], false)
  await assert.rejects(readGeminiSseCompletion(invalidError.response, () => undefined), /streaming error/i)
  assert.equal(invalidError.cancelled(), true)
})

test('Gemini rejects a completion without visible text and a bare DONE sentinel', async () => {
  await assert.rejects(readGeminiSseCompletion(fixture([frame(candidate('', 'STOP'))]).response, () => undefined), /without.*answer/i)
  await assert.rejects(readGeminiSseCompletion(fixture(['data: [DONE]\n\n']).response, () => undefined), /before confirming completion/i)
})

test('an output callback failure cancels the Gemini stream instead of being swallowed', async () => {
  const source = fixture([frame(candidate('Some text')), frame(candidate('ignored', 'STOP'))])
  await assert.rejects(readGeminiSseCompletion(source.response, () => { throw new Error('renderer disconnected') }), /renderer disconnected/)
  assert.equal(source.cancelled(), true)
  assert.equal(source.body.locked, false)
})
