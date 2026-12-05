const test = require('node:test')
const assert = require('node:assert/strict')
const { createLatestScheduler } = require('../electron/latest-scheduler.cjs')

test('pointer updates coalesce to the latest position and can be cancelled', async () => {
  const applied = []
  const scheduler = createLatestScheduler((value) => applied.push(value), 5)
  scheduler.push(1)
  scheduler.push(2)
  scheduler.push(3)
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.deepEqual(applied, [3])
  scheduler.push(4)
  scheduler.cancel()
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.deepEqual(applied, [3])
})
