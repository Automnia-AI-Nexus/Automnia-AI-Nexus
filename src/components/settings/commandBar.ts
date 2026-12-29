import { readPreferenceValue, savePreferenceEntries } from './preferenceStorage'
import type { AgentResponse } from '../../types/nexus'

export const barKey = 'automnia-command-bar-v1'
export type BarPreference = { enabled: boolean; agentId: string; autoSend: boolean }
export function readBar(): BarPreference {
  try {
    const p = JSON.parse(readPreferenceValue(barKey) || '{}')
    return { enabled: p.enabled === true, agentId: typeof p.agentId === 'string' ? p.agentId : '', autoSend: p.autoSend !== false }
  } catch { return { enabled: false, agentId: '', autoSend: true } }
}
export function saveBar(p: BarPreference) {
  savePreferenceEntries([[barKey, JSON.stringify(p)]])
  window.dispatchEvent(new Event(barKey))
}
export function barTarget(id: string, rows: AgentResponse[], busy: string[]) {
  const live = rows.filter(row => row.agentId === id && row.streaming && !row.job && (!row.missionId || !!row.userTurnId) && row.transport !== 'command-console-queue')
  if (live.length > 1) return { blocked: true, target: '', status: 'Several tasks running · Choose one in Agent Chat' }
  if (live.length === 1 && !live[0].gatewayRunId) return {
    blocked: true, target: live[0].id, row: live[0], status: 'Connecting · You can draft a direction now',
  }
  if (live.length === 1) return { blocked: false, target: live[0].id, row: live[0] }
  if (busy.includes(id)) return { blocked: true, target: '', status: 'Waiting for an active chat…' }
  return { blocked: false, target: '' }
}

// The chat tab can mount after the desktop window has been restored.
let pendingChat: { agentId: string; threadId: string } | undefined
export function openBarChat(agentId: string, turn?: string) {
  const threadId = /^chat:([0-9a-f-]{36}):/i.exec(turn || '')?.[1]
  pendingChat = threadId ? { agentId, threadId } : undefined
  window.dispatchEvent(new CustomEvent('automnia:navigate', { detail: 'command-console' }))
  window.dispatchEvent(new Event('automnia:bar-chat'))
}
export function takeBarChat() {
  const requested = pendingChat
  pendingChat = undefined
  return requested
}
