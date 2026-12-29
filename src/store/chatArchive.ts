import { isMemoryDreamingJob } from '../utils/memoryDreaming'
import type { AgentResponse } from '../types/nexus'
import { recoverRequest, savedReply, threadFor, type ChatThread } from './chatThreads'
import { makeRunSample, type RunSample } from './runMetrics'

type StoredReply = AgentResponse & { thread: string }
type Deletion = { id: string; removedAt: number }
const stores = ['messages', 'threads', 'runs', 'removed']
export const archiveUpdated = 'automnia:chat-archive-updated'

export function openChatArchive(account: string) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    if (!account) {
      reject(new Error('Sign in to load saved conversations.'))
      return
    }
    let blocked = false
    const request = indexedDB.open('automnia-chats:' + account, 3)
    request.onblocked = () => {
      blocked = true
      reject(new Error('Close older Automnia windows and retry.'))
    }
    request.onupgradeneeded = event => {
      const db = request.result
      if (event.oldVersion < 1) {
        db.createObjectStore('threads', { keyPath: 'id' })
        db.createObjectStore('messages', { keyPath: 'id' }).createIndex('thread', 'thread')
      }
      const tx = request.transaction!
      tx.objectStore('messages').createIndex('threadAgentTime', ['thread', 'agentId', 'timestamp'])
      if (event.oldVersion >= 2) return
      const runs = db.createObjectStore('runs', { keyPath: 'id' })
      runs.createIndex('timestamp', 'timestamp')
      runs.createIndex('thread', 'thread')
      db.createObjectStore('removed', { keyPath: 'id' })
      if (event.oldVersion !== 1) return
      // Backfill timing only once, without collecting old transcripts in memory.
      const teams = new Set<string>()
      const counts = new Map<string, number>()
      const threads = tx.objectStore('threads')
      const metadata = threads.getAll()
      metadata.onsuccess = () => {
        const previous: ChatThread[] = metadata.result
        for (const row of previous) if (row.ids.length > 1) teams.add(row.id)
        const cursor = tx.objectStore('messages').openCursor()
        cursor.onsuccess = () => {
          const record = cursor.result
          if (!record) {
            for (const thread of previous) {
              threads.put({ ...thread, replies: counts.get(thread.id) || 0, lastRead: thread.updated })
            }
            return
          }
          const row = record.value as StoredReply
          runs.put(makeRunSample(row, row.thread, teams.has(row.thread)))
          counts.set(row.thread, (counts.get(row.thread) || 0) + 1)
          record.continue()
        }
      }
    }
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      if (blocked) { db.close(); return }
      db.onversionchange = () => db.close()
      resolve(db)
    }
  })
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

export async function loadDirectory(db: IDBDatabase) {
  const tx = db.transaction(['threads', 'removed', 'runs'])
  // Gateway replay may arrive after the directory opens. Load only completed run keys,
  // never transcript bodies, so late replays cannot resurrect unread badges.
  const [threads, deleted, existing] = await Promise.all([
    requestResult<ChatThread[]>(tx.objectStore('threads').getAll()),
    requestResult<Deletion[]>(tx.objectStore('removed').getAll()),
    requestResult(tx.objectStore('runs').getAllKeys()),
  ])
  const completed = new Set(existing.filter((id): id is string => typeof id === 'string'))
  // Filter the existing directory metadata without opening any transcripts.
  const visible = threads.filter(thread => {
    const source = thread.source ?? (thread.id.startsWith('turn:cron:') ? 'Cron' : undefined)
    return !isMemoryDreamingJob(source, thread.title)
  })
  return { threads: visible, completed, removed: new Set(deleted.map(row => row.id)) }
}

export function readReplies(db: IDBDatabase, id: string): Promise<StoredReply[]> {
  return requestResult(db.transaction('messages').objectStore('messages').index('thread').getAll(id))
}

export function readRunSamples(db: IDBDatabase, since: number): Promise<RunSample[]> {
  const index = db.transaction('runs').objectStore('runs').index('timestamp')
  return requestResult(index.getAll(IDBKeyRange.lowerBound(since)))
}

function transaction(db: IDBDatabase, tables: string[], change: (tx: IDBTransaction) => void) {
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(tables, 'readwrite')
    tx.onabort = () => reject(tx.error ?? new Error('Could not update history.'))
    tx.oncomplete = () => {
      if (tables.includes('runs')) window.dispatchEvent(new Event(archiveUpdated))
      resolve()
    }
    try { change(tx) } catch (error) {
      tx.abort()
      reject(error)
    }
  })
}

// The activity feed is live, but a restored directory cannot promise a run
// is still active until a new Gateway frame confirms it.
function storedThread(thread: ChatThread) {
  return thread.status === 'running' || thread.status === 'queued'
    ? { ...thread, status: 'cancelled' as const } : thread
}

