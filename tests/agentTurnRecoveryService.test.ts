import assert from 'node:assert/strict'
import test from 'node:test'
import { markBrowserRelayTurnInterrupted } from '../server/services/agents/agentTurnRecoveryService'

test('an ambiguous browser relay disconnect is surfaced as interrupted without losing the first result', () => {
  const outcome = markBrowserRelayTurnInterrupted({
    stdout: 'The form may have been submitted.',
    stderr: 'gateway closed while waiting for the browser result',
    code: 0,
  }, 'The form may have been submitted.')

  assert.equal(outcome.result.code, 1)
  assert.equal(outcome.result.failureKind, 'interrupted')
  assert.match(outcome.result.stdout, /form may have been submitted/)
  assert.match(outcome.result.stderr, /gateway closed/)
  assert.match(outcome.result.stderr, /did not replay the request/)
  assert.match(outcome.reply, /form may have been submitted/)
  assert.match(outcome.reply, /check the current page before retrying/)
})
