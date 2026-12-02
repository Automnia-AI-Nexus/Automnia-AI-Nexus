import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createPluginGatewayRestartCoordinator,
  type PluginGatewayRestartResult,
} from '../server/services/plugins/pluginGatewayRestartCoordinator'

type FakeTimer = {
  callback: () => void
  active: boolean
  handle: ReturnType<typeof setTimeout>
}

function createTimerHarness() {
  const timers: FakeTimer[] = []
  return {
    timers,
    setTimeout(callback: () => void) {
      const timer = { callback, active: true } as FakeTimer
      timer.handle = timer as unknown as ReturnType<typeof setTimeout>
      timers.push(timer)
      return timer.handle
    },
    clearTimeout(handle: ReturnType<typeof setTimeout>) {
      const timer = handle as unknown as FakeTimer
      timer.active = false
    },
    fireActive() {
      const timer = timers.findLast((candidate) => candidate.active)
      if (!timer) return false
      timer.active = false
      timer.callback()
      return true
    },
  }
}

function result(restarted = true): PluginGatewayRestartResult {
  return { restarted, detail: restarted ? 'restarted' : 'deferred' }
}

test('an immediate restart consumes an already queued plugin restart', async () => {
  const timer = createTimerHarness()
  const calls: Array<{ reason: string; quiet: boolean }> = []
  const held: string[] = []
  let released = 0
  const coordinator = createPluginGatewayRestartCoordinator({
    debounceMs: 750,
    setTimeout: timer.setTimeout as typeof setTimeout,
    clearTimeout: timer.clearTimeout as typeof clearTimeout,
    holdGatewayAdmission: (reason, quiet) => {
      held.push(`${reason}:${quiet}`)
      return () => { released += 1 }
    },
    restart: async ({ reason, quietDuringAgentRunDrain }) => {
      calls.push({ reason, quiet: quietDuringAgentRunDrain })
      return result()
    },
  })

  const queued = coordinator.schedule({
    reason: 'plugin repair',
    gateNewTurns: true,
    quietDuringAgentRunDrain: true,
  })
  assert.equal(queued.scheduled, true)
  const immediate = await coordinator.restartNow({ reason: 'Codex plugin enable' })

  assert.deepEqual(immediate, result())
  assert.deepEqual(calls, [{ reason: 'Codex plugin enable', quiet: true }])
  assert.equal(timer.fireActive(), false, 'the prior timer must be canceled')
  assert.equal(calls.length, 1, 'a stale timer must not restart the Gateway again')
  assert.deepEqual(held, ['plugin repair:true'])
  assert.equal(released, 1)
})

test('a change during an in-flight restart runs one follow-up after the debounce fires', async () => {
  const timer = createTimerHarness()
  const calls: string[] = []
  let finishFirst!: (value: PluginGatewayRestartResult) => void
  const coordinator = createPluginGatewayRestartCoordinator({
    debounceMs: 750,
    setTimeout: timer.setTimeout as typeof setTimeout,
    clearTimeout: timer.clearTimeout as typeof clearTimeout,
    holdGatewayAdmission: () => () => undefined,
    restart: async ({ reason }) => {
      calls.push(reason)
      if (calls.length === 1) return await new Promise((resolve) => { finishFirst = resolve })
      return result()
    },
  })

  const initialRestart = coordinator.restartNow({ reason: 'first plugin change' })
  coordinator.schedule({ reason: 'second plugin change' })
  assert.equal(timer.fireActive(), true)
  finishFirst(result())

  assert.deepEqual(await initialRestart, result())
  assert.deepEqual(calls, ['first plugin change', 'second plugin change'])
})

test('canceling a pending shutdown restart releases turn admission', () => {
  const timer = createTimerHarness()
  let released = 0
  let restarts = 0
  const coordinator = createPluginGatewayRestartCoordinator({
    debounceMs: 750,
    setTimeout: timer.setTimeout as typeof setTimeout,
    clearTimeout: timer.clearTimeout as typeof clearTimeout,
    holdGatewayAdmission: () => () => { released += 1 },
    restart: async () => { restarts += 1; return result() },
  })

  coordinator.schedule({ reason: 'shutdown', gateNewTurns: true })
  coordinator.cancelPending()

  assert.equal(timer.fireActive(), false)
  assert.equal(restarts, 0)
  assert.equal(released, 1)
})
