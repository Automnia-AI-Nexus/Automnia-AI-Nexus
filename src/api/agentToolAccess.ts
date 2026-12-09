import { apiRequest } from './client'

export type AgentToolAccessMode = 'ask' | 'full'

export const AGENT_TOOL_ACCESS_OPTIONS = [
  { value: 'ask', label: 'Ask for approval' },
  { value: 'full', label: 'Full access' },
] as const

export async function saveAgentToolAccess(agentId: string, mode: AgentToolAccessMode, stopActiveTurns = false) {
  const result = await apiRequest<{ mode: AgentToolAccessMode }>(`/api/party/agent/${encodeURIComponent(agentId)}/tool-access`, {
    method: 'POST',
    body: { mode, stopActiveTurns },
    timeoutMs: 60_000,
  })
  if (result.ok && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('automnia:agent-tool-access-changed', { detail: { agentId } }))
  }
  return result
}
