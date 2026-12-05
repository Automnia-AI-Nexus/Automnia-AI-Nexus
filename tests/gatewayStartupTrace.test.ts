import assert from 'node:assert/strict'
import test from 'node:test'
import { createGatewayStartupTraceCollector } from '../server/services/gateway/gatewayStartupTrace'

test('startup trace summarizes the longest completed phases with allowlisted metrics only', () => {
  const collector = createGatewayStartupTraceCollector({ nowMs: () => 10_000 })
  collector.ingest('stdout', [
    '[gateway] startup phase: cli.environment.config-recovery starting total=100ms',
    JSON.stringify({
      subsystem: 'gateway',
      message: '[gateway] startup phase: cli.environment.config-recovery completed total=135ms token=secret-fixture',
      rssMb: 1188.5,
      heapUsedMb: 245.2,
      workers: 12,
      workerHeapSamples: 9,
      workerHeapMb: 384.1,
      eventLoopMax: 3125,
    }),
    '[gateway] startup phase: gateway.model-preparation starting total=140ms',
    '[gateway] startup phase: gateway.model-preparation completed total=240ms workers=13',
    '[gateway] startup phase: gateway.channel-startup completed elapsed=2500ms workers=7',
    '[gateway] startup phase: gateway.listener-bind completed durationMs=15 rssMb=1200',
  ].join('\n') + '\n')

  const summary = collector.summary()

  assert.match(summary || '', /gateway\.channel-startup 2\.5s/)
  assert.match(summary || '', /gateway\.model-preparation 100ms/)
  assert.match(summary || '', /RSS 1189 MiB/)
  assert.match(summary || '', /heap 245 MiB/)
  assert.match(summary || '', /12 workers/)
  assert.match(summary || '', /worker heap samples 9\/12/)
  assert.match(summary || '', /event-loop max 3\.1s/)
  assert.doesNotMatch(summary || '', /secret-fixture|token=/i)
  assert.doesNotMatch(summary || '', /gateway\.listener-bind/)
})

test('startup trace detects a marker split across chunks and derives elapsed time from process totals', () => {
  let now = 1_000
  const collector = createGatewayStartupTraceCollector({ nowMs: () => now })
  collector.ingest('stderr', '[gateway] startup pha')
  collector.ingest('stderr', 'se: cli.environment.imports starting total=75ms\n')
  now += 40
  collector.ingest('stderr', '[gateway] startup phase: cli.environment.imports completed total=115ms rssMb=1.5\n')

  assert.match(collector.summary() || '', /cli\.environment\.imports 40ms/)
})
