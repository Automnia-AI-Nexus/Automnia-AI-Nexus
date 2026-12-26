import assert from 'node:assert/strict'
import test from 'node:test'
import { useNexusStore } from '../src/store/nexusStore'

function send(run: string, event: string, fields: Record<string, unknown> = {}) {
  useNexusStore.getState().ingestClawTalkConsoleEvent({
    source: 'clawtalk', clawTalkRunId: run, agentId: 'main', event, ...fields,
  })
}

function response(run: string) {
  const entry = useNexusStore.getState().agentResponses.find((item) => item.id === `clawtalk:${run}`)
  assert.ok(entry, `missing response for ${run}`)
  return entry
}

test('raw ClawTalk error and final retain buffered partial output once', () => {
  const run = 'partial-error-regression'
  send(run, 'delta', { text: 'An answer ' })
  send(run, 'delta', { text: 'in progress' })
  send(run, 'error', { message: 'Connection lost' })
  assert.equal(response(run).response, 'Connection lost\n\nPartial response:\nAn answer in progress')
  assert.equal(response(run).ok, false)
  assert.equal(response(run).streaming, false)
  send(run, 'final', { ok: false, reply: 'Connection lost' })
  assert.equal(response(run).response, 'Connection lost\n\nPartial response:\nAn answer in progress')
})

test('raw failed final alone retains partial output and exposes the failure', () => {
  const run = 'partial-final-regression'
  send(run, 'delta', { text: 'Useful work' })
  send(run, 'final', { ok: false, reply: 'Output limit reached' })
  assert.equal(response(run).response, 'Output limit reached\n\nPartial response:\nUseful work')
  assert.equal(response(run).ok, false)
})

test('failures without partial text and absolute failure snapshots remain readable', () => {
  send('empty-failure-regression', 'error', { message: 'Authentication required' })
  assert.equal(response('empty-failure-regression').response, 'Authentication required')

  send('separate-detail-regression', 'error', { text: 'Already generated', error: 'Connection lost' })
  assert.equal(response('separate-detail-regression').response, 'Connection lost\n\nPartial response:\nAlready generated')

  send('snapshot-failure-regression', 'final', {
    snapshot: true, ok: false, text: 'Partial answer', failureDetail: 'Gateway disconnected',
  })
  assert.equal(response('snapshot-failure-regression').response, 'Gateway disconnected\n\nPartial response:\nPartial answer')
})

test('successful final can replace a failure and resists later failed events', () => {
  const run = 'successful-override-regression'
  send(run, 'delta', { text: 'Partial' })
  send(run, 'error', { message: 'Temporarily unavailable' })
  send(run, 'final', { ok: true, reply: 'Complete answer' })
  assert.equal(response(run).response, 'Complete answer')
  assert.equal(response(run).ok, true)
  send(run, 'error', { message: 'Late disconnect' })
  send(run, 'final', { ok: false, reply: 'Late failure' })
  assert.equal(response(run).response, 'Complete answer')
  assert.equal(response(run).ok, true)
})

test('replayed maintenance frames never update agent chat, while regular jobs and chat remain visible', () => {
  const before = useNexusStore.getState().agentResponses
  const name = 'Memory Dreaming Promotion'
  const entry = {
    id: 'cron:dream:1', agentId: 'main', job: { source: 'Cron' as const, name },
    prompt: name, response: 'Done', ok: true, timestamp: new Date().toISOString(), durationMs: 20,
  }
  const frame = { source: 'agent-job', event: 'job', agentId: entry.agentId }
  const ingest = useNexusStore.getState().ingestClawTalkConsoleEvent
  ingest({ ...frame, entry: { ...entry, streaming: true } })
  ingest({ ...frame, entry })
  assert.equal(useNexusStore.getState().agentResponses, before)
  ingest({ ...frame, entry: { ...entry, id: 'cron:report:1', job: { source: 'Cron', name: 'Weekly report' } } })
  assert.ok(useNexusStore.getState().agentResponses.some(row => row.id === 'cron:report:1'))
  send('dream-discussion', 'final', { prompt: name, reply: name, ok: true })
  assert.equal(response('dream-discussion').response, name)
})
