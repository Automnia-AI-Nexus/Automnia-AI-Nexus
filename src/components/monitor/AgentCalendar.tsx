import { useNoticeExpiry } from '../../hooks/useNoticeExpiry'
import { memo, useEffect, useLayoutEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { UsersThreeIcon } from '@phosphor-icons/react/dist/csr/UsersThree'
import { CalendarBlankIcon } from '@phosphor-icons/react/dist/csr/CalendarBlank'
import { CaretLeftIcon } from '@phosphor-icons/react/dist/csr/CaretLeft'
import { CaretRightIcon } from '@phosphor-icons/react/dist/csr/CaretRight'
import { ClockIcon } from '@phosphor-icons/react/dist/csr/Clock'
import { RepeatIcon } from '@phosphor-icons/react/dist/csr/Repeat'
import { CopyIcon } from '@phosphor-icons/react/dist/csr/Copy'
import { PlayIcon } from '@phosphor-icons/react/dist/csr/Play'
import { PencilSimpleIcon } from '@phosphor-icons/react/dist/csr/PencilSimple'
import { TrashIcon } from '@phosphor-icons/react/dist/csr/Trash'
import { StopIcon } from '@phosphor-icons/react/dist/csr/Stop'
import { ClipboardTextIcon } from '@phosphor-icons/react/dist/csr/ClipboardText'
import { CalendarPlusIcon } from '@phosphor-icons/react/dist/csr/CalendarPlus'
import { SlidersHorizontalIcon } from '@phosphor-icons/react/dist/csr/SlidersHorizontal'
import { UserCircleIcon } from '@phosphor-icons/react/dist/csr/UserCircle'
import { CaretDownIcon } from '@phosphor-icons/react/dist/csr/CaretDown'
import { apiErrorMessage, apiRequest } from '../../api/client'
import { runCronShift, stopCronShift, updateCronShift, useRuntimeCronJobs, type RuntimeCronJob } from '../../hooks/useRuntimeStatus'
import { useNexusStore } from '../../store/nexusStore'
import { Button } from '../ui'
import { Dialog } from '../ui/Dialog'
import { CronJobEditDialog } from './CronJobEditDialog'
import { CronRunHistory } from './CronRunHistory'
import { Cron } from 'croner'
import { dayKey, daySlots, localDayStart, repeatExpression, HOUR_MS, localSlot, localZone, monthDays, runDates, timeKey } from './agentCalendarDates'
import { useCalendarRange } from './useCalendarRange'
import './schedule-fields.css'
import './agent-calendar.css'

const dateLabel = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
const monthLabel = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' })
const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const hourStart = () => hourStartAt(Date.now())
const hourStartAt = (timestamp: number) => {
  const date = new Date(timestamp)
  return +date - date.getMinutes() * 60_000 - date.getSeconds() * 1000 - date.getMilliseconds()
}
const nextHour = () => new Date(hourStart() + HOUR_MS)
type Selection = { date: Date; slots?: Date[] }
type Occurrence = { job: RuntimeCronJob; date: Date }
type CalendarMenu = { x: number; y: number; date: Date; event?: Occurrence }

function canCopy(job: RuntimeCronJob) {
  return !job.systemOwned && job.source !== 'system-cron' && job.message?.trim().length >= 5
    && !/\[redacted/i.test(job.message) && (!job.payloadKind || /^(agentTurn|agent-turn|systemEvent|system-event)$/i.test(job.payloadKind))
}

export const AgentCalendar = memo(function AgentCalendar() {
  const agents = useNexusStore(state => state.agents)
  const { jobs, error, loading, refresh } = useRuntimeCronJobs(15_000)
  const [view, setView] = useState<'month' | 'hours' | 'day'>('month')
  const [month, setMonth] = useState(() => new Date())
  const [fixedHours, setHours] = useState<number | null>(null)
  const [multi, setMulti] = useState(false)
  const [selected, setSelected] = useState<number[]>([])
  const [selection, setSelection] = useState<Selection | null>(null)
  const [details, setDetails] = useState<{ title: string; events: Occurrence[] } | null>(null)
  const [editing, setEditing] = useState<RuntimeCronJob | null>(null)
  const [stoppingJob, setStoppingJob] = useState('')
  const [deleting, setDeleting] = useState<RuntimeCronJob | null>(null)
  const [seriesMove, setSeriesMove] = useState<{ event: Occurrence; cell: Date; destination: Date } | null>(null)
  const [menu, setMenu] = useState<CalendarMenu | null>(null)
  const [clipboard, setClipboard] = useState<Occurrence | null>(null)
  const [target, setTarget] = useState('')
  const dragging = useRef<Occurrence | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const copyKeys = useRef(new Map<string, string>())
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const noticePhase = useNoticeExpiry(!notice.endsWith('…') && notice, () => setNotice(''), 8000)
  const [filter, setFilter] = useState('')
  const agentById = useMemo(() => new Map(agents.map(agent => [agent.id, agent])), [agents])
  const days = useMemo(() => monthDays(month), [month])
  const [now, setNow] = useState(Date.now)
  const [highlight, setHighlight] = useState('')
  const [selectedHour, setSelectedHour] = useState<number | null>(null)
  const grid = useRef<HTMLDivElement>(null)
  const isMonth = view === 'month'
  const isDay = view === 'day'
  const hours = fixedHours ?? hourStartAt(now)
  const slots = useMemo(() => isDay ? daySlots(new Date(hours)) : Array.from({ length: 12 }, (_, index) => new Date(hours + index * HOUR_MS)), [hours, isDay])
  const periodEnd = isDay ? +localDayStart(new Date(hours), 1) : hours + 12 * HOUR_MS
  useEffect(() => {
    const tick = () => setNow(Date.now())
    const timer = window.setInterval(tick, 30_000)
    window.addEventListener('focus', tick)
    return () => { window.clearInterval(timer); window.removeEventListener('focus', tick) }
  }, [])
  useEffect(() => {
    if (view === 'month') return
    const container = grid.current
    if (!container) return
    const target = container.querySelector<HTMLElement>('[data-current="true"]') ||
      (view === 'day' && container.querySelector<HTMLElement>('[data-hour="8"]'))
    const frame = requestAnimationFrame(() => {
      container.scrollTop = target
        ? Math.max(0, container.scrollTop + target.getBoundingClientRect().top - container.getBoundingClientRect().top - 44)
        : 0
    })
    return () => cancelAnimationFrame(frame)
  }, [hours, view])
  useLayoutEffect(() => {
    const panel = menuRef.current
    if (!menu || !panel) return
    panel.style.left = Math.max(6, Math.min(menu.x, innerWidth - panel.offsetWidth - 6)) + 'px'
    panel.style.top = Math.max(6, Math.min(menu.y, innerHeight - panel.offsetHeight - 6)) + 'px'
  }, [menu])
  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    const outside = (event: Event) => { if (!menuRef.current?.contains(event.target as Node)) close() }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') close() }
    menuRef.current?.querySelector('button')?.focus({ preventScroll: true })
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('focusin', outside)
    window.addEventListener('keydown', escape)
    window.addEventListener('resize', close)
    window.addEventListener('scroll', outside, true)
    return () => {
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('focusin', outside)
      window.removeEventListener('keydown', escape)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', outside, true)
    }
  }, [menu])
  const index = useMemo(() => {
    const start = view === 'month' ? +days[0] : hours
    const last = days[days.length - 1]
    const end = view === 'month' ? +localDayStart(last, 1) : periodEnd
    const map = new Map<string, Occurrence[]>()
    for (const job of jobs) {
      if (job.status === 'ended' || job.status === 'completed') continue
      if (filter && job.agent !== filter) continue
      for (const date of runDates(job, start, end)) {
        const key = view === 'month' ? dayKey(date) : String(hours + Math.floor((+date - hours) / HOUR_MS) * HOUR_MS)
        const bucket = map.get(key) || []
        bucket.push({ job, date })
        map.set(key, bucket)
      }
    }
    for (const bucket of map.values()) bucket.sort((left, right) => +left.date - +right.date)
    return map
  }, [jobs, days, hours, view, filter, periodEnd])

  const resetSelection = () => { setSelectedHour(null); setSelected([]); setMulti(false); setMenu(null); setTarget('') }
  const openDay = (date: Date) => {
    resetSelection()
    setHours(+localDayStart(date))
    setHighlight(dayKey(date))
    setMonth(date)
    setView('day')
  }

  const navigate = (direction: number) => {
    setSelectedHour(null)
    setMenu(null)
    setTarget('')
    if (isMonth && direction) setHighlight('')
    if (view === 'month') setMonth(direction ? new Date(month.getFullYear(), month.getMonth() + direction, 1) : new Date())
    else if (isDay) {
      const date = direction ? localDayStart(new Date(hours), direction) : localDayStart(new Date())
      setHours(+date)
      setMonth(date)
      setHighlight(dayKey(date))
    }
    else setHours(direction ? hours + direction * 12 * HOUR_MS : null)
    if (!direction && isMonth) setHighlight(dayKey(new Date()))
  }
  const select = (date: Date) => {
    if (busy || !agents.length) return
    if (multi) setSelected(previous => previous.includes(+date) ? previous.filter(value => value !== +date) : [...previous, +date].sort((a, b) => a - b))
    else setSelection({ date })
  }
  const openSelection = () => {
    if (selected.some(value => isMonth ? dayKey(new Date(value)) < dayKey(new Date()) : value <= Date.now())) {
      setSelected(selected.filter(value => isMonth ? dayKey(new Date(value)) >= dayKey(new Date()) : value > Date.now()))
      setNotice('Past slots removed. Review your selection before scheduling.')
      return
    }
    const dates = selected.map(value => new Date(value))
    if (dates.length) setSelection({ date: dates[0], slots: dates })
  }
  const copy = (event: Occurrence) => {
    setClipboard(event)
    setMenu(null)
    setDetails(null)
    setNotice('Copied. Right-click a date or hour to paste.')
  }
  const transfer = async (event: Occurrence, cell: Date, duplicate: boolean, replaceSeries = false) => {
    setMenu(null)
    setTarget('')
    if (busy) return
    const { job, date } = event
    if (job.systemOwned || job.source === 'system-cron') return
    const destination = view === 'month'
      ? dayKey(cell) === dayKey(date) ? date : localSlot(dayKey(cell), timeKey(date))
      : new Date(+cell + ((date.getMinutes() - cell.getMinutes() + 60) % 60) * 60_000 + date.getSeconds() * 1000 + date.getMilliseconds())
    if (view === 'month' && destination && destination !== date) destination.setSeconds(date.getSeconds(), date.getMilliseconds())
    if (!destination || +destination <= Date.now()) {
      setNotice('Choose a future slot that supports this local time.')
      return
    }
    if (!duplicate && +destination === +date) return
    if (!duplicate && job.scheduleKind !== 'at' && !replaceSeries) {
      setSeriesMove({ event, cell, destination })
      return
    }
    if (duplicate && +destination === +date) {
      setNotice('Choose a different date or hour for the copy.')
      return
    }
    if (duplicate && !canCopy(job)) {
      setNotice('This schedule has no reusable agent instructions.')
      return
    }
    const schedule = destination.toISOString()
    setBusy(true)
    setNotice(duplicate ? 'Copying task…' : 'Moving task…')
    try {
      if (duplicate) {
        const key = (job.cronId || job.id) + schedule
        const idempotencyKey = copyKeys.current.get(key) || crypto.randomUUID()
        copyKeys.current.set(key, idempotencyKey)
        const result = await apiRequest('/api/shifts/start', { method: 'POST', timeoutMs: 100_000, body: {
          calendar: true, idempotencyKey, name: job.name, agent: job.agent, message: job.message,
          scheduleKind: 'at', schedule, timezone: localZone, model: job.model || undefined, thinking: job.thinking || undefined,
          session: 'isolated', wake: job.wake, announce: false,
          timeoutSeconds: job.timeoutSeconds && job.timeoutSeconds >= 30 && job.timeoutSeconds <= 7200 ? job.timeoutSeconds : undefined,
        } })
        if (!result.ok) {
          if ([400, 403, 422].includes(result.status)) copyKeys.current.delete(key)
          throw new Error(apiErrorMessage(result.error))
        }
        copyKeys.current.delete(key)
      } else {
        await updateCronShift({ shiftId: job.id, scheduleKind: 'at', schedule })
      }
      setNotice(`${duplicate ? 'Copied' : 'Moved'} to ${dateLabel.format(destination)} at ${clock.format(destination)}.`)
      await refresh()
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : 'Schedule change failed.')
    } finally { setBusy(false) }
  }
  const operate = async (job: RuntimeCronJob, action: 'run' | 'stop' | 'delete') => {
    setBusy(true)
    setNotice('')
    try {
      await (action === 'run' ? runCronShift(job.id) : stopCronShift(job.id, action === 'delete'))
      setDetails(null)
      setStoppingJob('')
      setDeleting(null)
      setNotice(action === 'run' ? 'Run requested.' : action === 'delete' ? 'Schedule deleted.' : 'Schedule stopped.')
      await refresh()
    } catch (reason) { setNotice(reason instanceof Error ? reason.message : 'Schedule action failed.') }
    finally { setBusy(false) }
  }
  const today = dayKey(new Date(now))
  const focusedDate = days.find(day => dayKey(day) === highlight) ?? (days.some(day => dayKey(day) === today) ? new Date(now) : new Date(month.getFullYear(), month.getMonth(), 1))
  const defaultDate = isMonth ? focusedDate : isDay && hours > now
    ? slots.find(slot => slot.getHours() === 9) ?? slots[0] : slots.find(slot => +slot > now)
  const highlightedDay = isMonth && !multi && highlight >= today ? days.find(day => dayKey(day) === highlight) : undefined
  const highlightedHour = !isMonth && !multi && selectedHour !== null
    ? slots.find(slot => +slot === selectedHour) : undefined
  const scheduleDate = highlightedHour ?? highlightedDay ?? (defaultDate && (isMonth ? dayKey(defaultDate) > today : +defaultDate > now) ? defaultDate : nextHour())
  const cells = view === 'month' ? days : slots
  const range = useCalendarRange(cells, isMonth, selected, times => {
    setSelectedHour(null)
    setSelected(times)
    setMulti(true)
    setHighlight('')
  })
  const marked = useMemo(() => new Set(range.preview ?? selected), [range.preview, selected])
  return <section className="dy-agent-calendar" aria-label="Agent calendar">
    <header className="dy-agent-calendar__header">
      <div className="dy-agent-calendar__identity"><CalendarBlankIcon size={21} aria-hidden="true" /><div><h2>Agent calendar</h2><span>{localZone.replaceAll('_', ' ')}</span></div></div>
      <div className="dy-agent-calendar__controls">
        <select aria-label="Filter by agent" value={filter} onChange={event => setFilter(event.target.value)}><option value="">All agents</option>{agents.map(agent => <option key={agent.id} value={agent.id}>{agent.name}</option>)}</select>
        <button type="button" title="Manage agents" aria-label="Open Agents" onClick={() => window.dispatchEvent(new CustomEvent('automnia:navigate', { detail: 'agents' }))}>
          <UsersThreeIcon size={16} aria-hidden="true" /><span className="sr-only">Open Agents</span>
        </button>
        <div className="dy-agent-calendar__views" role="group" aria-label="Calendar view">
          <button type="button" aria-pressed={view === 'month'} onClick={() => { resetSelection(); setView('month') }}>Month</button>
          <button type="button" aria-pressed={isDay} onClick={() => openDay(isMonth ? focusedDate : new Date(hours))}>Day</button>
          <button type="button" aria-pressed={view === 'hours'} onClick={() => { setView('hours'); setHours(null); resetSelection() }}>12 hours</button>
        </div>
        <Button size="compact" variant="primary" disabled={busy || !agents.length} onClick={() => selected.length ? openSelection() : setSelection({ date: scheduleDate })}>
          {marked.size ? 'Schedule selected (' + marked.size + ')' : highlightedDay ? 'Schedule on ' + dateLabel.format(highlightedDay)
            : !highlightedHour ? '+ Schedule task'
            : +highlightedHour === hourStartAt(now) ? 'Schedule this hour' : 'Schedule at ' + clock.format(highlightedHour)}
        </Button>
      </div>
    </header>
    <div className="dy-agent-calendar__bar">
      <div className="dy-agent-calendar__controls">
        <button type="button" onClick={() => navigate(-1)} aria-label="Previous calendar period"><CaretLeftIcon size={16} /></button>
        <button type="button" onClick={() => navigate(0)}>{view === 'hours' ? 'Now' : 'Today'}</button>
        <button type="button" onClick={() => navigate(1)} aria-label="Next calendar period"><CaretRightIcon size={16} /></button>
        <strong aria-live="polite">{isMonth ? monthLabel.format(month) : isDay ? dateLabel.format(slots[0]) : `${dateLabel.format(slots[0])} · ${clock.format(slots[0])}–${dayKey(new Date(periodEnd)) !== dayKey(slots[0]) ? dateLabel.format(new Date(periodEnd)) + ' ' : ''}${clock.format(new Date(periodEnd))}`}</strong>
      </div>
      <div className="dy-agent-calendar__controls">
        <button type="button" aria-pressed={multi} disabled={!agents.length || busy} title="Drag across cells or select individual slots" onClick={() => { setMulti(!multi); setSelectedHour(null); setSelected([]) }}>{multi ? 'Exit selection' : isMonth ? 'Select days' : 'Select hours'}</button>
        {multi && isMonth && <button type="button" onClick={() => setSelected(days.filter(day =>
          day.getMonth() === month.getMonth() && dayKey(day) >= today && day.getDay() > 0 && day.getDay() < 6).map(Number))}>Weekdays</button>}
        {multi && !isMonth && <button type="button" onClick={() => setSelected(slots.filter(slot => +slot > Date.now()).map(Number))}>Select all upcoming</button>}
        {multi && selected.length > 0 && <button type="button" onClick={() => setSelected([])}>Clear</button>}
      </div>
    </div>
    {error && <p role="alert" className="dy-agent-calendar__notice">{error} <button type="button" onClick={() => void refresh()}>Retry</button></p>}
    {notice && <p data-notice-phase={noticePhase} role="status" className="dy-agent-calendar__notice">{notice} <button type="button" onClick={() => setNotice('')} aria-label="Dismiss calendar message">×</button></p>}
    {loading && !jobs.length && !error && <p role="status" className="dy-agent-calendar__notice">Loading schedules…</p>}
    <div ref={grid} className="dy-agent-calendar__grid" data-view={isMonth ? 'month' : 'hours'} data-day={isDay} data-multi={multi} data-ranging={Boolean(range.preview)}
      onPointerDown={event => { if (!busy && agents.length && (multi || event.pointerType !== 'touch')) range.begin(event) }}
      onClickCapture={event => {
        if (event.detail && range.suppressClick.current) {
          range.suppressClick.current = false
          event.preventDefault()
          event.stopPropagation()
        }
      }}
      onKeyDown={event => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
        if (event.key === 'Escape' && (multi || highlightedHour)) { resetSelection(); return }
        const target = event.target as HTMLElement
        if (!target.matches('.dy-calendar-open-day, .dy-agent-calendar__slot')) return
        const controls = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(
          isMonth && !multi ? '.dy-calendar-open-day' : '.dy-agent-calendar__slot:not(:disabled)',
        ))
        const at = controls.findIndex(control => control.parentElement === target.parentElement)
        const stride = isMonth ? 7 : 1
        const movement: Record<string, number> = { ArrowDown: stride, ArrowUp: -stride, ArrowLeft: -1, ArrowRight: 1, Home: -at, End: controls.length - 1 - at }
        if (at === -1 || !Object.hasOwn(movement, event.key)) return
        event.preventDefault()
        const next = controls[at + movement[event.key]]
        if (next) {
          next.focus({preventScroll:true})
          next.scrollIntoView({ block: 'nearest', inline: 'nearest' })
          if (isMonth && !multi) setHighlight(next.parentElement?.dataset.date || '')
          if (!isMonth && !multi) setSelectedHour(+slots[Number(next.parentElement?.dataset.slotIndex)])
        }
      }}>
      {view === 'month' && weekdays.map(day => <span className="dy-agent-calendar__weekday" key={day}>{day}</span>)}
      {cells.map((date, slotIndex) => {
        const key = view === 'month' ? dayKey(date) : String(+date)
        const events = index.get(key) || []
        const repeated = !isMonth && slots.some(slot => +slot !== +date && timeKey(slot) === timeKey(date))
        const hourLabel = repeated ? date.toLocaleTimeString(undefined, {hour: 'numeric', timeZoneName: 'short'}) : clock.format(date)
        const label = isMonth ? dateLabel.format(date) : `${dateLabel.format(date)} at ${hourLabel}`
        const past = isMonth ? key < today : +date + HOUR_MS - 60_000 <= now || (multi && +date <= now)
        const unavailable = (isMonth || multi) && past
        const current = isMonth ? key === today : +date <= now && now < +date + HOUR_MS
        const chosen = multi || range.preview ? marked.has(+date) : isMonth ? highlight === key : highlightedHour === date
        const chooseSlot = () => {
          if (isMonth && !multi) setHighlight(past ? '' : key)
          else if (!unavailable && !busy && agents.length) {
            if (multi) select(date)
            else setSelectedHour(+date)
          }
        }
        return <div key={key} className="dy-agent-calendar__cell" data-slot-index={slotIndex} data-date={dayKey(date)} data-hour={date.getHours()} data-outside={isMonth && date.getMonth() !== month.getMonth()} data-current={current} aria-current={current ? isMonth ? 'date' : 'time' : undefined}
          data-drop={target === key} data-selected={chosen}
          onDoubleClick={event => {
            if (multi || (event.target as Element).closest('button, input, select')) return
            if (isMonth) openDay(date)
            else select(date)
          }}
          onClick={event => {
            if ((event.target as Element).closest('button, input, select')) return
            chooseSlot()
          }}
          onContextMenu={event => {
            if (past || busy) return
            event.preventDefault()
            setMenu({ x: event.clientX, y: event.clientY, date })
          }}
          onKeyDown={event => {
            if (!past && clipboard && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'v') {
              event.preventDefault()
              void transfer(clipboard, date, true)
            }
          }}
          onDragOver={event => {
            if (!dragging.current || past || busy) return
            event.preventDefault()
            event.dataTransfer.dropEffect = event.shiftKey ? 'copy' : 'move'
            setTarget(key)
          }}
          onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setTarget('') }}
          onDrop={event => {
            if (!dragging.current || past) return
            event.preventDefault()
            void transfer(dragging.current, date, event.shiftKey)
            dragging.current = null
          }}>
          {isMonth && !multi && <button type="button" className="dy-calendar-open-day" title={`Double-click for ${label} by hour`} aria-label={`View hours for ${label}`}
            onClick={event => {
              if (event.detail === 0 || event.detail > 1) openDay(date)
              else chooseSlot()
            }}
            onDoubleClick={() => openDay(date)} />}
          <button type="button" className="dy-agent-calendar__slot" aria-label={`${multi || !isMonth ? 'Select' : 'Schedule on'} ${label}`} aria-pressed={multi || !isMonth ? chosen : undefined} disabled={unavailable || !agents.length || busy} onClick={event => {
            chooseSlot()
            if (isMonth && !multi && (event.detail === 0 || (event.target as Element).closest('span:last-child'))) select(date)
          }} onDoubleClick={() => { if (!isMonth && !multi) select(date) }}>
            <span>{isMonth ? date.getDate() : hourLabel}</span>{(isMonth || multi) && <span aria-hidden="true">+</span>}
          </button>
          {!isMonth && !multi && <button type="button" className="dy-calendar-add-hour"
            disabled={busy || !agents.length} aria-label={'Schedule on ' + label} onClick={() => { chooseSlot(); select(date) }}>+</button>}
          {current && !isMonth && <span aria-hidden="true" className="dy-calendar-now" style={{ top: Math.min(99, (now - +date) / HOUR_MS * 100) + '%' }} />}
          {events.slice(0, 2).map(occurrence => {
            const { job, date: run } = occurrence
            const editable = !job.systemOwned && job.source !== 'system-cron' && !busy
            const owner = agentById.get(job.agent)?.name || job.agent
            return <button type="button" className="dy-agent-calendar__event" key={`${job.id}:${+run}`}
              title={`${clock.format(run)} · ${job.name} · ${owner}`}
              draggable={editable} data-repeating={job.scheduleKind !== 'at'}
              onDragStart={event => {
                dragging.current = occurrence
                event.dataTransfer.effectAllowed = 'copyMove'
                event.dataTransfer.setData('application/x-automnia-schedule', job.id)
              }}
              onDragEnd={() => { dragging.current = null; setTarget('') }}
              onContextMenu={event => {
                event.preventDefault()
                event.stopPropagation()
                if (editable) setMenu({ x: event.clientX, y: event.clientY, date, event: occurrence })
              }}
              onKeyDown={event => {
                if (!editable) return
                if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c' && canCopy(job)) {
                  event.preventDefault()
                  copy(occurrence)
                }
                if (event.key === 'Delete') setDeleting(job)
              }}
              onClick={() => setDetails({ title: label, events: [occurrence] })}>
              <time>{clock.format(run)}</time><span>{job.name}</span>{!isMonth && <small>{owner}</small>}
            </button>
          })}
          {events.length > 2 && <button type="button" className="dy-agent-calendar__more" onClick={() => setDetails({ title: label, events })}>+{events.length - 2} more</button>}
          {view === 'month' && events.length > 0 && <button type="button" className="dy-calendar-count" aria-label={`View ${events.length} scheduled on ${label}`} onClick={() => setDetails({ title: label, events })}>{events.length}</button>}
        </div>
      })}
    </div>
    {menu && createPortal(<div ref={menuRef} className="dy-calendar-menu au-glass-menu" role="group" aria-label="Calendar actions"
      onClick={() => setMenu(null)}>
      {menu.event ? <>
        <strong title={menu.event.job.name}>{menu.event.job.name}</strong>
        <button type="button" onClick={() => setEditing(menu.event!.job)}><PencilSimpleIcon size={17} aria-hidden="true"/>Edit schedule</button>
        <button type="button" disabled={!canCopy(menu.event.job)} onClick={() => copy(menu.event!)}><CopyIcon size={17} aria-hidden="true"/>Copy task <kbd>Ctrl C</kbd></button>
        <button type="button" onClick={() => void operate(menu.event!.job, 'run')}><PlayIcon size={17} aria-hidden="true"/>Run now</button>
        <button type="button" onClick={() => { setStoppingJob(menu.event!.job.id); setDetails({ title: menu.event!.job.name, events: [menu.event!] }) }}><StopIcon size={17} aria-hidden="true"/>Stop schedule</button>
        <button type="button" data-danger onClick={() => setDeleting(menu.event!.job)}><TrashIcon size={17} aria-hidden="true"/>Delete job <kbd>Del</kbd></button>
      </> : <>
        {isMonth && <button type="button" onClick={() => openDay(menu.date)}><CalendarBlankIcon size={17} aria-hidden="true"/>View day</button>}
        <button type="button" onClick={() => select(menu.date)}><CalendarPlusIcon size={17} aria-hidden="true"/>{multi ? 'Toggle selection' : 'Schedule task'}</button>
        <button type="button" disabled={!clipboard} onClick={() => clipboard && void transfer(clipboard, menu.date, true)}><ClipboardTextIcon size={17} aria-hidden="true"/>Paste task <kbd>Ctrl V</kbd></button>
      </>}
    </div>, document.body)}
    {seriesMove && <Dialog open title="Move repeating task?" onClose={() => setSeriesMove(null)} footer={<>
      <Button size="compact" onClick={() => setSeriesMove(null)}>Cancel</Button>
      <Button size="compact" variant="danger" onClick={() => {
        setSeriesMove(null)
        void transfer(seriesMove.event, seriesMove.cell, false, true)
      }}>Replace series</Button>
      {canCopy(seriesMove.event.job) && <Button size="compact" variant="primary" onClick={() => {
        setSeriesMove(null)
        void transfer(seriesMove.event, seriesMove.cell, true)
      }}>Copy once</Button>}
    </>}>
      <p>Replacing “{seriesMove.event.job.name}” changes the entire schedule to one run on {dateLabel.format(seriesMove.destination)} at {clock.format(seriesMove.destination)}. Copy once keeps the original schedule.</p>
    </Dialog>}
    {deleting && <Dialog open title="Delete schedule?" onClose={() => setDeleting(null)} preventClose={busy} footer={<>
      <Button size="compact" disabled={busy} onClick={() => setDeleting(null)}>Cancel</Button>
      <Button size="compact" variant="danger" disabled={busy} onClick={() => void operate(deleting, 'delete')}>Delete job</Button>
    </>}>
      <p>Delete “{deleting.name}”{deleting.scheduleKind === 'at' ? '' : ' and all its future runs'}?</p>
      {notice && <p data-notice-phase={noticePhase} role="status">{notice}</p>}
    </Dialog>}
    {selection && <CalendarComposer jobs={jobs} selection={selection} hoursView={!isMonth} filter={filter} onClose={() => setSelection(null)} onSaved={(count) => {
      setSelection(null)
      resetSelection()
      setNotice(count === 1 ? 'Task scheduled.' : `${count} tasks scheduled.`)
      void refresh()
    }} onPartial={() => void refresh()} />}
    {details && <Dialog open title={<span className="au-schedule-title"><CalendarBlankIcon size={19} aria-hidden="true"/>{details.title}</span>} onClose={() => { setDetails(null); setStoppingJob('') }} className="dy-agent-calendar__dialog" preventClose={busy}>
      {notice && <p data-notice-phase={noticePhase} role="status">{notice}</p>}
      {details.events.map(({ job, date }) => <section className="dy-agent-calendar__detail" key={`${job.id}:${+date}`}>
        {details.title !== job.name && <h3>{job.name}</h3>}
        <p className="dy-calendar-metadata"><ClockIcon size={15} aria-hidden="true"/>{clock.format(date)} · {agentById.get(job.agent)?.name || job.agent} · {job.scheduleKind === 'at' ? 'Once' : 'Repeating'}</p>
        {job.message && job.source === 'control-center' && <p className="dy-agent-calendar__task">{job.message}</p>}
        {!job.systemOwned && job.source !== 'system-cron' && <div className="dy-calendar-actions">
          {stoppingJob === job.id ? <>
            <Button size="compact" variant="quiet" disabled={busy} onClick={() => setStoppingJob('')}>Keep schedule</Button>
            <Button size="compact" variant="danger" disabled={busy} onClick={() => void operate(job, 'stop')}>Confirm stop</Button>
          </> : <>
            <Button size="compact" leadingIcon={<PencilSimpleIcon size={16}/>} disabled={busy} onClick={() => { setDetails(null); setEditing(job) }}>Edit</Button>
            <Button size="compact" leadingIcon={<PlayIcon size={16}/>} disabled={busy} onClick={() => void operate(job, 'run')}>Run now</Button>
            {canCopy(job) && <Button size="compact" leadingIcon={<CopyIcon size={16}/>} disabled={busy} onClick={() => copy({ job, date })}>Copy</Button>}
            <Button size="compact" leadingIcon={<StopIcon size={16}/>} disabled={busy} onClick={() => setStoppingJob(job.id)}>Stop</Button>
            <Button size="compact" variant="quiet" data-danger leadingIcon={<TrashIcon size={16}/>} disabled={busy} onClick={() => { setDetails(null); setDeleting(job) }}>Delete</Button>
          </>}
        </div>}
        {details.events.length === 1 && <details className="dy-calendar-history">
          <summary className="au-setting"><ClockIcon size={17}/>Recent runs<CaretDownIcon size={14}/></summary>
          <CronRunHistory cronId={job.cronId || job.id} />
        </details>}
      </section>)}
    </Dialog>}
    {editing && <CronJobEditDialog job={editing} agentById={agentById} saving={busy} onClose={() => setEditing(null)} onSave={async (job, patch) => {
      setBusy(true)
      try { await updateCronShift({ shiftId: job.id, ...patch }); setEditing(null); await refresh() }
      finally { setBusy(false) }
    }} />}
  </section>
})

