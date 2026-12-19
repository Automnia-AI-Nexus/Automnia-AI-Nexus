import { useEffect, useState } from 'react'
import { apiErrorMessage, apiRequest } from '../../api/client'

type SearchStatus = { enabled: boolean; route: { kind: string; label: string; reason?: string } }
type SearchOutcome = { key: string; status?: SearchStatus; error?: string }

export function AgentWebSearchStatus({ agentId, revision }: { agentId: string; revision: number }) {
  const [outcome, setOutcome] = useState<SearchOutcome | null>(null)
  const [requested, setRequested] = useState(false)
  const [retry, setRetry] = useState(0)
  const requestKey = JSON.stringify([agentId, revision, retry])
  const current = outcome?.key === requestKey ? outcome : null
  const status = current?.status
  const error = current?.error

  useEffect(() => {
    if (!requested) return
    const controller = new AbortController()
    const loadStatus = async () => {
      try {
        const result = await apiRequest<SearchStatus>(`/api/party/agent/${encodeURIComponent(agentId)}/web-search-status`, {
          timeoutMs: 12_000,
          signal: controller.signal,
        })
        if (controller.signal.aborted) return
        if (!result.ok) throw new Error(apiErrorMessage(result.error))
        const route = result.data?.route
        if (typeof route?.label !== 'string' || typeof route.kind !== 'string'
          || (route.reason != null && typeof route.reason !== 'string')) {
          throw new Error('Web search status is unavailable.')
        }
        setOutcome({ key: requestKey, status: result.data })
      } catch (error) {
        if (!controller.signal.aborted) setOutcome({ key: requestKey, error: error instanceof Error ? error.message : String(error) })
      }
    }
    void loadStatus()
    return () => controller.abort()
  }, [agentId, requestKey, requested])

  return <div className="rounded-lg border border-white/[0.08] bg-white/[0.03] p-3 text-xs text-slate-300" role="status" aria-live="polite">
    {!requested ? <button type="button" className="underline" onClick={() => setRequested(true)}>Check web search status</button> : status ? <>
      <strong>Web search: {status.route.label}</strong>
      {status.route.kind === 'native'
        ? <p className="mt-1 text-slate-400">This model provides search inside its response, so it may not appear as a separate tool.</p>
        : status.route.reason ? <p className="mt-1 text-slate-400">{status.route.reason}</p> : null}
      <button type="button" className="mt-1 underline" onClick={() => setRetry((value) => value + 1)}>Refresh</button>
    </> : error ? <>
      <span>{error}</span>{' '}
      <button type="button" className="underline" onClick={() => setRetry((value) => value + 1)}>Retry</button>
    </> : 'Checking web search…'}
  </div>
}
