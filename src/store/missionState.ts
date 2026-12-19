import { missionDraftFromRecord } from './missionTemplateState'
import { DEFAULT_MISSION_DRAFT } from '../data/seeds'
import type { MissionDraft, MissionReport, MissionRun } from '../types/nexus'

export const MAX_REPORTS = 30
export const MAX_HISTORY = 40

export interface NexusMissionState {
  missionDraft: MissionDraft
  missionHistory: MissionRun[]
  missionReports: MissionReport[]
}

export function makeMissionState(): NexusMissionState {
  return {
    missionDraft: { ...DEFAULT_MISSION_DRAFT, requiredEvidence: DEFAULT_MISSION_DRAFT.requiredEvidence?.map(row => ({ ...row })) },
    missionHistory: [],
    missionReports: [],
  }
}

const ids = (value: unknown): string[] => Array.isArray(value) ? value.filter(id => typeof id === 'string') : []

function restoreReport(report: MissionReport): MissionReport[] {
  if (typeof report?.missionId !== 'string' || !report.missionId || typeof report.id !== 'string') return []
  const evidence = report.evidence
  const valid = evidence && typeof evidence.source === 'string' &&
    [evidence.acceptedRuns, evidence.startedRuns, evidence.completedRuns, evidence.failedRuns,
      evidence.cancelledRuns, evidence.timedOutRuns, evidence.retryCount, evidence.verificationFailures].every(Number.isFinite)
  return [{
    ...report, skillUnlocks: ids(report.skillUnlocks),
    evidence: valid ? {
      ...evidence, runtimeRunIds: ids(evidence.runtimeRunIds), cronRunIds: ids(evidence.cronRunIds),
      sessionIds: ids(evidence.sessionIds), sessionKeys: ids(evidence.sessionKeys),
    } : undefined,
  }]
}

export function mergeMissionState(
  data: Partial<NexusMissionState>,
  current: NexusMissionState = makeMissionState(),
): NexusMissionState {
  return {
    missionDraft: missionDraftFromRecord({ ...current.missionDraft, ...data.missionDraft }) ?? current.missionDraft,
    missionHistory: (data.missionHistory || current.missionHistory).slice(0, MAX_HISTORY)
      .filter(run => typeof run?.id === 'string' && run.id && typeof run.title === 'string'
        && typeof run.status === 'string' && typeof run.collaborationMode === 'string')
      .map(run => ({ ...run, selectedAgents: ids(run.selectedAgents) })),
    missionReports: (data.missionReports || current.missionReports).slice(0, MAX_REPORTS).flatMap(restoreReport),
  }
}

export function partializeMissionState(state: NexusMissionState): NexusMissionState {
  return {
    missionDraft: state.missionDraft,
    missionHistory: state.missionHistory.slice(0, MAX_HISTORY),
    missionReports: state.missionReports.slice(0, MAX_REPORTS),
  }
}
