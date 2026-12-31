import { privateTurn, topicIndex } from '../shared/recallPolicy'
import { archiveRecall, excerpt, userText, type ArchiveQuery } from './archiveRecall'
export { previousWork, recallSnippet } from './archiveRecall'
import { applyDiagnosticRedactions } from '../utils/diagnosticRedaction'
import type { AgentResponse } from '../types/nexus'
import { chatThreadId, rosterKey, threadFor, type ChatThread } from './chatThreads'

function topicWords(prompt: string) {
  const words = prompt.slice(0, 500).toLowerCase().match(/[\p{L}\d_-]{3,}/gu) ?? []
  return [...new Set(words.filter(w => !/^(?:the|and|that|for|from|can|you|are|about|what|with|was|last|did|remember|previous|earlier|chat|recall|please|could|would|how|where|when|which|this|our|your|were|have|again|tell|there|then|more|continue)$/.test(w)))].slice(0, 20)
}

// Keep recall in the account's existing archive. Deleting a conversation
// removes its source in the same transaction as the transcript.
export function recallCandidates(threads: Iterable<ChatThread>, targets: string[], current: string, prompt: string) {
  const key = rosterKey(targets)
  const words = topicWords(prompt)
  const ranked = []
  for (const thread of threads) {
    if (thread.archived || thread.id === current || thread.id.includes(':') || rosterKey(thread.ids) !== key) continue
    const title = [thread.customTitle, thread.title, thread.generatedTitle, thread.preview].join(' ').toLowerCase()
    ranked.push({ id: thread.id, updated: thread.updated, score: words.filter(w => topicIndex(title, w) !== -1).length })
  }
  const recent = ranked.sort((a, b) => b.updated.localeCompare(a.updated)).slice(0, 2)
  const topical = ranked.filter(row => row.score).sort((a, b) => b.score - a.score)
  return [...new Set([...recent, ...topical].map(row => row.id))].slice(0, 4)
}

// Rows are immutable, newest first. Cache search text by object identity so
// compacted/deleted transcripts can be collected without another index.
const searchText = new WeakMap<AgentResponse, { question: string; answer: string }>()
function searchable(row: AgentResponse) {
  let text = searchText.get(row)
  if (!text) {
    const normalize = (value: string) => excerpt(value, 12000, []).toLowerCase()
    text = { question: normalize(userText(row)), answer: row.ok ? normalize(row.response || '') : '' }
    searchText.set(row, text)
  }
  return text
}

export function threadRecall(rows: AgentResponse[], thread: string, agent: string, prompt: string) {
  const words = topicWords(prompt)
  type Match = { row: AgentResponse; score: number; index: number }
  const recent: Match[] = []
  const best: Match[] = []
  let first: Match | undefined
  // Retain the original task, recent exchanges and two strongest matches.
  // Avoid sorting a whole transcript for each member of a team.
  for (const [index, row] of rows.entries()) {
    if (row.agentId !== agent || row.streaming || (row.job && row.job.source !== 'Teamwork') ||
      !row.prompt?.trim() || threadFor(row) !== thread || row.progressLabel === 'Released' || privateTurn.test(userText(row))) continue
    let score = 0
    if (words.length) {
      const text = searchable(row)
      for (const word of words) score += topicIndex(text.question, word) !== -1 ? 3 : topicIndex(text.answer, word) !== -1 ? 1 : 0
    }
    first = { row, score, index }
    if (recent.length < 7) recent.push(first)
    if (score > 0 && (best.length < 2 || score > best[1].score)) {
      if (!best.length || score > best[0].score) best.unshift(first)
      else best[1] = first
      if (best.length > 2) best.pop()
    }
  }
  if (!first) return ''
  const selected = new Map<Match, string>()
  let remaining = 3000
  // Keep the task, useful earlier decisions, and recent progress. A stopped
  // request is useful context, but its output is never evidence of success.
  const clean = (value: string) => applyDiagnosticRedactions(value).replace(/\s+/g, ' ').trim()
  for (const item of [recent[0], best[0], first, recent[1], best[1], ...recent.slice(2)]) {
    if (!item || selected.has(item)) continue
    const { row } = item
    const budget = Math.min(remaining, selected.size === 0 ? 1000 : 650)
    if (budget < 140) break
    const question = excerpt(clean(userText(row)), Math.floor(budget * 0.55), words)
    const prefix = 'User: ' + question + '\n'
    const reply = row.ok && row.response?.trim()
      ? 'Agent: ' + excerpt(clean(row.response), budget - prefix.length - 8, words)
      : '[Unfinished. Check current state before resuming.]'
    const entry = prefix + reply
    remaining -= entry.length + 2
    selected.set(item, entry)
  }
  return 'Current conversation, oldest first (excerpts):\n' +
    [...selected].sort(([a], [b]) => b.index - a.index).map(([, text]) => text).join('\n\n')
}

