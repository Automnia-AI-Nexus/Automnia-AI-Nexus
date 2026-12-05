import assert from 'node:assert/strict'
import test from 'node:test'
import { createAgentTurnExecutionGuard } from '../server/services/gateway/agentTurnExecutionGuard'

test('active agent turn work waits until the final overlapping turn finishes', () => {
  const completed: string[] = []
  const guard = createAgentTurnExecutionGuard((work) => work.forEach((run) => run()))
  const finishFirst = guard.begin()
  const finishSecond = guard.begin()

  assert.equal(guard.isActive(), true)
  assert.equal(guard.defer(() => completed.push('config-write')), true)

  finishFirst()
  assert.equal(guard.isActive(), true)
  assert.deepEqual(completed, [])

  finishSecond()
  assert.equal(guard.isActive(), false)
  assert.deepEqual(completed, ['config-write'])
})

test('agent turn release is idempotent and work submitted while idle is not deferred', () => {
  const batches: number[][] = []
  const guard = createAgentTurnExecutionGuard((work) => batches.push(work.length))
  const finish = guard.begin()
  assert.equal(guard.defer(() => undefined), true)

  finish()
  finish()

  assert.equal(guard.isActive(), false)
  assert.deepEqual(batches, [1])
  assert.equal(guard.defer(() => undefined), false)
})
