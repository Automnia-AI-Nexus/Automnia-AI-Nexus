import { prepareRecall, recallCandidates, releaseRecall } from '../../store/chatRecall'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { apiRequest } from '../../api/client'
import type { AgentResponse } from '../../types/nexus'
import type { TeamChoice } from '../../store/teamChat'
import { chatSubject, chatTitle, chatThreadId, rosterKey, threadFor, type ChatThread } from '../../store/chatThreads'
import {
  clearArchive, eraseThread, loadDirectory, openChatArchive, readReplies, saveChats, saveOpenRequest, saveThread, searchTranscripts,
} from '../../store/chatArchive'
import {
  byRecency, unread, combineReplies, createTranscriptMerger, displayTitle, formatTranscript, timestampOrder, transcriptFileName, updateDirectoryEntry, type ThreadPatch,
} from '../../store/conversationDirectory'
import { createTranscriptSelector } from '../../store/responseSubscriptions'
import { useNexusStore } from '../../store/nexusStore'

type Loaded = { id: string; replies: AgentResponse[] }
type Pending = { subject: string; ids: string[]; choice: TeamChoice | null }
type Archive = { db?: IDBDatabase; account: string; generation: number }
const archiveWarning = 'History could not be saved. Check available storage and retry.'
const closed = 'This conversation has already been removed.'

function createDirectory(account: string, generation: number) {
  return {
    account, generation,
    index: new Map<string, ChatThread>(),
    seen: new WeakSet<AgentResponse>(),
    pending: new Map<string, Pending>(),
    titles: new Map<string, AbortController>(),
    completed: new Set<string>(),
    staged: new Map<string, number>(),
    removed: new Set<string>(),
    deleting: new Set<string>(),
    reads: new Map<string, AgentResponse[]>(),
  }
}

