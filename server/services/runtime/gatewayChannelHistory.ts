import { createReadStream } from 'node:fs'
import type { GatewayLogEntry } from '../gateway/gatewayLogService'

export type GatewayChannelHistoryQuery = {
  before?: string
  channel?: string
  direction?: 'inbound' | 'outbound' | 'system'
  query?: string
  since?: string
}

export type GatewayChannelHistoryPage = {
  entries: GatewayLogEntry[]
  nextCursor: string | null
}

export const INTERNAL_CHANNEL_NAMES = ['agent', 'chat', 'control-ui', 'cron', 'gateway', 'internal', 'tui', 'webchat'] as const

export function matchesChannelHistory(entry: GatewayLogEntry, query: GatewayChannelHistoryQuery): boolean {
  const channel = entry.channel?.trim().toLowerCase()
  if (!channel || (INTERNAL_CHANNEL_NAMES as readonly string[]).includes(channel)) return false
  if (!['inbound', 'outbound', 'system'].includes(entry.direction || '')) return false
  if (entry.direction === 'system' && !/error|warn|fail/iu.test(`${entry.level || ''} ${entry.message}`)) return false
  if (query.channel && channel !== query.channel) return false
  if (query.direction && entry.direction !== query.direction) return false
  if (query.since && !(Date.parse(entry.timestamp) > Date.parse(query.since))) return false
  return !query.query || entry.message.toLowerCase().includes(query.query.toLowerCase())
}

/** Streaming fallback: bounded memory, stable line cursors, and no 100-row history cutoff. */
export async function readJsonlChannelHistory(filePath: string, limit: number, query: GatewayChannelHistoryQuery): Promise<GatewayChannelHistoryPage> {
  const before = query.before?.startsWith('j:') ? Number(query.before.slice(2)) : Number.MAX_SAFE_INTEGER
  const input = createReadStream(filePath, { encoding: 'utf8', highWaterMark: 64 * 1024 })
  const rows: Array<{ entry: GatewayLogEntry; line: number }> = []
  let lineNumber = 0
  let pending = ''
  const accept = (line: string) => {
    lineNumber++
    if (lineNumber >= before || !line.trim()) return
    try {
      const entry = JSON.parse(line) as GatewayLogEntry
      if (!entry || typeof entry.message !== 'string' || !matchesChannelHistory(entry, query)) return
      rows.push({ entry, line: lineNumber })
      if (rows.length > limit + 1) rows.shift()
    } catch { /* An interrupted write must not hide the remaining history. */ }
  }
  try {
    for await (const chunk of input) {
      pending += chunk
      let end = pending.indexOf('\n')
      while (end >= 0) {
        accept(pending.slice(0, end))
        pending = pending.slice(end + 1)
        end = pending.indexOf('\n')
      }
      if (pending.length > 2 * 1024 * 1024) throw new Error('Channel history contains an oversized record.')
      if (lineNumber >= before) break
    }
    if (pending && lineNumber < before) accept(pending)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  } finally { input.destroy() }
  const hasMore = rows.length > limit
  const page = rows.reverse().slice(0, limit)
  return { entries: page.map(row => row.entry), nextCursor: hasMore ? `j:${page.at(-1)!.line}` : null }
}
