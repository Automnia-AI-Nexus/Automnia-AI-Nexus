import { compactWorkAction, workEventOutcome } from '../components/monitor/agentWorkTimeline'
import { channelDisplayName } from '../components/monitor/channelHistoryPresentation'
import type { AgentActivityEvent, AgentResponse } from '../types/nexus'

export type AgentCardActivityStatus = {
  source?: string
  label: string
  detail: string
  kind: 'working' | 'queued' | 'approval' | 'reply'
}

function latestVisibleActivity(response: AgentResponse): AgentActivityEvent | undefined {
  const events = response.activity || []
  for (let i = events.length - 1; i >= 0; i--) {
    if (!/^(message\.(?!partial)|run\.finished)/i.test(events[i].type)) return events[i]
  }
}

export function cardActivityStatus(response: AgentResponse): AgentCardActivityStatus {
  if (response.job) {
    const detail = response.progressLabel || 'Working'
    const writing = detail === 'Writing reply'
    return { source: response.job.source, detail, label: writing ? 'Writing' : detail, kind: writing ? 'reply' : 'working' }
  }
  const event = latestVisibleActivity(response)
  const type = event?.type.toLowerCase() || ''
  if (response.transport === 'command-console-queue' || type.startsWith('run.queued')) {
    return { label: 'Queued', detail: 'Queued', kind: 'queued' }
  }
  const toolEvent = event && /^(tool|browser|file|command|approval)\./.test(type)
  if (toolEvent && workEventOutcome(event) === 'active') {
    if (type.startsWith('approval.')) return { label: 'Needs approval', detail: 'Waiting for approval', kind: 'approval' }
    const detail = compactWorkAction(type, event.payload)
    return { label: type.startsWith('tool.') ? 'Using tools' : detail, detail, kind: 'working' }
  }
  // Agent Chat records message.partial only on the first delta. A later
  // progress frame can be the newest event while the answer keeps growing.
  const writing = response.firstTokenAt || (!toolEvent && !response.runtimeNoticeActive && response.response)
  if (writing || type === 'message.partial' || type.startsWith('agent.finalizing')) {
    return { label: 'Replying', detail: 'Writing response', kind: 'reply' }
  }
  if (toolEvent) return { label: 'Working', detail: 'Reviewing results', kind: 'working' }
  if (type === 'run.compacting_context') return { label: 'Working', detail: 'Compacting context', kind: 'working' }
  if (type === 'run.retrying') return { label: 'Working', detail: 'Retrying', kind: 'working' }
  if (type === 'run.model_running' || type === 'agent.working') return { label: 'Thinking', detail: 'Thinking', kind: 'working' }
  return { label: 'Working', detail: 'Working on request', kind: 'working' }
}

export type RegistryWork = {
  working: { agentId: string; channel: string; label: string }[]
  runningCronAgents: string[] | null
}

export type CardWork = { source: string; action: string; kind: AgentCardActivityStatus['kind']; other?: string }

export function registryWorkByAgent(work: RegistryWork) {
  const result = new Map<string, CardWork>()
  // Gateway runs arrive newest first. Keep one line per card even when
  // multiple sources are active, and retain the others for the tooltip.
  function add(id: string, source: string, action: string) {
    const first = result.get(id)
    if (!first) result.set(id, { source, action, kind: action === 'Queued' ? 'queued' : 'working' })
    else if (first.source !== source) first.other = [first.other, source + ' · ' + action].filter(Boolean).join('\n')
  }
  for (const { agentId, channel, label } of work.working) {
    const action = label.startsWith('Using ') ? compactWorkAction('tool.started', { name: label.slice(6) })
      : label.startsWith('Running ') && label !== 'Running a tool' ? 'Executing command' : label
    add(agentId, channelDisplayName(channel), action)
  }
  for (const agentId of work.runningCronAgents || []) {
    if (!work.working.some(item => item.agentId === agentId && item.channel === 'cron')) add(agentId, 'Cron', 'Running job')
  }
  return result
}

export function cardWork(chat: AgentCardActivityStatus | undefined, busy: boolean, external?: CardWork): CardWork | undefined {
  if (!chat && !busy) return external
  const local = { source: chat?.source || 'Chat', action: chat?.detail || 'Working', kind: chat?.kind || 'working' } as const
  if (!external) return local
  if (local.source === external.source) return external
  if (chat?.kind === 'queued') return { ...external, other: [external.other, 'Chat · Queued'].filter(Boolean).join('\n') }
  return { ...local, other: [external.source + ' · ' + external.action, external.other].filter(Boolean).join('\n') }
}

/** Keep roster subscriptions stable when only answer text changes. */
export function createAgentActivitySelector() {
  let previous = new Map<string, AgentCardActivityStatus>()
  return (state: { agentResponses: AgentResponse[] }) => {
    const next = new Map<string, AgentCardActivityStatus>()
    const selected = new Map<string, AgentResponse>()
    for (const response of state.agentResponses) {
      if (!response.streaming) continue
      const current = selected.get(response.agentId)
      if (!current || (current.transport === 'command-console-queue' && response.transport !== 'command-console-queue')) {
        selected.set(response.agentId, response)
      }
    }
    for (const response of selected.values()) {
      const value = cardActivityStatus(response)
      if (response.id.startsWith('clawtalk:') || response.transport?.startsWith('clawtalk')) value.source = 'ClawTalk'
      else if (response.sessionKey?.includes(':cron:')) value.source = 'Cron'
      const existing = previous.get(response.agentId)
      next.set(response.agentId, existing && existing.source === value.source && existing.label === value.label && existing.kind === value.kind && existing.detail === value.detail ? existing : value)
    }
    if (next.size === previous.size && [...next].every(([id, value]) => previous.get(id) === value)) return previous
    previous = next
    return next
  }
}
