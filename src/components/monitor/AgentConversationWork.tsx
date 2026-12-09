import { memo, useCallback, useEffect, useMemo, useState } from 'react'
import { TerminalWindowIcon } from '@phosphor-icons/react/dist/csr/TerminalWindow'
import { FileCodeIcon } from '@phosphor-icons/react/dist/csr/FileCode'
import { GlobeIcon } from '@phosphor-icons/react/dist/csr/Globe'
import { ShieldCheckIcon } from '@phosphor-icons/react/dist/csr/ShieldCheck'
import { WrenchIcon } from '@phosphor-icons/react/dist/csr/Wrench'
import type { AgentActivityEvent } from '../../types/nexus'
import { clearChatActivity, readChatActivity, saveChatActivity } from '../../store/chatActivityHistory'
import { AgentResponseActivityTimeline, WorkStep } from './AgentResponseActivityTimeline'
import { AgentReasoningSummary } from './AgentReasoningSummary'
import { buildWorkParts, statusUpdatesForWork, statusWithoutAgentName, type WorkGroup } from './agentWorkTimeline'
import { StreamedResponseMarkdown } from './ResponseMarkdown'
import { useStreamedReplyText, useTypedWorkCommand } from './chatTextMotion'
import './agent-conversation-work.css'

const noEvents: AgentActivityEvent[] = []
const noProgress: string[] = []
const icons = { commands: TerminalWindowIcon, files: FileCodeIcon, browser: GlobeIcon, approvals: ShieldCheckIcon, tools: WrenchIcon }

function TypedCommand({ text, active }: { text: string; active: boolean }) {
  const shown = useTypedWorkCommand(text, active)
  return <code className="dy-conversation-tool__target" title={text}>{shown}{active && <span className="dy-conversation-tool__caret" aria-hidden="true" />}</code>
}

function groupLabel(group: WorkGroup, active: boolean) {
  const count = group.items.length
  if (group.kind === 'commands') return active ? `Running ${count > 1 ? `${count} commands` : 'command'}` : `Ran ${count > 1 ? `${count} commands` : 'command'}`
  if (group.kind === 'files') return active ? `Working on ${count > 1 ? `${count} files` : 'file'}` : `Worked on ${count > 1 ? `${count} files` : 'file'}`
  if (group.kind === 'browser') return active ? 'Using browser' : 'Used browser'
  if (group.kind === 'approvals') return active ? 'Waiting for approval' : 'Reviewed approval'
  if (count === 1) return `${active ? 'Using' : 'Used'} ${group.items[0].label || 'tool'}`
  return `${active ? 'Using' : 'Used'} ${count} tools`
}

const InlineWorkGroup = memo(function InlineWorkGroup({ group, streaming }: { group: WorkGroup; streaming: boolean }) {
  const [open, setOpen] = useState(false)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const onStepOpenChange = useCallback((id: string, next: boolean) => {
    setExpanded(current => Boolean(current[id]) === next ? current : { ...current, [id]: next })
  }, [])
  const active = streaming && group.items.some(item => !item.finished)
  const failed = group.items.filter(item => item.failed).length
  const otherOutcomes = group.items.filter(item => item.outcome === 'cancelled' || item.outcome === 'skipped').length
  const Icon = icons[group.kind]
  const commandItems = group.kind === 'commands' ? [...group.items].reverse() : []
  const commandItem = commandItems.find(item => !item.finished) || commandItems.find(item => item.command)
  const subject = commandItem?.command || (group.items.length === 1 ? group.items[0].target : '')
  const label = !streaming && group.items.some(item => !item.finished) ? 'Activity without a confirmed result' : groupLabel(group, active)
  const animatedLabel = useStreamedReplyText(group.kind === 'commands' ? '' : label, active)
  return <details className="dy-conversation-tool dy-work-timeline--polished" open={open} data-active={active} data-kind={group.kind} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="dy-conversation-tool__summary" aria-label={`${label}${subject ? `: ${subject}` : ''}`}>
      <Icon className="dy-conversation-tool__icon" aria-hidden="true" />
      {group.kind !== 'commands' && <span className="dy-conversation-tool__label">{animatedLabel}</span>}
      {subject && (group.kind === 'commands'
        ? <TypedCommand key={`${commandItem?.id || ''}:${subject}`} text={subject} active={active} />
        : <code className="dy-conversation-tool__target" title={subject}>{subject}</code>)}
      {failed > 0 && <span className="dy-conversation-tool__outcome" data-failed="true">{failed} failed</span>}
      {otherOutcomes > 0 && <span className="dy-conversation-tool__outcome">{otherOutcomes} {group.items.length === 1 ? group.items[0].outcome : 'skipped or cancelled'}</span>}
      <span className="dy-work-timeline__chevron" aria-hidden="true" />
    </summary>
    {open && <ol className="dy-conversation-tool__steps" aria-label={`${groupLabel(group, active)} details`}>
      {group.items.map(item => <li key={item.id}><WorkStep item={item} kind={group.kind} streaming={streaming} open={Boolean(expanded[item.id])} onOpenChange={onStepOpenChange} /></li>)}
    </ol>}
  </details>
})

