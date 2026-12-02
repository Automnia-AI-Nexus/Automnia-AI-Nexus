import { useEffect, useState } from 'react'
import { apiErrorMessage, apiRequest } from '../../api/client'

type SearchStatus = { enabled: boolean; route: { kind: string; label: string; reason?: string } }
type SearchOutcome = { key: string; status?: SearchStatus; error?: string; retrying?: boolean }

export function AgentWebSearchStatus({ agentId, revision }: { agentId: string; revision: string }) {
  const [outcome, setOutcome] = useState<SearchOutcome | null>(null)
  const [retry, setRetry] = useState(0)
  const requestKey = JSON.stringify([agentId, revision, retry])
  const current = outcome?.key === requestKey ? outcome : null
  const status = current?.status
  const error = current?.error

  useEffect(() => {
    const controller = new AbortController()
    const retryDelays = [1_500, 3_000, 6_000, 10_000]
    let retryCount = 0
    let retryTimer: number | null = null
    let loadStatus: () => Promise<void> = async () => undefined
    const scheduleRetry = (message: string) => {
      if (retryCount >= retryDelays.length) {
        setOutcome({ key: requestKey, error: message })
        return
      }
      const nextRetry = retryCount + 1
      setOutcome({ key: requestKey, error: message, retrying: true })
      retryTimer = window.setTimeout(() => {
        retryCount = nextRetry
        void loadStatus()
      }, retryDelays[retryCount])
    }
    loadStatus = async () => {
      try {
        const result = await apiRequest<SearchStatus>(`/api/party/agent/${encodeURIComponent(agentId)}/web-search-status`, {
          timeoutMs: 12_000,
          signal: controller.signal,
        })
        if (controller.signal.aborted) return
        if (result.ok) setOutcome({ key: requestKey, status: result.data })
        else if (result.status === 0 || result.status === 503) scheduleRetry(apiErrorMessage(result.error))
        else setOutcome({ key: requestKey, error: apiErrorMessage(result.error) })
      } catch (error) {
        if (!controller.signal.aborted) scheduleRetry(error instanceof Error ? error.message : String(error))
      }
    }
    void loadStatus()
    return () => {
      controller.abort()
      if (retryTimer !== null) window.clearTimeout(retryTimer)
    }
  }, [agentId, requestKey])

  return <div className="rounded-lg border border-white/[0.08] bg-white/[0.03] p-3 text-xs text-slate-300" role="status" aria-live="polite">
    {status ? <>
      <strong>Web search: {status.route.label}</strong>
      {status.route.kind === 'native'
        ? <p className="mt-1 text-slate-400">This model provides search inside its response, so it may not appear as a separate tool.</p>
        : status.route.reason ? <p className="mt-1 text-slate-400">{status.route.reason}</p> : null}
      <button type="button" className="mt-1 underline" onClick={() => setRetry((value) => value + 1)}>Refresh</button>
    </> : error ? <>
      <span>{current?.retrying ? 'Gateway is not ready. Checking again automatically…' : error}</span>{' '}
      <button type="button" className="underline" onClick={() => setRetry((value) => value + 1)}>Retry</button>
    </> : 'Checking web search…'}
  </div>
}
