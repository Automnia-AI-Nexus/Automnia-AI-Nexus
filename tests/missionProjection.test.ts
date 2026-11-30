import assert from 'node:assert/strict'
import test from 'node:test'
import type { BackendMission, BackendMissionEvent } from '../src/api/missions'
import { DEFAULT_MISSION_DRAFT } from '../src/data/seeds'
import { backendEventToMissionEvent, backendMissionToRun } from '../src/store/missionProjection'

test('mission projection preserves scheduler failure and configured duration mode', () => {
  const mission: BackendMission = {
    id: 'mission-1',
    title: 'Investigate reliability',
    brief: 'Review and fix recovery gaps.',
    mode: 'days',
    amount: 3,
    startAt: '2026-11-28T10:00:00.000Z',
    endAt: null,
    status: 'completed',
    lifecycleState: 'failed',
    party: ['agent-1'],
    createdAt: '2026-11-28T10:00:00.000Z',
    completedAt: '2026-11-28T10:20:00.000Z',
    scheduler: {
      engine: 'openclaw-cron',
      policy: 'leader-first',
      status: 'failed',
      round: 2,
      nextRoundAt: null,
      activeJobId: null,
    },
  }

  const projected = backendMissionToRun(mission, DEFAULT_MISSION_DRAFT)
  assert.equal(projected.durationMode, 'timed')
  assert.equal(projected.durationUnit, 'days')
  assert.equal(projected.durationValue, 3)
  assert.equal(projected.status, 'failed')
  assert.equal(projected.schedulerLifecycle, 'OpenClaw cron leader-first, round 2')
})

test('mission event projection keeps agent identity and maps assignment to agent activity', () => {
  const event: BackendMissionEvent = {
    id: 'event-1',
    missionId: 'mission-1',
    at: '2026-11-28T10:05:00.000Z',
    type: 'agent_assigned',
    agentId: 'agent-1',
    message: 'Assigned for recovery review.',
  }

  assert.deepEqual(backendEventToMissionEvent(event), {
    id: 'event-1',
    missionId: 'mission-1',
    timestamp: '2026-11-28T10:05:00.000Z',
    type: 'agent',
    agentId: 'agent-1',
    message: 'Assigned for recovery review.',
  })
})
