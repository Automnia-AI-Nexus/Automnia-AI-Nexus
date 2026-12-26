import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Cron } from 'croner'
import { CalendarDotsIcon } from '@phosphor-icons/react/dist/csr/CalendarDots'
import { RepeatIcon } from '@phosphor-icons/react/dist/csr/Repeat'
import { TimerIcon } from '@phosphor-icons/react/dist/csr/Timer'
import { ClockIcon } from '@phosphor-icons/react/dist/csr/Clock'
import { Dialog, Button } from '../ui'
import type { RuntimeCronJob } from '../../hooks/useRuntimeStatus'
import type { OpenClawAgent } from '../../types/nexus'
import { buildCronEditPatch, canEditCronModel, editableCronKind, editableCronValue, intervalInput, toLocalDateTimeInput, type CronEditPatch } from './cronEditState'
import { CronModelField } from './CronModelField'
import type { ShiftScheduleKind } from './shiftScheduleHelpers'
import './schedule-fields.css'
import './cron-editor.css'

const kinds = [
  { value: 'every', label: 'Interval', icon: TimerIcon },
  { value: 'cron', label: 'Cron', icon: RepeatIcon },
  { value: 'at', label: 'Once', icon: CalendarDotsIcon },
] as const
const intervals = ['5m', '15m', '30m', '1h', '6h', '1d'].map(label => ({ label, value: intervalInput(label) }))
const expressions = [
  { label: 'Hourly', value: '0 * * * *' },
  { label: 'Daily at 9 AM', value: '0 9 * * *' },
  { label: 'Weekdays at 9 AM', value: '0 9 * * 1-5' },
]

function cronHint(value: string, zone: string, now: Date) {
  try {
    const match = new Cron(value.trim(), { timezone: zone.trim() || undefined }).nextRun(now)
    if (match) {
      const formatted = match.toLocaleString(undefined, {
        timeZone: zone.trim() || undefined, weekday: 'short', month: 'short', day: 'numeric',
        hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
      })
      return (zone.trim() ? 'Next match · ' : 'Local preview · ') + formatted
    }
  } catch { /* Validation below identifies the field to fix. */ }
  return 'Minute · hour · day · month · weekday'
}

