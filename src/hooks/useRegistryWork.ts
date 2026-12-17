import { useEffect, useMemo, useState } from 'react'
import { apiRequest } from '../api/client'
import { registryWorkByAgent, type CardWork, type RegistryWork } from '../store/agentActivitySelector'
import type { RuntimeStatus } from './useRuntimeStatus'

/** One history-free request for the entire visible registry. */
export function useRegistryWork(enabled: boolean, summary: RuntimeStatus | null) {
  const [work, setWork] = useState<RegistryWork | null>(null)
  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    let timer: number | undefined
    let pending = false
    const refresh = async () => {
      if (document.hidden || pending) return
      window.clearTimeout(timer)
      pending = true
      const result = await apiRequest<RegistryWork>('/api/openclaw/runtime/activity?scope=work', {
        signal: controller.signal, timeoutMs: 5000, cache: 'no-store',
      })
      pending = false
      if (controller.signal.aborted) return
      const next = result.ok && Array.isArray(result.data?.working) ? result.data : null
      setWork(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next)
      const active = next?.working.length || next?.runningCronAgents?.length
      timer = window.setTimeout(refresh, !next ? 15000 : active ? 1500 : 3000)
    }
    void refresh()
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
      setWork(null)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [enabled])

  return useMemo(() => {
    if (!enabled) return new Map<string, CardWork>()
    if (work?.runningCronAgents) return registryWorkByAgent(work)
    const working = work?.working ?? []
    // Older servers only expose message receipts. Never let those override
    // a successful empty live snapshot after an agent has finished.
    if (!work && summary) {
      const seen = new Set<string>()
      const snapshotTime = Date.parse(summary.generatedAt)
      for (const event of summary.gateway.activity?.events || []) {
        if (!event.agentId || seen.has(event.agentId)) continue
        seen.add(event.agentId)
        const age = snapshotTime - Date.parse(event.timestamp)
        if (event.direction === 'inbound' && age >= 0 && age < 90000) {
          working.push({ agentId: event.agentId, channel: event.channel, label: 'Working' })
        }
      }
    }
    const runningCronAgents = (summary?.shifts?.active || []).filter(job => job.status === 'running').map(job => job.agent)
    return registryWorkByAgent({ working, runningCronAgents })
  }, [enabled, work, summary])
}
