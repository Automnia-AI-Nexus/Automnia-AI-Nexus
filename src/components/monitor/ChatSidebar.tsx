import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { SidebarSimpleIcon } from '@phosphor-icons/react/dist/csr/SidebarSimple'
import { NotePencilIcon } from '@phosphor-icons/react/dist/csr/NotePencil'
import { CaretRightIcon } from '@phosphor-icons/react/dist/csr/CaretRight'
import { MagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlass'
import { XIcon } from '@phosphor-icons/react/dist/csr/X'
import { PushPinIcon } from '@phosphor-icons/react/dist/csr/PushPin'
import { WarningCircleIcon } from '@phosphor-icons/react/dist/csr/WarningCircle'
import { agentPortraitSrc } from '../../utils/portrait'
import type { AgentResponse, OpenClawAgent } from '../../types/nexus'
import { rosterKey, threadFor, type ChatThread } from '../../store/chatThreads'
import { readTeams } from '../../store/savedTeams'
import {
  displayTitle, makeGroups, threadStamp, unread,
  type ConversationGroup, type HistoryFilter,
} from '../../store/conversationDirectory'
import { isFailure } from '../../store/runMetrics'
import { ConversationActions, type RunHistoryCommand } from './ConversationActions'
import type { useChatHistory } from './useChatHistory'
import { HistoryResize } from './HistoryResize'
import './chat-sidebar.css'
import './history-controls.css'

type Props = {
  agents: OpenClawAgent[]
  currentIds: string[]
  history: ReturnType<typeof useChatHistory>
  responses: AgentResponse[]
  onOpen: (ids: string[], thread?: ChatThread) => void
  onAction: RunHistoryCommand
  onClearAll: () => void
  visible: boolean
}

const viewLabels: Record<HistoryFilter, string> = {
  recent: 'Recent',
  pinned: 'Pinned',
  unread: 'Unread',
  archived: 'Archived',
}

const Portrait = memo(function Portrait({ agent }: { agent: OpenClawAgent }) {
  const src = agentPortraitSrc(agent.id, agent.portrait)
  return <span className="au-history-face" aria-hidden="true">
    {agent.name.split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase()}
    {src && <img key={src} src={src} loading="lazy" decoding="async" alt="" onError={e => { e.currentTarget.hidden = true }}/>}
  </span>
})

function HistoryRow({ thread, selected, working, missing, now, onOpen, onAction }: {
  thread: ChatThread
  selected: boolean
  working: boolean
  missing: boolean
  now: Date
  onOpen: Props['onOpen']
  onAction: RunHistoryCommand
}) {
  const failed = thread.status && isFailure(thread.status)
  const label = displayTitle(thread)
  const title = [
    label,
    new Date(thread.updated).toLocaleString(),
    thread.replies && thread.replies + (thread.replies === 1 ? ' reply' : ' replies'),
    thread.steps && thread.steps + (thread.steps === 1 ? ' step' : ' steps'),
    thread.preview,
    missing && 'A member is unavailable. Use Options to export the conversation.',
  ].filter(Boolean).join('\n')
  return <div className="au-history-item" data-selected={selected} data-working={working}>
    <button type="button" className="au-history-link" aria-current={selected ? 'page' : undefined}
      title={title} disabled={missing} onClick={() => onOpen(thread.ids, thread)}>
      {thread.pinned && <PushPinIcon size={12} weight="fill" aria-label="Pinned"/>}
      <span className="au-history-text">{label}</span>
      {working ? <span className="au-history-dot" role="img" aria-label="Working"/>
        : failed ? <WarningCircleIcon className="au-history-error" size={14} aria-label="Needs attention"/>
          : !selected && unread(thread) ? <span className="au-history-unread" role="img" aria-label="Unread"/> : null}
    </button>
    <time dateTime={thread.updated} className="au-history-time">{threadStamp(thread.updated, now)}</time>
    <ConversationActions thread={thread} working={working} onAction={onAction}/>
  </div>
}

function HistoryGroup({ group, active, working, open, searching, now, onAction }: {
  group: ConversationGroup
  active?: string
  working: Set<string>
  open: Props['onOpen']
  searching: boolean
  now: Date
  onAction: RunHistoryCommand
}) {
  const [folded, fold] = useState(false)
  const [limit, setLimit] = useState(5)
  const { name, members, rows, ids, missing } = group
  const expanded = !folded || searching
  const visible = useMemo(() => {
    const items = rows.slice(0, limit)
    const selected = rows.find(thread => thread.id === active)
    if (selected && !items.includes(selected)) items.push(selected)
    return items
  }, [active, limit, rows])
  const live = rows.some(thread => working.has(thread.id))
  const label = [...members.map(a => a.name), ...missing.map(id => id + ' (unavailable)')].join(', ')
  return <section className="au-history-group">
    <div className="au-history-heading">
      <button type="button" aria-expanded={rows.length ? expanded : undefined}
        onClick={() => rows.length ? fold(!folded) : open(ids)} title={label}>
        <span className="au-history-faces">
          {members.slice(0, 2).map(agent => <Portrait key={agent.id} agent={agent}/>)}
          {!members.length && <span className="au-history-face" aria-hidden="true">{name[0]}</span>}
        </span>
        <span className="au-history-text">{name}</span>
        {live && !expanded && <span className="au-history-dot" role="img" aria-label="Working"/>}
        {!!rows.length && <CaretRightIcon size={12} className="au-history-caret" aria-hidden="true"/>}
      </button>
      {!missing.length && <button type="button" className="au-history-add" aria-label={'New chat with ' + name}
        title={'New chat with ' + name} onClick={() => open(ids)}>
        <NotePencilIcon size={15}/>
      </button>}
    </div>
    {!!missing.length && expanded && <small className="au-history-missing">Missing members · Export available</small>}
    {expanded && <div className="au-history-rows">
      {visible.map(thread => <HistoryRow key={thread.id} thread={thread} now={now}
        selected={active === thread.id} working={working.has(thread.id)} missing={!!missing.length}
        onOpen={open} onAction={onAction}/>)}
      {visible.length < rows.length && <button type="button" className="au-history-more" onClick={() => setLimit(limit + 15)}>
        Show more · {rows.length - visible.length}
      </button>}
      {limit > 5 && <button type="button" className="au-history-more" onClick={() => setLimit(5)}>Show less</button>}
    </div>}
  </section>
}

function useTranscriptMatches(query: string, find: Props['history']['find']) {
  const term = query.trim()
  const request = useMemo(() => ({ term, find }), [term, find])
  const [result, setResult] = useState<{ request: typeof request; matches: Set<string>; failed: boolean }>()
  useEffect(() => {
    if (request.term.length < 2) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      void request.find(request.term, controller.signal).then(matches => {
        if (!controller.signal.aborted) setResult({ request, matches, failed: false })
      }).catch(() => {
        if (!controller.signal.aborted) setResult({ request, matches: new Set(), failed: true })
      })
    }, 350)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [request])
  const matches = useMemo(() => result?.request === request ? result.matches : new Set<string>(), [request, result])
  return {
    matches,
    pending: term.length > 1 && result?.request !== request,
    failed: result?.request === request && result.failed,
  }
}

