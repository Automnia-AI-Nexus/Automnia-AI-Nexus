import { minutesText, readMinutes } from '../settings/durationInput'
import type { RuntimeCronJob } from '../../hooks/useRuntimeStatus'
import { validateClientShiftSchedule, type ShiftScheduleKind } from './shiftScheduleHelpers'

export type CronEditPatch = {
  resume?: true
  name?: string
  model?: string | null
  scheduleKind?: ShiftScheduleKind
  schedule?: string
  timezone?: string
  message?: string
  messageMode?: 'message' | 'system-event'
}

export function canEditCronModel(job: RuntimeCronJob) {
  if (job.systemOwned || job.source === 'system-cron') return false
  return job.payloadKind ? /^agent-?turn$/i.test(job.payloadKind) : job.session !== 'main'
}

export function editableCronKind(job: RuntimeCronJob): ShiftScheduleKind {
  return job.scheduleKind === 'cron' || job.scheduleKind === 'at' ? job.scheduleKind : 'every'
}

export function editableCronValue(job: RuntimeCronJob): string {
  const kind = editableCronKind(job)
  if (kind === 'at') return job.nextRunAt || (job.scheduleLabel && job.scheduleLabel !== 'once' ? job.scheduleLabel : '')
  const value = job.scheduleLabel && job.scheduleLabel !== kind ? job.scheduleLabel : job.every
  if (kind === 'cron') return value || ''
  const clean = (value || '').trim().toLowerCase().replace(/^every\s+/u, '')
  const match = clean.match(/^(\d+)\s*(s|sec|secs|seconds?|m|min|mins|minutes?|h|hr|hrs|hours?|d|days?|w|weeks?)$/u)
  return match ? `${match[1]}${match[2][0]}` : clean
}

export function intervalInput(value: string) {
  const seconds = /^(\d+)s$/.exec(value)
  return seconds ? minutesText(Number(seconds[1])) : value.replace(/^(\d+)m$/, '$1')
}

function intervalSchedule(value: string) {
  const seconds = readMinutes(value)
  if (!Number.isInteger(seconds)) return value
  return seconds % 60 === 0 ? seconds / 60 + 'm' : seconds + 's'
}

/** Only changed fields are sent: re-saving an interval resets its anchor. */
export function buildCronEditPatch(job: RuntimeCronJob, draft: {
  name: string
  kind: ShiftScheduleKind
  schedule: string
  timezone: string
  message: string
  model?: string
}, now = Date.now()): { patch: CronEditPatch; error: string } {
  const patch: CronEditPatch = {}
  const name = draft.name.trim()
  if (!name || name.length > 80 || name.startsWith('-') || Array.from(name).some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) return { patch, error: 'Enter a name of 1–80 characters without control characters or a leading dash.' }
  if (name !== job.name.trim()) patch.name = name
  if (draft.model !== undefined && canEditCronModel(job) && draft.model !== (job.model || '')) {
    patch.model = draft.model || null
  }
  const existing = editableCronValue(job)
  const schedule = draft.kind === 'every' ? intervalSchedule(draft.schedule.trim()) : draft.schedule.trim()
  const timingChanged = draft.kind !== editableCronKind(job) || (schedule !== existing && !(draft.kind === 'every' && intervalInput(schedule) === intervalInput(existing)))
  if (timingChanged) {
    const result = validateClientShiftSchedule(draft.kind, schedule)
    if (!result.valid) return { patch, error: result.error }
    if (draft.kind === 'at' && !/^\+?\d+[smhdw]$/iu.test(result.normalized) && Date.parse(result.normalized) <= now) return { patch, error: 'Choose a future date and time for this run.' }
    patch.scheduleKind = draft.kind
    patch.schedule = result.normalized
  }
  if (draft.kind === 'cron' && draft.timezone.trim() !== (job.timezone || '')) {
    try { new Intl.DateTimeFormat('en', { timeZone: draft.timezone.trim() }).format() } catch { return { patch, error: 'Enter a valid timezone, such as America/New_York or UTC.' } }
    patch.timezone = draft.timezone.trim()
  }
  if (job.payloadKind !== 'command' && job.payloadKind !== 'script') {
    const message = draft.message.trim()
    if (!message || message.length > 50_000) return { patch, error: 'Enter instructions of 1–50,000 characters.' }
    if (message !== job.message.trim()) {
      patch.message = message
      patch.messageMode = job.payloadKind === 'systemEvent' || job.payloadKind === 'system-event' || (!job.payloadKind && job.session === 'main') ? 'system-event' : 'message'
    }
  }
  return { patch, error: '' }
}

export function toLocalDateTimeInput(value: string): string {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}T${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

/** null means start now. An empty datetime field is an unfinished selection. */
export function validTeamStart(value: string | null, now: number) {
  if (value === null) return true
  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) && timestamp > now && toLocalDateTimeInput(value) === value
}
