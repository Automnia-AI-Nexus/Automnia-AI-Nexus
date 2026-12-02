import '../../styles/automnia-theme/162-agent-response-activity.css'
import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { AgentActivityEvent } from '../../types/nexus'
import { UI_SETTINGS_APPLIED_EVENT } from '../settings/uiSettings'
import { buildWorkParts, statusUpdatesForWork, statusWithoutAgentName, type WorkGroup, type WorkItem } from './agentWorkTimeline'
import { StreamedResponseMarkdown } from './ResponseMarkdown'

const reducedMotionQuery = '(prefers-reduced-motion: reduce)'
let reducedMotionMedia: MediaQueryList | undefined

function motionMedia() {
  reducedMotionMedia ??= window.matchMedia(reducedMotionQuery)
  return reducedMotionMedia
}

function subscribeToMotionChanges(onChange: () => void) {
  const media = motionMedia()
  window.addEventListener(UI_SETTINGS_APPLIED_EVENT, onChange)
  media.addEventListener('change', onChange)
  return () => {
    window.removeEventListener(UI_SETTINGS_APPLIED_EVENT, onChange)
    media.removeEventListener('change', onChange)
  }
}

function subscribeToNothing() {
  return () => {}
}

function reducedMotionSnapshot() {
  return typeof window !== 'undefined'
    && (document.documentElement.dataset.duiMotion === 'reduced' || motionMedia().matches)
}

function serverMotionSnapshot() {
  return false
}

function pretty(value: string) {
  try { return JSON.stringify(JSON.parse(value), null, 2) } catch { return value }
}

function groupLabel(kind: WorkGroup['kind']) {
  if (kind === 'commands') return 'Commands'
  if (kind === 'files') return 'Files'
  if (kind === 'browser') return 'Web run'
  if (kind === 'approvals') return 'Approvals'
  return 'Tools'
}

function statusLabel(kind: WorkGroup['kind'], failed: boolean, finished: boolean, streaming: boolean) {
  if (failed) return 'Failed'
  if (finished) return 'Done'
  if (kind === 'approvals') return streaming ? 'Pending' : 'Unresolved'
  return streaming ? 'Running' : 'Stopped'
}