const collapseKey = 'automnia:chat-history-collapsed'
function initialCollapse() {
  try { return localStorage.getItem(collapseKey) === 'true' } catch { return false }
}

export function ChatSidebar({ agents, history, currentIds, responses, onOpen, onAction, onClearAll, visible }: Props) {
  const { active, threads, warning, loading, retry, find } = history
  const [collapsed, collapse] = useState(initialCollapse)
  const [drawer, showDrawer] = useState(false)
  const [query, search] = useState('')
  const [finding, showSearch] = useState(false)
  const [filter, setFilter] = useState<HistoryFilter>('recent')
  const [now, setNow] = useState(() => new Date())
  const [teams, setTeams] = useState(readTeams)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const deferred = useDeferredValue(query)
  const { matches, pending, failed } = useTranscriptMatches(deferred, find)
  const working = useMemo(() => new Set(responses.filter(row => row.streaming).map(threadFor)), [responses])
  const groups = useMemo(() => makeGroups({ agents, threads, teams, filter, matches, active, query: deferred }),
    [agents, threads, teams, filter, matches, active, deferred])
  const count = groups.reduce((n, group) => n + group.rows.length, 0)
  const selectedKey = rosterKey(currentIds)
  const open = (ids: string[], thread?: ChatThread) => {
    showDrawer(false)
    if (thread?.archived) onAction(thread, 'restore')
    if (filter !== 'recent' || !thread) setFilter('recent')
    if (!thread) { search(''); showSearch(false) }
    onOpen(ids, thread)
  }
  const toggle = useCallback(() => {
    const small = window.matchMedia('(max-width: 1050px)').matches
    const closing = small ? drawer : !collapsed
    if (small) showDrawer(!drawer)
    else {
      collapse(!collapsed)
      try { localStorage.setItem(collapseKey, String(!collapsed)) } catch { /* session only */ }
    }
    requestAnimationFrame(() => (closing ? toggleRef : closeRef).current?.focus())
  }, [collapsed, drawer])

  useEffect(() => {
    if (!visible) return
    const refresh = () => setTeams(readTeams())
    refresh()
    const timer = window.setInterval(() => setNow(new Date()), 60_000)
    const shortcuts = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || document.querySelector('[aria-modal="true"]')) return
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'f') {
        event.preventDefault()
        if (window.matchMedia('(max-width: 1050px)').matches) showDrawer(true)
        else collapse(false)
        showSearch(true)
        requestAnimationFrame(() => searchRef.current?.focus())
      }
    }
    window.addEventListener('keydown', shortcuts, true)
    window.addEventListener('storage', refresh)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('keydown', shortcuts, true)
      window.removeEventListener('storage', refresh)
    }
  }, [visible])

  return <div className="au-history" data-collapsed={collapsed} data-drawer={drawer}
    onKeyDown={event => {
      if (event.key !== 'Escape') return
      if (finding) { search(''); showSearch(false); closeRef.current?.focus() }
      else if (drawer) toggle()
      else return
      event.stopPropagation()
    }}>
    <button ref={toggleRef} type="button" className="au-history-toggle" aria-label="Open chat history"
      title="Open chat history" onClick={toggle}><SidebarSimpleIcon size={18}/></button>
    {drawer && <button className="au-history-shade" type="button" aria-label="Dismiss chat history" onClick={toggle}/>}
    <aside aria-label="Chat history">
      <div className="au-history-tools">
        <button type="button" onClick={() => open(currentIds.length ? currentIds : agents.slice(0, 1).map(a => a.id))} disabled={!agents.length}>
          <NotePencilIcon size={17}/>New chat
        </button>
        <button type="button" title="Find chats (Ctrl+Shift+F)" aria-label="Find chats"
          aria-expanded={finding} onClick={() => { search(''); showSearch(!finding) }}>
          {finding ? <XIcon size={16}/> : <MagnifyingGlassIcon size={16}/>}
        </button>
        <button ref={closeRef} type="button" aria-label="Collapse chat history" title="Collapse chat history" onClick={toggle}>
          <SidebarSimpleIcon size={17}/>
        </button>
      </div>
      {finding && <input ref={searchRef} autoFocus type="search" value={query} aria-label="Search titles, agents, teams and messages"
        placeholder="Search all messages…" onChange={event => search(event.target.value)}/>}
      <div className="au-history-filters">
        <select value={filter} aria-label="Filter chat history" onChange={event => setFilter(event.target.value as HistoryFilter)}>
          {Object.entries(viewLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        <span role="status">{pending ? 'Searching…' : count + (count === 1 ? ' chat' : ' chats')}</span>
      </div>
      <div className="au-history-list">
        {warning && <p role="alert">{warning} <button type="button" onClick={retry}>Retry</button></p>}
        {failed && <p role="alert">Message search failed. Showing title matches.</p>}
        {['Agents', 'Teams'].map(label => {
          const subset = groups.filter(group => (group.ids.length === 1) === (label === 'Agents'))
          return subset.length > 0 && <div key={label}>
            <div className="au-history-label">{label}</div>
            {subset.map(group => <HistoryGroup key={group.id} group={group} now={now}
              active={group.id === selectedKey ? active : undefined} working={working} open={open}
              searching={!!query.trim()} onAction={onAction}/>)}
          </div>
        })}
        {!groups.length && !pending && <p>{loading ? 'Loading history…' : query ? 'No matching chats.' : filter === 'recent'
          ? 'Start a chat to see it here.' : 'No ' + viewLabels[filter].toLowerCase() + ' chats.'}</p>}
      </div>
      {!!threads.length && <button type="button" className="au-history-clear-all" onClick={onClearAll}>
        Clear all conversations…
      </button>}
    </aside>
    <HistoryResize/>
  </div>
}
