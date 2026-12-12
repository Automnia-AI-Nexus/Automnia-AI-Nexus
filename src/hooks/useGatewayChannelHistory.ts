import { useCallback, useEffect, useRef, useState } from 'react'
import { apiErrorMessage, apiRequest } from '../api/client'
import type { GatewayLogEntry } from './useRuntimeStatus'
import { getRuntimeMonitorClearGeneration, useRuntimeMonitorClearCutoffMs } from './runtimeMonitorClear'

export type ChannelHistoryFilters = { channel: string; direction: string; query: string }
export type ChannelWork = { run: string; agentId: string; channel?: string; label: string; updatedAt: number; startedAt?: number; tools?: string[] }
type ChannelHistoryPage = { entries: GatewayLogEntry[]; nextCursor?: string | null; generatedAt: string; working?: ChannelWork[] }
type HistorySnapshot = { key: string; page: ChannelHistoryPage | null; error: string; loading: boolean }

/** Page the durable history independently of the small runtime-status snapshot. */
export function useGatewayChannelHistory(filters: ChannelHistoryFilters, before: string | undefined, live: boolean, pageSize = 50, showWork = true) {
  const cutoff = useRuntimeMonitorClearCutoffMs()
  const key = JSON.stringify([filters.channel, filters.direction, filters.query, before, cutoff, pageSize])
  const [snapshot, setSnapshot] = useState<HistorySnapshot>({ key: '', page: null, error: '', loading: true })
  const inFlight = useRef<{ controller: AbortController; background: boolean } | null>(null)
  const requestGeneration = useRef(0)
  const refresh = useCallback(async (background = false) => {
    inFlight.current?.controller.abort()
    const generation = ++requestGeneration.current
    const clearGeneration = getRuntimeMonitorClearGeneration()
    const controller = new AbortController()
    inFlight.current = { controller, background }
    if (!background) setSnapshot(previous => ({ key, page: previous.key === key ? previous.page : null, error: previous.key === key ? previous.error : '', loading: true }))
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
    } finally { if (inFlight.current?.controller === controller) inFlight.current = null }
  }, [key, before, filters.channel, filters.direction, filters.query, pageSize])

  useEffect(() => {
    void refresh()
    return () => { inFlight.current?.controller.abort(); inFlight.current = null }
  }, [refresh])
  const hasWorkingAgents = Boolean(showWork && !snapshot.error && snapshot.key === key && snapshot.page?.working?.length)
  const paused = useRef(!live)
  useEffect(() => {
    if (paused.current && live && !before && !inFlight.current) void refresh(true)
    paused.current = !live
  }, [live, before, refresh])
  useEffect(() => {
    if (!live || before) return
    const onVisible = () => { if (!document.hidden && !inFlight.current) void refresh(true) }
    const timer = window.setInterval(onVisible, snapshot.error ? 15_000 : hasWorkingAgents ? 1_500 : 5_000)
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    return () => {
      window.clearInterval(timer)
      if (inFlight.current?.background) {
        inFlight.current.controller.abort()
        inFlight.current = null
      }
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
    }
  }, [refresh, live, before, hasWorkingAgents, snapshot.error])
  const current = snapshot.key === key ? snapshot : { key, page: null, loading: true, error: '' }
  return { ...current, refresh }
}
