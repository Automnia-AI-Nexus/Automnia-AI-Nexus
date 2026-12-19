import assert from 'node:assert/strict'
import test from 'node:test'
import { runOutcomeLabel, stoppedReplyText } from '../src/utils/runOutcome'

test('run labels distinguish termination, policy blocks and provider failures', () => {
  for (const [kind, label] of [['aborted', 'Cancelled'], ['cancelled', 'Cancelled'], ['timeout', 'Timed out'], ['provider_forbidden', 'Blocked'], ['auth_missing', 'Blocked'], ['rate_limit', 'Blocked'], ['gateway_disconnect', 'Failed'], ['unknown', 'Failed']]) {
    assert.equal(runOutcomeLabel({ ok: false, failureKind: kind }), label)
  }
  assert.equal(runOutcomeLabel({ ok: true, failureKind: 'timeout' }), 'Complete')
  assert.equal(runOutcomeLabel({ ok: false, streaming: true }), 'Working')
})

test('stopping hides transport chatter and keeps partial output and useful reasons', () => {
  for (const message of ['Aborted', 'Error: gateway chat run aborted', 'Stopped by user.', 'AbortError: This operation was aborted', 'Agent turn was cancelled from Command Console. OpenClaw was asked to abort the active run.']) {
    assert.equal(stoppedReplyText(message), '')
    assert.equal(stoppedReplyText(message + '\n\nPartial response:\nDraft so far'), 'Draft so far')
  }
  assert.equal(stoppedReplyText('The build aborted before saving.'), 'The build aborted before saving.')
})
