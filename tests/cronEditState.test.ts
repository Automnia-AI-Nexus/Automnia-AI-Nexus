import assert from 'node:assert/strict'
import test from 'node:test'
import type { RuntimeCronJob } from '../src/hooks/useRuntimeStatus'
import { buildCronEditPatch, editableCronValue, toLocalDateTimeInput } from '../src/components/monitor/cronEditState'

const job: RuntimeCronJob = { id: 'shift-a', cronId: 'cron-a', name: 'Morning report', agent: 'reporter', every: '15m', scheduleKind: 'every', scheduleLabel: '15m', durationMinutes: 60, startedAt: '2026-12-09T10:00:00Z', message: 'Prepare the report.', source: 'openclaw' }
const draft = { name: job.name, kind: 'every' as const, schedule: '15m', timezone: '', message: job.message }

test('scheduled model changes distinguish inheritance from an unchanged selection', () => {
  const saved = { ...job, payloadKind: 'agentTurn', model: 'provider/first' }
  assert.deepEqual(buildCronEditPatch(saved, { ...draft, model: saved.model }).patch, {})
  assert.deepEqual(buildCronEditPatch(saved, { ...draft, model: 'provider/second' }).patch, { model: 'provider/second' })
  assert.deepEqual(buildCronEditPatch(saved, { ...draft, model: '' }).patch, { model: null })
  assert.deepEqual(buildCronEditPatch(job, { ...draft, model: '' }).patch, {})
  for (const payloadKind of ['systemEvent', 'command', 'script']) {
    assert.deepEqual(buildCronEditPatch({ ...saved, payloadKind }, { ...draft, model: 'provider/second' }).patch, {})
  }
})

test('renaming and editing instructions never resubmit unchanged timing', () => {
  assert.deepEqual(buildCronEditPatch(job, draft).patch, {})
  assert.deepEqual(buildCronEditPatch(job, { ...draft, name: 'Weekly report' }).patch, { name: 'Weekly report' })
  assert.deepEqual(buildCronEditPatch(job, { ...draft, message: 'Prepare the full report.' }).patch, { message: 'Prepare the full report.', messageMode: 'message' })
})

test('cron editor preserves system-event payloads even when session metadata is absent', () => {
  const result = buildCronEditPatch({ ...job, payloadKind: 'systemEvent' }, { ...draft, message: 'Read the instructions.' })
  assert.equal(result.patch.messageMode, 'system-event')
  assert.equal(buildCronEditPatch({ ...job, payloadKind: 'agentTurn', session: 'main' }, { ...draft, message: 'Read the instructions.' }).patch.messageMode, 'message')
})

test('cron editor validates interval bounds, timezone, and future one-shot timing', () => {
  assert.match(buildCronEditPatch(job, { ...draft, schedule: '0m' }).error, /interval/u)
  assert.match(buildCronEditPatch(job, { ...draft, kind: 'cron', schedule: '99 * * * *' }).error, /minute/u)
  assert.match(buildCronEditPatch(job, { ...draft, kind: 'cron', schedule: '0 9 * * *', timezone: 'Not/AZone' }).error, /timezone/u)
  assert.deepEqual(buildCronEditPatch(job, { ...draft, kind: 'cron', schedule: '0 9 * * *', timezone: 'America/New_York' }).patch, { scheduleKind: 'cron', schedule: '0 9 * * *', timezone: 'America/New_York' })
  assert.match(buildCronEditPatch(job, { ...draft, kind: 'at', schedule: '2026-12-08T09:00:00Z' }, Date.parse('2026-12-09T00:00:00Z')).error, /future/u)
})

test('one-shot and human-readable intervals are editable without replacing their schedule type', () => {
  assert.equal(editableCronValue({ ...job, every: 'Every 15 minutes', scheduleLabel: undefined }), '15m')
  assert.equal(editableCronValue({ ...job, scheduleKind: 'at', scheduleLabel: 'once', nextRunAt: '2026-12-10T14:00:00Z' }), '2026-12-10T14:00:00Z')
  assert.match(toLocalDateTimeInput('2026-12-10T14:00:00Z'), /^\d{4}-\d\d-\d\dT\d\d:\d\d$/u)
  assert.equal(toLocalDateTimeInput('invalid'), '')
})

test('command payloads stay intact when editing a schedule', () => {
  const result = buildCronEditPatch({ ...job, payloadKind: 'command' }, { ...draft, message: '', schedule: '1h' })
  assert.equal(result.error, '')
  assert.deepEqual(result.patch, { scheduleKind: 'every', schedule: '1h' })
})

test('interval editor accepts minutes and clocks without resetting an unchanged legacy anchor', () => {
  const old = { ...job, scheduleLabel: 'Every 90 seconds' }
  assert.deepEqual(buildCronEditPatch(old, { ...draft, name: 'Renamed', schedule: '1:30' }).patch, { name: 'Renamed' })
  assert.equal(buildCronEditPatch(job, { ...draft, schedule: '5' }).patch.schedule, '5m')
  assert.equal(buildCronEditPatch(job, { ...draft, schedule: '0:45' }).patch.schedule, '45s')
  assert.ok(buildCronEditPatch(job, { ...draft, schedule: '0:74' }).error)
})
