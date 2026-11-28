import assert from 'node:assert/strict'
import test from 'node:test'
import { GoogleSessionLoginCache } from '../server/services/auth/googleSessionLoginCache'

test('Google login token cache keeps the most recently used results within its entry limit', () => {
  const now = 0
  const cache = new GoogleSessionLoginCache(2, 30_000, () => now)
  const first = { token: 'session-token-1', account: { email: 'one@example.test' } }
  const second = { token: 'session-token-2', account: { email: 'two@example.test' } }
  const third = { token: 'session-token-3', account: { email: 'three@example.test' } }

  cache.set('one', first)
  cache.set('two', second)
  assert.equal(cache.get('one'), first)
  cache.set('three', third)

  assert.equal(cache.size, 2)
  assert.equal(cache.get('one'), first)
  assert.equal(cache.get('two'), undefined)
  assert.equal(cache.get('three'), third)
})

test('Google login token cache expires results at the OAuth terminal retention boundary', () => {
  let now = 10_000
  const cache = new GoogleSessionLoginCache(64, 30_000, () => now)
  cache.set('session', { token: 'session-token', account: { email: 'user@example.test' } })
  assert.equal(cache.size, 1)

  now += 30_000
  assert.equal(cache.get('session'), undefined)
  assert.equal(cache.size, 0)
})

test('concurrent terminal OAuth polls share one login result', async () => {
  const cache = new GoogleSessionLoginCache(2, 30_000, () => 0)
  const value = { token: 'shared-session-token', account: { id: 'account' } }
  let calls = 0
  let release: ((value: typeof value) => void) | undefined
  const create = () => {
    calls += 1
    return new Promise<typeof value>((resolve) => { release = resolve })
  }

  const first = cache.getOrCreate('session', create)
  const second = cache.getOrCreate('session', create)
  await Promise.resolve()
  assert.equal(calls, 1)
  release?.(value)

  assert.equal(await first, value)
  assert.equal(await second, value)
  assert.equal(cache.get('session'), value)
})

test('an incomplete OAuth login result is not cached and can be retried', async () => {
  const cache = new GoogleSessionLoginCache(2, 30_000, () => 0)
  assert.equal(await cache.getOrCreate('session', () => undefined), undefined)

  const value = { token: 'retry-session-token', account: { id: 'account' } }
  assert.equal(await cache.getOrCreate('session', () => value), value)
  assert.equal(cache.get('session'), value)
})

test('a failed OAuth login clears its in-flight entry so a later poll can retry', async () => {
  const cache = new GoogleSessionLoginCache(2, 30_000, () => 0)
  await assert.rejects(cache.getOrCreate('session', async () => { throw new Error('temporary account outage') }), /temporary account outage/)

  const value = { token: 'recovered-session-token', account: { id: 'account' } }
  assert.equal(await cache.getOrCreate('session', () => value), value)
  assert.equal(cache.get('session'), value)
})
