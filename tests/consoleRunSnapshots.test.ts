import assert from 'node:assert/strict'
import test from 'node:test'
import { ConsoleRunSnapshots } from '../server/services/agents/consoleRunSnapshots'

const frame = (event: string, extra: Record<string, unknown> = {}) => ({
  id: crypto.randomUUID(), responseId: 'message-1', clawTalkRunId: 'run-1',
  agentId: 'architect', timestamp: '2026-09-08T01:00:00Z', event, ...extra,
})

test('reload restores quiet active turns and complete text beyond the event ring', () => {
  const cache = new ConsoleRunSnapshots()
  cache.record(frame('start', { prompt: 'Build it' }))
  for (let i = 0; i < 350; i++) cache.record(frame('delta', { text: 'hello ' }))
  cache.record(frame('status', { message: 'Running tests', label: 'Testing' }))
  const [restored] = cache.values()
  assert.equal(restored.text, 'hello '.repeat(350))
  assert.equal(restored.prompt, 'Build it')
  assert.equal(restored.progressText, 'Running tests')
  assert.equal(restored.label, 'Testing')
  assert.equal(restored.snapshot, true)
  assert.equal(restored.responseId, 'message-1')
})

test('absolute snapshots make repeated reconnects idempotent and preserve compacted finals', () => {
  const cache = new ConsoleRunSnapshots()
  cache.record(frame('delta', { text: 'old' }))
  const replacement = cache.record(frame('delta', { text: 'Full reply', replace: true }))
  assert.equal(replacement.text, 'Full reply')
  cache.record(frame('final', { reply: 'Full…', sseCompacted: true, ok: true }))
  assert.equal(cache.values()[0].text, 'Full reply')
  assert.deepEqual(cache.values(), cache.values())
  assert.equal(cache.values()[0].event, 'final')
})

test('late progress cannot revive completed or stopped runs on reconnect', () => {
  for (const event of ['final', 'error']) {
    const cache = new ConsoleRunSnapshots()
    cache.record(frame('start'))
    cache.record(frame(event, { message: 'Stopped', ok: false }))
    const late = cache.record(frame('status', { message: 'Working' }))
    assert.equal(late.event, event)
    assert.equal(cache.values()[0].event, event)
    assert.equal(cache.values()[0].text, 'Stopped')
  }
})

test('failed terminal events retain streamed text and their reason for reconnect', () => {
  const cache = new ConsoleRunSnapshots()
  cache.record(frame('delta', { text: 'Partial answer' }))
  cache.record(frame('error', { message: 'Gateway disconnected', failureKind: 'gateway_disconnect' }))
  cache.record(frame('final', { ok: false, reply: 'Gateway disconnected' }))
  const [snapshot] = cache.values()
  assert.equal(snapshot.text, 'Partial answer')
  assert.equal(snapshot.failureDetail, 'Gateway disconnected')
  assert.equal(snapshot.event, 'final')
  assert.equal(snapshot.ok, false)
})

test('a failed turn without partial text still shows its error', () => {
  const cache = new ConsoleRunSnapshots()
  cache.record(frame('error', { message: 'Authentication required' }))
  assert.equal(cache.values()[0].text, 'Authentication required')
  assert.equal(cache.values()[0].failureDetail, 'Authentication required')
})

test('a later successful final clears stale failure details', () => {
  const cache = new ConsoleRunSnapshots()
  cache.record(frame('delta', { text: 'Partial' }))
  cache.record(frame('error', { message: 'Temporarily unavailable', failureKind: 'gateway_disconnect' }))
  cache.record(frame('final', { ok: true, reply: 'Completed' }))
  assert.equal(cache.values()[0].text, 'Completed')
  assert.equal(cache.values()[0].failureDetail, undefined)
  assert.equal(cache.values()[0].failureKind, undefined)
})

test('late failure cannot overwrite a confirmed successful final', () => {
  const cache = new ConsoleRunSnapshots()
  cache.record(frame('final', { ok: true, reply: 'Completed' }))
  cache.record(frame('error', { message: 'Late disconnect', failureKind: 'gateway_disconnect' }))
  cache.record(frame('final', { ok: false, reply: 'Late failure' }))
  assert.equal(cache.values()[0].event, 'final')
  assert.equal(cache.values()[0].ok, true)
  assert.equal(cache.values()[0].text, 'Completed')
})

test('retention evicts completed turns while preserving active runs and clear respects agent scope', () => {
  const cache = new ConsoleRunSnapshots(2)
  cache.record(frame('start'))
  for (let i = 0; i < 4; i++) cache.record(frame('final', { responseId: `done-${i}`, agentId: 'other', reply: 'Done' }))
  assert.equal(cache.values().length, 3)
  assert.equal(cache.values()[0].responseId, 'message-1')
  cache.clear('architect')
  assert.equal(cache.values().length, 2)
  cache.clear()
  assert.equal(cache.values().length, 0)
})

test('active snapshot retention is bounded and updates refresh least-recently-used order', () => {
  const cache = new ConsoleRunSnapshots(2, 2)
  cache.record(frame('start', { responseId: 'active-1', clawTalkRunId: 'run-1' }))
  cache.record(frame('start', { responseId: 'active-2', clawTalkRunId: 'run-2' }))
  cache.record(frame('status', { responseId: 'active-1', clawTalkRunId: 'run-1', message: 'Still running' }))
  cache.record(frame('start', { responseId: 'active-3', clawTalkRunId: 'run-3' }))

  assert.deepEqual(cache.values().map((run) => run.responseId), ['active-1', 'active-3'])
  assert.equal(cache.values().length, 2)
})
