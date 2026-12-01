import { useEffect, useState } from 'react'
import { apiErrorMessage, apiRequest } from '../../api/client'

type SearchStatus = { enabled: boolean; route: { kind: string; label: string; reason?: string } }

export function AgentWebSearchStatus({ agentId, revision }: { agentId: string; revision: string }) {
  const [outcome, setOutcome] = useState<{ key: string; status?: SearchStatus; error?: string } | null>(null)
  const [retry, setRetry] = useState(0)
  const requestKey = JSON.stringify([agentId, revision, retry])
  const current = outcome?.key === requestKey ? outcome : null
  const status = current?.status
  const error = current?.error

  useEffect(() => {
    const controller = new AbortController()
    void apiRequest<SearchStatus>(`/api/party/agent/${encodeURIComponent(agentId)}/web-search-status`, {
      timeoutMs: 12_000,
      signal: controller.signal,
    }).then((result) => {
      if (controller.signal.aborted) return
      if (result.ok) setOutcome({ key: requestKey, status: result.data })
      else setOutcome({ key: requestKey, error: apiErrorMessage(result.error) })
    })
    return () => controller.abort()
  }, [agentId, requestKey])

  return <div className="rounded-lg border border-white/[0.08] bg-white/[0.03] p-3 text-xs text-slate-300" role="status" aria-live="polite">
    {status ? <>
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
