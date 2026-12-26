import assert from 'node:assert/strict'
import test from 'node:test'
import { editGatewayCronJob } from '../server/services/runtime/cronJobEdit'

const schedule = { kind: 'cron', expr: '0 8 * * *', tz: 'UTC', staggerMs: 0 }
function client(kind = 'agentTurn', revision = 'rev', declarationKey = '') {
  const calls: unknown[] = []
  return {
    calls,
    request: async (method: string, params?: unknown) => {
      calls.push({ method, params })
      if (method === 'cron.get') return {
        id: 'existing', configRevision: revision, declarationKey, enabled: false, schedule,
        payload: { kind, toolsAllow: ['read'] }, delivery: { mode: 'announce' },
      }
      assert.equal(method, 'cron.update')
    },
  }
}

test('existing job edits preserve delivery, timing, paused state and tool restrictions', async () => {
  for (const kind of ['agentTurn', 'systemEvent']) {
    const api = client(kind)
    const message = '- first line\nsecond line'
    await editGatewayCronJob(api, 'existing', { message })
    const payload = kind === 'agentTurn' ? { kind, message } : { kind, text: message }
    assert.deepEqual(api.calls, [
      { method: 'cron.get', params: { id: 'existing' } },
      { method: 'cron.update', params: { id: 'existing', expectedConfigRevision: 'rev', patch: { payload } } },
    ])
  }
})

test('explicit rescheduling enables the same job without changing delivery or tool access', async () => {
  const api = client()
  const at = new Date(Date.now() + 3_600_000).toISOString()
  await editGatewayCronJob(api, 'existing', { scheduleKind: 'at', schedule: at, resume: true })
  assert.deepEqual(api.calls[1], { method: 'cron.update', params: {
    id: 'existing', expectedConfigRevision: 'rev', patch: { enabled: true, schedule: { kind: 'at', at } },
  } })
  await assert.rejects(editGatewayCronJob(api, 'existing', { scheduleKind: 'at', schedule: '2000-01-01', resume: true }), /future/)
})

test('timezone changes preserve the live expression and stagger', async () => {
  const api = client()
  await editGatewayCronJob(api, 'existing', { timezone: 'America/New_York' })
  assert.deepEqual(api.calls[1], { method: 'cron.update', params: {
    id: 'existing', expectedConfigRevision: 'rev', patch: { schedule: { ...schedule, tz: 'America/New_York' } },
  } })
})

test('model edits send a partial agent payload and can clear just the override', async () => {
  for (const edit of [{ model: 'provider/new' }, { model: null }, { model: 'provider/new', message: 'New instructions' }]) {
    const api = client()
    await editGatewayCronJob(api, 'existing', edit)
    assert.deepEqual(api.calls[1], { method: 'cron.update', params: {
      id: 'existing', expectedConfigRevision: 'rev', patch: { payload: { kind: 'agentTurn', ...edit } },
    } })
  }
  for (const kind of ['systemEvent', 'command', 'script']) {
    const api = client(kind)
    await assert.rejects(editGatewayCronJob(api, 'existing', { model: 'provider/new' }), /agent runs/)
    assert.equal(api.calls.length, 1)
  }
})

test('unsupported and protected edits fail before sending a mutation', async () => {
  for (const api of [client('script'), client('command'), client('agentTurn', ''), client('agentTurn', 'rev', 'heartbeat:a')]) {
    await assert.rejects(editGatewayCronJob(api, 'existing', { message: 'new instructions' }))
    assert.equal(api.calls.length, 1)
  }
})
