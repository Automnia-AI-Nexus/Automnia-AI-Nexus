import { apiRequest } from './client'

export type AgentToolAccessMode = 'ask' | 'full'

// Use the same persisted policy as Agent Settings. A tool profile named "full"
// alone does not mean that assignment confirmation is disabled.
export async function readAgentFullAccess(agentId: string): Promise<boolean> {
  const result = await apiRequest<{ agentId: string; config?: { tools?: { exec?: { security?: string; ask?: string } } } }>(
    '/api/party/agent/' + encodeURIComponent(agentId) + '/config',
    { cache: 'no-store', timeoutMs: 5000 },
  )
  if (!result.ok || result.data.agentId !== agentId) return false
  const exec = result.data.config?.tools?.exec
  return exec?.security === 'full' && exec.ask === 'off'
}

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