/** Live narration and tool batches share the transcript. The full work history stays available after completion. */
export const AgentConversationWork = memo(function AgentConversationWork({ events: suppliedEvents = noEvents, progressLines = noProgress, streaming, writing, agentName, elapsed, responseId, agentId }: {
  events?: AgentActivityEvent[]; progressLines?: string[]; streaming: boolean; writing: boolean; agentName: string; elapsed: number
  responseId?: string; agentId?: string
}) {
  const restoredEvents = useMemo(() => responseId && agentId ? readChatActivity(responseId, agentId) : noEvents, [responseId, agentId])
  const events = suppliedEvents.length ? suppliedEvents : restoredEvents
  useEffect(() => {
    if (!responseId || !agentId || !suppliedEvents.length) return
    const save = () => saveChatActivity(responseId, agentId, suppliedEvents)
    if (!streaming) { save(); return }
    const timer = window.setTimeout(save, 600)
    // Refreshing while a quiet tool is running must preserve the latest visible work.
    window.addEventListener('pagehide', save)
    return () => { window.clearTimeout(timer); window.removeEventListener('pagehide', save) }
  }, [responseId, agentId, suppliedEvents, streaming])
  useEffect(() => {
    const onClear = (event: Event) => { if ((event as CustomEvent<{ok?: boolean}>).detail?.ok) clearChatActivity() }
    window.addEventListener('automnia:console-clear-result', onClear)
    return () => window.removeEventListener('automnia:console-clear-result', onClear)
  }, [])
  const parts = useMemo(() => buildWorkParts(events), [events])
  const updates = useMemo(() => statusUpdatesForWork(events, progressLines), [events, progressLines])
  const narration = statusWithoutAgentName(updates.at(-1) || '', agentName)
  const liveLabel = writing ? 'Writing response' : narration || (parts.length ? 'Working' : 'Thinking')
  return <div className="dy-conversation-work" data-streaming={streaming}>
    {parts.length > 0 && <div className="dy-conversation-work__feed" aria-label={`${agentName} activity`}>
      {parts.map((part, index) => part.kind === 'commentary'
        ? <div className="dy-conversation-work__narration" key={part.id}><StreamedResponseMarkdown text={part.text} streaming={streaming && !part.complete && index === parts.length - 1} />{part.truncated && <p className="dy-reasoning-summary__note">This update was shortened.</p>}</div>
        : part.kind === 'reasoning'
          ? <AgentReasoningSummary key={part.id} text={part.text} active={streaming && !part.complete && index === parts.length - 1} truncated={part.truncated} />
          : <InlineWorkGroup group={part.group} streaming={streaming} key={part.id} />)}
    </div>}
    <AgentResponseActivityTimeline events={events} progressLines={progressLines} streaming={streaming} writing={writing} agentName={agentName} elapsed={elapsed} liveLabel={liveLabel} summaryOnly={parts.length > 0} />
  </div>
})
