import test from 'node:test'
import assert from 'node:assert/strict'
import { createSseFrameParser } from '../src/utils/sseStream'

test('SSE parser handles split chunks, CRLF, multiline data, and flush', () => {
  const parser = createSseFrameParser()
  assert.deepEqual(parser.push('event: progress\r\ndata: first'), [])
  assert.deepEqual(parser.push('\r\ndata: second\r\n\r\n'), [{ event: 'progress', data: 'first\nsecond' }])
  assert.deepEqual(parser.push('data: final'), [])
  assert.deepEqual(parser.flush(), [{ event: 'message', data: 'final' }])
  assert.deepEqual(parser.push('data\n\n'), [{ event: 'message', data: '' }])
})

test('SSE parser preserves data indentation and bounds individual frames', () => {
  const parser = createSseFrameParser(32)
  assert.deepEqual(parser.push('data:   indented\ndata:\twith tab\n\n'), [{ event: 'message', data: '  indented\n\twith tab' }])
  assert.deepEqual(parser.push('data: one\n\ndata: two\n\n'), [
    { event: 'message', data: 'one' },
    { event: 'message', data: 'two' },
  ])
  assert.throws(() => parser.push(`data: ${'x'.repeat(40)}`), /exceeded/)
  assert.throws(() => createSseFrameParser(8).push('data: 12345\n\n'), /exceeded/)
})
