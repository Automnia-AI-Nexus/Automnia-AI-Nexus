import { privateTurn, topicIndex } from '../shared/recallPolicy'
import type { AgentResponse } from '../types/nexus'
import { applyDiagnosticRedactions } from '../utils/diagnosticRedaction'

export function userText(row: AgentResponse) {
  return row.steers?.length ? [row.prompt, ...row.steers].join('\nUser correction: ') : row.prompt
}

export function recallSnippet(row: AgentResponse, words: string[] = []) {
  if (!row.ok || row.streaming || privateTurn.test(userText(row)) || row.progressLabel === 'Released' || (row.job && row.job.source !== 'Teamwork') || !row.response?.trim()) return ''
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
          samples.push({ snippet, score: words.filter(w => topicIndex(text, w) !== -1).length })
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
export function excerpt(text: string, limit: number, words: string[]) {
  if (limit < 6) return text.slice(0, Math.max(0, limit))
  if (text.length <= limit) return text
  const lower = words.length ? text.toLowerCase() : ''
  const hit = words.map(word => topicIndex(lower, word, Math.floor(limit / 2))).find(index => index >= 0 && index < text.length - limit / 2)
  if (hit !== undefined) {
    const start = Math.max(0, hit - Math.floor(limit / 3))
    return '…' + text.slice(start, start + limit - 2) + '…'
  }
  const head = Math.floor(limit * 0.6)
  return text.slice(0, head) + ' … ' + text.slice(head + 3 - limit)
}

export type ArchiveQuery = { threads: string[]; agent: string; words: string[]; budget: number }

export async function archiveRecall(db: IDBDatabase, { threads, agent, words, budget }: ArchiveQuery) {
  const tx = db.transaction('messages')
  const index = tx.objectStore('messages').index('threadAgentTime')
  const timer = setTimeout(() => { try { tx.abort() } catch { /* completed */ } }, 350)
  try {
    const entries = await Promise.all(threads.map(id => recentWork(index, id, agent, words)))
    return previousWork(entries, words, budget)
  } finally { clearTimeout(timer) }
}
