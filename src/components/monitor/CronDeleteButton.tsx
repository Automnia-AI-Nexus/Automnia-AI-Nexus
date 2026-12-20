import { useState } from 'react'
import { TrashIcon } from '@phosphor-icons/react/dist/csr/Trash'
import { stopCronShift } from '../../hooks/useRuntimeStatus'
import { Dialog } from '../ui/Dialog'

type Schedule = { id: string; name: string; agent: string; systemOwned?: boolean; source?: string; status?: string }

export function CronDeleteButton({ job, disabled, refresh }: {
  job: Schedule
  disabled: boolean
  refresh: () => Promise<void>
}) {
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (job.systemOwned || job.source === 'system-cron' || !job.id || ['completed', 'ended'].includes(job.status || '')) return null
  const name = job.name || 'Untitled schedule'
  const remove = async () => {
    if (busy || disabled) return
    setBusy(true)
    setError('')
    try {
      await stopCronShift(job.id, true)
      setConfirm(false)
      await refresh()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not delete the schedule. Try again.')
    } finally { setBusy(false) }
  }
  return <>
    <button type="button" aria-label={`Delete schedule for ${name}`} title="Delete schedule" className="gw-job-action cron-trash"
      disabled={disabled || busy} onClick={() => { setError(''); setConfirm(true) }}><TrashIcon size={16} aria-hidden /></button>
    {confirm && <Dialog open className="cron-delete-dialog au-glass-menu" role="alertdialog" title="Delete schedule?"
      onClose={() => setConfirm(false)} preventClose={busy} footer={<>
        <button type="button" disabled={busy} onClick={() => setConfirm(false)}>Cancel</button>
        <button type="button" disabled={disabled || busy} onClick={() => void remove()}>{busy ? 'Deleting…' : 'Delete schedule'}</button>
      </>}>
      <p><strong>{name}</strong> · {job.agent}</p>
      <p>This permanently removes future runs. Work already in progress may continue.</p>
      {error && <p role="alert">{error}</p>}
    </Dialog>}
  </>
}
