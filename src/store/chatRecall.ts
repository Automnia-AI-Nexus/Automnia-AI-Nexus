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
    ranked.push({ id: thread.id, updated: thread.updated, score: words.filter(w => title.includes(w)).length })
  }
  const recent = ranked.sort((a, b) => b.updated.localeCompare(a.updated)).slice(0, 2)
  const topical = ranked.filter(row => row.score).sort((a, b) => b.score - a.score)
  return [...new Set([...recent, ...topical].map(row => row.id))].slice(0, 4)
}

function userText(row: AgentResponse) {
  return row.steers?.length ? [row.prompt, ...row.steers].join('\nUser correction: ') : row.prompt
}

export function recallSnippet(row: AgentResponse, words: string[] = []) {
  if (!row.ok || row.streaming || (row.job && row.job.source !== 'Teamwork') || !row.response?.trim()) return ''
  const clean = (text: string) => applyDiagnosticRedactions(text).replace(/\s+/g, ' ').trim()
  // Redact before clipping. Splitting a credential at the excerpt boundary
  // can otherwise separate a value from the key that identified it.
  const answer = excerpt(clean(row.response), 900, words)
  return [row.timestamp, 'Topic: ' + excerpt(clean(userText(row)), 220, words), 'Prior answer: ' + answer].join('\n')
}

type Memory = { snippet: string; score: number }

// A relevant decision may be several turns back in an otherwise unrelated
// chat. Rank across chats before spending the limited context on excerpts.
export function previousWork(groups: Memory[][], words: string[], budget: number) {
  if (budget < 180) return ''
  const ranked = [...groups.map(group => group[0]), ...groups.map(group => group[1])]
    .filter((item): item is Memory => Boolean(item))
    .sort((a, b) => b.score - a.score)
  const seen = new Set<string>()
  const selected = []
  let remaining = budget
  for (const { snippet, score } of ranked) {
    if (remaining < 180 || (ranked[0].score > 0 && !score)) break
    const body = snippet.slice(snippet.indexOf('\n') + 1)
    if (seen.has(body)) continue
    seen.add(body)
    selected.push(excerpt(snippet, remaining, words))
    remaining -= selected.at(-1)!.length + 2
  }
  return selected.join('\n\n')
}

function recentWork(index: IDBIndex, thread: string, agent: string, words: string[]) {
  const range = IDBKeyRange.bound([thread, agent], [thread, agent, []])
  return new Promise<Memory[]>((resolve, reject) => {
    const cursor = index.openCursor(range, 'prev')
    let inspected = 0
    const samples: Memory[] = []
    cursor.onerror = () => reject(cursor.error)
    cursor.onsuccess = () => {
      const row = cursor.result
      if (row) {
        const snippet = recallSnippet(row.value, words)
        if (snippet) {
          const text = snippet.slice(snippet.indexOf('\n') + 1).replace(/^(?:Topic|Prior answer): /gm, '').toLowerCase()
          samples.push({ snippet, score: words.filter(w => text.includes(w)).length })
        }
        if (++inspected < 8 && (words.length || samples.length < 2)) return row.continue()
      }
      const [latest, ...older] = samples
      const relevant = older.sort((a, b) => b.score - a.score)[0]
      resolve([latest, relevant].filter((item): item is Memory => Boolean(item)))
    }
  })
}

// The active transcript is already hydrated for display. Reuse it on every
// send, even if the provider silently discarded its session. Only retain a
// bounded text digest while a turn waits for admission, never the transcript.
function excerpt(text: string, limit: number, words: string[]) {
  if (text.length <= limit) return text
  const lower = words.length ? text.toLowerCase() : ''
  const hit = words.map(word => lower.indexOf(word)).find(index => index >= limit / 2 && index < text.length - limit / 2)
  if (hit !== undefined) {
    const start = Math.max(0, hit - Math.floor(limit / 3))
    return '…' + text.slice(start, start + limit - 2) + '…'
  }
  const head = Math.floor(limit * 0.6)
  return text.slice(0, head) + ' … ' + text.slice(head + 3 - limit)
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
      !row.prompt?.trim() || threadFor(row) !== thread) continue
    let score = 0
    if (words.length) {
      const text = searchable(row)
      for (const word of words) score += text.question.includes(word) ? 3 : text.answer.includes(word) ? 1 : 0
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
  const agents = new Map(targets.map(id => [id, threadRecall(rows, thread, id, prompt)]))
  pending.set(turn, { db, threads, agents, words: topicWords(prompt) })
  if (pending.size > 64) pending.delete(pending.keys().next().value!)
}

export function releaseRecall(db: IDBDatabase) {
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
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const tx = lookup.db.transaction('messages')
    const index = tx.objectStore('messages').index('threadAgentTime')
    const timeout = new Promise<undefined>(resolve => {
      timer = setTimeout(() => { resolve(undefined); try { tx.abort() } catch { /* completed */ } }, 350)
    })
    const entries = await Promise.race([timeout, Promise.all(lookup.threads.map(id => recentWork(index, id, agent, lookup.words)))])
    if (!entries) return current
    const separator = current ? '\n\nOther conversations:\n' : ''
    const previous = previousWork(entries, lookup.words, 3200 - (current?.length ?? 0) - separator.length)
    return previous ? (current || '') + separator + previous : current
  } catch { return current } finally { clearTimeout(timer) }
}
