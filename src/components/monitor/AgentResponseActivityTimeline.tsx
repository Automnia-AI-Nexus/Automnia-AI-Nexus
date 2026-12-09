import '../../styles/automnia-theme/162-agent-response-activity.css'
import { memo, useCallback, useMemo, useState } from 'react'
import { useFocusRing } from '@react-aria/focus'
import { shallow } from 'zustand/shallow'
import { TerminalWindowIcon } from '@phosphor-icons/react/dist/csr/TerminalWindow'
import { FileCodeIcon } from '@phosphor-icons/react/dist/csr/FileCode'
import { GlobeIcon } from '@phosphor-icons/react/dist/csr/Globe'
import { ShieldCheckIcon } from '@phosphor-icons/react/dist/csr/ShieldCheck'
import { WrenchIcon } from '@phosphor-icons/react/dist/csr/Wrench'
import { CheckCircleIcon } from '@phosphor-icons/react/dist/csr/CheckCircle'
import { WarningCircleIcon } from '@phosphor-icons/react/dist/csr/WarningCircle'
import type { AgentActivityEvent } from '../../types/nexus'
import { buildWorkParts, statusUpdatesForWork, statusWithoutAgentName, workDuration, type WorkGroup, type WorkItem } from './agentWorkTimeline'
import { ResponseMarkdown } from './ResponseMarkdown'
import { ResponseCodeBlock } from './ResponseCodeBlock'
import { usePacedWorkStatus } from './chatTextMotion'
import { viewedImagePaths } from './viewedImagePaths'
import { ViewedImagePreviews } from './ViewedImagePreviews'
import { AgentReasoningSummary } from './AgentReasoningSummary'
import './agent-work-polish.css'

const groupLabels = { commands: 'Commands', files: 'Files', browser: 'Browser', approvals: 'Approvals', tools: 'Tools' }
const workIcons = { commands: TerminalWindowIcon, files: FileCodeIcon, browser: GlobeIcon, approvals: ShieldCheckIcon, tools: WrenchIcon }
const noEvents: AgentActivityEvent[] = []
const noProgress: string[] = []
const stateLabels = { failed: 'Failed', done: 'Completed', cancelled: 'Cancelled', skipped: 'Skipped', pending: 'Waiting', unresolved: 'Unresolved', running: 'Running', unconfirmed: 'No result' }

function workState(item: WorkItem, kind: WorkGroup['kind'], streaming: boolean) {
  if (item.failed) return 'failed'
  if (item.outcome === 'cancelled' || item.outcome === 'skipped') return item.outcome
  if (item.finished) return 'done'
  if (kind === 'approvals') return streaming ? 'pending' : 'unresolved'
  return streaming ? 'running' : 'unconfirmed'
}

function compact(text: string, limit: number) {
  const value = text.replace(/\s+/g, ' ').trim()
  return value.length > limit ? `${value.slice(0, limit - 1).trimEnd()}…` : value
}

function formatToolDetails(input: string, command?: string) {
  try {
    const parsed: unknown = JSON.parse(input)
    if (command && parsed && typeof parsed === 'object' && !Array.isArray(parsed) && Object.keys(parsed).length === 1 && Object.values(parsed)[0] === command) return ''
    return JSON.stringify(parsed, null, 2)
  } catch { return input }
}

