import type { AgentResponse } from '../types/nexus'
import { threadFor } from './chatThreads'

type ResponseState = { agentResponses: AgentResponse[] }

// The directory needs opens, edits, transfers and completions even when the
// workspace is hidden. In-progress text belongs to the visible transcript.
export function createResponseLifecycleSelector() {
  let previous: AgentResponse[] = []
  return ({ agentResponses }: ResponseState) => {
    if (previous === agentResponses) return previous
    if (previous.length === agentResponses.length && agentResponses.every((row, i) => {
      const old = previous[i]
      return row === old || (row.streaming && old.streaming && row.id === old.id
        && row.agentId === old.agentId && row.userTurnId === old.userTurnId && row.sessionKey === old.sessionKey
        && row.missionId === old.missionId && row.job === old.job && row.timestamp === old.timestamp
        && row.transport === old.transport && row.prompt === old.prompt && row.steers === old.steers
        && Boolean(row.activity?.length) === Boolean(old.activity?.length)
        && row.files === old.files && row.firstTokenAt === old.firstTokenAt && row.modelId === old.modelId)
    })) return previous
    previous = agentResponses
    return previous
  }
}

// Subscribe only to live frames in the selected conversation. The legacy
// unthreaded view can display multiple runs, so keep all of its frames.
export function createTranscriptSelector(active: string | undefined, visible: boolean) {
  let previous: AgentResponse[] = []
  let lastInput: AgentResponse[] | undefined
  return ({ agentResponses }: ResponseState) => {
    if (!visible || lastInput === agentResponses) return previous
    lastInput = agentResponses
    if (!active) return previous = agentResponses
    const rows = agentResponses.filter(row => threadFor(row) === active)
    if (rows.length !== previous.length || rows.some((row, i) => row !== previous[i])) previous = rows
    return previous
  }
}
