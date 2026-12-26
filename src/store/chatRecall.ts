import { applyDiagnosticRedactions } from '../utils/diagnosticRedaction'
import type { AgentResponse } from '../types/nexus'
import { chatThreadId, rosterKey, type ChatThread } from './chatThreads'

function topicWords(prompt: string) {
  const words = prompt.slice(0, 500).toLowerCase().match(/[\p{L}\d_-]{3,}/gu) ?? []
  return [...new Set(words.filter(w => !/^(?:the|and|that|for|from|can|you|are|about|what|with|was|last|did|remember|previous|earlier|chat|recall)$/.test(w)))].slice(0, 20)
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

export function recallSnippet(row: AgentResponse) {
  if (!row.ok || row.streaming || (row.job && row.job.source !== 'Teamwork') || !row.response?.trim()) return ''
  const clean = (text: string) => applyDiagnosticRedactions(text).replace(/\s+/g, ' ').trim()
  const answer = clean(row.response.length > 900 ? row.response.slice(0, 450) + ' … ' + row.response.slice(-450) : row.response)
  return [row.timestamp, 'Topic: ' + clean(row.prompt.slice(0, 220)), 'Prior answer: ' + answer].join('\n')
}

function recentWork(index: IDBIndex, thread: string, agent: string, words: string[]) {
  const range = IDBKeyRange.bound([thread, agent], [thread, agent, []])
  return new Promise<string[]>((resolve, reject) => {
    const cursor = index.openCursor(range, 'prev')
    let inspected = 0
    const samples: { snippet: string; score: number }[] = []
    cursor.onerror = () => reject(cursor.error)
    cursor.onsuccess = () => {
      const row = cursor.result
      if (row) {
        const snippet = recallSnippet(row.value)
        if (snippet) {
          const text = snippet.toLowerCase()
          samples.push({ snippet, score: words.filter(w => text.includes(w)).length })
        }
        if (++inspected < 8 && (words.length || samples.length < 2)) return row.continue()
      }
      const [latest, ...older] = samples
      const relevant = older.sort((a, b) => b.score - a.score)[0]
      resolve([latest?.snippet, relevant?.snippet].filter(Boolean))
    }
  })
}

// A random turn ID binds a pending lookup to the directory that created it,
// even when different teams are starting concurrently or switching chats.
type Lookup = { db: IDBDatabase; threads: string[]; agents: Set<string>; words: string[] }
const pending = new Map<string, Lookup>()
export function prepareRecall(db: IDBDatabase, turn: string, targets: string[], threads: string[], prompt = '') {
  if (!threads.length) return
  pending.set(turn, { db, threads, agents: new Set(targets), words: topicWords(prompt) })
  if (pending.size > 64) pending.delete(pending.keys().next().value!)
}

export function releaseRecall(db: IDBDatabase) {
  for (const [key, lookup] of pending) if (lookup.db === db) pending.delete(key)
}

export async function takeRecall(turn: string | undefined, agent: string) {
  if (!turn || !chatThreadId(turn)) return
  const lookup = pending.get(turn)
  if (!lookup?.agents.delete(agent)) return
  if (!lookup.agents.size) pending.delete(turn)
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const tx = lookup.db.transaction('messages')
    const index = tx.objectStore('messages').index('threadAgentTime')
    const timeout = new Promise<undefined>(resolve => {
      timer = setTimeout(() => { resolve(undefined); try { tx.abort() } catch { /* completed */ } }, 350)
    })
    const entries = await Promise.race([timeout, Promise.all(lookup.threads.map(id => recentWork(index, id, agent, lookup.words)))])
    if (!entries) return
    // Give each selected chat a share before filling remaining space with
    // earlier answers. Preserve the most recent result first.
    const primary = entries.map(rows => rows[0]).filter(Boolean)
    const share = Math.floor(3150 / Math.max(1, primary.length))
    return [...primary.map(text => text.slice(0, share)), ...entries.map(rows => rows[1]).filter(Boolean)]
      .join('\n\n').slice(0, 3200) || undefined
  } catch { return undefined } finally { clearTimeout(timer) }
}
