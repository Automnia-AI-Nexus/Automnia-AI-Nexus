import assert from 'node:assert/strict'
import test from 'node:test'
import { releaseStreamReader } from '../src/utils/releaseStreamReader'

test('console stream cleanup releases the reader even if cancellation never settles', async () => {
  let cancelled = false
  const stream = new ReadableStream<Uint8Array>({
    cancel() { cancelled = true; return new Promise<void>(() => undefined) },
  })
  const reader = stream.getReader()
  releaseStreamReader(reader)
  assert.equal(cancelled, true)
  assert.equal(stream.locked, false)
})

test('console stream cleanup handles a source that rejects cancellation', async () => {
  const stream = new ReadableStream<Uint8Array>({ cancel() { return Promise.reject(new Error('cancel failed')) } })
  releaseStreamReader(stream.getReader())
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(stream.locked, false)
})
