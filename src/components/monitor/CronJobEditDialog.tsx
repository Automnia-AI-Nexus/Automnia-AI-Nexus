import { useId, useMemo, useRef, useState } from 'react'
import { CalendarDotsIcon } from '@phosphor-icons/react/dist/csr/CalendarDots'
import { ClockIcon } from '@phosphor-icons/react/dist/csr/Clock'
import { Dialog, Button } from '../ui'
import type { RuntimeCronJob } from '../../hooks/useRuntimeStatus'
import type { OpenClawAgent } from '../../types/nexus'
import { buildCronEditPatch, editableCronKind, editableCronValue, toLocalDateTimeInput, type CronEditPatch } from './cronEditState'
import type { ShiftScheduleKind } from './shiftScheduleHelpers'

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
  const [drafts, setDrafts] = useState<Record<ShiftScheduleKind, string>>(() => ({ every: '1h', cron: '0 9 * * 1-5', at: new Date(Date.now() + 3_600_000).toISOString(), [editableCronKind(job)]: editableCronValue(job) }))
  const [timezone, setTimezone] = useState(job.timezone || '')
  const [message, setMessage] = useState(job.message)
  const [error, setError] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const [discarding, setDiscarding] = useState(false)
  const submitLock = useRef(false)
  const schedule = drafts[kind]
  const result = useMemo(() => buildCronEditPatch(job, { name, kind, schedule, timezone, message }), [job, name, kind, schedule, timezone, message])
  const changed = name.trim() !== job.name.trim() || kind !== editableCronKind(job) || schedule.trim() !== editableCronValue(job) || timezone !== (job.timezone || '') || message.trim() !== job.message.trim()
  const messageEditable = job.payloadKind !== 'command' && job.payloadKind !== 'script'
  const owner = agentById.get(job.agent)?.name || job.agent
  const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const setSchedule = (value: string) => { setDrafts(previous => ({ ...previous, [kind]: value })); setError('') }
  const requestClose = () => { if (saving || submitLock.current) return; if (changed) setDiscarding(true); else onClose() }
  const submit = async () => {
    setSubmitted(true)
    const validated = buildCronEditPatch(job, { name, kind, schedule, timezone, message })
    if (validated.error || !Object.keys(validated.patch).length || submitLock.current || saving) return
    submitLock.current = true
    setError('')
    try { await onSave(job, validated.patch) } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : String(saveError))
    } finally { submitLock.current = false }
  }
  return (
    <Dialog open onClose={requestClose} preventClose={saving} title={<span className="gw-editor-title"><CalendarDotsIcon size={21} aria-hidden="true" />Edit scheduled run</span>} description={`${owner} · ${job.source === 'control-center' ? 'Automnia schedule' : 'OpenClaw schedule'}`} className="gw-cron-editor"
      footer={<><span className="gw-editor-save-hint">{changed ? 'Unsaved changes' : 'Schedule is up to date'}</span><Button variant="secondary" size="compact" disabled={saving} onClick={requestClose}>Cancel</Button><Button type="submit" form={formId} variant="primary" size="compact" loading={saving} disabled={!changed || Boolean(result.error)}>{saving ? 'Saving…' : 'Save changes'}</Button></>}
    >
      <form id={formId} className="gw-editor-form" onSubmit={event => { event.preventDefault(); void submit() }}>
        <label className="gw-field"><span>Run name</span><input value={name} onChange={event => { setName(event.target.value); setError('') }} maxLength={80} disabled={saving} required placeholder="Give this run a clear name" /></label>
        <fieldset className="gw-schedule-fieldset" disabled={saving}><legend>When should this run?</legend><div className="gw-schedule-types">{([{ value: 'every', label: 'Interval', detail: 'Repeat regularly' }, { value: 'cron', label: 'Cron expression', detail: 'A precise schedule' }, { value: 'at', label: 'One time', detail: 'A single future run' }] as const).map(option => <label key={option.value} className="gw-schedule-type" data-selected={kind === option.value}><input type="radio" name={`${formId}-kind`} value={option.value} checked={kind === option.value} onChange={() => { setKind(option.value); setError(''); setSubmitted(false) }} /><strong>{option.label}</strong><small>{option.detail}</small></label>)}</div></fieldset>
        <div className="gw-schedule-inputs">
          <label className="gw-field"><span>{kind === 'every' ? 'Repeat every' : kind === 'cron' ? 'Cron expression' : 'Date and time'}</span>
            {kind === 'at' ? <input type="datetime-local" value={toLocalDateTimeInput(schedule)} onChange={event => { const date = new Date(event.target.value); setSchedule(Number.isFinite(date.getTime()) ? date.toISOString() : '') }} disabled={saving} aria-describedby={`${formId}-schedule-help`} required /> : <input className="gw-mono-input" value={schedule} onChange={event => setSchedule(event.target.value)} placeholder={kind === 'every' ? '15m' : '0 9 * * 1-5'} maxLength={240} disabled={saving} aria-describedby={`${formId}-schedule-help`} required />}
            <small id={`${formId}-schedule-help`}>{kind === 'every' ? 'Use s, m, h, d, or w. For example, 30m runs every 30 minutes.' : kind === 'cron' ? 'Minute · hour · day · month · weekday. An optional first field sets seconds.' : `Shown in ${localZone}. Saved with its exact UTC offset.`}</small>
          </label>
          {kind === 'cron' && <label className="gw-field"><span>Timezone</span><input value={timezone} onChange={event => setTimezone(event.target.value)} placeholder="Gateway default" list={`${formId}-zones`} disabled={saving} /><datalist id={`${formId}-zones`}>{Array.from(new Set([localZone, 'UTC', 'America/New_York', 'America/Los_Angeles', 'Europe/London', 'Europe/Paris', 'Asia/Tokyo'])).map(zone => <option key={zone} value={zone} />)}</datalist><small>{timezone || 'Uses the existing gateway timezone.'}</small></label>}
        </div>
        {kind === 'every' && <div className="gw-schedule-presets" aria-label="Interval presets">{['5m', '15m', '30m', '1h', '6h', '1d'].map(value => <button type="button" key={value} aria-pressed={schedule === value} disabled={saving} onClick={() => setSchedule(value)}>{value}</button>)}</div>}
        {kind === 'cron' && <div className="gw-schedule-presets" aria-label="Cron presets">{[{ label: 'Hourly', value: '0 * * * *' }, { label: 'Daily at 9', value: '0 9 * * *' }, { label: 'Weekdays at 9', value: '0 9 * * 1-5' }].map(preset => <button type="button" key={preset.value} aria-pressed={schedule === preset.value} disabled={saving} onClick={() => setSchedule(preset.value)}>{preset.label}</button>)}</div>}
        <div className="gw-editor-note"><ClockIcon size={16} aria-hidden="true" /><span>{kind === 'every' ? `Repeats at a fixed interval${schedule ? ` of ${schedule}` : ''}.` : kind === 'cron' ? `Runs on the expression above${timezone ? ` in ${timezone}` : ' in the gateway timezone'}.` : schedule && Number.isFinite(Date.parse(schedule)) ? `Runs once on ${new Date(schedule).toLocaleString()}.` : 'Choose a future date and time.'}{job.endsAt && job.source === 'control-center' ? ` This shift ends ${new Date(job.endsAt).toLocaleString()}.` : ''}</span></div>
        <label className="gw-field"><span>{messageEditable ? 'Instructions' : 'Command'}</span><textarea value={message} onChange={event => { setMessage(event.target.value); setError('') }} disabled={saving || !messageEditable} rows={7} maxLength={50_000} required={messageEditable} placeholder="Describe what the agent should do and what to report back." /><small>{messageEditable ? 'Keep the task specific so each run produces a useful result.' : 'System commands are managed outside this editor.'}</small></label>
        {(error || (submitted && result.error)) && <div className="gw-form-error" role="alert">{error || result.error}</div>}
        {result.error && !submitted && <p className="gw-field-hint" role="status">{result.error}</p>}
        {job.lastError && <details className="gw-last-error"><summary>Last run issue</summary><pre>{job.lastError}</pre></details>}
        {discarding && <div className="gw-discard" role="alert"><div><strong>Discard your changes?</strong><p>Your saved schedule will stay as it is.</p></div><Button size="compact" variant="quiet" onClick={() => setDiscarding(false)}>Keep editing</Button><Button size="compact" variant="danger" onClick={onClose}>Discard</Button></div>}
      </form>
    </Dialog>
  )
}
