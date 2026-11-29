import assert from 'node:assert/strict'
import test from 'node:test'
import { createLatestValueScheduler } from '../src/utils/latestValueScheduler'

test('latest-value scheduler keeps only the newest pending stream update', () => {
  const callbacks: Array<() => void> = []
  const applied: string[] = []
  const scheduler = createLatestValueScheduler((value: string) => applied.push(value), {
    schedule: (callback) => {
      callbacks.push(callback)
      return callbacks.length
    },
  })

  scheduler.push('a')
  scheduler.push('ab')
  scheduler.push('abc')
  assert.equal(callbacks.length, 1)
  assert.deepEqual(applied, [])

  callbacks.shift()?.()
  assert.deepEqual(applied, ['abc'])
})

test('latest-value scheduler flushes a terminal value immediately and cancels stale work', () => {
  const callbacks: Array<() => void> = []
  const cancelled: unknown[] = []
  const applied: string[] = []
  let nextHandle = 0
  const scheduler = createLatestValueScheduler((value: string) => applied.push(value), {
    schedule: (callback) => {
      callbacks.push(callback)
      nextHandle += 1
      return nextHandle
    },
    cancel: (handle) => cancelled.push(handle),
  })

  scheduler.push('partial')
  scheduler.flush()
  assert.deepEqual(applied, ['partial'])
  assert.deepEqual(cancelled, [1])
  callbacks.shift()?.()
  assert.deepEqual(applied, ['partial'])

  scheduler.push('discard-me')
  scheduler.cancel()
  callbacks.shift()?.()
  assert.deepEqual(applied, ['partial'])
  assert.deepEqual(cancelled, [1, 2])
})