// Save only the request, once on admission and again on accepted corrections.
// No partial answer, pending execution, or artificial run sample survives a restart.
export function saveOpenRequest(db: IDBDatabase, thread: ChatThread, row: AgentResponse) {
  return transaction(db, ['threads', 'messages', 'removed'], tx => {
    const messages = tx.objectStore('messages')
    const removed = tx.objectStore('removed').getKey(row.id)
    const existing = messages.get(row.id)
    existing.onsuccess = () => {
      const previous = existing.result as StoredReply | undefined
      if (removed.result !== undefined || (previous && previous.transport !== 'chat-checkpoint')) return
      const saved = savedReply({
        ...row, ok: false, activity: undefined, transport: 'chat-checkpoint', failureKind: 'interrupted',
        response: 'No final reply was received. Check progress before continuing.',
      })
      messages.put({ ...saved, thread: thread.id, steers: saved.steers ?? previous?.steers, steerPoints: saved.steerPoints ?? previous?.steerPoints })
      tx.objectStore('threads').put(storedThread(thread))
    }
  })
}

export function saveChats(db: IDBDatabase, threads: ChatThread[], replies: AgentResponse[]) {
  const index = new Map(threads.map(thread => [thread.id, thread]))
  return transaction(db, stores, tx => {
    const messages = tx.objectStore('messages')
    const runs = tx.objectStore('runs')
    const directory = tx.objectStore('threads')
    for (const row of replies) {
      if (row.streaming) continue
      const thread = threadFor(row)
      const metadata = index.get(thread)
      if (!metadata) continue
      const existing = messages.get(row.id)
      existing.onsuccess = () => {
        const previous = existing.result as StoredReply | undefined
        // A lightweight replay after a renderer restart can omit the original
        // prompt, the team turn identity and the tool history. Keep the full row.
        const recovered = recoverRequest(row, previous)
        if (previous?.userTurnId && !recovered.userTurnId) return
        const saved = savedReply(recovered)
        if (previous?.response?.trim() && !saved.response?.trim() && previous.transport !== 'chat-checkpoint') return
        messages.put({ ...saved, thread, steers: saved.steers ?? previous?.steers, steerPoints: saved.steerPoints ?? previous?.steerPoints, files: saved.files ?? previous?.files, activity: saved.activity ?? previous?.activity })
        runs.put(makeRunSample(row, thread, metadata.ids.length > 1))
      }
    }
    for (const thread of threads) directory.put(storedThread(thread))
  })
}

export function saveThread(db: IDBDatabase, thread: ChatThread) {
  return transaction(db, ['threads'], tx => {
    tx.objectStore('threads').put(storedThread(thread))
  })
}

export function clearArchive(db: IDBDatabase) {
  return transaction(db, stores, tx => {
    for (const name of stores) tx.objectStore(name).clear()
  })
}

// A thread may be much larger than the live console buffer. Delete both
// indexes in the same transaction and retain only opaque replay identifiers.
export function eraseThread(db: IDBDatabase, thread: string, extraIds: string[]) {
  const removed = new Set(extraIds)
  return transaction(db, stores, tx => {
    const messages = tx.objectStore('messages')
    const runs = tx.objectStore('runs')
    const markers = tx.objectStore('removed')
    const keys = messages.index('thread').getAllKeys(thread)
    const removedAt = Date.now()
    keys.onsuccess = () => {
      for (const id of keys.result) removed.add(String(id))
      for (const id of removed) {
        messages.delete(id)
        runs.delete(id)
        markers.put({ id, removedAt })
      }
      tx.objectStore('threads').delete(thread)
    }
  }).then(() => removed)
}

export function foldedText(value: string) {
  if (typeof value !== 'string') return ''
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()
}

export function searchTranscripts(db: IDBDatabase, query: string, signal: AbortSignal) {
  const needle = foldedText(query)
  const matches = new Set<string>()
  if (needle.length < 2 || signal.aborted) return Promise.resolve(matches)
  return new Promise<Set<string>>((resolve, reject) => {
    const tx = db.transaction('messages')
    const stop = () => {
      try { tx.abort() } catch { /* already finished */ }
    }
    signal.addEventListener('abort', stop, { once: true })
    tx.oncomplete = tx.onabort = () => {
      signal.removeEventListener('abort', stop)
      if (tx.error && !signal.aborted) reject(tx.error)
      else resolve(matches)
    }
    const cursor = tx.objectStore('messages').openCursor()
    cursor.onsuccess = () => {
      const record = cursor.result
      if (!record || signal.aborted) return
      const row = record.value as StoredReply
      if (row.job && isMemoryDreamingJob(row.job.source, row.job.name, row.prompt)) {
        record.continue()
        return
      }
      if (!matches.has(row.thread) && (foldedText(row.prompt).includes(needle) || row.steers?.some(text => foldedText(text).includes(needle)) || foldedText(row.response).includes(needle))) {
        matches.add(row.thread)
      }
      record.continue()
    }
  })
}
