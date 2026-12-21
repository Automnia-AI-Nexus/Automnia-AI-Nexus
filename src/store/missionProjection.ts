import type { BackendMission, BackendMissionEvent } from '../api/missions'
import type { CapabilityKey, CollaborationMode, DurationMode, DurationUnit, MissionDraft, MissionEvent, MissionRun } from '../types/nexus'

function backendMissionStatusToRunStatus(mission: BackendMission): MissionRun['status'] {
  if (mission.lifecycleState === 'failed') return 'failed'
  if (mission.status === 'active') return 'running'
  if (mission.status === 'completed') return 'completed'
  return 'cancelled'
}

export function backendMissionToRun(mission: BackendMission, fallback: MissionDraft): MissionRun {
  const durationMode: DurationMode =
    mission.mode === 'instant'
      ? 'instant'
      : mission.mode === 'continuous'
        ? 'continuous'
        : mission.mode === 'indefinite'
          ? 'indefinite'
          : 'timed'
  const durationUnit: DurationUnit = mission.mode === 'days' ? 'days' : mission.mode === 'weeks' ? 'weeks' : 'hours'
  return {
    id: mission.id,
    title: mission.title,
    description: mission.brief,
    complexity: mission.complexity ?? fallback.complexity,
    riskTolerance: mission.riskTolerance ?? fallback.riskTolerance,
    durationMode,
    durationValue: mission.amount || fallback.durationValue || 1,
    durationUnit,
    collaborationMode: (mission.collaborationMode as CollaborationMode) || fallback.collaborationMode,
    missionType: (mission.missionType as CapabilityKey) || fallback.missionType,
    requiredEvidence: fallback.requiredEvidence,
    selectedAgents: mission.party,
    startedAt: mission.startAt,
    endedAt: mission.completedAt,
    status: backendMissionStatusToRunStatus(mission),
    heartbeatLifecycle: 'cron scheduler controlled',
    schedulerLifecycle: `Automnia cron ${mission.scheduler?.policy || 'leader-first'}${mission.scheduler ? `, round ${mission.scheduler.round}` : ''}`,
    scheduler: mission.scheduler,
  }
}

export function backendEventToMissionEvent(event: BackendMissionEvent): MissionEvent {
  const type: MissionEvent['type'] =
    event.type === 'agent_assigned' || event.type === 'agent_update'
      ? 'agent'
      : event.type === 'mission_cancelled' || event.type === 'mission_completed' || event.type === 'mission_started'
        ? 'mission'
        : 'runtime'
  return {
    id: event.id,
    missionId: event.missionId,
    timestamp: event.at,
    type,
    agentId: event.agentId,
    message: event.message,
  }
}