function commandPreview(command: string) {
  const clean = command.replace(/\s+/g, ' ').trim()
  return clean.length > 180 ? `${clean.slice(0, 177).trimEnd()}…` : clean
}
function workClock(timestamp: string) {
  const date = new Date(timestamp)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

function latestToolStatus(parts: ReturnType<typeof buildWorkParts>) {
  const items = parts.flatMap((part) => part.kind === 'group' ? part.group.items.map((item) => ({ item, kind: part.group.kind })) : [])
  const ordered = [...items].reverse()
  const latest = ordered.find(({ item }) => !item.finished && !item.failed) || (ordered[0]?.item.failed ? ordered[0] : undefined)
  if (!latest) return ''
  const { item, kind } = latest
  const action = item.action.toLowerCase()
  const subject = kind === 'commands' ? item.command : item.target || item.command
  if (item.failed) return 'could not complete ' + action + (subject ? ': ' + commandPreview(subject) : '') + '.'
  return 'is ' + action + (subject ? ': ' + commandPreview(subject) : '')
}

function TypewriterText({ text, active, reducedMotion }: { text: string; active: boolean; reducedMotion: boolean }) {
  const animate = active && !reducedMotion && Boolean(text)
  const [typeState, setTypeState] = useState({ source: '', visible: '' })
  const typeStateRef = useRef(typeState)
  useEffect(() => { typeStateRef.current = typeState }, [typeState])
  useEffect(() => {
    if (!animate) return
    const previous = typeStateRef.current
    let commonPrefix = 0
    while (commonPrefix < previous.source.length && commonPrefix < text.length && previous.source[commonPrefix] === text[commonPrefix]) commonPrefix += 1
    let index = previous.source ? Math.min(previous.visible.length, commonPrefix) : 0
    typeStateRef.current = { source: text, visible: text.slice(0, index) }
    let timeout: number | undefined
    const step = Math.max(1, Math.ceil(text.length / 260))
    const tick = () => {
      index = Math.min(text.length, index + step)
      const nextState = { source: text, visible: text.slice(0, index) }
      typeStateRef.current = nextState
      setTypeState(nextState)
      if (index < text.length) timeout = window.setTimeout(tick, 14)
    }
    timeout = window.setTimeout(tick, index ? 0 : 100)
    return () => { if (timeout !== undefined) window.clearTimeout(timeout) }
  }, [animate, text])
  const visible = animate ? typeState.source === text ? typeState.visible : '' : text
  return <>{visible}{animate && visible.length < text.length && <span className="dy-work-type-caret" aria-hidden="true" />}</>
}

function WorkStep({ item, kind, streaming, isLatest, reducedMotion }: {
  item: WorkItem
  kind: WorkGroup['kind']
  streaming: boolean
  isLatest: boolean
  reducedMotion: boolean
}) {
  const [open, setOpen] = useState(false)
  const inlineDetail = item.command || item.target
  const status = statusLabel(kind, item.failed, item.finished, streaming)
  return (
    <details className="dy-work-step" data-status={item.failed ? 'failed' : item.finished ? 'done' : kind === 'approvals' ? 'pending' : streaming ? 'running' : 'stopped'} open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        <WorkIcon kind={kind} />
        <span className="dy-work-step__identity">
          <span className="dy-work-step__label" title={item.action}>{item.action}</span>
          {inlineDetail && <code className="dy-work-step__command" title={inlineDetail}><TypewriterText text={inlineDetail} active={streaming && isLatest} reducedMotion={reducedMotion} /></code>}
        </span>
        <em className="dy-work-step__status">{status}</em>
        {workClock(item.timestamp) && <time className="dy-work-step__time" dateTime={item.timestamp} title={item.timestamp}>{workClock(item.timestamp)}</time>}
        <span className="dy-work-timeline__chevron" aria-hidden="true" />
      </summary>
      <div className="dy-work-step__content">
        {item.description && <p className="dy-work-step__description">{item.description}</p>}
        {item.command && <section data-detail-kind="command"><h4>Command</h4><pre tabIndex={0}><code><TypewriterText text={item.command} active={isLatest} reducedMotion={reducedMotion} /></code></pre></section>}
        {item.input && <section data-detail-kind="input"><h4>Input</h4><pre tabIndex={0}><code><TypewriterText text={pretty(item.input)} active={isLatest} reducedMotion={reducedMotion} /></code></pre></section>}
        {item.output && <section data-detail-kind="output"><h4>Output</h4><pre tabIndex={0}><code><TypewriterText text={pretty(item.output)} active={isLatest} reducedMotion={reducedMotion} /></code></pre></section>}
        {!item.command && !item.input && !item.output && <p>No additional details were returned for this step.</p>}
        {item.truncated && <p>Some details were shortened by the runtime.</p>}
      </div>
    </details>
  )
}

function newlyAddedStatuses(previous: string[], current: string[]) {
  if (!previous.length) return current
  const limit = Math.min(previous.length, current.length)
  for (let overlap = limit; overlap > 0; overlap -= 1) {
    const matches = previous.slice(-overlap).every((status, index) => status === current[index])
    if (matches) return current.slice(overlap)
  }
  const latest = current.at(-1)
  return latest && latest !== previous.at(-1) ? [latest] : []
}

function WorkIcon({ kind }: { kind: WorkGroup['kind'] }) {
  if (kind === 'commands') return <svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><rect x="2.5" y="3" width="15" height="14" rx="2.5"/><path d="m6 7 2.5 2.5L6 12m4 1h3"/></svg>
  if (kind === 'files') return <svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M4 3h8l4 4v10H4zM12 3v4h4"/></svg>
  if (kind === 'browser') return <svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><rect x="2.5" y="3.5" width="15" height="13" rx="2"/><path d="M2.5 7.5h15"/></svg>
  if (kind === 'approvals') return <svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M10 2.5 16 5v4.2c0 3.7-2.4 6.5-6 8.3-3.6-1.8-6-4.6-6-8.3V5z"/><path d="m7 9.8 2 2 4-4"/></svg>
  return <svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="6.5"/><path d="M10 6v4l2.5 2"/></svg>
}

export const AgentResponseActivityTimeline = memo(function AgentResponseActivityTimeline({ events, progressLines, streaming, agentName }: {
  events: AgentActivityEvent[]
  progressLines: string[]
  streaming: boolean
  agentName: string
}) {
  const parts = useMemo(() => buildWorkParts(events), [events])
  const activeToolStatus = streaming ? latestToolStatus(parts) : ''
  const progressUpdates = useMemo(() => statusUpdatesForWork(events, progressLines), [events, progressLines])
  const normalizedProgressStatuses = useMemo(
    () => progressUpdates.map((status) => statusWithoutAgentName(status, agentName)),
    [agentName, progressUpdates],
  )
  const progressWasCleared = Boolean(progressUpdates.length && !normalizedProgressStatuses.at(-1))
  const progressStatuses = useMemo(() => normalizedProgressStatuses.filter(Boolean), [normalizedProgressStatuses])
  const toolNarration = statusWithoutAgentName(activeToolStatus, agentName)
  const statusNarration = useMemo(
    () => progressWasCleared ? ['Accepted work · thinking'] : [toolNarration || progressStatuses.at(-1) || 'Accepted work · thinking'],
    [progressStatuses, progressWasCleared, toolNarration],
  )
  const nextStatus = statusNarration.at(-1) || 'Accepted work · thinking'
  const reducedMotion = useSyncExternalStore(streaming ? subscribeToMotionChanges : subscribeToNothing, reducedMotionSnapshot, serverMotionSnapshot)
  const queuedStatuses = useRef<string[]>([])
  const previousStatuses = useRef<string[]>([])
  const hasSeededStatusQueue = useRef(false)
  const timer = useRef<number | undefined>(undefined)
  const [typedStatus, setTypedStatus] = useState('')

  const pumpStatusQueue = useCallback(() => {
    const schedule = (callback: () => void, delay: number) => {
      timer.current = window.setTimeout(() => {
        timer.current = undefined
        callback()
      }, delay)
    }
    const typeNextStatus = () => {
      if (!streaming || timer.current !== undefined) return
      const next = queuedStatuses.current.shift()
      if (!next) return
      if (reducedMotion) {
        setTypedStatus(next)
        schedule(typeNextStatus, 700)
        return
      }

      let visibleCharacters = 0
      setTypedStatus('')
      const revealNextCharacter = () => {
        if (!streaming) return
        visibleCharacters += 1
        setTypedStatus(next.slice(0, visibleCharacters))
        if (visibleCharacters < next.length) schedule(revealNextCharacter, 30)
        else schedule(typeNextStatus, 700)
      }
      schedule(revealNextCharacter, 250)
    }
    typeNextStatus()
  }, [reducedMotion, streaming])

  useEffect(() => {
    if (!streaming) return
    const unseen = newlyAddedStatuses(previousStatuses.current, statusNarration)
    if (!progressWasCleared) previousStatuses.current = [...statusNarration]
    if (reducedMotion) {
      if (timer.current !== undefined) window.clearTimeout(timer.current)
      timer.current = undefined
      queuedStatuses.current = []
      return
    }
    const startingStatuses = hasSeededStatusQueue.current ? unseen : unseen.slice(-3)
    hasSeededStatusQueue.current = true
    queuedStatuses.current.push(...startingStatuses)
    if (queuedStatuses.current.length > 8) queuedStatuses.current.splice(0, queuedStatuses.current.length - 8)
    pumpStatusQueue()
  }, [progressWasCleared, pumpStatusQueue, reducedMotion, statusNarration, streaming])

  useEffect(() => {
    if (!streaming) {
      if (timer.current !== undefined) window.clearTimeout(timer.current)
      timer.current = undefined
      queuedStatuses.current = []
      previousStatuses.current = []
      return
    }
    pumpStatusQueue()
    return () => {
      if (timer.current !== undefined) window.clearTimeout(timer.current)
      timer.current = undefined
    }
  }, [pumpStatusQueue, streaming])

  if (!parts.length && !streaming) return null
  const activeItemId = [...parts].reverse().flatMap((part) => part.kind === 'group' ? [...part.group.items].reverse() : []).find((item) => !item.finished && !item.failed)?.id
  const visibleStatus = reducedMotion ? nextStatus : typedStatus || nextStatus
  const isThinking = !toolNarration && !progressStatuses.length
  const activityBody = (
    <div className="dy-work-timeline__body">
      {parts.map((part) => part.kind === 'commentary' ? (
        <div className="dy-work-timeline__commentary" key={part.id}><StreamedResponseMarkdown text={part.text} animate={false} streaming={false} /></div>
      ) : (
        <section className="dy-work-group" key={part.id} data-kind={part.group.kind}>
          <h3 className="dy-work-group__heading"><WorkIcon kind={part.group.kind} /><span>{groupLabel(part.group.kind)}</span><span className="dy-work-group__count">{part.group.items.length} {part.group.items.length === 1 ? 'call' : 'calls'}</span></h3>
          <ol className="dy-work-group__list">
            {part.group.items.map((item) => <li key={item.id}><WorkStep item={item} kind={part.group.kind} streaming={streaming} isLatest={item.id === activeItemId} reducedMotion={reducedMotion} /></li>)}
          </ol>
        </section>
      ))}
    </div>
  )
  if (streaming) return (
    <details className="dy-work-timeline dy-work-timeline--live">
      <summary className="dy-work-timeline__heading">
        <span className="dy-work-timeline__announcement" role="status" aria-live="polite" aria-atomic="true">{agentName} {nextStatus}</span>
        <span className="dy-work-timeline__agent">{agentName}</span>
        <span className="dy-work-timeline__current" data-streaming="true">
          <span className="dy-work-timeline__current-text">{visibleStatus}</span>
          <i className="dy-work-timeline__caret" />
        </span>
        {isThinking && <span className="dy-work-timeline__thinking-dots"><i /><i /><i /></span>}
        <span className="dy-work-timeline__chevron" aria-hidden="true" />
      </summary>
      {activityBody}
    </details>
  )
  return <div className="dy-work-timeline">{activityBody}</div>
})
