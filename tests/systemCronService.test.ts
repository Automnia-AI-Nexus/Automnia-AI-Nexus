import assert from 'node:assert/strict'
import test from 'node:test'
import { createSystemCronService } from '../server/services/runtime/systemCronService'

test('system crontab reads are cached so status polling does not spawn a blocking process each time', () => {
  let now = Date.parse('2026-12-09T12:00:00Z')
  let reads = 0
  const service = createSystemCronService({ platform: 'darwin', now: () => now, readCrontab: () => { reads++; return '# Daily report\n0 9 * * * /usr/bin/report' } })
  const first = service.listJobs()
  now += 8_000
  assert.equal(service.listJobs(), first)
  assert.equal(reads, 1)
  now += 30_000
  const refreshed = service.listJobs()
  assert.equal(reads, 2)
  assert.equal(refreshed[0].startedAt, first[0].startedAt)
  assert.equal(refreshed[0].id, first[0].id)
})
