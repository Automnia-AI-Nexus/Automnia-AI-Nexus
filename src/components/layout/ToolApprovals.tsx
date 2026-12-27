import { useEffect, useRef, useState } from 'react'
import { startForegroundPolling } from '../../utils/foregroundPolling'
import { apiRequest, apiErrorMessage } from '../../api/client'
import { useNexusStore } from '../../store/nexusStore'

type Approval = { id: string; fullAccessSaved?: boolean; expiresAtMs: number; request: { agentId?: string; command?: string; cwd?: string } }

export function ToolApprovals({ onAvailabilityChange }: { onAvailabilityChange?: (available: boolean) => void }) {
  const [pending, setPending] = useState<Approval[]>([])
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<{ id: string; message: string }>()
  const [pollError, setPollError] = useState('')
  const approvalRevision = useRef(0)
  const agents = useNexusStore((s) => s.agents)
  useEffect(() => startForegroundPolling(async (signal) => {
    const pollRevision = approvalRevision.current
    const result = await apiRequest<{ pending: Approval[] }>('/api/tool-approvals', { timeoutMs: 5000, signal })
    if (signal.aborted) return
    if (!result.ok) {
      setPollError(apiErrorMessage(result.error) || 'Tool approvals are unavailable while the Gateway is starting.')
      onAvailabilityChange?.(false)
      return
    }
    setPollError('')
    onAvailabilityChange?.(true)
    // A snapshot begun before a successful decision can still contain the
    // resolved request. Wait for the next poll instead of showing it again.
    if (pollRevision !== approvalRevision.current) return
    const next = result.data.pending.filter((item) => item.expiresAtMs > Date.now())
    setPending((previous) => {
      const unchanged = previous.length === next.length && previous.every((item, index) => {
        const other = next[index]
        return item.id === other.id && item.expiresAtMs === other.expiresAtMs && item.fullAccessSaved === other.fullAccessSaved
          && item.request.agentId === other.request.agentId
          && item.request.command === other.request.command && item.request.cwd === other.request.cwd
      })
      return unchanged ? previous : next
    })
  }, 2000), [onAvailabilityChange])
  const current = pending[0]
  if (!current) return null
  const resolve = async (decision: 'allow-once' | 'allow-always' | 'deny', full = false) => {
    if (busy || current.expiresAtMs <= Date.now()) return
    setBusy(true)
    setFailure(undefined)
    try {
      if (full && current.request.agentId) {
        const access = await apiRequest(`/api/party/agent/${encodeURIComponent(current.request.agentId)}/tool-access`, { method: 'POST', body: { mode: 'full', approvalId: current.id }, timeoutMs: 60_000 })
        if (!access.ok) throw new Error(apiErrorMessage(access.error))
      }
      if (!full) {
        const result = await apiRequest(`/api/tool-approvals/${encodeURIComponent(current.id)}/resolve`, { method: 'POST', body: { decision } })
        if (!result.ok) throw new Error(apiErrorMessage(result.error))
      }
      approvalRevision.current += 1
      setPending((items) => items.filter((item) => item.id !== current.id))
    } catch (e) { setFailure({ id: current.id, message: e instanceof Error ? e.message : 'Try request again.' }) }
    finally { setBusy(false) }
  }
  const error = failure?.id === current.id ? failure.message : ''
  const name = agents.find((agent) => agent.id === current.request.agentId)?.name || current.request.agentId || 'Agent'
  return <section role="region" aria-label="Tool approval" className="au-tool-approval au-glass-menu fixed bottom-6 right-6 z-[100] max-h-[calc(100dvh-3rem)] w-[min(31rem,calc(100vw-3rem))] overflow-y-auto">
    <div className="border-b border-white/[0.09] px-5 py-4">
      <div className="mb-2 flex items-center gap-2 text-xs font-semibold tracking-[0.1em] text-[var(--glass-accent)]">Approval required</div>
      <h2 className="text-lg font-bold tracking-tight">{name} needs command access</h2>
      <p className="mt-1 text-xs text-slate-400">{current.fullAccessSaved ? 'Full access is saved. This turn still needs approval for this command.' : 'This agent is set to Ask for approval.'}</p>
    </div>
    <div className="space-y-4 p-5">
      <div className="au-requested-command">
        <div className="mb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">Requested command</div>
        <pre className="max-h-36 overflow-auto whitespace-pre-wrap break-all font-mono text-sm leading-6 text-slate-200">{current.request.command || 'Command execution'}</pre>
      </div>
      {current.request.cwd && <p className="break-all text-xs text-slate-400"><span className="font-semibold text-slate-300">Working folder:</span> {current.request.cwd}</p>}
      <div className="au-approval-actions">
        <button type="button" data-access="primary" disabled={busy} onClick={() => void resolve('allow-once')}>Allow once</button>
        <button type="button" data-access="persistent" disabled={busy} onClick={() => void resolve('allow-always')}>Always allow command</button>
        {current.request.agentId && !current.fullAccessSaved && <button type="button" data-access="full" disabled={busy} onClick={() => void resolve('allow-once', true)}>Grant Full access for this agent</button>}
        <button type="button" data-access="deny" disabled={busy} onClick={() => void resolve('deny')}>Deny</button>
      </div>
      {current.request.agentId && !current.fullAccessSaved && <p className="text-xs leading-5 text-slate-400">Full access approves this command and lets this agent run future commands without asking. The current turn continues and may still ask about other commands.</p>}
      {(error || pollError) && <p role="alert" className="mt-3 text-sm text-red-300">{error || pollError}</p>}
    </div>
  </section>
}
