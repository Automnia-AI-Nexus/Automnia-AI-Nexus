import assert from 'node:assert/strict'
import test from 'node:test'
import { createMissionProjectionFence } from '../src/store/missionProjectionFence'

test('mission projection fence rejects stale polls after stop and older overlapping reads', () => {
  const fence = createMissionProjectionFence()
  const pollGeneration = fence.currentPollingGeneration()
  const stalePoll = fence.beginRequest()

  fence.invalidate()
  assert.equal(fence.isCurrent(stalePoll, pollGeneration), false)

  const currentGeneration = fence.currentPollingGeneration()
  const earlierRead = fence.beginRequest()
  const latestRead = fence.beginRequest()
  assert.equal(fence.isCurrent(earlierRead, currentGeneration), false)
  assert.equal(fence.isCurrent(latestRead, currentGeneration), true)
})

test('mission projection poll gate prevents same-generation overlap and preserves a newer gate', () => {
  const fence = createMissionProjectionFence()
  const firstGeneration = fence.currentPollingGeneration()

  assert.equal(fence.beginPoll(firstGeneration), true)
  assert.equal(fence.beginPoll(firstGeneration), false)

  fence.invalidate()
  const nextGeneration = fence.currentPollingGeneration()
  assert.equal(fence.beginPoll(nextGeneration), true, 'a new mission generation can poll while an old read drains')

  fence.endPoll(firstGeneration)
  assert.equal(fence.beginPoll(nextGeneration), false, 'a stale read finishing must not release the current generation gate')

  fence.endPoll(nextGeneration)
  assert.equal(fence.beginPoll(nextGeneration), true)
})