export function CronJobEditDialog({ job, agentById, saving, onClose, onSave }: {
  job: RuntimeCronJob
  agentById: Map<string, OpenClawAgent>
  saving: boolean
  onClose: () => void
  onSave: (job: RuntimeCronJob, patch: CronEditPatch) => Promise<void>
}) {
  const formId = useId()
  const [name, setName] = useState(job.name)
  const [kind, setKind] = useState<ShiftScheduleKind>(() => editableCronKind(job))
  const initialSchedule = editableCronKind(job) === 'every' ? intervalInput(editableCronValue(job)) : editableCronValue(job)
  const [drafts, setDrafts] = useState<Record<ShiftScheduleKind, string>>(() => ({ every: '1h', cron: '0 9 * * 1-5', at: new Date(Date.now() + 3_600_000).toISOString(), [editableCronKind(job)]: initialSchedule }))
  const [timezone, setTimezone] = useState(job.timezone || '')
  const [message, setMessage] = useState(job.message)
  const [model, setModel] = useState(job.model || '')
  const [error, setError] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const [discarding, setDiscarding] = useState(false)
  const submitLock = useRef(false)
  const schedule = drafts[kind]
  const canResume = job.status === 'paused' || job.status === 'ended' || job.status === 'completed' || Boolean(job.lastError)
  const result = useMemo(() => buildCronEditPatch(job, { name, kind, schedule, timezone, message, model }), [job, name, kind, schedule, timezone, message, model])
  const rescheduling = canResume && result.patch.scheduleKind === 'at'
  const changed = result.error
    ? name.trim() !== job.name.trim() || kind !== editableCronKind(job) || schedule.trim() !== initialSchedule ||
      (kind === 'cron' && timezone.trim() !== (job.timezone || '')) || message.trim() !== job.message.trim() || model !== (job.model || '')
    : Object.keys(result.patch).length > 0
  const messageEditable = job.payloadKind !== 'command' && job.payloadKind !== 'script'
  const owner = agentById.get(job.agent)?.name || job.agent
  const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const setSchedule = (value: string) => { setDrafts(previous => ({ ...previous, [kind]: value })); setError('') }
  const requestClose = () => {
    if (saving || submitLock.current) return
    if (discarding) setDiscarding(false)
    else if (changed) setDiscarding(true)
    else onClose()
  }
  const submit = async () => {
    setSubmitted(true)
    const validated = buildCronEditPatch(job, { name, kind, schedule, timezone, message, model })
    if (validated.error || !Object.keys(validated.patch).length || submitLock.current || saving) return
    submitLock.current = true
    setError('')
    if (canResume && validated.patch.scheduleKind === 'at') validated.patch.resume = true
    try { await onSave(job, validated.patch) } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : String(saveError))
    } finally { submitLock.current = false }
  }
  const presets = kind === 'every' ? intervals : kind === 'cron' ? expressions : []
  const [previewTime, setPreviewTime] = useState(() => new Date())
  useEffect(() => {
    if (kind !== 'cron') return
    const refresh = () => setPreviewTime(new Date())
    const timer = window.setInterval(refresh, 30_000)
    window.addEventListener('focus', refresh)
    return () => { window.clearInterval(timer); window.removeEventListener('focus', refresh) }
  }, [kind])
  const hint = useMemo(() => kind === 'cron' ? cronHint(schedule, timezone, previewTime)
    : kind === 'at' ? localZone.replaceAll('_', ' ') : 'Use minutes, m:ss, or a duration like 1h.',
  [kind, schedule, timezone, previewTime, localZone])
  return (
    <Dialog open onClose={requestClose} preventClose={saving} className="gw-cron-editor"
      title={<span className="au-schedule-title"><CalendarDotsIcon size={20} aria-hidden="true" />Edit scheduled run</span>}
      description={owner + ' · ' + (job.source === 'control-center' ? 'Automnia schedule' : 'Automnia Gateway schedule')}
      footer={discarding ? <div className="gw-discard" role="alert">
        <strong>Discard changes?</strong>
        <Button variant="quiet" size="compact" autoFocus onClick={() => setDiscarding(false)}>Keep editing</Button>
        <Button variant="danger" size="compact" onClick={onClose}>Discard</Button>
      </div> : <>
        {changed && <span className="gw-editor-save-hint">Unsaved changes</span>}
        <Button size="compact" disabled={saving} onClick={requestClose}>Cancel</Button>
        <Button type="submit" form={formId} variant="primary" size="compact" loading={saving} disabled={!changed || Boolean(result.error)}>
          {saving ? 'Saving…' : rescheduling ? 'Reschedule and enable' : 'Save changes'}
        </Button>
      </>}
    >
      <form id={formId} className="gw-editor-form au-schedule-form" inert={discarding} onSubmit={event => { event.preventDefault(); if (!discarding) void submit() }}>
        <label className="gw-field">Run name
          <input value={name} onChange={event => { setName(event.target.value); setError('') }} maxLength={80} disabled={saving} required placeholder="Give this run a clear name" />
        </label>
        <label className="gw-field">{messageEditable ? 'Instructions' : 'Command'}
          <textarea value={message} onChange={event => { setMessage(event.target.value); setError('') }} disabled={saving || !messageEditable}
            rows={3} maxLength={50_000} required={messageEditable} placeholder="What should the agent do?" />
          {!messageEditable && <small>System commands are managed outside this editor.</small>}
        </label>
        {canEditCronModel(job) && <CronModelField agent={agentById.get(job.agent)} saved={job.model || ''}
          value={model} disabled={saving} onChange={value => { setModel(value); setError('') }} />}
        <fieldset className="gw-schedule-fieldset" disabled={saving}>
          <legend className="sr-only">When should this run?</legend>
          <div className="gw-schedule-types">
            {kinds.map(({ value, label, icon: Icon }) => (
              <label key={value} className="gw-schedule-type" data-selected={kind === value}>
                <input type="radio" name={formId + '-kind'} value={value} checked={kind === value}
                  onChange={() => { setKind(value); setPreviewTime(new Date()); setError(''); setSubmitted(false) }}/>
                <Icon size={17} aria-hidden="true"/>{label}
              </label>
            ))}
          </div>
          <div className="gw-schedule-inputs">
            <label className="gw-field">{kind === 'every' ? 'Repeat every (minutes)' : kind === 'cron' ? 'Cron expression' : 'Date and time'}
              {kind === 'at'
                ? <input type="datetime-local" value={toLocalDateTimeInput(schedule)} onChange={event => {
                  const date = new Date(event.target.value)
                  setSchedule(Number.isFinite(+date) && toLocalDateTimeInput(event.target.value) === event.target.value ? date.toISOString() : '')
                }} aria-describedby={formId + '-schedule-help'} required />
                : <input className="gw-mono-input" value={schedule} onChange={event => setSchedule(event.target.value)}
                  placeholder={kind === 'every' ? '15' : '0 9 * * 1-5'} maxLength={240} spellCheck={false} aria-describedby={formId + '-schedule-help'} required />}
            </label>
            {kind === 'cron' && <label className="gw-field">Time zone
              <input value={timezone} onChange={event => { setTimezone(event.target.value); setError('') }} placeholder="Gateway default" list={formId + '-zones'} />
              <datalist id={formId + '-zones'}>
                {Array.from(new Set([localZone, 'UTC', 'America/New_York', 'America/Los_Angeles', 'Europe/London', 'Europe/Paris', 'Asia/Tokyo'])).map(zone => <option key={zone} value={zone} />)}
              </datalist>
            </label>}
          </div>
          {presets.length > 0 && <div className="gw-schedule-presets" role="group" aria-label={kind === 'every' ? 'Interval presets' : 'Cron presets'}>
            {presets.map(preset => <button type="button" key={preset.value} aria-pressed={schedule === preset.value}
              onClick={() => setSchedule(preset.value)}>{preset.label}</button>)}
          </div>}
          <small id={formId + '-schedule-help'} className="gw-editor-note"><ClockIcon size={15} aria-hidden="true"/>{hint}</small>
          {job.endsAt && job.source === 'control-center' && <small className="gw-editor-note">Shift ends {new Date(job.endsAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</small>}
        </fieldset>
        {canResume && <p className="gw-editor-note">{rescheduling
          ? 'Saving enables this job for one run at the selected time and replaces its previous schedule.'
          : 'Choose Once and a future date to reschedule and enable this job.'}</p>}
        {job.lastError && <details className="gw-last-error"><summary>Last run issue</summary><pre>{job.lastError}</pre></details>}
        {(error || result.error) && <p className="gw-field-hint" role={error || submitted ? 'alert' : 'status'}>{error || result.error}</p>}
      </form>
    </Dialog>
  )
}
