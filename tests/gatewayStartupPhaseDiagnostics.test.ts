import assert from 'node:assert/strict'
import test from 'node:test'
import { gatewayStartupPhaseDiagnostics } from '../server/services/runtime/gatewayStartupPhaseDiagnostics'

test('startup phase diagnostics rank the latest current-start metrics and keep only allowlisted evidence', () => {
  const diagnostics = gatewayStartupPhaseDiagnostics([
    {
      timestamp: '2026-06-30T11:59:40.000Z',
      message: 'OpenClaw startup phase summary (top 1; nested timings can overlap): stale.phase 20s; outcome=ready',
    },
    {
      timestamp: '2026-06-30T11:59:58.000Z',
      message: 'OpenClaw startup phase summary (top 3; nested timings can overlap): plugin.load 800ms · RSS 1,164 MiB · 12 workers | sqlite.open 2.5s · worker heap 23 MiB | config.validate 1.2s · failed · token=secret-startup-evidence; outcome=health-confirmed',
    },
  ], {
    startupStartedAt: '2026-06-30T11:59:50.000Z',
    redactSensitiveText: (value) => value.replace(/secret-[a-z0-9-]+/giu, '[redacted]'),
  })

  assert.deepEqual(diagnostics, {
    timestamp: '2026-06-30T11:59:58.000Z',
    outcome: 'health-confirmed',
    phases: [
      { phase: 'sqlite.open', durationMs: 2500, status: 'completed', metrics: ['worker heap 23 MiB'] },
      { phase: 'config.validate', durationMs: 1200, status: 'failed', metrics: [] },
      { phase: 'plugin.load', durationMs: 800, status: 'completed', metrics: ['RSS 1,164 MiB', '12 workers'] },
    ],
  })
  assert.equal(JSON.stringify(diagnostics).includes('secret-startup-evidence'), false)
})

test('startup phase diagnostics reject raw output, malformed phases, and unreasonable durations', () => {
  const phaseSummary = 'OpenClaw startup phase summary (top 1; nested timings can overlap): sqlite.open 2.5s; outcome=ready'
  assert.equal(gatewayStartupPhaseDiagnostics([
    { timestamp: '2026-06-30T12:00:00.000Z', message: phaseSummary },
  ]), null, 'a persisted summary without the current startup boundary must not be treated as current')

  assert.equal(gatewayStartupPhaseDiagnostics([
    { timestamp: '2026-06-30T12:00:00.000Z', message: 'raw Gateway output: apiKey=secret-value' },
    { timestamp: '2026-06-30T12:00:01.000Z', message: 'OpenClaw startup phase summary (top 1; nested timings can overlap): unsafe phase 120m' },
  ]), null)

  const bounded = gatewayStartupPhaseDiagnostics([
    {
      timestamp: '2026-06-30T12:00:02.000Z',
      message: 'OpenClaw startup phase summary (top 1; nested timings can overlap): sqlite.open 2.5s · RSS 1,000,000,001 MiB; outcome=ready',
    },
  ], { startupStartedAt: '2026-06-30T12:00:00.000Z' })
  assert.deepEqual(bounded?.phases[0].metrics, [])
})
