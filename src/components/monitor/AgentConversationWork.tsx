import { memo, useEffect, useMemo, useRef } from 'react'
import type { AgentActivityEvent } from '../../types/nexus'
import { clearChatActivity, readChatActivity, saveChatActivity } from '../../store/chatActivityHistory'
import { AgentResponseActivityTimeline } from './AgentResponseActivityTimeline'
import { buildWorkParts, statusUpdatesForWork, statusWithoutAgentName } from './agentWorkTimeline'
import { StreamedResponseMarkdown } from './ResponseMarkdown'
import './agent-conversation-work.css'

const noEvents: AgentActivityEvent[] = []
const noProgress: string[] = []
/** One live update; the complete chronological history is available on demand. */
export const AgentConversationWork = memo(function AgentConversationWork({ events: suppliedEvents = noEvents, progressLines = noProgress, streaming, writing, agentName, elapsed, responseId, agentId }: {
  events?: AgentActivityEvent[]; progressLines?: string[]; streaming: boolean; writing: boolean; agentName: string; elapsed: number
  responseId?: string; agentId?: string
}) {
  const restoredEvents = useMemo(() => responseId && agentId ? readChatActivity(responseId, agentId) : noEvents, [responseId, agentId])
  const events = suppliedEvents.length ? suppliedEvents : restoredEvents
  const latestHistory = useRef({ responseId, agentId, events: suppliedEvents })
  useEffect(() => { latestHistory.current = { responseId, agentId, events: suppliedEvents } }, [responseId, agentId, suppliedEvents])
  useEffect(() => () => {
    const latest = latestHistory.current
    if (latest.responseId && latest.agentId && latest.events.length) saveChatActivity(latest.responseId, latest.agentId, latest.events)
  }, [])
  useEffect(() => {
    if (!responseId || !agentId || !suppliedEvents.length) return
    const save = () => {
      if (latestHistory.current.events.length) saveChatActivity(responseId, agentId, suppliedEvents)
    }
    if (!streaming) { save(); return }
    const timer = window.setTimeout(save, 600)
    // Refreshing while a quiet tool is running must preserve the latest visible work.
    window.addEventListener('pagehide', save)
    return () => { window.clearTimeout(timer); window.removeEventListener('pagehide', save) }
  }, [responseId, agentId, suppliedEvents, streaming])
  useEffect(() => {
    const onClear = (event: Event) => {
      if (!(event as CustomEvent<{ok?: boolean}>).detail?.ok) return
      // Clearing the conversation must also cancel the unmount flush.
      latestHistory.current = { ...latestHistory.current, events: noEvents }
      clearChatActivity()
    }
    window.addEventListener('automnia:console-clear-result', onClear)
    return () => window.removeEventListener('automnia:console-clear-result', onClear)
  }, [])
  const parts = useMemo(() => buildWorkParts(events), [events])
  const currentUpdate = useMemo(() => parts.slice().reverse().find(part => part.kind === 'commentary'), [parts])
  const updates = useMemo(() => statusUpdatesForWork(events, progressLines), [events, progressLines])
  const narration = statusWithoutAgentName(updates.at(-1) || '', agentName)
  const liveLabel = writing ? 'Writing response' : narration || (parts.length ? 'Working' : 'Thinking')
  return <div className="dy-conversation-work" data-streaming={streaming}>
    {streaming && !writing && currentUpdate?.kind === 'commentary' && <div className="dy-conversation-work__feed" aria-label={`${agentName} progress`}>
      <div className="dy-conversation-work__narration"><StreamedResponseMarkdown text={currentUpdate.text} streaming={!currentUpdate.complete && currentUpdate === parts.at(-1)} />{currentUpdate.truncated && <p className="dy-reasoning-summary__note">This update was shortened.</p>}</div>
    </div>}
    <AgentResponseActivityTimeline
      // Finishing closes history and nested tool details, even if inspected live.
      key={`${responseId || ''}:${streaming ? 'live' : 'finished'}`}
      events={events} progressLines={progressLines} streaming={streaming} writing={writing} agentName={agentName} elapsed={elapsed} liveLabel={liveLabel}
    />
  </div>
})
