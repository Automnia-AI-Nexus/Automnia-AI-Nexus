import assert from 'node:assert/strict'
import test from 'node:test'
import {
  formatGatewayStartupPhaseDuration,
  gatewayStartupDiagnosis,
  gatewayStartupPhaseLabel,
} from '../src/utils/gatewayStartupPhasePresentation'

test('startup phase presentation keeps the measured diagnosis concise and ranked', () => {
  assert.equal(gatewayStartupDiagnosis({
    timestamp: '2026-06-30T11:59:58.000Z',
    phases: [
      { phase: 'sqlite.open', durationMs: 153_000, status: 'completed', metrics: [] },
      { phase: 'plugin-load', durationMs: 48_000, status: 'completed', metrics: [] },
      { phase: 'config.validate', durationMs: 1_250, status: 'completed', metrics: [] },
    ],
  }), 'Longest phase: Sqlite Open (2 min 33 sec). Next: Plugin Load (48 sec), Config Validate (1 sec).')
})

test('startup phase presentation handles empty phases and subsecond durations', () => {
  assert.equal(gatewayStartupDiagnosis({ timestamp: '', phases: [] }), null)
  assert.equal(formatGatewayStartupPhaseDuration(450), '450 ms')
  assert.equal(gatewayStartupPhaseLabel(''), 'Unknown phase')
})
