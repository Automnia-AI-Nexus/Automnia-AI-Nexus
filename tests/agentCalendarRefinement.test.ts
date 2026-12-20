import test from 'node:test'
import assert from 'node:assert/strict'
import { calendarRange, dayKey, daySlots, HOUR_MS, localSlot, monthDays, repeatExpression, runDates } from '../src/components/monitor/agentCalendarDates'
import { migrationNoticeDue } from '../src/components/layout/migrationNotice'
import { buildOpenClawPreferencesPatch, preserveToolToggles, readOpenClawPreferences } from '../server/services/agents/openClawPreferences'

test('local days contain the actual schedulable hours at both DST changes', () => {
  const previous = process.env.TZ
  process.env.TZ = 'America/New_York'
  try {
    const spring = daySlots(new Date(2026, 2, 8))
    assert.equal(spring.length, 23)
    assert.equal(localSlot('2026-03-08', '02:15'), null)
    const autumn = daySlots(new Date(2026, 10, 1))
    assert.equal(autumn.length, 25)
    assert.deepEqual(calendarRange(autumn, 2, 1, [+autumn[2], +autumn[0]], false, +autumn[0]), [+autumn[1], +autumn[2]])
    assert.equal(autumn[1].getHours(), autumn[2].getHours())
    assert.equal(+autumn[2] - +autumn[1], HOUR_MS)
    assert.equal(dayKey(autumn.at(-1)!), '2026-11-01')
  } finally {
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  }
})

test('month grid contains a whole leap month and adjacent full weeks', () => {
  const days = monthDays(new Date(2028, 1, 29))
  assert.equal(days.filter(day => day.getMonth() === 1).length, 29)
  assert.equal(days[0].getDay(), 0)
  assert.equal(days.at(-1)!.getDay(), 6)
})

for (const [key, expected] of Object.entries({
  daily: '15 9 * * *', hourly: '15 * * * *', weekly: '15 9 * * 5',
  weekdays: '15 9 * * 1-5', weekends: '15 9 * * 0,6', monthly: '15 9 11 * *',
})) test(key + ' calendar repeat', () => {
  assert.equal(repeatExpression(key, '09:15', '2026-12-11'), expected)
  assert.equal(repeatExpression(key, '24:60', '2026-12-11'), '')
})

test('interval projection clips both ends, omits stopped jobs and respects expiry', () => {
  const start = Date.parse('2026-12-11T12:00:00Z')
  const job = { scheduleKind: 'every', every: '15m', nextRunAt: '2026-12-10T08:00:00Z', endsAt: '2026-12-11T12:45:00Z' }
  const project = (status: string) => runDates({ ...job, status } as Parameters<typeof runDates>[0], start, start + HOUR_MS)
  assert.deepEqual(project('active').map(date => date.getUTCMinutes()), [0, 15, 30])
  for (const status of ['paused','disabled','stopped','completed','ended']) assert.deepEqual(project(status), [])
})

test('monthly migration banner survives bad dates and clock corrections', () => {
  const now = Date.now()
  assert.ok(migrationNoticeDue(NaN, now))
  assert.ok(migrationNoticeDue(now + 1, now))
  assert.ok(!migrationNoticeDue(now - 29 * 24 * HOUR_MS, now))
  assert.ok(migrationNoticeDue(now - 30 * 24 * HOUR_MS, now))
})

test('preference bounds and types apply to every allowlisted option', () => {
  const fields = readOpenClawPreferences({})
  assert.equal(new Set(fields.map(field => field.path)).size, fields.length)
  assert.ok(fields.length >= 72)
  for (const { path, min, max, options, channel } of fields) {
    if (channel) {
      const id = channel === 'telegram' || channel === 'discord' ? '123456789' : 'sender-123'
      const patch = buildOpenClawPreferencesPatch({ [path]: id })
      assert.ok(patch)
      assert.equal(readOpenClawPreferences(patch).find(field => field.path === path)?.value, id)
      assert.ok(buildOpenClawPreferencesPatch({ [path]: '' }))
      for (const value of [false, true, null, '*', 'name:someone']) {
        assert.equal(buildOpenClawPreferencesPatch({ [path]: value }), null)
      }
      continue
    }
    if (options) {
      for (const value of [...Object.keys(options), null]) {
        const patch = buildOpenClawPreferencesPatch({ [path]: value })
        assert.ok(patch)
        assert.equal(readOpenClawPreferences(patch).find(field => field.path === path)?.value, value)
      }
      for (const value of ['__proto__', 'constructor', '', 'unknown', true, 1]) {
        assert.equal(buildOpenClawPreferencesPatch({ [path]: value }), null)
      }
      continue
    }
    for (const value of [min ?? false, max ?? true, null]) assert.ok(buildOpenClawPreferencesPatch({ [path]: value }))
    for (const value of min === undefined ? [0, 1] : [min - 1, max! + 1, true, min + .5]) {
      assert.equal(buildOpenClawPreferencesPatch({ [path]: value }), null)
    }
  }
  assert.equal(buildOpenClawPreferencesPatch({ 'tools.unlisted': true }), null)
})

test('changing tool limits leaves explicit shorthand policy intact', () => {
  const config = { tools: { swarm: false, toolSearch: true } }
  const fields = readOpenClawPreferences(config)
  assert.equal(fields.find(field => field.path === 'tools.swarm.enabled')?.value, false)
  const patch = buildOpenClawPreferencesPatch({ 'tools.swarm.maxConcurrent': 3, 'tools.toolSearch.maxSearchLimit': 5 })!
  assert.deepEqual(preserveToolToggles(patch, config), { tools: { swarm: { enabled: false, maxConcurrent: 3 }, toolSearch: { enabled: true, maxSearchLimit: 5 } } })
})

test('calendar drag selects in both directions, keeps disjoint dates and skips the past', () => {
  const days = monthDays(new Date(2028, 1, 12))
  const now = +days[6] + HOUR_MS
  assert.deepEqual(calendarRange(days, 9, 4, [+days[15]], true, now), [...days.slice(6, 10), days[15]].map(Number))
  assert.deepEqual(calendarRange(days, 6, 9, [+days[8]], true, now), days.slice(6, 10).map(Number))
  assert.deepEqual(calendarRange(days, 0, 3, [], true, now), [])
})
