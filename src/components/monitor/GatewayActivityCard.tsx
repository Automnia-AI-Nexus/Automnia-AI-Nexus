import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { ArrowsClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowsClockwise'
import { ArrowDownLeftIcon } from '@phosphor-icons/react/dist/csr/ArrowDownLeft'
import { ArrowUpRightIcon } from '@phosphor-icons/react/dist/csr/ArrowUpRight'
import { MagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlass'
import { PaperPlaneTiltIcon } from '@phosphor-icons/react/dist/csr/PaperPlaneTilt'
import { DownloadSimpleIcon } from '@phosphor-icons/react/dist/csr/DownloadSimple'
import { WarningCircleIcon } from '@phosphor-icons/react/dist/csr/WarningCircle'
import { useGatewayChannelHistory } from '../../hooks/useGatewayChannelHistory'
import { useRuntimeMonitorClearCutoffMs } from '../../hooks/runtimeMonitorClear'
import { useChannelActivitySettings } from '../settings/channelActivitySettings'
import type { GatewayActivitySummary, GatewayChannelActivity, GatewayLogEntry } from '../../hooks/useRuntimeStatus'
import { channelDisplayName, channelEventDisplay, channelEventKey } from './channelHistoryPresentation'

const EMPTY_EVENTS: GatewayChannelActivity[] = []
const INTERNAL_CHANNELS = new Set(['agent', 'chat', 'control-ui', 'cron', 'gateway', 'internal', 'tui', 'webchat'])
type Event = GatewayChannelActivity | GatewayLogEntry

const ChannelHistoryRow = memo(function ChannelHistoryRow({ event }: { event: Event }) {
  const display = channelEventDisplay(event)
  const channel = channelDisplayName(event.channel || 'channel')
  const Icon = display.tone === 'danger' ? WarningCircleIcon : event.direction === 'outbound' ? ArrowUpRightIcon : ArrowDownLeftIcon
  const timestamp = new Date(event.timestamp)
  const validTime = Number.isFinite(timestamp.getTime())
  return (
    <article className="gw-event" data-event-id={event.id} data-direction={event.direction} data-tone={display.tone}>
      <span className="gw-event__icon" aria-hidden="true"><Icon size={16} /></span>
      <div className="gw-event__content">
        <div className="gw-event__meta"><strong>{channel}</strong><span className="gw-event__status">{display.label}</span><time dateTime={event.timestamp} title={validTime ? timestamp.toLocaleString() : undefined}>{validTime ? timestamp.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Time unavailable'}</time></div>
        <p className="gw-event__preview" title={display.title}>{display.detail}</p>
        <details className="gw-event__details"><summary>View full event</summary><pre>{event.message}</pre></details>
      </div>
    </article>
  )
})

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

export const GatewayActivityCard = memo(function GatewayActivityCard({ activity }: { activity: GatewayActivitySummary | undefined }) {
  const titleId = useId()
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [channel, setChannel] = useState('')
  const [direction, setDirection] = useState('')
  const [live, setLive] = useState(true)
  const cutoff = useRuntimeMonitorClearCutoffMs()
  const activitySettings = useChannelActivitySettings()
  const pageSize = activitySettings.autoTrim ? activitySettings.retentionLimit : 100
  const [cursorState, setCursorState] = useState<{ cutoff: number; pageSize: number; values: string[] }>({ cutoff, pageSize, values: [] })
  const cursors = cursorState.cutoff === cutoff && cursorState.pageSize === pageSize ? cursorState.values : []
  const setCursors = useCallback((next: string[] | ((previous: string[]) => string[])) => setCursorState(previous => ({ cutoff, pageSize, values: typeof next === 'function' ? next(previous.cutoff === cutoff && previous.pageSize === pageSize ? previous.values : []) : next })), [cutoff, pageSize])
  const before = cursors.at(-1)
  const { page, error, loading, refresh } = useGatewayChannelHistory({ channel, direction, query }, before, live, pageSize)
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (search.trim() === query) return
    const timer = window.setTimeout(() => { setQuery(search.trim()); setCursors([]) }, 250)
    return () => window.clearTimeout(timer)
  }, [search, query, setCursors])
  useEffect(() => { if (listRef.current) listRef.current.scrollTop = 0 }, [before, channel, direction, query])
  const fallback = activity?.events || EMPTY_EVENTS
  const events = useMemo(() => {
    const source = page ? page.entries : !before && !channel && !direction && !query ? fallback : []
    const seen = new Set<string>()
    return source.filter(event => {
      if (INTERNAL_CHANNELS.has(event.channel || '')) return false
      if (cutoff > 0 && Date.parse(event.timestamp) <= cutoff) return false
      const key = channelEventKey(event)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    }).slice(0, pageSize)
  }, [page, fallback, before, channel, direction, query, cutoff, pageSize])
  const channels = useMemo(() => Array.from(new Set(['telegram', ...fallback.map(event => event.channel), ...events.map(event => event.channel || '')])).filter(value => value && !INTERNAL_CHANNELS.has(value)).sort(), [fallback, events])
  const isFiltered = Boolean(channel || direction || query)
  const counts = useMemo(() => ({ received: events.filter(event => event.direction === 'inbound').length, sent: events.filter(event => ['Sent', 'Delivered'].includes(channelEventDisplay(event).label)).length, failed: events.filter(event => channelEventDisplay(event).tone === 'danger').length }), [events])
  const returnToLive = () => { setCursors([]); setLive(true) }
  return (
    <section className="gw-surface gw-traffic" aria-labelledby={titleId} data-channel-history>
      <header className="gw-section-head">
        <div className="gw-section-title"><span className="gw-section-icon"><PaperPlaneTiltIcon size={19} aria-hidden="true" /></span><div><h3 id={titleId}>Channel traffic</h3><p>Messages across your connected channels</p></div></div>
        <span className="gw-live-state" data-live={live && !before && !error}><i aria-hidden="true" />{error ? 'Reconnecting' : before ? 'History' : live ? 'Live' : 'Paused'}</span>
      </header>
      <div className="gw-traffic__tools">
        <label className="gw-search"><MagnifyingGlassIcon size={16} aria-hidden="true" /><span className="sr-only">Search message history</span><input type="search" placeholder="Search message history…" value={search} maxLength={200} onChange={event => setSearch(event.target.value)} />{search && <button type="button" onClick={() => setSearch('')} aria-label="Clear message search">×</button>}</label>
        <div className="gw-filter-row"><label><span className="sr-only">Filter channel</span><select aria-label="Filter channel" value={channel} onChange={event => { setChannel(event.target.value); setCursors([]) }}><option value="">All channels</option>{channels.map(value => <option key={value} value={value}>{channelDisplayName(value)}</option>)}</select></label><label><span className="sr-only">Filter direction</span><select aria-label="Filter direction" value={direction} onChange={event => { setDirection(event.target.value); setCursors([]) }}><option value="">All activity</option><option value="inbound">Received</option><option value="outbound">Sent</option><option value="system">Channel issues</option></select></label>
          <button type="button" className="gw-icon-button" onClick={() => void refresh()} disabled={loading} title="Refresh channel history" aria-label="Refresh channel history"><ArrowsClockwiseIcon size={16} className={loading ? 'gw-spin' : ''} aria-hidden="true" /></button>
          <button type="button" className="gw-icon-button" onClick={() => exportPage(events)} disabled={!events.length} title="Export this page as CSV" aria-label="Export this page as CSV"><DownloadSimpleIcon size={16} aria-hidden="true" /></button>
        </div>
      </div>
      <div className="gw-traffic__summary" aria-label="Activity on this page"><span><b>{counts.received}</b> received</span><span><b>{counts.sent}</b> sent</span>{counts.failed > 0 && <span data-tone="danger"><b>{counts.failed}</b> failed</span>}<span className="gw-summary-caption">on this page</span></div>
      {error && <div className="gw-inline-notice" role="status">Could not refresh history. {events.length > 0 ? 'Showing the last available messages.' : error}<button type="button" onClick={() => void refresh()}>Retry</button></div>}
      <div ref={listRef} className="gw-event-list" aria-label="Channel message history" aria-busy={loading && !events.length} onScroll={event => { if (live && !before && event.currentTarget.scrollTop > 80) setLive(false) }}>
        {events.map(event => <ChannelHistoryRow key={channelEventKey(event)} event={event} />)}
        {!events.length && <div className="gw-empty"><PaperPlaneTiltIcon size={28} aria-hidden="true" /><strong>{loading ? 'Loading messages…' : isFiltered ? 'No matching messages' : 'Ready for your next message'}</strong><p>{isFiltered ? 'Try another channel, direction, or search.' : 'Incoming messages, outgoing replies, and channel issues appear here.'}</p>{isFiltered && <button type="button" className="gw-text-button" onClick={() => { setSearch(''); setQuery(''); setChannel(''); setDirection(''); setCursors([]) }}>Clear filters</button>}</div>}
      </div>
      <footer className="gw-list-footer">
        <span aria-live="polite">{events.length} {events.length === 1 ? 'event' : 'events'}{cursors.length > 0 ? ` · Page ${cursors.length + 1}` : ' · Latest first'}</span>
        <div>{before ? <button className="gw-text-button" type="button" onClick={returnToLive}>Back to live</button> : <button className="gw-text-button" type="button" aria-pressed={!live} onClick={() => { if (!live && listRef.current) listRef.current.scrollTop = 0; setLive(value => !value) }}>{live ? 'Pause updates' : 'Resume updates'}</button>}<button type="button" className="gw-page-button" disabled={!before || (loading && !page)} onClick={() => setCursors(value => value.slice(0, -1))} aria-label="Newer messages">‹</button><button type="button" className="gw-page-button" disabled={!page?.nextCursor} onClick={() => { if (page?.nextCursor) setCursors(value => [...value, page.nextCursor!]) }} aria-label="Older messages">›</button></div>
      </footer>
    </section>
  )
})
