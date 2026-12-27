import '../../styles/automnia-theme/162-agent-response-activity.css'
import { memo, useCallback, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { formatPublicProgress } from '../../utils/publicAgentProgress'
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
import { useWorkParts } from './useWorkParts'
import { currentWorkStatus, statusUpdatesForWork, workDuration, type WorkGroup, type WorkItem, type WorkPart } from './agentWorkTimeline'
import { StreamedResponseMarkdown } from './ResponseMarkdown'
import { ResponseCodeBlock } from './ResponseCodeBlock'
import { usePacedWorkStatus } from './chatTextMotion'
import { viewedImagePaths } from './viewedImagePaths'
import { ViewedImagePreviews } from './ViewedImagePreviews'
import { AgentReasoningSummary } from './AgentReasoningSummary'
import { formatToolInput, formatToolOutput } from './toolDetailText'
import './agent-work-polish.css'
import './worked-summary.css'

const groupLabels = { commands: 'Commands', files: 'Files', browser: 'Browser', approvals: 'Approvals', tools: 'Tools' }
const workIcons = { commands: TerminalWindowIcon, files: FileCodeIcon, browser: GlobeIcon, approvals: ShieldCheckIcon, tools: WrenchIcon }
const noEvents: AgentActivityEvent[] = []
const noProgress: string[] = []
const stateLabels = { failed: 'Attention', done: 'Completed', cancelled: 'Cancelled', skipped: 'Skipped', pending: 'Waiting', unresolved: 'Unresolved', running: 'Running', unconfirmed: 'No result' }

// The status column carries the tense, including failed or cancelled work.
const stepLabels: Record<string, string> = {
  'Executing command': 'Command', 'Waiting for approval': 'Approval',
  'Reading file': 'Read file', 'Writing file': 'Write file', 'Editing file': 'Edit file',
  'Removing file': 'Remove file', 'Working on file': 'File',
  'Navigating browser': 'Navigate', 'Reading page': 'Read page',
  'Interacting with browser': 'Page action', 'Using browser': 'Browser', 'Working with a tool': 'Tool',
}

function workState(item: WorkItem, kind: WorkGroup['kind'], streaming: boolean) {
  if (item.failed) return 'failed'
  if (item.outcome === 'cancelled' || item.outcome === 'skipped') return item.outcome
  if (item.finished) return 'done'
  if (kind === 'approvals') return streaming ? 'pending' : 'unresolved'
  return streaming ? 'running' : 'unconfirmed'
}

export const WorkStep = memo(function WorkStep({ item, kind, streaming, open, onOpenChange }: { item: WorkItem; kind: WorkGroup['kind']; streaming: boolean; open: boolean; onOpenChange: (id: string, open: boolean) => void }) {
  const [rawOpen, setRawOpen] = useState(false)
  const subject = item.command || item.target
  const state = workState(item, kind, streaming)
  const label = stepLabels[item.action] || item.action.replace(/^Using /, '')
  const action = !subject ? label : kind === 'commands' && label === 'Command' ? ''
    : kind === 'files' ? label.replace(/ file$/i, '') : label
  const DetailIcon = workIcons[kind]
  const StateIcon = state === 'failed' ? WarningCircleIcon : state === 'done' ? CheckCircleIcon : DetailIcon
  const input = useMemo(() => open && item.input ? formatToolInput(item.input, item.command) : '', [open, item.input, item.command])
  const output = useMemo(() => open && item.output ? formatToolOutput(item.output) : null, [open, item.output])
  const duration = item.finishedAt ? workDuration(Date.parse(item.finishedAt) - Date.parse(item.timestamp)) : ''
  const hasDetails = Boolean(item.command || item.output || input)
  const imagePaths = useMemo(() => !item.summaryOnly ? viewedImagePaths(item) : [], [item])
  return <><details className="dy-work-step" data-status={state} open={open} onToggle={(event) => onOpenChange(item.id, event.currentTarget.open)}>
    <summary>
      <StateIcon className="dy-work-step__icon" aria-hidden="true" />
      <span className="dy-work-step__identity">
        {action && <span className="dy-work-step__label" title={label}>{action}</span>}
        {subject && <code className="dy-work-step__command" title={subject}>{subject}</code>}
      </span>
      <span className="dy-work-step__status" title={stateLabels[state]}>
        {state === 'done' ? <><span className="sr-only">Completed</span>{duration}</> : stateLabels[state]}
      </span>
      <span className="dy-work-timeline__chevron" aria-hidden="true" />
    </summary>
    {open && <div className="dy-work-step__content">
      {duration && <div className="dy-work-step__meta"><span>{state === 'failed' ? 'Needs attention after' : stateLabels[state] + ' in'} {duration}</span></div>}
      {item.description && (!subject || !hasDetails) && <p className="dy-work-step__description">{item.description}</p>}
      {(item.command || input || output) && <div className="dy-work-transcript">
        {item.command && <ResponseCodeBlock label="Command" text={item.command} />}
        {input && <ResponseCodeBlock label="Input" text={input} />}
        {output && <ResponseCodeBlock label="Output" text={output.text} />}
      </div>}
      {output?.raw && <details className="dy-work-step__raw" open={rawOpen} onToggle={(event) => setRawOpen(event.currentTarget.open)}><summary>Raw result</summary>{rawOpen && <ResponseCodeBlock label="Raw result" text={output.raw} />}</details>}
      {item.summaryOnly && <p className="au-work-saved">Saved step summary · Raw inputs and results stay in the live session.</p>}
      {!hasDetails && !item.description && !item.summaryOnly && <p>No details were returned for this step.</p>}
      {item.truncated && <p className="dy-reply-code__note">The runtime shortened these details.</p>}
    </div>}
  </details>{imagePaths.length > 0 && <ViewedImagePreviews paths={imagePaths} />}</>
})

export const AgentResponseActivityTimeline = memo(function AgentResponseActivityTimeline({ events = noEvents, progressLines = noProgress, streaming, writing, agentName, elapsed, liveLabel, summaryOnly = false, details }: {
  events?: AgentActivityEvent[]
  progressLines?: string[]
  streaming: boolean
  writing: boolean
  agentName: string
  elapsed: number
  liveLabel?: string
  summaryOnly?: boolean
  details?: ReactNode
}) {
  const [open, setDisclosure] = useState(false)
  const [issuesOnly, setIssuesOnly] = useState(false)
  const [visibleGroups, setVisibleGroups] = useState(24)
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>({})
  const { isFocusVisible, focusProps } = useFocusRing()
  const onStepOpenChange = useCallback((id: string, next: boolean) => {
    setExpandedSteps((current) => (current[id] === true) === next ? current : { ...current, [id]: next })
  }, [])
  const parts = useWorkParts(events, agentName)
  const { count, active, failed, cancelled, latestCommentary } = useMemo(() => {
    let count = 0
    let active = 0
    let failed = 0
    let cancelled = 0
    let latestCommentary: Extract<WorkPart, { kind: 'commentary' }> | undefined
    for (const part of parts) {
      if (part.kind === 'commentary') latestCommentary = part
      if (part.kind !== 'group') continue
      for (const item of part.group.items) {
        count++
        if (!item.finished) active++
        if (item.failed) failed++
        if (item.outcome === 'cancelled') cancelled++
      }
    }
    return { count, active, failed, cancelled, latestCommentary }
  }, [parts])
  const filterIssues = !streaming && issuesOnly && Boolean(failed || cancelled || active)
  const history = useMemo(() => filterIssues ? parts.flatMap(part => {
    if (part.kind !== 'group') return []
    const items = part.group.items.filter(item => item.failed || item.outcome === 'cancelled' || !item.finished)
    return items.length ? [{ ...part, group: { ...part.group, items } }] : []
  }) : parts, [filterIssues, parts])
  const hiddenGroups = Math.max(0, history.length - visibleGroups)
  const issues = [
    failed && failed + ' failed',
    cancelled && cancelled + ' stopped',
    !streaming && active && active + (active === 1 ? ' missing result' : ' missing results'),
  ].filter(Boolean).join(' · ')
  const updates = useMemo(() => streaming ? statusUpdatesForWork(events, progressLines) : noProgress, [events, progressLines, streaming])
  const duration = workDuration(elapsed)
  // Keep the latest public progress at the same reading edge as the answer.
  // Older updates stay with the tool calls they introduced.
  const liveUpdate = streaming && !writing && !summaryOnly ? latestCommentary : undefined
  const liveStatus = useMemo(() => streaming
    ? currentWorkStatus(liveUpdate ? parts.filter(part => part.kind !== 'commentary') : parts,
        liveUpdate ? noProgress : updates, writing, agentName, liveLabel)
    : { text: '', phase: 'finished', kind: 'finished', narrativeId: undefined },
    [parts, updates, writing, agentName, liveLabel, streaming, liveUpdate])
  const finishedStatus = duration ? `Worked for ${duration}` : 'Activity'
  const visibleStatus = streaming ? (liveStatus.text === 'Thinking' ? 'Thinking…' : liveStatus.text) : finishedStatus
  const animatedStatus = usePacedWorkStatus(visibleStatus, streaming, liveStatus.narrativeId)
  if (!streaming && !parts.length && !details) return duration ? <p className="dy-work-timeline__finished dy-work-timeline__static">{finishedStatus}</p> : null
  if (summaryOnly) return <div className="dy-conversation-work__status" role={streaming ? 'status' : undefined} aria-live={streaming ? 'polite' : undefined} aria-atomic="true">
    <span>{streaming ? liveStatus.text : finishedStatus}</span>
    {!!count && <span>{count} {count === 1 ? 'step' : 'steps'}</span>}
  </div>

  const status = <>
    {streaming && <span className="dy-work-timeline__announcement" role="status" aria-live="polite" aria-atomic="true">{agentName}: {liveStatus.text}</span>}
    <span className="dy-work-timeline__signal" aria-hidden="true"><WrenchIcon /></span>
    <span className="dy-work-timeline__current" title={visibleStatus} data-streaming={streaming}>
      <span className="dy-work-timeline__current-text" aria-hidden={streaming || undefined}>{animatedStatus.text}</span>
      {streaming && animatedStatus.typing && <span className="dy-work-timeline__typing-caret" aria-hidden="true" />}
    </span>
  </>
  return <><details className={`dy-work-timeline dy-work-timeline--polished${streaming ? ' dy-work-timeline--live' : ''}`} open={open} onToggle={event => setDisclosure(event.currentTarget.open)} data-phase={liveStatus.phase} data-status-kind={streaming ? liveStatus.kind : 'finished'}>
    <summary className="dy-work-timeline__heading" {...focusProps} data-focus-visible={isFocusVisible || undefined}>
      {open && streaming ? <span className="dy-work-timeline__current">Activity</span> : status}
      {!!count && (!streaming || open) && <span className="dy-work-timeline__metrics">
        <span className="dy-work-timeline__count" title={`${count} activity steps`}>{count} {count === 1 ? 'step' : 'steps'}</span>
        {streaming && active > 1 && <span className="dy-work-timeline__active">{active} active</span>}
      </span>}
      <span className="dy-work-timeline__chevron" aria-hidden="true" />
    </summary>
    {open && <div className="dy-work-timeline__body">
      {!!issues && <div className="au-work-outcomes">
        <WarningCircleIcon size={15} aria-hidden="true"/><span>{issues}</span>
        {!streaming && <button type="button" onClick={() => setIssuesOnly(!filterIssues)}>
          {filterIssues ? 'Show all steps' : 'Show issues only'}
        </button>}
      </div>}
      {hiddenGroups > 0 && <button type="button" className="au-work-earlier"
        onClick={() => setVisibleGroups(value => value + 24)}>
        Show earlier activity · {hiddenGroups} remaining
      </button>}
      {history.slice(hiddenGroups).map((part) => {
        if (part === liveUpdate) return null
        if (part.kind === 'commentary') return <div className="dy-work-timeline__commentary dy-conversation-work__narration" key={part.id}>
          <StreamedResponseMarkdown text={formatPublicProgress(part.text)} streaming={false} />
          {part.truncated && <p className="dy-reasoning-summary__note">This update was shortened.</p>}
        </div>
        if (part.kind === 'reasoning') return <AgentReasoningSummary key={part.id} text={part.text} active={streaming && !part.complete} truncated={part.truncated} />
        const GroupIcon = workIcons[part.group.kind]
        return <details open className="dy-work-group" key={part.id} data-kind={part.group.kind}>
          <summary className="dy-work-group__heading">
            <GroupIcon aria-hidden="true" />{groupLabels[part.group.kind]}
            <span className="dy-work-group__count">{part.group.items.length}</span>
            <span className="dy-work-timeline__chevron" aria-hidden="true" />
          </summary>
          <ol className="dy-work-group__list">
            {part.group.items.map((item) => <li key={item.id}><WorkStep item={item} kind={part.group.kind} streaming={streaming} open={expandedSteps[item.id] === true} onOpenChange={onStepOpenChange} /></li>)}
          </ol>
        </details>
      })}
      {streaming ? <div className="dy-work-timeline__heading au-live-progress">{status}</div> : details && <details className="au-run-details">
        <summary>Run details<span className="dy-work-timeline__chevron" aria-hidden="true" /></summary>
        {details}
      </details>}
    </div>}
  </details>
  {liveUpdate && <div className="dy-conversation-work__narration au-live-update" key={liveUpdate.id}>
    <StreamedResponseMarkdown text={formatPublicProgress(liveUpdate.text)} streaming />
    {liveUpdate.truncated && <p className="dy-reasoning-summary__note">This update was shortened.</p>}
  </div>}
  </>
}, (before, after) => before.streaming === after.streaming && before.writing === after.writing
  && before.liveLabel === after.liveLabel
  && before.summaryOnly === after.summaryOnly && before.details === after.details
  && before.agentName === after.agentName && before.elapsed === after.elapsed
  && shallow(before.events, after.events) && shallow(before.progressLines, after.progressLines))
