import assert from 'node:assert/strict'
import test from 'node:test'
import { buildRuntimePolicyPatch, mixedRuntimeFields, type RuntimeDefaultsDraft } from '../src/components/settings/runtimePolicyDraft'

const defaults: RuntimeDefaultsDraft = { heartbeatSeconds: 30, idleTimeoutSeconds: 60, continuous: false, recoveryMode: true, timeoutMinutes: 12, thinkingDefault: 'minimal', fastModeDefault: 'auto', parallelPreferred: false }

test('bulk policy changes preserve differing unedited target values', () => {
  const other = { ...defaults, thinkingDefault: 'high' as const, continuous: true }
  assert.deepEqual([...mixedRuntimeFields([defaults, other])].sort(), ['continuous', 'thinkingDefault'])
  const patch = buildRuntimePolicyPatch({ ...defaults, timeoutMinutes: 5 }, ['timeoutMinutes'])
  assert.deepEqual(patch.heartbeat, {})
  assert.deepEqual(patch.runtimePolicy, { timeoutSeconds: 7200 })
  assert.deepEqual({ thinkingDefault: other.thinkingDefault, ...patch.runtimePolicy }, { thinkingDefault: 'high', timeoutSeconds: 7200 })
  assert.deepEqual(buildRuntimePolicyPatch(defaults, []), { heartbeat: {}, runtimePolicy: {} })
})

test('explicit runtime replacement includes every field and bounds durations', () => {
  const patch = buildRuntimePolicyPatch({ ...defaults, heartbeatSeconds: 5000, timeoutMinutes: 2000 }, Object.keys(defaults) as Array<keyof RuntimeDefaultsDraft>)
  assert.equal(patch.heartbeat.tickIntervalMs, 1_800_000)
  assert.equal(patch.runtimePolicy.timeoutSeconds, 86400)
  assert.equal(patch.runtimePolicy.thinkingDefault, 'minimal')
})

import { durationLabel, minutesText, readMinutes } from '../src/components/settings/durationInput'

test('minutes and m:ss round-trip older timers without rounding, including fractional intervals', () => {
  for (const seconds of [0.25, 1, 4.2, 30, 40, 60, 90, 900, 1800]) {
    assert.equal(readMinutes(minutesText(seconds)), seconds)
    assert.equal(buildRuntimePolicyPatch({ ...defaults, heartbeatSeconds: seconds }, ['heartbeatSeconds']).heartbeat.tickIntervalMs, seconds * 1000)
  }
  assert.equal(readMinutes('1,5'), 90)
  assert.equal(readMinutes('1.5'), 90)
  assert.equal(readMinutes('5'), 300)
  assert.equal(durationLabel(7200000), '2 hr')
  assert.equal(durationLabel(90000), '1:30')
  for (const bad of ['', '-1', '0:65', '2:4', '1.2.3']) assert.ok(Number.isNaN(readMinutes(bad)))
})
