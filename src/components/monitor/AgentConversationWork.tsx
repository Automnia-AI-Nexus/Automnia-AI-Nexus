import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import type { ReactNode } from 'react'
import type { AgentActivityEvent } from '../../types/nexus'
import { readChatActivity, saveChatActivity } from '../../store/chatActivityHistory'
import { AgentResponseActivityTimeline } from './AgentResponseActivityTimeline'
import './agent-conversation-work.css'

const noEvents: AgentActivityEvent[] = []
const noProgress: string[] = []
/** Public updates and the work they introduce share one chronological transcript. */
export const AgentConversationWork = memo(function AgentConversationWork({ events: suppliedEvents = noEvents, restoredEvents, progressLines = noProgress, streaming, writing, agentName, elapsed, responseId, agentId, details }: {
  events?: AgentActivityEvent[]; progressLines?: string[]; streaming: boolean; writing: boolean; agentName: string; elapsed: number
  restoredEvents?: AgentActivityEvent[]
  responseId?: string; agentId?: string
  details?: ReactNode
}) {
  const savedEvents = useMemo(() => restoredEvents ?? (responseId && agentId ? readChatActivity(responseId, agentId) : noEvents), [restoredEvents, responseId, agentId])
  const events = suppliedEvents.length ? suppliedEvents : savedEvents
  const latestHistory = useRef({ responseId, agentId, events: suppliedEvents })
  const saved = useRef<typeof latestHistory.current | null>(null)
  const flush = useCallback(() => {
    const latest = latestHistory.current
    if (!latest.responseId || !latest.agentId || !latest.events.length || latest === saved.current) return
    saveChatActivity(latest.responseId, latest.agentId, latest.events)
    saved.current = latest
  }, [])
  useLayoutEffect(() => {
    if (latestHistory.current.events !== suppliedEvents || latestHistory.current.responseId !== responseId || latestHistory.current.agentId !== agentId) {
      latestHistory.current = { responseId, agentId, events: suppliedEvents }
    }
  }, [responseId, agentId, suppliedEvents])
  const hasEvents = suppliedEvents.length > 0
  useEffect(() => {
    if (!streaming && hasEvents) flush()
  }, [suppliedEvents, hasEvents, streaming, flush, responseId, agentId])
  useEffect(() => {
    if (!streaming || !hasEvents) return
    // A timeout reset by every frame never runs on a continuous stream.
    const timer = window.setInterval(flush, 1500)
    return () => window.clearInterval(timer)
  }, [streaming, hasEvents, flush])
  useEffect(() => {
    if (!streaming) return
    window.addEventListener('pagehide', flush)
    return () => { window.removeEventListener('pagehide', flush); flush() }
  }, [flush, streaming])
  useEffect(() => {
    if (!streaming) return
    const onClear = (event: Event) => {
      const result = (event as CustomEvent<{ ok?: boolean; preserve?: Set<string> }>).detail
      if (!result?.ok || result.preserve?.has(latestHistory.current.responseId || '')) return
      // Clearing the conversation must also cancel the unmount flush.
      latestHistory.current = { ...latestHistory.current, events: noEvents }
    }
    window.addEventListener('automnia:console-clear-result', onClear)
    return () => window.removeEventListener('automnia:console-clear-result', onClear)
  }, [streaming])
  return <div className="dy-conversation-work" data-streaming={streaming}>
    <AgentResponseActivityTimeline
      events={events} progressLines={progressLines} streaming={streaming} writing={writing} agentName={agentName} elapsed={elapsed} details={details}
    />
  </div>
})
