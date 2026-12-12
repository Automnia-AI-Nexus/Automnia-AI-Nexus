import { useEffect, useState } from 'react'
import { apiErrorMessage, apiRequest } from '../../api/client'

type Run = {
  runAtMs: number | null
  durationMs: number | null
  status: string
  deliveryStatus: string
  error: string
}

const runLabels: Record<string, string> = { ok: 'Succeeded', error: 'Failed', skipped: 'Skipped' }
const runDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export function CronRunHistory({ cronId }: { cronId: string }) {
  const [attempt, setAttempt] = useState(0)
  const [runs, setRuns] = useState<Run[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    void apiRequest<Run[]>(`/api/shifts/runs?${new URLSearchParams({ cronId })}`, { signal: controller.signal, timeoutMs: 8_000 })
      .then(result => {
        if (controller.signal.aborted) return
        if (result.ok && Array.isArray(result.data)) setRuns(result.data)
        else setError(result.ok ? 'Run history is unavailable' : apiErrorMessage(result.error))
      }).catch(() => { if (!controller.signal.aborted) setError('Run history is unavailable') })
    return () => controller.abort()
  }, [attempt, cronId])

  return <div className="gw-run-history">
    <h5>Recent runs</h5>
    {error ? <div role="status" title={error}>Couldn’t load runs <button type="button" className="gw-text-button" onClick={() => { setError(''); setAttempt(value => value + 1) }}>Retry</button></div>
      : !runs ? <p role="status">Loading runs…</p>
      : !runs.length ? <p>No runs yet</p>
      : <ul>{runs.map((run, index) => <li key={`${run.runAtMs}-${index}`}>
        <div><strong data-run-status={run.status}>{runLabels[run.status] || 'Unknown'}</strong>
          {run.runAtMs !== null && Math.abs(run.runAtMs) <= 8.64e15 && <span>{runDate.format(run.runAtMs)}</span>}
          {run.durationMs !== null && run.durationMs >= 0 && <span>{Math.max(1, Math.round(run.durationMs / 1_000))}s</span>}
          {run.deliveryStatus === 'not-delivered' && <span>Delivery failed</span>}
        </div>
        {run.error && <p>{run.error}</p>}
      </li>)}</ul>}
  </div>
}
