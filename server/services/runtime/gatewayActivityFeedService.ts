import type { GatewayLogEntry } from '../gateway/gatewayLogService'
import type { GatewayChannelHistoryPage, GatewayChannelHistoryQuery } from './gatewayChannelHistory'

export type GatewayActivityFeedSnapshot = {
  entries: GatewayLogEntry[]
  restart: unknown
  recentRestarts: unknown[]
}

export type GatewayActivityFeed = {
  generatedAt: string
  storage: 'durable-ledger'
  entries: GatewayLogEntry[]
  nextCursor?: string | null
  working?: Array<{ run: string; agentId: string; label: string; updatedAt: number }>
}

export type GatewayActivityFeedServiceOptions = {
  readGatewayLedgerSnapshot: (limit?: number) => Promise<GatewayActivityFeedSnapshot>
  dedupeGatewayLogEntries: (entries: GatewayLogEntry[], limit?: number) => GatewayLogEntry[]
  isRuntimeMonitorEntryVisible: (timestamp: string | null | undefined) => boolean
  now?: () => number
  readChannelHistory?: (limit: number, query: GatewayChannelHistoryQuery) => Promise<GatewayChannelHistoryPage>
  syncChannelHistory?: () => Promise<void>
  telegramWorking?: () => NonNullable<GatewayActivityFeed['working']>
}

const DEFAULT_ACTIVITY_FEED_LIMIT = 48
const MAX_ACTIVITY_FEED_LIMIT = 100

function normalizedLimit(value: number | undefined) {
  const candidate = Number.isFinite(value) ? Math.round(value as number) : DEFAULT_ACTIVITY_FEED_LIMIT
  return Math.max(1, Math.min(MAX_ACTIVITY_FEED_LIMIT, candidate))
}

/**
 * Supplies the Settings activity view from the durable Gateway ledger only.
 *
 * This deliberately does not call Gateway health/readiness APIs or tail any
 * external files. Those operations belong to the Monitor diagnostics path;
 * making the Settings screen depend on them caused a simple log view to wake
 * the Gateway and repeatedly parse large local logs.
 */
export function createGatewayActivityFeedService(options: GatewayActivityFeedServiceOptions) {
  const nowMs = options.now ?? (() => Date.now())
  let syncedAt = -Infinity
  let syncInFlight: Promise<void> | undefined

  function syncLiveHistory() {
    const sync = options.syncChannelHistory
    if (syncInFlight) return syncInFlight
    if (!sync || nowMs() - syncedAt < 3_000) return
    // A missing or temporarily unreadable log must not hide durable messages.
    syncInFlight = Promise.resolve().then(sync).catch(() => undefined).then(() => {
      syncedAt = nowMs()
    }).finally(() => { syncInFlight = undefined })
    return syncInFlight
  }

  async function getGatewayActivityFeed(limit?: number, query?: GatewayChannelHistoryQuery): Promise<GatewayActivityFeed> {
    const requestedLimit = normalizedLimit(limit)
    if (query && options.readChannelHistory) {
      // Older pages are ledger-only; refreshing the live head also captures
      // channel file output that was not forwarded through process stdout.
      if (!query.before) await syncLiveHistory()
      const page = await options.readChannelHistory(requestedLimit, query)
      return {
        generatedAt: new Date(nowMs()).toISOString(),
        storage: 'durable-ledger',
        entries: page.entries.filter(entry => options.isRuntimeMonitorEntryVisible(entry.timestamp)),
        nextCursor: page.nextCursor,
        ...(!query.before && (!query.channel || query.channel === 'telegram') && options.telegramWorking ? { working: options.telegramWorking() } : {}),
      }
    }
    const snapshot = await options.readGatewayLedgerSnapshot(requestedLimit)
    const entries = options.dedupeGatewayLogEntries(
      snapshot.entries.filter((entry) => options.isRuntimeMonitorEntryVisible(entry.timestamp)),
      requestedLimit,
    )

    return {
      generatedAt: new Date(nowMs()).toISOString(),
      storage: 'durable-ledger',
      entries,
    }
  }

  return { getGatewayActivityFeed }
}

export type GatewayActivityFeedService = ReturnType<typeof createGatewayActivityFeedService>