function CalendarComposer({ jobs, selection, hoursView, filter, onClose, onSaved, onPartial }: {
  jobs: RuntimeCronJob[]; selection: Selection; hoursView: boolean; filter: string; onClose: () => void; onSaved: (count: number) => void; onPartial: () => void
}) {
  const agents = useNexusStore(state => state.agents)
  const id = useId()
  const [agent, setAgent] = useState(agents.some(entry => entry.id === filter) ? filter : agents[0]?.id || '')
  const [model, setModel] = useState('')
  const [task, setTask] = useState('')
  const [title, setTitle] = useState('')
  const reusable = useMemo(() => {
    const ids = new Set(agents.map(entry => entry.id))
    const unique = new Set<string>()
    return jobs.filter(job => {
      if (job.source !== 'control-center' || !ids.has(job.agent) || !canCopy(job)) return false
      const key = JSON.stringify([job.agent, job.name, job.message, job.model, job.thinking])
      if (unique.has(key)) return false
      unique.add(key)
      return true
    })
  }, [jobs, agents])
  const [initial] = useState(() => {
    const slot = new Date(selection.date)
    if (!hoursView && !slot.getHours() && !slot.getMinutes()) slot.setHours(9)
    if (!hoursView && dayKey(slot) === dayKey(new Date()) && +slot <= Date.now()) {
      const upcoming = nextHour()
      if (dayKey(upcoming) === dayKey(slot)) return upcoming
      slot.setHours(23, 59)
    }
    if (hoursView && +slot === hourStart() && !selection.slots) {
      const later = new Date(Date.now() + 5 * 60_000)
      later.setSeconds(0, 0)
      return new Date(Math.min(+later, +slot + HOUR_MS - 60_000))
    }
    return slot
  })
  const [date, setDate] = useState(dayKey(initial))
  const [time, setTime] = useState(timeKey(initial))
  const [repeat, setRepeat] = useState('once')
  const [minute, setMinute] = useState(String(initial.getMinutes()))
  const [thinking, setThinking] = useState('')
  const [wake, setWake] = useState('now')
  const [timeout, setTimeoutMinutes] = useState('')
  const [progress, setProgress] = useState(0)
  const hourly = repeat === 'hourly'
  const selectedTime = date === dayKey(initial) && time === timeKey(initial) ? initial : localSlot(date, time)
  const recurring = repeat !== 'once'
  const expression = hourly && !minute ? '' : repeatExpression(repeat, hourly ? `00:${minute.padStart(2, '0')}` : time, date)
  const [previewMinute, setPreviewMinute] = useState(() => Math.floor(Date.now() / 60000))
  useEffect(() => {
    if (!recurring) return
    const tick = () => setPreviewMinute(Math.floor(Date.now() / 60000))
    const timer = window.setInterval(tick, 15000)
    window.addEventListener('focus', tick)
    return () => { window.clearInterval(timer); window.removeEventListener('focus', tick) }
  }, [recurring])
  const next = useMemo(() => {
    if (!recurring || !expression) return []
    try { return new Cron(expression, { timezone: localZone }).nextRuns(3, new Date(Math.max(Date.now(), previewMinute * 60000))) }
    catch { return [] }
  }, [recurring, expression, previewMinute])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const lock = useRef(false)
  const batch = useRef<{ key: string; schedule: string; kind: 'at' | 'cron'; saved?: boolean }[] | null>(null)
  const multiple = Boolean(selection.slots?.length)
  const availableModels = Array.from(new Set(agents.flatMap(entry => [entry.model?.primary, ...(entry.model?.fallbacks || []), entry.effectiveModel?.primary, ...(entry.effectiveModel?.fallbacks || [])]).filter((value): value is string => Boolean(value))))
  const modelsId = `${id}-models`
  const submit = async () => {
    if (lock.current || !agent || task.trim().length < 5) return
    if (!agents.some(entry => entry.id === agent)) { setError('Choose an available agent.'); return }
    if (timeout && (!Number.isInteger(+timeout) || +timeout < 1 || +timeout > 120)) {
      setError('Choose a whole number of minutes from 1 to 120.')
      return
    }
    if (recurring && !next.length) { setError('Choose a valid repeat time.'); return }
    if (!batch.current) {
      const name = title.trim()
      if (name.startsWith('-') || Array.from(name).some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) {
        setError('The title cannot start with a dash or contain control characters.')
        return
      }
      const dates = selection.slots
        ? selection.slots.map(slot => hoursView ? slot : localSlot(dayKey(slot), time))
        : [selectedTime]
      if (!recurring && dates.some(slot => !slot || +slot <= Date.now())) {
        setError('Choose a future local time for every selected slot.')
        return
      }
      batch.current = recurring
        ? [{ key: crypto.randomUUID(), schedule: expression, kind: 'cron' }]
        : dates.flatMap(slot => slot ? [{ key: crypto.randomUUID(), schedule: slot.toISOString(), kind: 'at' as const }] : [])
    }
    lock.current = true
    setSaving(true)
    setError('')
    const plan = batch.current
    const pending = plan.filter(item => !item.saved)
    let failure = ''
    let rejected = false
    // Schedule creation is serialized by the Gateway. Send one request at a time
    // and retain the same idempotency keys if a response goes missing.
    try {
      for (const item of pending) {
        const result = await apiRequest('/api/shifts/start', { method: 'POST', timeoutMs: 100_000, body: {
          calendar: true, idempotencyKey: item.key, name: title.trim() || 'Agent task', agent, ...(model.trim() ? { model: model.trim() } : {}),
          message: task.trim(), scheduleKind: item.kind, schedule: item.schedule, timezone: localZone,
          session: 'isolated', wake, ...(thinking ? { thinking } : {}),
          ...(timeout ? { timeoutSeconds: Number(timeout) * 60 } : {}),
        } })
        if (!result.ok) {
          failure = apiErrorMessage(result.error)
          rejected = result.status === 422 || result.status === 400 || result.status === 403
          break
        }
        item.saved = true
        setProgress(current => current + 1)
      }
    } catch (reason) { failure = reason instanceof Error ? reason.message : 'Could not save the schedule.' }
    finally { lock.current = false; setSaving(false) }
    const saved = plan.filter(item => item.saved).length
    if (saved === plan.length) onSaved(saved)
    else {
      if (rejected && !saved) batch.current = null
      setError(`${saved} of ${plan.length} scheduled. ${failure}`)
      if (saved) onPartial()
    }
  }
  return <Dialog open title={<span className="au-schedule-title"><CalendarPlusIcon size={20} aria-hidden="true"/>Schedule an agent</span>} className="dy-agent-calendar__dialog" onClose={onClose} preventClose={saving} footer={<>
    <Button size="compact" disabled={saving} onClick={onClose}>Close</Button>
    <Button type="submit" form={id} size="compact" variant="primary" loading={saving} disabled={!agent || task.trim().length < 5}>{saving ? multiple ? `Scheduling ${progress}/${selection.slots!.length}` : 'Scheduling…' : batch.current ? 'Retry remaining' : 'Schedule'}</Button>
  </>}>
    <form id={id} className="dy-agent-calendar__form au-schedule-form" onSubmit={event => { event.preventDefault(); void submit() }}>
      <fieldset disabled={saving || Boolean(batch.current)}>
        {multiple && <div className="dy-calendar-upcoming">
          <strong>{selection.slots!.length} runs · one per {hoursView ? 'hour' : 'day'}</strong>
          <details><summary>Review selected times</summary>
            <div className="dy-calendar-run-list">{selection.slots!.map(slot => {
              const run = hoursView ? slot : localSlot(dayKey(slot), time)
              return <time key={+slot} dateTime={run?.toISOString()}>{dateLabel.format(slot)} · {run ? run.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }) : 'Invalid time'}</time>
            })}</div>
          </details>
        </div>}
        {reusable.length > 0 && <label className="au-setting"><CopyIcon size={18}/>Reuse task<select aria-label="Start from an existing task" value="" onChange={event => {
          const job = reusable.find(item => item.id === event.target.value)
          if (!job) return
          setAgent(job.agent)
          setTitle(job.name.slice(0, 80))
          setTask(job.message)
          setModel(job.model || '')
          setThinking(job.thinking || '')
        }}>
          <option value="">Choose a task…</option>
          {reusable.map(job => <option key={job.id} value={job.id}>{job.name} · {agents.find(entry => entry.id === job.agent)?.name}</option>)}
        </select></label>}
        <label className="au-setting"><UserCircleIcon size={18}/>Agent<select required value={agent} onChange={event => { setAgent(event.target.value); setModel('') }}>{agents.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>
        <label><span className="au-field-title">Title <small>Optional</small></span><input maxLength={80} value={title} onChange={event => setTitle(event.target.value)} placeholder="Agent task" /></label>
        <label>Instructions<textarea required minLength={5} maxLength={50000} rows={3} value={task} onChange={event => setTask(event.target.value)} placeholder="What should this agent do?" /></label>
        {!multiple && <label className="au-setting"><RepeatIcon size={18}/>Repeat<select value={repeat} onChange={event => setRepeat(event.target.value)}>
          <option value="once">Once</option><option value="hourly">Every hour</option><option value="daily">Daily</option>
          <option value="weekdays">Weekdays</option><option value="weekends">Weekends</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option>
        </select></label>}
        <div className="dy-agent-calendar__timing">
          {!multiple && ['once', 'weekly', 'monthly'].includes(repeat) && <label>{repeat === 'weekly' ? 'Pick weekday' : repeat === 'monthly' ? 'Pick day of month' : 'Date'}<input type="date" required min={recurring ? undefined : dayKey(new Date())} value={date} onChange={event => setDate(event.target.value)} /></label>}
          {(!multiple || !hoursView) && <label>{hourly ? 'Minute of each hour' : 'Time'}{hourly
            ? <input type="number" required min={0} max={59} value={minute} onChange={event => setMinute(event.target.value)} />
            : <input type="time" required value={time} onChange={event => setTime(event.target.value)} />}</label>}
        </div>
        {!multiple && !recurring && selectedTime && +selectedTime <= Date.now() && <p role="status" className="dy-agent-calendar__notice">
          This time has passed. Choose a future date or time to schedule the task.
        </p>}
        <small className="dy-calendar-metadata"><ClockIcon size={15} aria-hidden="true"/>{localZone.replaceAll('_', ' ')}{recurring ? ' · repeats until stopped' : ''}</small>
        {recurring && next.length > 0 && <div className="dy-calendar-upcoming" aria-live="polite">
          <strong>Next runs</strong>
          {next.map(slot => <time key={+slot} dateTime={slot.toISOString()}>{dateLabel.format(slot)} · {clock.format(slot)}</time>)}
          {repeat === 'monthly' && Number(date.slice(-2)) > 28 && <small>Shorter months without this date are skipped.</small>}
        </div>}
        <details className="dy-agent-calendar__model" open={/authenticate|provider/i.test(error) || undefined}>
          <summary className="au-setting"><SlidersHorizontalIcon size={18}/>Run options<CaretDownIcon size={14}/></summary>
          <label>Connected model<input list={modelsId} maxLength={160} value={model} onChange={event => setModel(event.target.value)} placeholder="Use agent default" /></label>
          <datalist id={modelsId}>{availableModels.map(value => <option key={value} value={value} />)}</datalist>
          <div className="dy-agent-calendar__timing">
            <label>Thinking<select value={thinking} onChange={event => setThinking(event.target.value)}>
              <option value="">Agent default</option>
              {['off','minimal','low','medium','high','xhigh','max'].map(level => <option key={level} value={level}>{level === 'xhigh' ? 'Extra high' : level[0].toUpperCase() + level.slice(1)}</option>)}
            </select></label>
            <label>Wake<select value={wake} onChange={event => setWake(event.target.value)}><option value="now">Immediate</option><option value="next-heartbeat">Next heartbeat</option></select></label>
            <label>Timeout (minutes)<input type="number" min="1" max="120" step="1" value={timeout} placeholder="Agent default" onChange={event => setTimeoutMinutes(event.target.value)} /></label>
          </div>
        </details>
      </fieldset>
      {error && <p role="alert">{error}</p>}
    </form>
  </Dialog>
}
