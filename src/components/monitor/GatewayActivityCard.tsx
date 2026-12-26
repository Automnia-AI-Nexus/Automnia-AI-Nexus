import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { ArrowsClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowsClockwise'
import { ArrowDownLeftIcon } from '@phosphor-icons/react/dist/csr/ArrowDownLeft'
import { ArrowUpRightIcon } from '@phosphor-icons/react/dist/csr/ArrowUpRight'
import { MagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlass'
import { PaperPlaneTiltIcon } from '@phosphor-icons/react/dist/csr/PaperPlaneTilt'
import { DownloadSimpleIcon } from '@phosphor-icons/react/dist/csr/DownloadSimple'
import { WarningCircleIcon } from '@phosphor-icons/react/dist/csr/WarningCircle'
import { useGatewayChannelHistory, type ChannelWork } from '../../hooks/useGatewayChannelHistory'
import { useRuntimeMonitorClearCutoffMs } from '../../hooks/runtimeMonitorClear'
import { useChannelActivitySettings } from '../settings/channelActivitySettings'
import { useNexusStore } from '../../store/nexusStore'
import { usePacedWorkStatus } from './chatTextMotion'
import type { GatewayActivitySummary, GatewayChannelActivity, GatewayLogEntry } from '../../hooks/useRuntimeStatus'
import { channelDisplayName, channelEventDisplay, channelEventKey } from './channelHistoryPresentation'
import './gateway-workspace.css'
import { CopyDetailButton } from './ResponseCodeBlock'

const EMPTY_EVENTS: GatewayChannelActivity[] = []
const INTERNAL_CHANNELS = new Set(['agent', 'chat', 'control-ui', 'cron', 'gateway', 'internal', 'tui', 'webchat'])
const eventTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const archivedEventTime = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
type Event = GatewayChannelActivity | GatewayLogEntry

function ChannelTitle({ text }: { text: string }) {
  const animated = usePacedWorkStatus(text, true)
  return <span aria-label={text}><span aria-hidden="true">{animated.text || '\u00a0'}</span></span>
}

const ChannelHistoryRow = memo(function ChannelHistoryRow({ event }: { event: Event }) {
  const display = channelEventDisplay(event)
  const [expanded, setExpanded] = useState(false)
  const agentId = event.message.match(/^Telegram message (?:received|sent) · agent=([a-z0-9-]+)$/i)?.[1]
  const agent = useNexusStore(state => agentId ? state.agents.find(entry => entry.id === agentId)?.name : undefined)
  const preview = agentId ? agent || agentId : display.detail
  const message = agentId ? `${display.title} · ${preview}` : display.detail || display.title
  const channel = channelDisplayName(event.channel || 'channel')
  const Icon = display.tone === 'danger' ? WarningCircleIcon : event.direction === 'outbound' ? ArrowUpRightIcon : ArrowDownLeftIcon
  const timestamp = new Date(event.timestamp)
  const validTime = Number.isFinite(timestamp.getTime())
  const timeLabel = validTime ? (timestamp.toDateString() === new Date().toDateString() ? eventTime : archivedEventTime).format(timestamp) : '—'
  return (
    <article className="gw-event" data-event-id={event.id} data-direction={event.direction} data-tone={display.tone}>
      <details className="gw-event__details" onToggle={event => setExpanded(event.currentTarget.open)}>
        <summary>
          <span className="gw-event__icon" aria-hidden="true"><Icon size={16} /></span>
          <span className="gw-event__content">
            <span className="gw-event__meta"><strong><ChannelTitle text={channel}/></strong><span className="gw-event__status">{display.label}</span><time dateTime={event.timestamp} title={validTime ? timestamp.toLocaleString() : undefined}>{timeLabel}</time></span>
            {preview && <span className="gw-event__preview" dir="auto">{preview.slice(0, 220)}</span>}
          </span>
        </summary>
        {expanded && <div className="gw-event__body">
          <p dir="auto">{message}</p>
          <div className="gw-event__actions">
            <CopyDetailButton text={message} label="Copy message" />
            {message !== event.message && <details><summary>Receipt</summary><p dir="auto">{event.message}</p></details>}
          </div>
        </div>}
      </details>
    </article>
  )
}, (before, after) => before.event === after.event || (
  before.event.id === after.event.id && before.event.timestamp === after.event.timestamp
  && before.event.channel === after.event.channel && before.event.direction === after.event.direction
  && before.event.level === after.event.level && before.event.message === after.event.message
))

function exportPage(events: Event[]) {
  const csv = [['Time', 'Channel', 'Direction', 'Status', 'Message'], ...events.map(event => [event.timestamp, event.channel || '', event.direction || '', channelEventDisplay(event).label, event.message])]
    .map(row => row.map(value => `"${(/^[=+@\-\t\r]/u.test(value) ? `'${value}` : value).replaceAll('"', '""')}"`).join(',')).join('\r\n')
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'automnia-channel-history.csv'
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function ChannelWorkRow({ item }: { item: ChannelWork }) {
  const agent = useNexusStore(state => state.agents.find(entry => entry.id === item.agentId)?.name) || item.agentId || 'Agent'
  const channel = channelDisplayName(item.channel || 'telegram')
  const animated = usePacedWorkStatus(item.label, true, item.run)
  const row = <span className="gw-telegram-work" role="status" aria-label={agent + ' on ' + channel + ' · ' + item.label}>
    <span className="gw-telegram-work__dot" aria-hidden="true" />
    <strong title={agent}>{agent}</strong>
    <small><ChannelTitle text={channel}/></small>
    <span className="gw-telegram-work__label" title={item.label} aria-hidden="true">{animated.text}</span>
  </span>
  if (!item.tools?.length) return row
  return <details className="gw-work-trail">
    <summary>{row}</summary>
    <ol aria-label="Recent tools">{item.tools.map((tool, index) => <li key={index}>{tool}</li>)}</ol>
  </details>
}

export const GatewayActivityCard = memo(function GatewayActivityCard({ activity }: { activity: GatewayActivitySummary | undefined }) {
  const titleId = useId()
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [channel, setChannel] = useState('')
  const [direction, setDirection] = useState('')
  const [live, setLive] = useState(true)
  const surface = useRef<HTMLElement>(null)
  const cutoff = useRuntimeMonitorClearCutoffMs()
  const activitySettings = useChannelActivitySettings()
  const pageSize = activitySettings.autoTrim ? activitySettings.retentionLimit : 100
  const [cursorState, setCursorState] = useState<{ cutoff: number; pageSize: number; values: string[] }>({ cutoff, pageSize, values: [] })
  const cursors = cursorState.cutoff === cutoff && cursorState.pageSize === pageSize ? cursorState.values : []
  const setCursors = useCallback((next: string[] | ((previous: string[]) => string[])) => setCursorState(previous => ({ cutoff, pageSize, values: typeof next === 'function' ? next(previous.cutoff === cutoff && previous.pageSize === pageSize ? previous.values : []) : next })), [cutoff, pageSize])
  const before = cursors.at(-1)
  const { page, error, loading, refresh } = useGatewayChannelHistory({ channel, direction, query }, before, live, pageSize, activitySettings.telegramProgress)
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (search.trim() === query) return
    const timer = window.setTimeout(() => { setQuery(search.trim()); setCursors([]) }, 250)
    return () => window.clearTimeout(timer)
  }, [search, query, setCursors])
  useEffect(() => { if (listRef.current) listRef.current.scrollTop = 0 }, [before, channel, direction, query])
  const fallback = activity?.events || EMPTY_EVENTS
  const events = useMemo(() => {
    const seen = new Set<string>()
    return (page?.entries || []).filter(event => {
      if (!event.channel || (event.direction !== 'inbound' && event.direction !== 'outbound')) return false
      if (INTERNAL_CHANNELS.has(event.channel || '')) return false
      if (cutoff > 0 && Date.parse(event.timestamp) <= cutoff) return false
      const key = channelEventKey(event)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    }).slice(0, pageSize)
  }, [page, cutoff, pageSize])
  const working = useMemo(() => activitySettings.telegramProgress && live && !before && !error && !query && !direction
    ? (page?.working || []).filter(item => item.updatedAt > cutoff && (!channel || (item.channel || 'telegram') === channel))
    : [], [activitySettings.telegramProgress, live, before, error, query, direction, page, cutoff, channel])
  const channels = useMemo(() => Array.from(new Set([channel, ...working.map(item => item.channel || 'telegram'), ...fallback.map(event => event.channel), ...events.map(event => event.channel || '')])).filter(value => value && !INTERNAL_CHANNELS.has(value)).sort(), [channel, fallback, events, working])
  const isFiltered = Boolean(channel || direction || query)
  const resume = useCallback(() => {
    if (listRef.current) listRef.current.scrollTop = 0
    setLive(true)
  }, [])
  const returnToLive = () => { setCursors([]); resume() }
  useEffect(() => {
    if (live || before) return
    const outside = (event: globalThis.Event) => {
      if (event.target instanceof Node && !surface.current?.contains(event.target)) resume()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside)
    }
  }, [live, before, resume])
  return (
    <section ref={surface} onPointerLeave={event => { if (!live && !before && event.pointerType === 'mouse') resume() }} className="gw-surface gw-traffic" aria-labelledby={titleId} data-channel-history>
      <header className="gw-section-head">
        <div className="gw-section-title"><span className="gw-section-icon"><PaperPlaneTiltIcon size={17} aria-hidden="true" /></span><h3 id={titleId} aria-label="Channel traffic"><ChannelTitle text="Channel traffic"/></h3></div>
        <span className="gw-live-state" data-live={live && !before && !error}><i aria-hidden="true" />{error ? 'Unavailable' : before ? 'History' : live ? 'Live' : 'Paused'}</span>
      </header>
      <div className="gw-traffic__tools">
        <label className="gw-search"><MagnifyingGlassIcon size={16} aria-hidden="true" /><span className="sr-only">Search message history</span><input type="search" placeholder="Search messages" value={search} maxLength={200} onChange={event => setSearch(event.target.value)} /></label>
        <button type="button" className="gw-icon-button" onClick={() => void refresh()} disabled={loading} title="Refresh channel history" aria-label="Refresh channel history"><ArrowsClockwiseIcon size={16} className={loading ? 'gw-spin' : ''} aria-hidden="true" /></button>
        <button type="button" className="gw-icon-button" onClick={() => exportPage(events)} disabled={!events.length} title="Export this page as CSV" aria-label="Export this page as CSV"><DownloadSimpleIcon size={16} aria-hidden="true" /></button>
        <div className="gw-filter-row"><label><select aria-label="Filter channel" value={channel} onChange={event => { setChannel(event.target.value); setCursors([]) }}><option value="">All channels</option>{channels.map(value => <option key={value} value={value}>{channelDisplayName(value)}</option>)}</select></label><label><select aria-label="Filter direction" value={direction} onChange={event => { setDirection(event.target.value); setCursors([]) }}><option value="">Both directions</option><option value="inbound">Incoming</option><option value="outbound">Outgoing</option></select></label></div>
      </div>
      {error && <div className="gw-inline-notice" role="status" title={error}>Couldn’t refresh messages<button type="button" onClick={() => void refresh()}>Retry</button></div>}
      {working.length > 0 && <section className="gw-telegram-working" aria-label="Live agent activity">
        {working.map(item => <ChannelWorkRow key={item.run} item={item} />)}
      </section>}
      <div ref={listRef} className="gw-event-list" aria-label="Channel message history" aria-busy={loading && !events.length} onScroll={event => { if (!before && event.currentTarget.scrollTop > 80) setLive(false); else if (!before && event.currentTarget.scrollTop <= 1) setLive(true) }}>
        {events.map(event => <ChannelHistoryRow key={channelEventKey(event)} event={event} />)}
        {!events.length && !working.length && !error && <div className="gw-empty"><strong>{loading ? 'Loading messages…' : isFiltered ? 'No matching messages' : 'No messages yet'}</strong>{isFiltered && !loading && <button type="button" className="gw-text-button" onClick={() => { setSearch(''); setQuery(''); setChannel(''); setDirection(''); setCursors([]) }}>Clear filters</button>}</div>}
      </div>
      <footer className="gw-list-footer">
        <span>{events.length} {events.length === 1 ? 'message' : 'messages'}{cursors.length > 0 ? ` · Page ${cursors.length + 1}` : ''}</span>
        <div>{before ? <button className="gw-text-button" type="button" onClick={returnToLive}>Back to live</button> : <button className="gw-text-button" type="button" aria-pressed={!live} onClick={() => { if (!live && listRef.current) listRef.current.scrollTop = 0; setLive(value => !value) }}>{live ? 'Pause updates' : 'Resume updates'}</button>}<button type="button" className="gw-page-button" disabled={!before || (loading && !page)} onClick={() => setCursors(value => value.slice(0, -1))} aria-label="Newer messages">‹</button><button type="button" className="gw-page-button" disabled={!page?.nextCursor} onClick={() => { if (page?.nextCursor) setCursors(value => [...value, page.nextCursor!]) }} aria-label="Older messages">›</button></div>
      </footer>
    </section>
  )
})
