import test from 'node:test'
import assert from 'node:assert/strict'
import { completedStreamText, invalidStreamFinal, isValidStreamFinal, streamFailureText } from '../src/store/agentStreamText'

test('final metadata requires an explicit boolean outcome', () => {
  assert.equal(isValidStreamFinal({ ok: true }), true)
  assert.equal(isValidStreamFinal({ ok: false }), true)
  for (const malformed of [null, [], {}, { ok: 'true' }]) assert.equal(isValidStreamFinal(malformed), false)
  assert.equal(invalidStreamFinal().ok, false)
})

test('final answers replace partial output unless the final reply was compacted', () => {
  assert.equal(completedStreamText('Hello', 'Hello world', false), 'Hello world')
  assert.equal(completedStreamText('Complete streamed answer', 'truncated metadata', true), 'Complete streamed answer')
  assert.equal(completedStreamText('streamed answer', 'No response.', false), 'streamed answer')
})

test('interrupted turns keep both the error and the partial answer', () => {
  assert.equal(streamFailureText('Work so far', 'Connection lost'), 'Connection lost\n\nPartial response:\nWork so far')
  assert.equal(streamFailureText('', 'Connection lost'), 'Connection lost')
  assert.equal(streamFailureText('Connection lost', 'Connection lost'), 'Connection lost')
  assert.equal(streamFailureText('a', 'Failure'), 'Failure\n\nPartial response:\na')
})
