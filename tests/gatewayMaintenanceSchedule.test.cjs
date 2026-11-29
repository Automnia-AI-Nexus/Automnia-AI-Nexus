const assert = require('node:assert/strict')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const path = require('node:path')
const test = require('node:test')
const { createGatewayMaintenanceSchedule } = require('../scripts/lib/automnia-gateway-maintenance.cjs')

test('routine OpenClaw retention keeps its next date across launches and advances after a successful pass', (context) => {
  const root = mkdtempSync(path.join(tmpdir(), 'automnia-gateway-maintenance-'))
  context.after(() => rmSync(root, { recursive: true, force: true }))
  let now = Date.parse('2026-11-28T16:00:00Z')
  const month = 30 * 24 * 60 * 60_000
  const firstLaunch = createGatewayMaintenanceSchedule(root, () => now)
  const firstDue = now + month
  assert.equal(firstLaunch.nextAt(), firstDue)
  now += 60_000
  const relaunch = createGatewayMaintenanceSchedule(root, () => now)
  assert.equal(relaunch.nextAt(), firstDue)
  now = firstDue + 50_000
  relaunch.complete()
  assert.equal(createGatewayMaintenanceSchedule(root, () => now).nextAt(), now + month)
})
