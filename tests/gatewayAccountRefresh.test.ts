import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as tick } from 'node:timers/promises'
import { createGatewayAccountRefresh } from '../server/services/providers/gatewayAccountRefresh'

test('a login during Gateway startup retries before the next turn and usage never delays dispatch', async () => {
  const actions: string[] = []
  const queue = createGatewayAccountRefresh(async () => undefined)
  await queue.changed('login')
  await tick()
  assert.equal(queue.pending(), true)
  const client = { request: async (method: string) => {
    actions.push(method)
    if (method === 'models.authStatus') return new Promise(() => {})
    return { refreshed: true }
  } }
  await Promise.all([queue.beforeTurn(client), queue.beforeTurn(client)])
  assert.equal(queue.pending(), false)
  assert.deepEqual(actions, ['models.authRefresh'])
  await queue.beforeTurn(client)
  assert.equal(actions.length, 1)
})

test('a superseded refresh cannot complete a newer switch or publish the wrong account', async () => {
  const actions: string[] = []
  let release!: () => void
  const first = new Promise<void>(resolve => { release = resolve })
  const client = { request: async (method: string, params: unknown) => {
    if (method === 'models.authStatus') throw new Error('quota lookup unavailable')
    actions.push((params as { operation: string }).operation)
    if (actions.length === 1) await first
    return { refreshed: true }
  } }
  const queue = createGatewayAccountRefresh(async () => client)
  await queue.changed('login')
  await tick()
  await queue.changed('logout')
  await queue.changed('login')
  release()
  await queue.beforeTurn(client)
  assert.deepEqual(actions, ['login', 'login'])
  assert.equal(queue.pending(), false)
})

test('unconfirmed refresh blocks stale dispatch and can recover on the same client', async () => {
  let ready = false
  const client = { request: async () => ({ refreshed: ready }) }
  const queue = createGatewayAccountRefresh(async () => client)
  await queue.changed('login')
  await assert.rejects(queue.beforeTurn(client), /task was not sent/)
  ready = true
  await queue.beforeTurn(client)
  assert.equal(queue.pending(), false)
})

test('aborting a waiting turn leaves the account switch available for the next turn', async () => {
  let resolve!: (response: unknown) => void
  const client = { request: () => new Promise<unknown>(r => { resolve = r }) }
  const queue = createGatewayAccountRefresh(async () => client)
  await queue.changed('login')
  const abort = new AbortController()
  const turn = queue.beforeTurn(client, abort.signal)
  abort.abort()
  await assert.rejects(turn, /aborted/)
  resolve({ refreshed: true })
  await queue.beforeTurn(client)
  assert.equal(queue.pending(), false)
})