export function useChatHistory(account: string, ids: string[], responses: AgentResponse[], visible: boolean, following: boolean) {
  const [focused, setFocused] = useState(() => document.hasFocus() && !document.hidden)
  useEffect(() => {
    const update = () => setFocused(document.hasFocus() && !document.hidden)
    window.addEventListener('focus', update)
    window.addEventListener('blur', update)
    document.addEventListener('visibilitychange', update)
    update()
    return () => {
      window.removeEventListener('focus', update)
      window.removeEventListener('blur', update)
      document.removeEventListener('visibilitychange', update)
    }
  }, [])
  const reading = visible && following && focused
  const roster = rosterKey(ids)
  const [generation, retry] = useState(0)
  const cache = useMemo(() => createDirectory(account, generation), [account, generation])
  const [archive, setArchive] = useState<Archive>()
  const ready = archive?.account === account && archive.generation === cache.generation
  const db = ready ? archive.db : undefined
  const [threads, setThreads] = useState<ChatThread[]>([])
  const [liveThread, setLiveThread] = useState('')
  const [selection, select] = useState<Record<string, string>>({})
  const [warning, warn] = useState('')
  const [loaded, setLoaded] = useState<Loaded>()
  const [failedRead, setFailedRead] = useState('')
  const current = selection[roster]
  const active = current ?? threads.find(thread => !thread.archived && !thread.id.includes(':') && rosterKey(thread.ids) === roster)?.id
  const selected = threads.find(thread => thread.id === active)
  const refresh = useCallback(() => setThreads([...cache.index.values()].sort(byRecency)), [cache])

  useEffect(() => {
    let disposed = false
    let connection: IDBDatabase | undefined
    let reset = false
    setArchive(undefined)
    select({})
    setLoaded(undefined)
    setThreads([])
    warn('')
    const cancelTitles = () => {
      cache.titles.forEach(controller => controller.abort())
      cache.titles.clear()
    }
    const clear = (event: Event) => {
      if (!(event as CustomEvent).detail?.ok) return
      reset = true
      cancelTitles()
      cache.index.clear()
      if (connection) releaseRecall(connection)
      cache.pending.clear()
      cache.reads.clear()
      cache.completed.clear()
      cache.staged.clear()
      cache.removed.clear()
      cache.seen = new WeakSet()
      setThreads([])
      setLoaded(undefined)
      select({})
      if (connection) void clearArchive(connection).catch(() => warn('Could not erase saved chats on this device.'))
    }
    window.addEventListener('automnia:console-clear-result', clear)
    async function start() {
      try {
        if (!account) return
        const db = await openChatArchive(account)
        if (disposed) { db.close(); return }
        connection = db
        if (reset) await clearArchive(db)
        const saved = await loadDirectory(db)
        if (disposed || reset) return
        for (const thread of saved.threads) cache.index.set(thread.id, thread)
        cache.removed = saved.removed
        cache.completed = saved.completed
        // The Gateway can replay the same response after a renderer reload.
        // Ignore deleted ids before they can become new local conversations.
        if (saved.removed.size) useNexusStore.setState(state => ({
          agentResponses: state.agentResponses.filter(row => !saved.removed.has(row.id)),
        }))
      } catch {
        if (!disposed) warn(archiveWarning)
      } finally {
        if (!disposed) {
          refresh()
          setArchive({ db: connection, account, generation: cache.generation })
        }
      }
    }
    void start()
    return () => {
      disposed = true
      cancelTitles()
      if (connection) releaseRecall(connection)
      connection?.close()
      window.removeEventListener('automnia:console-clear-result', clear)
    }
  }, [account, cache, refresh])

  // Title generation is independent of the agent run and never replays on hydration.
  const suggestTitle = useCallback(async (id: string, agent: string, subject: string) => {
    if (!agent || !subject || subject === 'Quick conversation' || cache.titles.has(id)) return
    const controller = new AbortController()
    cache.titles.set(id, controller)
    try {
      // One deferred retry covers cold providers and simultaneous team starts.
      let title = ''
      for (let attempt = 0; attempt < 2; attempt++) {
        if (attempt) await new Promise(resolve => window.setTimeout(resolve, 2500))
        const current = cache.index.get(id)
        if (controller.signal.aborted || !current || current.customTitle || current.generatedTitle || cache.deleting.has(id)) return
        const result = await apiRequest<{ title?: string }>('/api/openclaw/chat-title', {
          method: 'POST', body: { agent, subject }, signal: controller.signal, timeoutMs: 21000,
        })
        if (result.ok && result.data.title) { title = result.data.title; break }
      }
      const previous = cache.index.get(id)
      if (!title || !previous || previous.customTitle || controller.signal.aborted || cache.deleting.has(id)) return
      const thread = { ...previous, title, generatedTitle: title }
      cache.index.set(id, thread)
      refresh()
      if (db && thread.replies) await saveThread(db, thread).catch(() => warn(archiveWarning))
    } catch {
      // Keep the instant local title when the provider is unavailable.
    } finally {
      if (cache.titles.get(id) === controller) cache.titles.delete(id)
    }
  }, [cache, db, refresh])

  useEffect(() => {
    if (!ready) return
    let changed = false
    const completed: AgentResponse[] = []
    const state = useNexusStore.getState()
    const names = new Map(state.agents.map(agent => [agent.id, agent.name]))
    let replayed = false
    for (let i = responses.length - 1; i >= 0; i--) {
      const row = responses[i]
      if (cache.removed.has(row.id)) { replayed = true; continue }
      if (cache.seen.has(row)) continue
      const id = threadFor(row)
      if (cache.deleting.has(id)) continue
      cache.seen.add(row)
      const previous = cache.index.get(id)
      const corrections = row.steers?.length ?? 0
      const stage = db && row.streaming && !row.job && chatThreadId(row.userTurnId)
        && row.transport !== 'command-console-queue' && !cache.completed.has(row.id)
        && cache.staged.get(row.id) !== corrections
      if (!stage && row.streaming && previous?.ids.includes(row.agentId) && timestampOrder(previous.updated, row.timestamp) >= 0) continue
      // A recovery frame may omit the user turn id. Do not let it overwrite
      // a richer archived title, date, tool timeline or team membership.
      if (cache.completed.has(row.id) && (!row.userTurnId || row.streaming || !row.response?.trim())) continue
      const pending = cache.pending.get(id)
      const mission = row.job && row.missionId
        ? [state.activeMission, ...state.missionHistory].find(m => m?.id === row.missionId)
        : null
      const thread = updateDirectoryEntry({
        row, pending, previous, mission, names,
        active: reading && active === id,
        additional: !cache.completed.has(row.id),
      })
      cache.index.set(id, thread)
      if (pending && !thread.customTitle && !thread.generatedTitle && chatTitle(pending.subject) !== 'Quick conversation') {
        void suggestTitle(id, pending.ids[0], pending.subject)
      }
      cache.pending.delete(id)
      changed = true
      if (stage && db) {
        cache.staged.set(row.id, corrections)
        void saveOpenRequest(db, thread, row).catch(() => warn(archiveWarning))
      }
      if (!row.streaming) {
        cache.staged.delete(row.id)
        cache.completed.add(row.id)
        completed.push(row)
        cache.reads.delete(id)
      }
    }
    if (replayed) useNexusStore.setState(s => ({
      agentResponses: s.agentResponses.filter(row => !cache.removed.has(row.id)),
    }))
    if (changed) refresh()
    if (!completed.length) return
    if (db) {
      const updated = [...new Set(completed.map(threadFor))].map(id => cache.index.get(id)!)
      void saveChats(db, updated, completed).catch(() => warn(archiveWarning))
    }
    setLoaded(old => {
      if (!old) return old
      const additions = completed.filter(row => threadFor(row) === old.id)
      return additions.length ? { ...old, replies: combineReplies(additions, old.replies) } : old
    })
  }, [active, cache, db, ready, refresh, responses, reading, suggestTitle])

  const read = useCallback(async (id: string) => {
    const cached = cache.reads.get(id)
    if (cached) return cached
    if (!db) return []
    const snapshot = cache.index.get(id)
    const rows = await readReplies(db, id)
    if (cache.index.get(id) === snapshot && snapshot && !cache.deleting.has(id) && rows.length < 150) {
      // Keep just a few small transcripts warm, never the whole archive.
      const size = rows.reduce((n, row) => n + (row.response?.length || 0) + (row.prompt?.length || 0), 0)
      if (size < 250_000) {
        cache.reads.set(id, rows)
        if (cache.reads.size > 3) cache.reads.delete(cache.reads.keys().next().value!)
      }
    }
    return rows
  }, [cache, db])

  useEffect(() => {
    let cancelled = false
    setFailedRead('')
    if (db && active) {
      void read(active).then(replies => {
        if (cancelled || cache.deleting.has(active)) return
        setLoaded(old => ({
          id: active,
          replies: combineReplies(old?.id === active ? old.replies : [], replies),
        }))
      }).catch(() => { if (!cancelled) setFailedRead(active) })
    }
    return () => { cancelled = true }
  }, [db, active, read, cache])

  const patch = useCallback(async (id: string, patch: ThreadPatch) => {
    const previous = cache.index.get(id)
    if (!previous || cache.deleting.has(id)) throw new Error(closed)
    if (!db) throw new Error(archiveWarning)
    const thread = { ...previous, ...patch }
    cache.index.set(id, thread)
    refresh()
    try {
      await saveThread(db, thread)
    } catch {
      if (cache.index.get(id) === thread) cache.index.set(id, previous)
      refresh()
      throw new Error(archiveWarning)
    }
  }, [cache, db, refresh])

  useEffect(() => {
    if (warning || !db || !selected || !reading || !unread(selected) || selected.archived || failedRead === active) return
    if (loaded?.id !== selected.id) return
    if (cache.deleting.has(selected.id)) return
    void patch(selected.id, { lastRead: selected.updated, unreadAgentIds: [] }).catch(() => warn(archiveWarning))
  }, [active, cache, db, failedRead, loaded?.id, patch, reading, selected, warning])

  const forgetSelection = useCallback((id: string) => {
    select(old => Object.fromEntries(Object.entries(old).filter(([, value]) => value !== id)))
    setLoaded(old => old?.id === id ? undefined : old)
  }, [])

  const remove = useCallback(async (id: string) => {
    if (!db) throw new Error(archiveWarning)
    if (!cache.index.has(id) || cache.deleting.has(id)) throw new Error(closed)
    const live = useNexusStore.getState().agentResponses.filter(row => threadFor(row) === id)
    if (live.some(row => row.streaming) || cache.pending.has(id)) {
      throw new Error('Wait for this chat to finish or stop its run before deleting it.')
    }
    cache.deleting.add(id)
    try {
      const stored = await readReplies(db, id)
      const rows = combineReplies(live, stored)
      if (useNexusStore.getState().agentResponses.some(row => threadFor(row) === id && row.streaming)) {
        throw new Error('A new run started. Stop it before deleting this chat.')
      }
      const removed = await eraseThread(db, id, rows.map(row => row.id))
      for (const key of removed) {
        cache.removed.add(key)
        cache.completed.delete(key)
      }
      cache.reads.delete(id)
      cache.titles.get(id)?.abort()
      cache.index.delete(id)
      forgetSelection(id)
      useNexusStore.setState(state => ({
        agentResponses: state.agentResponses.filter(row => !removed.has(row.id)),
      }))
      refresh()
      return rows
    } finally {
      cache.deleting.delete(id)
    }
  }, [cache, db, forgetSelection, refresh])

  const exportChat = useCallback(async (thread: ChatThread) => {
    const live = useNexusStore.getState().agentResponses.filter(row => threadFor(row) === thread.id)
    const rows = combineReplies(live, await read(thread.id))
    if (!rows.length) throw new Error('This conversation has no messages to export.')
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([formatTranscript(thread, rows)], { type: 'text/markdown;charset=utf-8' }))
    link.download = transcriptFileName(displayTitle(thread))
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(link.href), 5000)
  }, [read])

  const find = useCallback((query: string, signal: AbortSignal) => {
    if (!db || signal.aborted) return Promise.resolve(new Set<string>())
    // Scan IndexedDB in a separate thread so large replies never cross into the UI.
    return new Promise<Set<string>>((resolve, reject) => {
      const worker = new Worker(new URL('./transcriptSearch.worker.ts', import.meta.url), { type: 'module' })
      const stop = () => {
        signal.removeEventListener('abort', cancel)
        worker.terminate()
      }
      const cancel = () => { stop(); resolve(new Set()) }
      signal.addEventListener('abort', cancel, { once: true })
      worker.onmessage = event => {
        stop()
        if (event.data instanceof Set) resolve(event.data)
        else reject(new Error('Transcript search unavailable'))
      }
      worker.onerror = () => { stop(); reject(new Error('Transcript search unavailable')) }
      worker.postMessage({ account, query })
    }).catch(() => signal.aborted ? new Set<string>() : searchTranscripts(db, query, signal))
  }, [account, db])

  const mergeTranscript = useMemo(() => loaded && createTranscriptMerger(), [loaded])
  const transcript = useNexusStore(useMemo(() => createTranscriptSelector(active, visible), [active, visible]))
  const viewRows = visible ? transcript : responses
  const view = useMemo(() => {
    const available = viewRows.filter(row => !cache.removed.has(row.id))
    if (!active) {
      const archived = new Set(threads.filter(t => t.archived).map(t => t.id))
      return available.filter(row => {
        if (chatThreadId(row.userTurnId)) return false
        const id = threadFor(row)
        return id.includes(':') && !archived.has(id)
      })
    }
    const live = visible ? available : available.filter(row => threadFor(row) === active)
    if (loaded?.id !== active || !mergeTranscript) return live
    return mergeTranscript(live, loaded.replies)
  }, [active, cache, loaded, mergeTranscript, viewRows, visible, threads])

  const open = useCallback((ids: string[], id: string = crypto.randomUUID()) => {
    setLiveThread('')
    select(old => ({ ...old, [rosterKey(ids)]: id }))
  }, [])

  const begin = useCallback((targets: string[], choice: TeamChoice | null, prompt: string) => {
    const same = rosterKey(targets) === roster
    const id = same && active && !cache.index.get(active)?.archived && !active.includes(':') && !/^\s*\/new\b/i.test(prompt) && !cache.deleting.has(active)
      ? active : crypto.randomUUID()
    cache.pending.set(id, { subject: chatSubject(prompt).slice(0, 160), ids: targets, choice: same ? choice : null })
    if (same) { open(targets, id); setLiveThread(id) }
    const turn = 'chat:' + id + ':' + crypto.randomUUID()
    const current = same && active === id ? view : []
    const other = !cache.index.has(id) || /\b(?:other chats?|previous conversations?|last time|prior work)\b/i.test(prompt)
    const candidates = db && other && !/^\s*\/new\b/i.test(prompt)
      ? recallCandidates(cache.index.values(), targets, id, prompt) : []
    // A send while restoring can still fall back to the indexed archive.
    if (db && cache.index.has(id) && !current.length) candidates.unshift(id)
    prepareRecall(db, turn, targets, candidates.slice(0, 4), prompt, current)
    return turn
  }, [active, cache, db, open, roster, view])

  return {
    liveTurn: !!active && liveThread === active,
    account, threads, active, selected, view, begin, open, patch, remove, exportChat, find, forgetSelection,
    warning: failedRead ? 'The saved conversation could not be loaded.' : warning,
    loading: !!account && (!ready || (!!db && !!active && loaded?.id !== active && !failedRead && !view.length)),
    retry: () => retry(current => current + 1),
    choice: selected?.choice,
  }
}
