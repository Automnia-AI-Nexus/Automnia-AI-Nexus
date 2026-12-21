import { useCallback, useEffect, useMemo, useState } from 'react'
import type { AgentResponse } from '../../types/nexus'
import type { TeamChoice } from '../../store/teamChat'
import { chatTitle, openChatArchive, readReplies, readThreads, rosterKey, saveChats, threadFor, type ChatThread } from '../../store/chatThreads'
import { useNexusStore } from '../../store/nexusStore'

type Selection = { roster: string; id: string }
const archiveWarning = 'Chat storage is unavailable. Recent messages are still visible in this window.'

export function useChatHistory(account: string, ids: string[], responses: AgentResponse[]) {
  const roster = rosterKey(ids)
  const cache = useMemo(() => ({
    account, index: new Map<string, ChatThread>(), seen: new WeakSet<AgentResponse>(),
    pending: new Map<string, Pick<ChatThread, 'ids' | 'choice'>>(),
  }), [account])
  const [archive, setArchive] = useState<{ db?: IDBDatabase; account: string }>()
  const db = archive?.account === account ? archive.db : undefined
  const [threads, setThreads] = useState<ChatThread[]>([])
  const [selection, select] = useState<Selection>()
  const [warning, warn] = useState('')
  const [loaded, setLoaded] = useState<{ id: string; replies: AgentResponse[] }>()
  const current = selection?.roster === roster ? selection.id : undefined
  const active = current ?? threads.find(thread => !thread.id.includes(':') && rosterKey(thread.ids) === roster)?.id

  useEffect(() => {
    let closed = false
    let connection: IDBDatabase | undefined
    let reset = false
    select(undefined)
    setLoaded(undefined)
    setThreads([])
    warn('')
    const clear = (event: Event) => {
      if (!(event as CustomEvent).detail?.ok) return
      reset = true
      cache.index.clear()
      cache.pending.clear()
      cache.seen = new WeakSet()
      setThreads([])
      setLoaded(undefined)
      select(undefined)
      if (connection) void saveChats(connection, [], [], true).catch(() => warn('Could not erase saved chats on this device.'))
    }
    window.addEventListener('automnia:console-clear-result', clear)
    async function start() {
      try {
        if (!account) return
        const db = await openChatArchive(account)
        if (closed) { db.close(); return }
        connection = db
        if (reset) await saveChats(db, [], [], true)
        const saved = await readThreads(db)
        if (!closed && !reset) for (const thread of saved) cache.index.set(thread.id, thread)
      } catch { if (!closed) warn(archiveWarning) }
      finally {
        if (!closed) {
          setThreads([...cache.index.values()].sort(newest))
          setArchive({ db: connection, account })
        }
      }
    }
    void start()
    return () => {
      closed = true
      connection?.close()
      window.removeEventListener('automnia:console-clear-result', clear)
    }
  }, [account, cache])

  useEffect(() => {
    if (archive?.account !== account) return
    let changed = false
    const completed: AgentResponse[] = []
    const state = useNexusStore.getState()
    for (let i = responses.length - 1; i >= 0; i--) {
      const row = responses[i]
      if (cache.seen.has(row)) continue
      cache.seen.add(row)
      const id = threadFor(row)
      const previous = cache.index.get(id)
      if (row.streaming && previous?.ids.includes(row.agentId) && previous.updated >= row.timestamp) continue
      const pending = cache.pending.get(id)
      const mission = row.job && row.missionId ? [state.activeMission, ...state.missionHistory].find(m => m?.id === row.missionId) : null
      const ids = [...new Set([...(pending?.ids ?? previous?.ids ?? mission?.selectedAgents ?? []), row.agentId])]
      const updated = previous && previous.updated > row.timestamp ? previous.updated : row.timestamp
      const title = previous && updated > row.timestamp ? previous.title
        : chatTitle(mission?.title || row.job?.name || row.prompt, previous?.title)
      const thread = { id, ids, title, updated, choice: pending ? pending.choice : previous?.choice }
      cache.index.set(id, thread)
      cache.pending.delete(id)
      if (!previous || previous.updated !== updated || previous.title !== title || previous.ids.length !== ids.length || pending) changed = true
      if (!row.streaming) completed.push(row)
    }
    if (changed) setThreads([...cache.index.values()].sort(newest))
    if (!completed.length) return
    if (db) {
      const updated = [...new Set(completed.map(threadFor))].map(id => cache.index.get(id)!)
      void saveChats(db, updated, completed).catch(() => warn(archiveWarning))
    }
    setLoaded(old => {
      if (!old) return old
      const additions = completed.filter(row => threadFor(row) === old.id)
      return additions.length ? { ...old, replies: mergeReplies(additions, old.replies) } : old
    })
  }, [account, archive, cache, db, responses])

  useEffect(() => {
    let cancelled = false
    if (db && active) {
      void readReplies(db, active).then(replies => {
        if (!cancelled) setLoaded(old => ({ id: active, replies: mergeReplies(old?.id === active ? old.replies : [], replies) }))
      }).catch(() => { if (!cancelled) warn(archiveWarning) })
    }
    return () => { cancelled = true }
  }, [db, active])

  const view = useMemo(() => {
    // A freshly assembled team must never display its members' private threads.
    if (!active) return responses.filter(row => !row.userTurnId?.startsWith('chat:'))
    const live = responses.filter(row => threadFor(row) === active)
    return loaded?.id === active ? mergeReplies(live, loaded.replies) : live
  }, [active, loaded, responses])

  const open = useCallback((ids: string[], id: string = crypto.randomUUID()) => {
    select({ roster: rosterKey(ids), id })
  }, [])
  const begin = useCallback((targets: string[], choice: TeamChoice | null, prompt: string) => {
    const same = rosterKey(targets) === roster
    const id = same && active && !active.includes(':') && !/^\s*\/new\b/i.test(prompt) ? active : crypto.randomUUID()
    cache.pending.set(id, { ids: targets, choice: same ? choice : null })
    if (same) open(targets, id)
    return 'chat:' + id + ':' + crypto.randomUUID()
  }, [active, cache, open, roster])
  return { threads, active, view, begin, open, warning, choice: threads.find(t => t.id === active)?.choice }
}

function newest(a: ChatThread, b: ChatThread) {
  return b.updated.localeCompare(a.updated)
}

function mergeReplies(live: AgentResponse[], saved: AgentResponse[]) {
  const ids = new Set(live.map(row => row.id))
  return [...live, ...saved.filter(row => !ids.has(row.id))].sort((a, b) => b.timestamp.localeCompare(a.timestamp))
}
