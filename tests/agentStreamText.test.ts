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

test('an interrupted turn keeps the error and real partial answer without repeating recorded progress', () => {
  const first = 'I will inspect the workspace.'
  const second = 'I will check the test results.'
  const activity = [{ type: 'message.block', label: first }, { type: 'message.block', label: second }]
  assert.equal(streamFailureText(`${first}\n${second}`, 'No final answer was returned.', activity), 'No final answer was returned.')
  assert.equal(streamFailureText(`${first}\n${second}\n\nThe tests passed`, 'Connection lost', activity), 'Connection lost\n\nPartial response:\nThe tests passed')
  assert.equal(streamFailureText('Unrecorded partial answer', 'Connection lost', activity), 'Connection lost\n\nPartial response:\nUnrecorded partial answer')
})
