import assert from 'node:assert/strict'
import test from 'node:test'
import { acceptActivityEvent, activityTypeForOperationalText, activityTypeFromGatewayFrame } from '../src/store/runtimeActivity'

test('gateway tool frame status maps to the correct activity type', () => {
  assert.equal(activityTypeFromGatewayFrame({ toolName: 'browser', status: 'running' }, 'Opening page', 'progress'), 'tool.started')
  assert.equal(activityTypeFromGatewayFrame({ toolName: 'browser', status: 'failed' }, 'Opening page', 'progress'), 'tool.error')
  assert.equal(activityTypeFromGatewayFrame({}, 'Context compaction started', 'progress'), 'run.compacting_context')
})

test('explicit gateway activity type takes precedence over inferred tool state', () => {
  assert.equal(activityTypeFromGatewayFrame({ activityType: 'approval.pending', toolName: 'browser', status: 'running' }, 'Opening page', 'progress'), 'approval.pending')
})

test('ordinary waiting is not presented as an approval request', () => {
  assert.equal(activityTypeForOperationalText('Waiting for the gateway to reconnect'), 'agent.waiting')
  assert.equal(activityTypeForOperationalText('Waiting for approval'), 'approval.pending')
  assert.equal(activityTypeForOperationalText('Approval required'), 'approval.pending')
})

test('activity deduplication expires repeats and bounds its history', () => {
  const recent = new Map<string, number>()
  assert.equal(acceptActivityEvent(recent, 'first', 0, 2), true)
  assert.equal(acceptActivityEvent(recent, 'first', 1000, 2), false)
  assert.equal(acceptActivityEvent(recent, 'second', 1000, 2), true)
  assert.equal(acceptActivityEvent(recent, 'first', 1600, 2), true)
  assert.equal(acceptActivityEvent(recent, 'third', 1600, 2), true)
  assert.deepEqual([...recent.keys()], ['first', 'third'])
  assert.equal(acceptActivityEvent(recent, 'third', 100, 2), true)
})