export const WorkStep = memo(function WorkStep({ item, kind, streaming, open, onOpenChange }: { item: WorkItem; kind: WorkGroup['kind']; streaming: boolean; open: boolean; onOpenChange: (id: string, open: boolean) => void }) {
  const subject = item.command || item.target
  const state = workState(item, kind, streaming)
  const duration = item.finishedAt ? workDuration(Date.parse(item.finishedAt) - Date.parse(item.timestamp)) : ''
  const DetailIcon = workIcons[kind]
  const StateIcon = state === 'failed' ? WarningCircleIcon : state === 'done' ? CheckCircleIcon : DetailIcon
  const input = open && item.input ? formatToolDetails(item.input, item.command) : ''
  const hasDetails = Boolean(item.command || item.output || input)
  const validTimestamp = Number.isFinite(Date.parse(item.timestamp))
  const imagePaths = useMemo(() => viewedImagePaths(item), [item])
  return <><details className="dy-work-step" data-status={state} open={open} onToggle={(event) => onOpenChange(item.id, event.currentTarget.open)}>
    <summary>
      <StateIcon className="dy-work-step__icon" aria-hidden="true" />
      <span className="dy-work-step__identity">
        <span className="dy-work-step__label" title={item.action}>{item.action}</span>
        {subject && <code className="dy-work-step__command" title={subject}>{subject}</code>}
      </span>
      <span className="dy-work-step__status" title={stateLabels[state]}>{stateLabels[state]}</span>
      <span className="dy-work-timeline__chevron" aria-hidden="true" />
    </summary>
    {open && <div className="dy-work-step__content">
      {validTimestamp && <div className="dy-work-step__meta"><time dateTime={item.timestamp} title={new Date(item.timestamp).toLocaleString()}>Started {new Date(item.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time>{duration && <span>Duration {duration}</span>}</div>}
      {item.description && (!subject || !hasDetails) && <p className="dy-work-step__description">{item.description}</p>}
      {item.command && <ResponseCodeBlock label="Command" text={item.command} />}
      {item.output && <ResponseCodeBlock label="Output" text={formatToolDetails(item.output)} />}
      {input && <ResponseCodeBlock label="Input" text={input} />}
      {!hasDetails && !item.description && <p>No details were returned for this step.</p>}
      {item.truncated && <p className="dy-reply-code__note">The runtime shortened these details.</p>}
    </div>}
  </details>{imagePaths.length > 0 && <ViewedImagePreviews paths={imagePaths} />}</>
})

export const AgentResponseActivityTimeline = memo(function AgentResponseActivityTimeline({ events = noEvents, progressLines = noProgress, streaming, writing, agentName, elapsed, liveLabel, summaryOnly = false }: {
  events?: AgentActivityEvent[]
  progressLines?: string[]
  streaming: boolean
  writing: boolean
  agentName: string
  elapsed: number
  liveLabel?: string
  summaryOnly?: boolean
}) {
  const [{ open, visited }, setDisclosure] = useState({ open: false, visited: false })
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>({})
  const { isFocusVisible, focusProps } = useFocusRing()
  const onStepOpenChange = useCallback((id: string, next: boolean) => {
    setExpandedSteps((current) => Boolean(current[id]) === next ? current : { ...current, [id]: next })
  }, [])
  const parts = useMemo(() => buildWorkParts(events), [events])
  const { count, active, failed, latest } = useMemo(() => {
    let count = 0
    let active = 0
    let failed = 0
    let pending: { item: WorkItem; kind: WorkGroup['kind'] } | undefined
    let approval: typeof pending
    for (const part of parts) {
      if (part.kind !== 'group') continue
      for (const item of part.group.items) {
        count++
        if (item.failed) failed++
        if (item.finished) continue
        active++
        pending = { item, kind: part.group.kind }
        if (part.group.kind === 'approvals') approval = pending
      }
    }
    return { count, active, failed, latest: approval || pending }
  }, [parts])
  const updates = useMemo(() => statusUpdatesForWork(events, progressLines), [events, progressLines])
  const working = streaming && latest
  const duration = workDuration(elapsed)
  const narration = statusWithoutAgentName(updates.at(-1) || '', agentName)
  const liveStatus = liveLabel || (working ? `${working.item.action}${(working.item.command || working.item.target) ? ` · ${compact(working.item.command || working.item.target, 120)}` : ''}`
    : writing ? 'Writing response' : narration || (updates.length ? 'Working' : 'Thinking'))
  const finishedStatus = duration ? `Worked for ${duration}` : 'Activity'
  const visibleStatus = streaming ? liveStatus : finishedStatus
  const animatedStatus = usePacedWorkStatus(visibleStatus, streaming)
  if (!streaming && !parts.length) return duration ? <p className="dy-work-timeline__finished dy-work-timeline__static">{finishedStatus}</p> : null
  if (summaryOnly) return <div className="dy-conversation-work__status" role={streaming ? 'status' : undefined} aria-live={streaming ? 'polite' : undefined} aria-atomic="true">
    <span>{streaming ? liveStatus : finishedStatus}</span>
    {!!count && <span>{count} {count === 1 ? 'step' : 'steps'}</span>}
    {!!failed && <span className="dy-work-timeline__failure">{failed} failed</span>}
  </div>

  return <details className={`dy-work-timeline dy-work-timeline--polished${streaming ? ' dy-work-timeline--live' : ''}`} open={open} onToggle={(event) => { const next = event.currentTarget.open; setDisclosure((current) => ({ open: next, visited: current.visited || next })) }} data-phase={working ? working.kind : writing ? 'writing' : 'thinking'}>
    <summary className="dy-work-timeline__heading" {...focusProps} data-focus-visible={isFocusVisible || undefined}>
      {streaming && <span className="dy-work-timeline__announcement" role="status" aria-live="polite" aria-atomic="true">{agentName} {liveStatus === 'Working' ? 'is working' : liveStatus}</span>}
      <span className="dy-work-timeline__signal" aria-hidden="true"><WrenchIcon /></span>
      <span className="dy-work-timeline__current" title={visibleStatus} data-streaming={streaming}>
        <span className="dy-work-timeline__current-text" aria-hidden={streaming || undefined}>{animatedStatus.text}</span>
        {streaming && animatedStatus.typing && <span className="dy-work-timeline__typing-caret" aria-hidden="true" />}
      </span>
      {!!count && <span className="dy-work-timeline__count" title={`${count} activity steps`}>{count} {count === 1 ? 'step' : 'steps'}</span>}
      {streaming && active > 1 && <span className="dy-work-timeline__active">{active} active</span>}
      {!!failed && <span className="dy-work-timeline__failure">{failed} failed</span>}
      <span className="dy-work-timeline__chevron" aria-hidden="true" />
    </summary>
    {(open || visited) && <div className="dy-work-timeline__body">
      {!parts.length && <p className="dy-work-timeline__empty">Tool activity will appear here.</p>}
      {parts.map((part) => {
        if (part.kind === 'commentary') return <div className="dy-work-timeline__commentary" key={part.id}><ResponseMarkdown text={part.text} /></div>
        if (part.kind === 'reasoning') return <AgentReasoningSummary key={part.id} text={part.text} active={streaming && !part.complete} truncated={part.truncated} />
        const GroupIcon = workIcons[part.group.kind]
        return <section className="dy-work-group" key={part.id} data-kind={part.group.kind}>
          <h3 className="dy-work-group__heading"><GroupIcon aria-hidden="true" />{groupLabels[part.group.kind]}<span className="dy-work-group__count">{part.group.items.length} {part.group.items.length === 1 ? 'step' : 'steps'}</span></h3>
          <ol className="dy-work-group__list">
            {part.group.items.map((item) => <li key={item.id}><WorkStep item={item} kind={part.group.kind} streaming={streaming} open={Boolean(expandedSteps[item.id])} onOpenChange={onStepOpenChange} /></li>)}
          </ol>
        </section>
      })}
    </div>}
  </details>
}, (before, after) => before.streaming === after.streaming && before.writing === after.writing
  && before.liveLabel === after.liveLabel
  && before.summaryOnly === after.summaryOnly
  && before.agentName === after.agentName && before.elapsed === after.elapsed
  && shallow(before.events, after.events) && shallow(before.progressLines, after.progressLines))
