import { useEffect, useMemo, useState } from 'react'
import { useAuth } from '../../context/useAuth'
import { useLicense } from '../../context/useLicense'
import { useRuntimeMonitorClearCutoffMs } from '../../hooks/runtimeMonitorClear'
import { archiveUpdated, openChatArchive, readRunSamples } from '../../store/chatArchive'
import { threadFor } from '../../store/chatThreads'
import { useNexusStore } from '../../store/nexusStore'
import { isPending, makeRunSample, uniqueRuns, type RunSample } from '../../store/runMetrics'

const day = 86_400_000
type SampleState = {
  account: string
  rows: RunSample[]
  error?: boolean
  loading?: boolean
}

function useSavedRuns(account: string, generation: number, days: number) {
  const [saved, setSaved] = useState<SampleState>({ account: '', rows: [] })
  useEffect(() => {
    if (!account) return
    let db: IDBDatabase | undefined
    let disposed = false
    let timer: number | undefined
    let sequence = 0
    const update = async () => {
      const revision = ++sequence
      try {
        if (!db) {
          const connection = await openChatArchive(account)
          if (disposed || revision !== sequence) {
            connection.close()
            return
          }
          db = connection
        }
        const rows = await readRunSamples(db, Date.now() - days * day)
        if (!disposed && revision === sequence) setSaved({ account, rows })
      } catch {
        if (!disposed && revision === sequence) setSaved({ account, rows: [], error: true })
      }
    }
    const schedule = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => void update(), 250)
    }
    window.addEventListener(archiveUpdated, schedule)
    setSaved({ account, rows: [], loading: true })
    void update()
    return () => {
      disposed = true
      window.removeEventListener(archiveUpdated, schedule)
      window.clearTimeout(timer)
      db?.close()
    }
  }, [account, generation, days])
  return saved.account === account ? saved : { account, rows: [], loading: !!account }
}

function sameSample(a: RunSample, b: RunSample) {
  return a.id === b.id && a.agentId === b.agentId && a.status === b.status && a.timestamp === b.timestamp
    && a.model === b.model && a.runtime === b.runtime && a.firstOutput === b.firstOutput
    && a.wait === b.wait && a.failure === b.failure && a.route === b.route
    && a.source === b.source && a.fallback === b.fallback && a.thread === b.thread
}

// Subscribe to changes in outcomes, not every token or activity frame.
function useLiveSamples() {
  const [rows, setRows] = useState<RunSample[]>([])
  useEffect(() => {
    let previous: RunSample[] = []
    const measurements = new WeakMap<object, RunSample>()
    const update = () => {
      const responses = useNexusStore.getState().agentResponses
      const teams = new Map<string, Set<string>>()
      for (const response of responses) {
        const id = threadFor(response)
        const team = teams.get(id)
        if (team) team.add(response.agentId)
        else teams.set(id, new Set([response.agentId]))
      }
      const next = responses.map(row => {
        const id = threadFor(row)
        const team = (teams.get(id)?.size || 0) > 1
        const cached = measurements.get(row)
        if (cached && (row.job || (cached.source === 'team') === team)) return cached
        const sample = makeRunSample(row, id, team)
        measurements.set(row, sample)
        return sample
      })
      if (next.length === previous.length && next.every((row, i) => sameSample(row, previous[i]))) return
      previous = next
      setRows(next)
    }
    update()
    return useNexusStore.subscribe((next, prev) => {
      if (next.agentResponses !== prev.agentResponses) update()
    })
  }, [])
  return rows
}

export function usePerformanceData(days: number) {
  const { account } = useAuth()
  const { license } = useLicense()
  const [generation, setGeneration] = useState(0)
  const [now, setNow] = useState(() => Date.now())
  const cutoff = useRuntimeMonitorClearCutoffMs()
  const key = account?.accountId || account?.email.toLowerCase() || license?.email?.toLowerCase() || ''
  const saved = useSavedRuns(key, generation, days)
  const live = useLiveSamples()
  useEffect(() => {
    const update = () => {
      if (!document.hidden) setNow(Date.now())
    }
    const timer = window.setInterval(update, 30_000)
    document.addEventListener('visibilitychange', update)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', update)
    }
  }, [])
  const merged = useMemo(() => {
    // A team member may have fallen out of the live 80-row window. Prefer
    // archived membership over inferring a solo chat from the remaining row.
    const previous = new Map(saved.rows.map(row => [row.id, row]))
    const samples = live.map(row => {
      const original = previous.get(row.id)
      if (original && !isPending(row.status) && row.source === 'chat' && original.source === 'team') {
        return { ...row, source: original.source }
      }
      return row
    })
    return uniqueRuns(saved.rows, samples)
  }, [saved.rows, live])
  const rows = useMemo(() => {
    // Ignore corrupt dates and clocks far in the future. One bad timestamp
    // must not shift the entire chart out of the current reporting period.
    const upper = now + 60_000
    return merged.filter(row => row.timestamp <= upper)
  }, [merged, now])
  const end = Math.max(now, rows[0]?.timestamp || 0)
  const since = Math.max(cutoff + 1, end - day * days)
  return {
    rows,
    end,
    since,
    cutoff,
    loading: saved.loading,
    error: saved.error,
    retry: () => setGeneration(value => value + 1),
  }
}
