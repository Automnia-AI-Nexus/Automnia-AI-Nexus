import { Cron } from 'croner'
import type { RuntimeCronJob } from '../../hooks/useRuntimeStatus'

export const HOUR_MS = 3_600_000
export const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone

export function localDayStart(date: Date, offset = 0) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset)
}

// Walk elapsed hours between local midnights so the repeated hour on a
// fall-back day remains independently schedulable.
export function daySlots(date: Date) {
  const start = +localDayStart(date)
  const end = +localDayStart(date, 1)
  return Array.from({ length: Math.ceil((end - start) / HOUR_MS) }, (_, i) => new Date(start + i * HOUR_MS))
}

export function repeatExpression(mode: string, time: string, date: string) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return ''
  const [hour, minute] = time.split(':').map(Number)
  const slot = localSlot(date, time)
  if (mode === 'hourly') return `${minute} * * * *`
  if (!slot) return ''
  const days = mode === 'weekdays' ? '1-5' : mode === 'weekends' ? '0,6' : mode === 'weekly' ? slot.getDay() : '*'
  return `${minute} ${hour} ${mode === 'monthly' ? slot.getDate() : '*'} * ${days}`
}

export function dayKey(date: Date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part, index) => String(part).padStart(index ? 2 : 4, '0')).join('-')
}

export function timeKey(date: Date) {
  return [date.getHours(), date.getMinutes()].map(part => String(part).padStart(2, '0')).join(':')
}

export function localSlot(day: string, time: string) {
  const date = new Date(`${day}T${time}`)
  return Number.isFinite(+date) && dayKey(date) === day && timeKey(date) === time ? date : null
}

export function monthDays(month: Date) {
  const first = new Date(month.getFullYear(), month.getMonth(), 1)
  const length = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()
  return Array.from({ length: Math.ceil((first.getDay() + length) / 7) * 7 }, (_, index) =>
    new Date(first.getFullYear(), first.getMonth(), index - first.getDay() + 1))
}

export function runDates(job: RuntimeCronJob, start: number, end: number): Date[] {
  const next = Date.parse(job.nextRunAt || '')
  const expiry = Date.parse(job.endsAt || '')
  const stop = Number.isFinite(expiry) ? Math.min(expiry, end) : end
  if (stop <= start) return []
  const schedule = job.scheduleLabel || job.every
  if (/^(disabled|paused|stopped|expired|completed|ended)$/i.test(job.status || '')) return []
  const first = Number.isFinite(next) ? next : job.scheduleKind === 'at' ? Date.parse(schedule) : NaN
  const onlyNext = first >= start && first < stop ? [new Date(first)] : []
  if (job.scheduleKind === 'cron' && Number.isFinite(next)) {
    try {
      const cron = new Cron(schedule, { timezone: job.timezone || localZone })
      const dates = [...onlyNext]
      let cursor = new Date(Math.max(next + 1, start) - 1)
      for (let count = 0; count < 1000; count++) {
        const slot = cron.nextRun(cursor)
        if (!slot || +slot >= stop) break
        if (+slot > next && +slot >= start) dates.push(slot)
        cursor = slot
      }
      return dates
    } catch {
      return onlyNext
    }
  }
  if (job.scheduleKind === 'every' && Number.isFinite(next)) {
    const interval = schedule?.trim().toLowerCase().match(/^(\d+)\s*([smhdw])$/u)
    if (interval) {
      const period = Number(interval[1]) * ({ s: 1000, m: 60_000, h: HOUR_MS, d: 24 * HOUR_MS, w: 168 * HOUR_MS }[interval[2]] || 0)
      if (Number.isSafeInteger(period) && period > 0) {
        const firstVisible = next + Math.max(0, Math.ceil((start - next) / period)) * period
        return Array.from({ length: Math.min(1000, Math.max(0, Math.ceil((stop - firstVisible) / period))) }, (_, i) => new Date(firstVisible + i * period))
      }
    }
  }
  return onlyNext
}

/** Use the rendered order, including both instances of a repeated local hour. */
export function calendarRange(cells: Date[], start: number, end: number, base: number[], month: boolean, now: number) {
  const floor = month ? +localDayStart(new Date(now)) : now + 1
  const range = cells.slice(Math.min(start, end), Math.max(start, end) + 1).map(Number)
  return [...new Set([...base, ...range])].filter(time => time >= floor).sort((a, b) => a - b)
}
