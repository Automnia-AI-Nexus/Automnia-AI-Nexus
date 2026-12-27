import test from 'node:test'
import assert from 'node:assert/strict'
import type { RuntimeStatus } from '../src/hooks/useRuntimeStatus'
import { buildGatewayStartupNotice } from '../src/utils/gatewayStartupNotice'

const NOW = 1_800_000_000_000

function runtimeStatus(gatewayOverrides: Record<string, unknown> = {}): RuntimeStatus {
  return {
    gateway: {
      state: 'running',
      healthy: true,
      processRunning: true,
      ensureInFlight: false,
      restartScheduled: false,
      startupGraceRemainingMs: 0,
      lastStartedAt: null,
      startup: { startedAt: null, timeline: [] },
      ...gatewayOverrides,
    },
  } as unknown as RuntimeStatus
}

function readiness(overrides: Record<string, unknown> = {}) {
  return {
    reachable: true,
    ready: true,
    degraded: false,
    checkedAt: new Date(NOW).toISOString(),
    failing: [],
    uptimeMs: 1_000,
    eventLoop: null,
    ...overrides,
  }
}

function healthyStartupTimeline() {
  return [{
    id: 1,
    timestamp: new Date(NOW).toISOString(),
    phase: 'healthy',
    status: 'completed',
    message: 'Gateway health check passed',
    elapsedMs: 1_000,
  }]
}

test('startup notice says agents and routes are ready only when readiness confirms it', () => {
  const notice = buildGatewayStartupNotice(runtimeStatus({
    startup: { startedAt: null, timeline: healthyStartupTimeline() },
    readiness: readiness(),
  }), NOW)

  assert.equal(notice?.state, 'ready')
  assert.match(notice?.message || '', /readiness checks confirm/)
})

test('healthy Gateway stays in a settling state while readiness checks are not ready', () => {
  const notice = buildGatewayStartupNotice(runtimeStatus({
    readiness: readiness({ ready: false }),
  }), NOW)

  assert.equal(notice?.phase, 'readiness')
  assert.equal(notice?.state, 'working')
  assert.match(notice?.message || '', /still settling/)
  assert.doesNotMatch(notice?.message || '', /ready to use/)
})

test('readiness failures and unreachable checks ask for attention', () => {
  const failing = buildGatewayStartupNotice(runtimeStatus({
    readiness: readiness({ ready: false, failing: ['channels'] }),
  }), NOW)
  const unreachable = buildGatewayStartupNotice(runtimeStatus({
    readiness: readiness({ reachable: false, ready: false }),
  }), NOW)

  assert.equal(failing?.state, 'attention')
  assert.match(failing?.message || '', /readiness checks need attention/)
  assert.equal(unreachable?.state, 'attention')
  assert.match(unreachable?.message || '', /readiness check is unavailable/)
})

test('missing readiness evidence does not turn an HTTP health check into a routes-ready claim', () => {
  const notice = buildGatewayStartupNotice(runtimeStatus({
    state: 'starting',
    startup: { startedAt: null, timeline: healthyStartupTimeline() },
  }), NOW)

  assert.equal(notice?.state, 'working')
  assert.match(notice?.message || '', /waiting for its agent and channel readiness check/)
  assert.doesNotMatch(notice?.message || '', /ready to use/)
})

test('gateway distinguishes HTTP, core agent, channel, and chat transport readiness', () => {
  const status = (coreReady: boolean, ready: boolean, connection: string) => buildGatewayStartupNotice(runtimeStatus({
    startup: { startedAt: null, timeline: healthyStartupTimeline() },
    readiness: readiness({ ready, coreReady }), chat: { connection },
  }), NOW)
  assert.equal(status(false, true, 'connected')?.state, 'working')
  assert.equal(status(true, true, 'reconnecting')?.state, 'working')
  assert.match(status(true, false, 'connected')!.message, /Agent chat is available/)
  assert.equal(status(true, true, 'connected')?.state, 'ready')
})
