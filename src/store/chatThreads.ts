import type { AgentResponse } from '../types/nexus'
import type { TeamChoice } from './teamChat'
import { applyDiagnosticRedactions } from '../utils/diagnosticRedaction'

export type ChatThread = {
  id: string
  ids: string[]
  title: string
  updated: string
  choice?: TeamChoice | null
}

export function rosterKey(ids: string[]) {
  return JSON.stringify([...new Set(ids)].sort())
}

// The turn carries its original thread through queueing, handoffs and retries.
export function chatThreadId(turn?: string) {
  return /^chat:([0-9a-f-]{36}):/i.exec(turn || '')?.[1]
}

export function threadFor(entry: AgentResponse) {
  return chatThreadId(entry.userTurnId) || (entry.job && entry.missionId
    ? 'mission:' + entry.missionId : 'turn:' + (entry.userTurnId || entry.id))
}

export function chatTitle(prompt: string, previous?: string) {
  const text = applyDiagnosticRedactions(prompt.slice(0, 4000))
    .replace(/^[\s\S]*?^#*\s*my request:\s*/im, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/([^\s/?#]+)\S*/gi, '$1')
    .replace(/^[\s#>*_-]+|[*_`]{2,}/g, '')
    .replace(/^(?:(?:hey|hello|hi|please|pls|could you|can you|would you|help me|i (?:want|need) (?:you )?to|\/new)\b[,!\s]*)+/i, '')
    .replace(/\s+/g, ' ').trim().replace(/[.?!]+$/, '')
  if (!text || /^(?:ok(?:ay)?|yes|sure|thanks?(?: you)?|thank you|continue|keep going|go ahead|do it|try again|hello|helo|hi|hey)$/i.test(text)) {
    return previous || 'Quick conversation'
  }
  // Keep the subject when the next instruction only makes sense in context.
  if (previous && previous !== 'Quick conversation' && /^(?:and |also |now )?(?:make (?:it|that|this)|do (?:that|the same)|use (?:that|the other)|change (?:it|that)|go with|try (?:it|that)|add (?:it|that)|remove (?:it|that))\b/i.test(text)) return previous
  const subject = text.split(/(?<=[.?!])\s/)[0]
  const topic = subject.length > 68 ? subject.slice(0, 68).replace(/\s+\S*$/, '') + '…' : subject
  const title = topic === topic.toUpperCase() && topic.length > 15 ? topic.toLowerCase() : topic
  return title.charAt(0).toUpperCase() + title.slice(1)
}

// Store only display fields. Never replay a pending queue, raw tool arguments,
// attachment bytes or in-progress execution state when restoring a transcript.
export function savedReply(entry: AgentResponse) {
  const { id, agentId, prompt, response, timestamp, ok, durationMs, userTurnId, job, missionId,
    completedAt, startedAt, modelId, billingRoute, tokenCountEstimate, failureKind } = entry
  return { id, agentId, prompt, response, timestamp, ok, durationMs, userTurnId, job, missionId,
    completedAt, startedAt, modelId, billingRoute, tokenCountEstimate, failureKind }
}

export function openChatArchive(account: string) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('automnia-chats:' + account, 1)
    request.onupgradeneeded = () => {
      const db = request.result
      db.createObjectStore('threads', { keyPath: 'id' })
      db.createObjectStore('messages', { keyPath: 'id' }).createIndex('thread', 'thread')
    }
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })
}

export function readThreads(db: IDBDatabase): Promise<ChatThread[]> {
  return readAll(db.transaction('threads').objectStore('threads').getAll())
}

export function readReplies(db: IDBDatabase, id: string): Promise<AgentResponse[]> {
  return readAll(db.transaction('messages').objectStore('messages').index('thread').getAll(id))
}

function readAll<T>(request: IDBRequest<T[]>) {
  return new Promise<T[]>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

export function saveChats(db: IDBDatabase, threads: ChatThread[], replies: AgentResponse[], clear = false) {
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(['threads', 'messages'], 'readwrite')
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
    const index = tx.objectStore('threads')
    const messages = tx.objectStore('messages')
    if (clear) {
      index.clear()
      messages.clear()
    }
    for (const thread of threads) index.put(thread)
    for (const entry of replies) messages.put({ ...savedReply(entry), thread: threadFor(entry) })
  })
}
