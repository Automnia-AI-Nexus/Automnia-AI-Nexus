import { type ReactNode, memo, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { SidebarSimpleIcon } from '@phosphor-icons/react/dist/csr/SidebarSimple'
import { NotePencilIcon } from '@phosphor-icons/react/dist/csr/NotePencil'
import { CaretRightIcon } from '@phosphor-icons/react/dist/csr/CaretRight'
import { ListMagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/ListMagnifyingGlass'
import { XIcon } from '@phosphor-icons/react/dist/csr/X'
import { PushPinIcon } from '@phosphor-icons/react/dist/csr/PushPin'
import { WarningCircleIcon } from '@phosphor-icons/react/dist/csr/WarningCircle'
import { agentPortraitSrc } from '../../utils/portrait'
import { describeAgentModel } from '../../utils/agentModelDisplay'
import type { AgentResponse, OpenClawAgent } from '../../types/nexus'
import { rosterKey, threadFor, type ChatThread } from '../../store/chatThreads'
import { Popover } from '@base-ui/react/popover'
import { SlidersHorizontalIcon } from '@phosphor-icons/react/dist/csr/SlidersHorizontal'
import { CheckIcon } from '@phosphor-icons/react/dist/csr/Check'
import { TrashIcon } from '@phosphor-icons/react/dist/csr/Trash'
import { useDialogFocus } from '../ui/Dialog'
import { readTeams, watchTeams } from '../../store/savedTeams'
import {
  displayTitle, makeGroups, unread,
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
  actions: ReactNode
  picker: ReactNode
}

const viewLabels: Record<HistoryFilter, string> = {
  recent: 'Recent',
  pinned: 'Pinned',
  unread: 'Unread',
  archived: 'Archived',
}

function HistoryMenu({ filter, change, clear, disabled }: {
  filter: HistoryFilter
  change: (filter: HistoryFilter) => void
  clear: () => void
  disabled: boolean
}) {
  const [open, setOpen] = useState(false)
  return <Popover.Root open={open} onOpenChange={setOpen}>
    <Popover.Trigger type="button" data-dialog-popover-trigger aria-label="History options"
      className="au-history-view" title={'Filter chats · ' + viewLabels[filter]} data-active={filter !== 'recent'}><SlidersHorizontalIcon size={16}/></Popover.Trigger>
    <Popover.Portal>
      <Popover.Positioner align="start" sideOffset={6} collisionPadding={12} style={{ zIndex: 10004 }}>
        <Popover.Popup className="au-glass-menu au-history-menu">
          <Popover.Title className="au-history-caption">Show conversations</Popover.Title>
          {Object.entries(viewLabels).map(([key, label]) => <button type="button"
            key={key} aria-pressed={filter === key} onClick={() => { change(key as HistoryFilter); setOpen(false) }}>
            {label}{filter === key && <CheckIcon size={15} weight="bold"/>}
          </button>)}
          <button className="au-history-clear-all" type="button" data-danger disabled={disabled}
            onClick={() => { setOpen(false); clear() }}>
            <TrashIcon size={16}/>Clear all conversations…
          </button>
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>
}

const Portrait = memo(function Portrait({ agent }: { agent: OpenClawAgent }) {
  const src = agentPortraitSrc(agent.id, agent.portrait)
  return <span className="au-history-face" aria-hidden="true">
    {agent.name.split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase()}
    {src && <img key={src} src={src} loading="lazy" decoding="async" alt="" onError={e => { e.currentTarget.hidden = true }}/>}
  </span>
})

const HistoryRow = memo(function HistoryRow({ thread, selected, working, missing, onOpen, onAction }: {
  thread: ChatThread
  selected: boolean
  working: boolean
  missing: boolean
  onOpen: Props['onOpen']
  onAction: RunHistoryCommand
}) {
  const failed = thread.status && isFailure(thread.status)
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
      {thread.pinned && <PushPinIcon size={12} weight="fill" aria-label="Pinned"/>}
      {unread(thread) && <span className="au-history-unread" role="img" aria-label="Unread reply"/>}
      <span className="au-history-text">
        <span key={label} className="au-history-subject">{label}</span>
      </span>
      {working ? <span className="au-history-dot" role="img" aria-label="Working"/>
        : failed && <WarningCircleIcon className="au-history-error" size={14} aria-label="Needs attention"/>}
    </button>
    <ConversationActions thread={thread} working={working} onAction={onAction}/>
  </div>
})

function HistoryGroup({ group, active, working, open, searching, onAction }: {
  group: ConversationGroup
  active?: string
  working: Set<string>
  open: Props['onOpen']
  searching: boolean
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
  const agent = ids.length === 1 ? members[0] : undefined
  const modelId = agent?.effectiveModel?.primary || agent?.model?.primary
  const model = modelId ? describeAgentModel(modelId).modelLabel : 'Default'
  const title = agent?.role?.trim() || agent?.className?.trim()
  const label = agent ? [name, title, modelId ? model : 'Default model'].filter(Boolean).join(' · ')
    : [...members.map(a => a.name), ...missing.map(id => id + ' (unavailable)')].join(', ')
  return <section className="au-history-group">
    <div className="au-history-heading">
      <button type="button" aria-expanded={rows.length ? expanded : undefined}
        disabled={searching && !!rows.length} onClick={() => rows.length ? fold(!folded) : open(ids)} title={label}>
        <span className="au-history-faces">
          {members.slice(0, 2).map(agent => <Portrait key={agent.id} agent={agent}/>)}
          {!members.length && <span className="au-history-face" aria-hidden="true">{name[0]}</span>}
        </span>
        {agent ? <span className="au-history-text au-history-identity">
          <span className="au-history-name-line">
            <span>{name}</span>
            <span className="au-history-model">{model}</span>
          </span>
          {title && <span className="au-history-role">{title}</span>}
        </span> : <span className="au-history-text">{name}</span>}
        {!expanded && rows.some(unread) && <span className="au-history-unread" role="img" aria-label="Unread replies"/>}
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
      {visible.map(thread => <HistoryRow key={thread.id} thread={thread}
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

export function ChatSidebar({ agents, history, currentIds, responses, onOpen, onAction, onClearAll, visible, actions, picker }: Props) {
  const { active, threads, warning, loading, retry, find } = history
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
  const working = useMemo(() => new Set(responses.filter(row => row.streaming).map(threadFor)), [responses])
  const groups = useMemo(() => makeGroups({ agents, threads, teams, filter, matches, active, query: deferred }),
    [agents, threads, teams, filter, matches, active, deferred])
  const [recentLimit, setRecentLimit] = useState(8)
  const agentIds = useMemo(() => new Set(agents.map(agent => agent.id)), [agents])
  const recents = useMemo(() => threads.filter(row => !row.archived && row.ids.length), [threads])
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
    if (!thread) { search(''); showSearch(false); setRecentLimit(8) }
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
      window.removeEventListener('keydown', shortcuts, true)
      stop()
    }
  }, [visible])

  return <div ref={rootRef} className="au-history" data-collapsed={collapsed} data-drawer={drawer}
    onKeyDown={event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return
      if (!event.currentTarget.contains(event.target as Node)) return
      if (finding) { search(''); showSearch(false); event.currentTarget.querySelector<HTMLButtonElement>('.au-history-find')?.focus() }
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
          if (drawer && event.target instanceof Element && event.target.closest('#agent-chat-history-search-trigger,.dy-command-console__fullscreen,[data-agent-editor-trigger]')) showDrawer(false)
        }} role="group" aria-label="Conversation actions">
        <button type="button" aria-label="New chat" title="New chat" className="au-history-compose"
          onClick={() => open(currentIds.length ? currentIds : agents.slice(0, 1).map(a => a.id))} disabled={!agents.length}>
          <NotePencilIcon size={18}/>
        </button>
        {actions}
        <button type="button" className="au-history-find" title="Find chats (Ctrl+Shift+F)" aria-label="Find chats"
          aria-keyshortcuts="Control+Shift+F Meta+Shift+F" aria-expanded={finding}
          onClick={() => { search(''); showSearch(!finding) }}>
          {finding ? <XIcon size={16}/> : <ListMagnifyingGlassIcon size={16}/>}
        </button>
        <HistoryMenu filter={filter} change={setFilter} clear={onClearAll} disabled={!threads.length}/>
        <button ref={closeRef} type="button" aria-label="Collapse chat history" title="Collapse chat history" onClick={toggle}>
          {drawer ? <XIcon size={19}/> : <SidebarSimpleIcon size={17}/>}
        </button>
      </div>
      <div className="au-history-filters" onChange={() => showDrawer(false)}>{picker}</div>
      {finding && <input data-dialog-escape-handler ref={searchRef} autoFocus type="search" value={query} aria-label="Search titles, agents, teams and messages"
        placeholder="Search all messages…" onChange={event => search(event.target.value)}/>}
      {(finding || filter !== 'recent') && <div className="au-filter-summary" role="status">
        {filter !== 'recent' && <button type="button" aria-label="Clear history filter" onClick={() => setFilter('recent')}>{viewLabels[filter]} <XIcon size={12}/></button>}
        <span>{pending ? 'Searching…' : count + (count === 1 ? ' chat' : ' chats')}</span>
      </div>}
      <div className="au-history-list">
        {warning && <p role="alert">{warning} <button type="button" onClick={retry}>Retry</button></p>}
        {failed && <p role="alert">Message search failed. Showing title matches.</p>}
        {['Agents', 'Teams'].map(label => {
          const subset = groups.filter(group => (group.ids.length === 1) === (label === 'Agents'))
          return subset.length > 0 && <div key={label}>
            <div className="au-history-label">{label}<span>{subset.length}</span></div>
            {subset.map(group => <HistoryGroup key={group.id} group={group}
              active={group.id === selectedKey ? active : undefined} working={working} open={open}
              searching={!!query.trim()} onAction={act}/>)}
          </div>
        })}
        {showRecents && <section className="au-recents" aria-label="Recents">
          <div className="au-history-label">Recents</div>
          {recents.slice(0, recentLimit).map(thread =>
            <HistoryRow key={thread.id} thread={thread} selected={active === thread.id}
              working={working.has(thread.id)} missing={thread.ids.some(id => !agentIds.has(id))}
              onOpen={open} onAction={act}/>)}
          {recents.length > recentLimit && <button type="button" className="au-history-more"
            onClick={() => setRecentLimit(limit => limit + 15)}>Show more</button>}
          {recentLimit > 8 && <button type="button" className="au-history-more" onClick={() => setRecentLimit(8)}>Show less</button>}
        </section>}
        {!groups.length && !pending && <p>{loading ? 'Loading history…' : query ? 'No matching chats.' : filter === 'recent'
          ? 'Start a chat to see it here.' : 'No ' + viewLabels[filter].toLowerCase() + ' chats.'}</p>}
      </div>

    </aside>
    <HistoryResize/>
  </div>
}