// A random turn ID binds a pending lookup to the directory that created it,
// even when different teams are starting concurrently or switching chats.
type Lookup = { db?: IDBDatabase; threads: string[]; agents: Map<string, string>; words: string[] }
const pending = new Map<string, Lookup>()
export function prepareRecall(db: IDBDatabase | undefined, turn: string, targets: string[], threads: string[], prompt = '', rows: AgentResponse[] = []) {
  const thread = chatThreadId(turn)
  if (!thread || /^\s*\/new\b/i.test(prompt) || (!threads.length && !rows.length)) return
  if (db && threads.length && !readers.has(db)) readers.set(db, createReader(db))
  const grouped = new Map(targets.map(id => [id, [] as AgentResponse[]]))
  for (const row of rows) grouped.get(row.agentId)?.push(row)
  const agents = new Map([...grouped].map(([id, replies]) => [id, threadRecall(replies, thread, id, prompt)]))
  pending.set(turn, { db, threads, agents, words: topicWords(prompt) })
  if (pending.size > 64) pending.delete(pending.keys().next().value!)
}

// One worker per open account, shared by simultaneous team members. Only
// bounded, redacted excerpts cross back to the interactive thread.
const readers = new WeakMap<IDBDatabase, ReturnType<typeof createReader>>()
function createReader(db: IDBDatabase) {
  const requests = new Map<number, (value: string | undefined) => void>()
  let sequence = 0
  let worker: Worker | undefined
  function close() {
    worker?.terminate()
    worker = undefined
    for (const resolve of requests.values()) resolve(undefined)
    requests.clear()
  }
  try {
    worker = new Worker(new URL('../workers/archiveRecall.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }) => requests.get(data.id)?.(data.text)
    worker.onerror = worker.onmessageerror = close
  } catch { close() }
  function read(query: ArchiveQuery) {
    if (!worker) return archiveRecall(db, query)
    const id = ++sequence
    return new Promise<string | undefined>(resolve => {
      const timer = setTimeout(() => {
        requests.delete(id)
        resolve('')
      }, 350)
      requests.set(id, value => {
        clearTimeout(timer)
        requests.delete(id)
        resolve(value)
      })
      try { worker!.postMessage({ name: db.name, query, id }) } catch { close() }
    })
  }
  return { close, read }
}

export function releaseRecall(db: IDBDatabase) {
  readers.get(db)?.close()
  readers.delete(db)
  for (const [key, lookup] of pending) if (lookup.db === db) pending.delete(key)
}

export async function takeRecall(turn: string | undefined, agent: string) {
  if (!turn || !chatThreadId(turn)) return
  const lookup = pending.get(turn)
  if (!lookup?.agents.has(agent)) return
  const current = lookup.agents.get(agent) || undefined
  lookup.agents.delete(agent)
  if (!lookup.agents.size) pending.delete(turn)
  if (!lookup.db || !lookup.threads.length || (current && current.length > 2850)) return current
  const db = lookup.db
  const separator = current ? '\n\nOther conversations:\n' : ''
  const query = { threads: lookup.threads, agent, words: lookup.words, budget: 3200 - (current?.length ?? 0) - separator.length }
  try {
    const reader = readers.get(db) || createReader(db)
    readers.set(db, reader)
    let previous = await reader.read(query)
    if (readers.get(db) !== reader) return
    if (previous === undefined) previous = await archiveRecall(db, query)
    if (readers.get(db) !== reader) return
    return previous ? (current || '') + separator + previous : current
  } catch { return readers.has(db) ? current : undefined }
}
