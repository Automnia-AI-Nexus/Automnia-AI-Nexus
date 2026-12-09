import { useCallback, useEffect, useRef, useState } from 'react'
import { apiErrorMessage, apiRequest } from '../api/client'
import type { GatewayLogEntry } from './useRuntimeStatus'
import { getRuntimeMonitorClearGeneration, useRuntimeMonitorClearCutoffMs } from './runtimeMonitorClear'

export type ChannelHistoryFilters = { channel: string; direction: string; query: string }
type ChannelHistoryPage = { entries: GatewayLogEntry[]; nextCursor?: string | null; generatedAt: string }
type HistorySnapshot = { key: string; page: ChannelHistoryPage | null; error: string; loading: boolean }

/** Page the durable history independently of the small runtime-status snapshot. */
export function useGatewayChannelHistory(filters: ChannelHistoryFilters, before: string | undefined, live: boolean, pageSize = 50) {
  const cutoff = useRuntimeMonitorClearCutoffMs()
  const key = JSON.stringify([filters.channel, filters.direction, filters.query, before, cutoff, pageSize])
  const [snapshot, setSnapshot] = useState<HistorySnapshot>({ key: '', page: null, error: '', loading: true })
  const inFlight = useRef<AbortController | null>(null)
  const requestGeneration = useRef(0)
  const refresh = useCallback(async () => {
    inFlight.current?.abort()
    const generation = ++requestGeneration.current
    const clearGeneration = getRuntimeMonitorClearGeneration()
    const controller = new AbortController()
    inFlight.current = controller
    setSnapshot(previous => ({ key, page: previous.key === key ? previous.page : null, error: previous.key === key ? previous.error : '', loading: true }))
    const params = new URLSearchParams({ scope: 'channels', limit: String(Math.max(1, Math.min(100, pageSize))) })
    if (filters.channel) params.set('channel', filters.channel)
    if (filters.direction) params.set('direction', filters.direction)
    if (filters.query.trim()) params.set('query', filters.query.trim())
    if (before) params.set('before', before)
    try {
      const result = await apiRequest<ChannelHistoryPage>(`/api/openclaw/runtime/activity?${params}`, { cache: 'no-store', timeoutMs: 15_000, signal: controller.signal })
      if (!result.ok) throw new Error(apiErrorMessage(result.error))
      if (!Array.isArray(result.data.entries)) throw new Error('Channel history response is incomplete.')
      if (controller.signal.aborted || generation !== requestGeneration.current || clearGeneration !== getRuntimeMonitorClearGeneration()) return
      setSnapshot({ key, page: result.data, error: '', loading: false })
    } catch (error) {
      if (controller.signal.aborted || generation !== requestGeneration.current || clearGeneration !== getRuntimeMonitorClearGeneration()) return
      setSnapshot(previous => ({ key, page: previous.key === key ? previous.page : null, loading: false, error: error instanceof Error ? error.message : String(error) }))
    } finally { if (inFlight.current === controller) inFlight.current = null }
  }, [key, before, filters.channel, filters.direction, filters.query, pageSize])

  useEffect(() => {
    void refresh()
    return () => { inFlight.current?.abort() }
  }, [refresh])
  useEffect(() => {
    const onVisible = () => { if (live && !before && !document.hidden && !inFlight.current) void refresh() }
    if (live && !before && !document.hidden && !inFlight.current) void refresh()
    const timer = live && !before ? window.setInterval(onVisible, 3_000) : null
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    return () => {
      if (timer !== null) window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
    }
  }, [refresh, live, before])
  const current = snapshot.key === key ? snapshot : { key, page: null, loading: true, error: '' }
  return { ...current, refresh }
}
