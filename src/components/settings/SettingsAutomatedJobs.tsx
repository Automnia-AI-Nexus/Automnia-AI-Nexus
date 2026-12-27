import { useNoticeExpiry } from '../../hooks/useNoticeExpiry'
import { CronDeleteButton } from '../monitor/CronDeleteButton'
import { useMemo, useState } from 'react'
import { runRuntimeDoctorRepair, updateCronShift, useRuntimeCronJobs, type RuntimeCronJob } from '../../hooks/useRuntimeStatus'
import { editableCronValue } from '../monitor/cronEditState'
import { durationLabel } from './durationInput'
import { CronJobEditDialog } from '../monitor/CronJobEditDialog'
import '../monitor/gateway-workspace.css'
import { useNexusStore } from '../../store/nexusStore'

function formatSchedule(job: RuntimeCronJob) {
  const value = editableCronValue(job)
  if (job.scheduleKind === 'at' && Number.isFinite(Date.parse(value))) {
    return new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  }
  const every = /^(\d+)([smh])$/.exec(value)
  if (every && job.scheduleKind !== 'cron') {
    const factor = every[2] === 'h' ? 3600000 : every[2] === 'm' ? 60000 : 1000
    return 'Every ' + durationLabel(Number(every[1]) * factor)
  }
  return job.scheduleLabel || job.every || 'Schedule unavailable'
}

function formatNextRun(job: RuntimeCronJob) {
  if (job.status === 'paused') return 'Paused'
  if (job.status === 'ended' || job.status === 'completed') return 'Finished'
  const timestamp = job.nextRunAt
  if (!timestamp) return 'Not scheduled'
  const date = new Date(timestamp)
  return Number.isNaN(date.getTime())
    ? 'Time unavailable'
    : date.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
}

function statusLabel(job: RuntimeCronJob) {
  const value = job.status?.trim().toLowerCase()
  if (value === 'failed' || value === 'error') return 'Needs attention'
  if (value === 'paused') return 'Paused'
  if (value === 'ended') return 'Ended'
  if (value === 'running') return 'Running'
  if (value === 'completed' || value === 'complete') return 'Complete'
  return 'Active'
}

export function SettingsAutomatedJobs() {
  const agents = useNexusStore((state) => state.agents)
  const { jobs, error, loading, ready, refresh } = useRuntimeCronJobs(8_000, true)
  const agentById = useMemo(() => new Map(agents.map((agent) => [agent.id, agent])), [agents])
  const [editing, setEditing] = useState<RuntimeCronJob | null>(null)
  const [saving, setSaving] = useState(false)
  const [repairing, setRepairing] = useState(false)
  const [repairNotice, setRepairNotice] = useState('')
  const repairPhase = useNoticeExpiry(repairNotice, () => setRepairNotice(''))
  const missingAccount = jobs.some(job => job.systemOwned && /memory dreaming promotion/i.test(job.name)
    && /no recorded inference account/i.test(job.lastError || ''))
  async function repairOwnership() {
    if (!window.confirm('Run OpenClaw Doctor to repair legacy job ownership? This uses the configured account and may also fix other runtime settings.')) return
    setRepairing(true)
    try {
      const result = await runRuntimeDoctorRepair()
      setRepairNotice(result.ok ? 'Repair finished. Check the next scheduled run.' : 'Repair needs attention. Review the Doctor report in Monitor.')
      await refresh()
    } catch (error) {
      setRepairNotice(error instanceof Error ? error.message : 'Could not run OpenClaw Doctor.')
    } finally { setRepairing(false) }
  }

  return (
    <div className="dui-settings-jobs" data-settings-automated-jobs="true">
      {missingAccount && <div className="dui-settings-jobs__toolbar">
        <span>Memory Dreaming has no recorded inference account. Check the system agent above, then repair the legacy job.</span>
        <button type="button" className="dui-settings-jobs__refresh" disabled={repairing} onClick={() => void repairOwnership()}>
          {repairing ? 'Repairing…' : 'Run Doctor repair'}
        </button>
      </div>}
      {repairNotice && <p data-notice-phase={repairPhase} role="status">{repairNotice}</p>}
      <div className="dui-settings-jobs__toolbar">
        <div>
          <strong>{error ? (jobs.length ? 'Last known scheduler snapshot' : 'Scheduler unavailable') : `${jobs.length} scheduled job${jobs.length === 1 ? '' : 's'}`}</strong>
          <small>{error && jobs.length ? 'Showing the last successful response' : ready ? 'Live Automnia scheduler state' : 'Reading the Automnia scheduler…'}</small>
        </div>
        <button type="button" className="dui-settings-jobs__refresh" onClick={() => void refresh()} disabled={loading}>
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>

      {error && (
        <div className="dui-settings-jobs__notice" role="alert">
          Could not refresh the scheduler. Showing the last successful response when available.
        </div>
      )}

      {!jobs.length && !error && (
        <div className="dui-settings-jobs__empty">
          <strong>{loading ? 'Loading schedules…' : 'No scheduled jobs'}</strong>
          <span>Active and paused automations appear here.</span>
        </div>
      )}

      {jobs.length > 0 && (
        <div className="dui-settings-jobs__list" role="list" aria-label="Scheduled jobs">
          {jobs.map((job) => {
            const owner = agentById.get(job.agent)?.name || job.agent || 'Default agent'
            return (
              <article key={job.cronId || job.id} className="dui-settings-job" role="listitem" data-job-id={job.cronId}>
                <div className="dui-settings-job__head">
                  <div>
                    <strong>{job.name || 'Automnia cron job'}</strong>
                    <span>{owner} · {job.source === 'control-center' ? 'Automnia schedule' : job.source === 'system-cron' ? 'System crontab' : 'Automnia Gateway schedule'}</span>
                  </div>
                  <b data-state={job.status || 'active'}>{statusLabel(job)}</b>
                  {job.source !== 'system-cron' && !job.systemOwned && (
                    <button type="button" className="dui-settings-jobs__refresh" aria-label={`Edit schedule for ${job.name}`} onClick={() => setEditing(job)}>{job.lastError || ['failed', 'error', 'paused', 'completed', 'ended'].includes(job.status || '') ? 'Reschedule' : 'Edit'}</button>
                  )}
                  <CronDeleteButton job={job} disabled={saving || !!error} refresh={refresh} />
                </div>
                <dl className="dui-settings-job__meta">
                  <div><dt>Schedule</dt><dd>{formatSchedule(job)}</dd></div>
                  <div><dt>Next run</dt><dd>{formatNextRun(job)}</dd></div>
                </dl>
              </article>
            )
          })}
        </div>
      )}
      {editing && <CronJobEditDialog job={editing} agentById={agentById} saving={saving}
        onClose={() => setEditing(null)}
        onSave={async (job, patch) => {
          setSaving(true)
          try {
            await updateCronShift({ shiftId: job.id, ...patch })
            setEditing(null)
            await refresh()
          } finally {
            setSaving(false)
          }
        }}
      />}
    </div>
  )
}
