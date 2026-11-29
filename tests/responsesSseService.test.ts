import assert from 'node:assert/strict'
import test from 'node:test'
import { readResponsesSseCompletion } from '../server/services/agents/responsesSseService'

function fixture(frames: unknown[]) {
  const encoded = frames.map((value) => `data: ${JSON.stringify(value)}\n\n`).join('')
  return new Response(encoded, { headers: { 'content-type': 'text/event-stream' } })
}

function options(emitted: string[]) {
  return { emitText: (text: string) => emitted.push(text), extractResponseText: () => '', errorMessage: (_data: Record<string, unknown>, fallback: string) => fallback }
}

test('Responses streams return completed text and reasoning', async () => {
  const emitted: string[] = []
  const result = await readResponsesSseCompletion(fixture([
    { type: 'response.reasoning_summary_text.delta', delta: 'thinking' },
    { type: 'response.output_text.delta', delta: 'hello' },
    { type: 'response.completed', response: {} },
  ]), options(emitted))
  assert.deepEqual(result, { content: 'hello', reasoningContent: 'thinking' })
  assert.deepEqual(emitted, ['hello'])
})

test('Responses streams distinguish incomplete or disconnected output from success', async () => {
  for (const frames of [
    [{ type: 'response.output_text.delta', delta: 'partial' }],
    [{ type: 'response.output_text.delta', delta: 'partial' }, { type: 'response.incomplete' }],
  ]) {
    const emitted: string[] = []
    await assert.rejects(readResponsesSseCompletion(fixture(frames), options(emitted)), /before completing|before confirming completion/)
    assert.deepEqual(emitted, ['partial'])
  }
})

test('Responses streams reject empty completions and surface explicit failures', async () => {
  await assert.rejects(readResponsesSseCompletion(fixture([{ type: 'response.completed', response: {} }]), options([])), /without an answer/)
  await assert.rejects(readResponsesSseCompletion(fixture([{ type: 'response.failed' }]), options([])), /streaming failed/)
})

test('a completed response does not wait for the provider to close its connection', async () => {
  let cancelled = false
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('data: {"type":"response.output_text.delta","delta":"done"}\n\ndata: {"type":"response.completed","response":{}}\n\n'))
    },
    cancel() { cancelled = true },
  })
  const result = await readResponsesSseCompletion(new Response(body), options([]))
  assert.equal(result.content, 'done')
  assert.equal(cancelled, true)
  assert.equal(body.locked, false)
})
