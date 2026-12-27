import { type ReactNode, memo, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { SidebarSimpleIcon } from '@phosphor-icons/react/dist/csr/SidebarSimple'
import { NotePencilIcon } from '@phosphor-icons/react/dist/csr/NotePencil'
import { ListMagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/ListMagnifyingGlass'
import { XIcon } from '@phosphor-icons/react/dist/csr/X'
import { PushPinIcon } from '@phosphor-icons/react/dist/csr/PushPin'
import { CaretRightIcon } from '@phosphor-icons/react/dist/csr/CaretRight'
import { ChatCircleIcon } from '@phosphor-icons/react/dist/csr/ChatCircle'
import wordmark from '../../../build/icon-wordmark.svg'
import { agentPortraitSrc } from '../../utils/portrait'
import { describeAgentModel } from '../../utils/agentModelDisplay'
import type { AgentResponse, OpenClawAgent } from '../../types/nexus'
import { rosterKey, threadFor, type ChatThread } from '../../store/chatThreads'
import { TrashIcon } from '@phosphor-icons/react/dist/csr/Trash'
import { useDialogFocus } from '../ui/Dialog'
import { readTeams, watchTeams } from '../../store/savedTeams'
import {
  displayTitle, makeGroups, unread,
  type ConversationGroup, type HistoryFilter,
} from '../../store/conversationDirectory'
import { ConversationActions, type RunHistoryCommand } from './ConversationActions'
import type { useChatHistory } from './useChatHistory'
import { HistoryOrder } from './HistoryOrder'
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
  actions: ReactNode
  fullscreen: ReactNode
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

const HistoryRow = memo(function HistoryRow({ thread, selected, working, missing, recent, onOpen, onAction }: {
  thread: ChatThread
  recent?: boolean
  selected: boolean
  working: boolean
  missing: boolean
  onOpen: Props['onOpen']
  onAction: RunHistoryCommand
}) {
  const label = displayTitle(thread)
  const title = [
    label,
    Object.values(thread.members || {}).join(', '),
    Number.isFinite(Date.parse(thread.updated)) && new Date(thread.updated).toLocaleString(),
    thread.replies && thread.replies + (thread.replies === 1 ? ' reply' : ' replies'),
    thread.steps && thread.steps + (thread.steps === 1 ? ' step' : ' steps'),
    missing && 'A member is unavailable. Use Options to export the conversation.',
  ].filter(Boolean).join('\n')
  return <div className="au-history-item" data-selected={selected} data-working={working}>
    <button type="button" className="au-history-link" aria-current={selected ? 'page' : undefined}
      title={title} disabled={missing} onClick={() => onOpen(thread.ids, thread)}>
      {thread.pinned ? <PushPinIcon size={12} weight="fill" aria-label="Pinned"/>
        : recent && <ChatCircleIcon className="au-recent-icon" size={16} aria-hidden="true"/>}
      {unread(thread) && <span className="au-history-unread" role="img" aria-label="Unread reply"/>}
      <span className="au-history-text">
        <span key={label} className="au-history-subject">{label}</span>
      </span>
      {working && <span className="au-history-dot" role="img" aria-label="Working"/>}
    </button>
    <ConversationActions thread={thread} working={working} onAction={onAction}/>
  </div>
})

function useHistoryDisclosure(account: string, scope: string, searching = false) {
  const key = JSON.stringify(['automnia:history-folded', account, scope])
  const [folded, setFolded] = useState(() => {
    try { return !!account && localStorage.getItem(key) === 'true' } catch { return false }
  })
  const toggle = () => {
    setFolded(!folded)
    if (!account) return
    try {
      if (folded) localStorage.removeItem(key)
      else localStorage.setItem(key, 'true')
    } catch { /* Keep the selection for this session. */ }
  }
  return { expanded: searching || !folded, toggle }
}

function HistorySection({ label, account, locked, children }: {
  label: string; account: string; locked?: boolean; children: ReactNode
}) {
  const { expanded, toggle } = useHistoryDisclosure(account, 'section:' + label, locked)
  return <>
    {locked ? <div className="au-history-label">{label}</div> :
      <button className="au-history-label" type="button" aria-expanded={expanded} onClick={toggle}>
        {label}<CaretRightIcon className="au-history-caret" size={13} aria-hidden="true"/>
      </button>}
    {expanded && children}
  </>
}

const HistoryGroup = memo(function HistoryGroup({ group, active, working, open, onAction, account, locked }: {
  account: string
  locked: boolean
  group: ConversationGroup
  active?: string
  working: Set<string>
  open: Props['onOpen']
  onAction: RunHistoryCommand
}) {
  const { name, members, rows, ids, missing } = group
  const { expanded, toggle } = useHistoryDisclosure(account, 'group:' + group.id, locked)
  const regular = locked ? rows : rows.filter(row => !row.pinned)
  const agent = ids.length === 1 ? members[0] : undefined
  const modelId = agent?.effectiveModel?.primary || agent?.model?.primary
  const model = modelId ? describeAgentModel(modelId).modelLabel : 'Default'
  const title = agent?.role?.trim() || agent?.className?.trim()
  const label = agent ? [name, title, modelId ? model : 'Default model'].filter(Boolean).join(' · ')
    : [...members.map(a => a.name), ...missing.map(id => id + ' (unavailable)')].join(', ')
  return <section className="au-history-group">
    <div className="au-history-heading">
      <button type="button" disabled={!!missing.length} onClick={() => open(ids, rows[0])} title={label}>
        <span className="au-history-faces" data-stacked={members.length > 3}>
          {members.slice(0, 6).map(agent => <Portrait key={agent.id} agent={agent}/>)}
          {members.length > 6 && <span className="au-history-face">+{members.length - 6}</span>}
          {!members.length && <span className="au-history-face" aria-hidden="true">{name[0]}</span>}
        </span>
        <span className="au-history-text">{name}</span>
      </button>
      {!expanded && regular.some(unread) && <span className="au-history-unread" role="img" aria-label="Unread reply"/>}
      {!locked && regular.length > 0 && <button type="button" className="au-history-fold" aria-expanded={expanded}
        aria-label={(expanded ? 'Collapse' : 'Expand') + ' chats with ' + name} onClick={toggle}>
        <CaretRightIcon className="au-history-caret" size={14} aria-hidden="true"/>
      </button>}
      {!missing.length && <button type="button" className="au-history-add" aria-label={'New chat with ' + name}
        title={'New chat with ' + name} onClick={() => open(ids)}>
        <NotePencilIcon size={15}/>
      </button>}
    </div>
    {!!missing.length && <small className="au-history-missing">Missing members · Export available</small>}
    {expanded && <div className="au-history-rows">
      <HistoryOrder account={account} scope={group.id} items={regular} newFirst label={displayTitle} locked={locked}>
        {thread => <HistoryRow key={thread.id} thread={thread}
        selected={active === thread.id} working={working.has(thread.id)} missing={!!missing.length}
        onOpen={open} onAction={onAction}/> }
      </HistoryOrder>
    </div>}
  </section>
})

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

export function ChatSidebar({ agents, history, currentIds, responses, onOpen, onAction, onClearAll, visible, actions, fullscreen }: Props) {
  const { active, threads, warning, loading, retry, find, account } = history
  const [collapsed, collapse] = useState(initialCollapse)
  const [drawer, showDrawer] = useState(false)
  const [query, search] = useState('')
  const [finding, showSearch] = useState(false)
  const [filter, setFilter] = useState<HistoryFilter>('recent')
  const [teams, setTeams] = useState(readTeams)
  const rootRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLElement>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const deferred = useDeferredValue(query)
  const { matches, pending, failed } = useTranscriptMatches(deferred, find)
  const liveThreads = responses.filter(row => row.streaming).map(threadFor).join('|')
  const working = useMemo(() => new Set(liveThreads.split('|')), [liveThreads])
  const groups = useMemo(() => makeGroups({ agents, threads, teams, filter, matches, active, query: deferred }),
    [agents, threads, teams, filter, matches, active, deferred])
  const agentIds = useMemo(() => new Set(agents.map(agent => agent.id)), [agents])
  const locked = filter !== 'recent' || !!query.trim() || !!deferred.trim()
  const pins = useMemo(() => threads.filter(row => row.pinned && !row.archived && row.ids.length), [threads])
  const recents = useMemo(() => threads.filter(row => !row.pinned && !row.archived && row.ids.length), [threads])
  const showRecents = filter === 'recent' && !query.trim() && recents.length > 0
  const count = groups.reduce((n, group) => n + group.rows.length, 0)
  const selectedKey = rosterKey(currentIds)
  // The console passes new handlers on each streamed update. Keep event
  // handlers current without rebuilding every row and popover on each token.
  const handlers = useRef({ onOpen, onAction })
  useLayoutEffect(() => { handlers.current = { onOpen, onAction } }, [onOpen, onAction])
  const act = useCallback<RunHistoryCommand>((thread, command) => handlers.current.onAction(thread, command), [])
  const open = useCallback((ids: string[], thread?: ChatThread) => {
    showDrawer(false)
    if (thread?.archived) act(thread, 'restore')
    setFilter('recent')
    if (!thread) { search(''); showSearch(false) }
    handlers.current.onOpen(ids, thread)
  }, [act])
  const toggle = useCallback(() => {
    const small = window.matchMedia('(max-width: 1050px)').matches
    const closing = small ? drawer : !collapsed
    if (small) showDrawer(!drawer)
    else {
      collapse(!collapsed)
      try { localStorage.setItem(collapseKey, String(!collapsed)) } catch { /* session only */ }
    }
    requestAnimationFrame(() => {
      const opener = toggleRef.current?.getClientRects().length ? toggleRef.current
        : document.querySelector<HTMLButtonElement>('.au-history-phone')
      ;(closing ? opener : closeRef.current)?.focus({ preventScroll: true })
    })
  }, [collapsed, drawer])

  useDialogFocus({ open: visible && drawer, rootRef, panelRef, onClose: () => showDrawer(false) })
  useEffect(() => {
    if (!visible) return
    const mobile = window.matchMedia('(max-width: 1050px)')
    const reset = () => showDrawer(false)
    const show = () => { if (mobile.matches) showDrawer(true) }
    mobile.addEventListener('change', reset)
    window.addEventListener('automnia:open-chat-history', show)
    return () => {
      mobile.removeEventListener('change', reset)
      window.removeEventListener('automnia:open-chat-history', show)
      reset()
    }
  }, [visible])
  useEffect(() => {
    if (!visible) return
    const refresh = () => setTeams(readTeams())
    refresh()
    const findChats = () => {
      showDrawer(true)
      showSearch(true)
    }
    window.addEventListener('automnia:find-chats', findChats)
    const shortcuts = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || !(event.ctrlKey || event.metaKey) || !event.shiftKey || event.key.toLowerCase() !== 'f') return
      const modal = document.querySelector('[aria-modal="true"]')
      if (modal && !modal.contains(rootRef.current) && modal !== panelRef.current) return
      event.preventDefault()
      if (window.matchMedia('(max-width: 1050px)').matches) showDrawer(true)
      else {
        collapse(false)
        try { localStorage.setItem(collapseKey, 'false') } catch { /* session only */ }
      }
      showSearch(true)
      requestAnimationFrame(() => searchRef.current?.focus())
    }
    window.addEventListener('keydown', shortcuts, true)
    const stop = watchTeams(refresh)
    return () => {
      window.removeEventListener('automnia:find-chats', findChats)
      window.removeEventListener('keydown', shortcuts, true)
      stop()
    }
  }, [visible])

  const sections = useMemo(() => ['Agents', 'Teams'].map(label => {
    const subset = groups.filter(group => (group.ids.length === 1) === (label === 'Agents'))
    return subset.length > 0 && <HistorySection key={label} label={label} account={account} locked={locked}>
      <HistoryOrder account={account} scope={label} items={subset} label={group => group.name} locked={locked}>
        {group => <HistoryGroup group={group} account={account} locked={locked}
          active={group.id === selectedKey ? active : undefined} working={working} open={open}
          onAction={act}/>}
      </HistoryOrder>
    </HistorySection>
  }), [groups, account, locked, selectedKey, active, working, open, act])

  return <div ref={rootRef} className="au-history" data-collapsed={collapsed} data-drawer={drawer}
    onKeyDown={event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return
      if (!event.currentTarget.contains(event.target as Node)) return
      if (finding) { search(''); setFilter('recent'); showSearch(false); event.currentTarget.querySelector<HTMLButtonElement>('.au-history-find')?.focus() }
      else if (drawer) toggle()
      else return
      event.stopPropagation()
    }}>
    <button ref={toggleRef} type="button" className="au-history-toggle" aria-label="Open chat history"
      title="Open chat history" onClick={toggle}><SidebarSimpleIcon size={18}/></button>
    {drawer && <button className="au-history-shade" tabIndex={-1} type="button" aria-label="Dismiss chat history" onClick={toggle}/>}
    <aside ref={panelRef} aria-label="Chat history" role={drawer ? 'dialog' : undefined}
      aria-modal={drawer || undefined} tabIndex={-1}>
      <div className="au-history-tools au-chat-actions"
        onClick={event => {
          if (drawer && event.target instanceof Element && event.target.closest('.dy-command-console__fullscreen, #agent-chat-history-search-trigger')) showDrawer(false)
        }} role="group" aria-label="Conversation actions">
        <span className="au-history-logo">
          <img src="/brand/automnia-ai-nexus-emblem-v2.png" width="23" height="23" alt="" draggable={false} />
          <img className="au-history-brand" src={wordmark} width="82" height="14" alt="Automnia" draggable={false} />
        </span>
        {actions}
        <button type="button" className="au-history-find" title="Find chats (Ctrl+Shift+F)" aria-label="Find chats"
          aria-keyshortcuts="Control+Shift+F Meta+Shift+F" aria-expanded={finding}
          onClick={() => { search(''); setFilter('recent'); showSearch(!finding) }}>
          {finding ? <XIcon size={16}/> : <ListMagnifyingGlassIcon size={16}/>}
        </button>
        {fullscreen}
      </div>
      {finding && <div className="au-history-filters">
        <input data-dialog-escape-handler ref={searchRef} autoFocus type="search" value={query} aria-label="Search titles, agents, teams and messages"
          placeholder="Search all messages…" onChange={event => search(event.target.value)}/>
        <div className="au-history-scopes" role="group" aria-label="Search conversations">
          {Object.entries(viewLabels).map(([key, label]) => <button type="button" key={key}
            aria-pressed={filter === key} onClick={() => setFilter(key as HistoryFilter)}>{label}</button>)}
        </div>
      </div>}
      <div className="au-history-list" key={account}>
        {warning && <p role="alert">{warning} <button type="button" onClick={retry}>Retry</button></p>}
        {failed && <p role="alert">Message search failed. Showing title matches.</p>}
        {!locked && pins.length > 0 && <section className="au-recents" aria-label="Pinned chats">
          <HistorySection label="Pinned" account={account}>
            <HistoryOrder account={account} scope="pins" items={pins} newFirst label={displayTitle}>
              {thread => <HistoryRow thread={thread} recent selected={active === thread.id}
                working={working.has(thread.id)} missing={thread.ids.some(id => !agentIds.has(id))}
                onOpen={open} onAction={act}/>}
            </HistoryOrder>
          </HistorySection>
        </section>}
        {sections}
        {showRecents && <section className="au-recents" aria-label="Recents">
          <HistorySection label="Recents" account={account}>
            <HistoryOrder account={account} scope="recents" items={recents} newFirst pageSize={8} label={displayTitle}>
              {thread => <HistoryRow thread={thread} recent selected={active === thread.id}
                working={working.has(thread.id)} missing={thread.ids.some(id => !agentIds.has(id))}
                onOpen={open} onAction={act}/>}
            </HistoryOrder>
          </HistorySection>
        </section>}
        {!groups.length && !pending && <p>{loading ? 'Loading history…' : query ? 'No matching chats.' : filter === 'recent'
          ? 'Start a chat to see it here.' : 'No ' + viewLabels[filter].toLowerCase() + ' chats.'}</p>}
      </div>
      <div className="au-history-footer">
        <span role="status">{pending ? 'Searching…' : count + (count === 1 ? ' chat' : ' chats')}</span>
        {finding && <button type="button" className="au-history-clear-all" disabled={!threads.length}
          title="Clear all conversations…" aria-label="Clear all conversations…" onClick={onClearAll}><TrashIcon size={16}/></button>}
        <button ref={closeRef} type="button" aria-label="Collapse chat history" title="Collapse chat history" onClick={toggle}>
          {drawer ? <XIcon size={18}/> : <SidebarSimpleIcon size={18}/>}
        </button>
      </div>
    </aside>
    <HistoryResize/>
  </div>
}
