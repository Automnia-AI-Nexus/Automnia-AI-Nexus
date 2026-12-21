import { useMemo, useState } from 'react'
import { SidebarSimpleIcon } from '@phosphor-icons/react/dist/csr/SidebarSimple'
import { NotePencilIcon } from '@phosphor-icons/react/dist/csr/NotePencil'
import { CaretRightIcon } from '@phosphor-icons/react/dist/csr/CaretRight'
import { MagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlass'
import { XIcon } from '@phosphor-icons/react/dist/csr/X'
import { agentPortraitSrc } from '../../utils/portrait'
import type { AgentResponse, OpenClawAgent } from '../../types/nexus'
import { rosterKey, threadFor, type ChatThread } from '../../store/chatThreads'
import { readTeams } from '../../store/savedTeams'
import './chat-sidebar.css'

type Props = {
  agents: OpenClawAgent[]
  currentIds: string[]
  threads: ChatThread[]
  active?: string
  warning: string
  responses: AgentResponse[]
  onOpen: (ids: string[], thread?: ChatThread) => void
}

function Portrait({ agent }: { agent: OpenClawAgent }) {
  const src = agentPortraitSrc(agent.id, agent.portrait)
  return <span className="au-history-face" aria-hidden="true">
    {agent.name.split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase()}
    {src && <img key={src} src={src} loading="lazy" alt="" onError={e => { e.currentTarget.hidden = true }}/>}
  </span>
}

function HistoryGroup({ members, name, rows, active, working, open, searching }: {
  members: OpenClawAgent[]
  name: string
  rows: ChatThread[]
  active?: string
  working: Set<string>
  open: Props['onOpen']
  searching: boolean
}) {
  const [folded, fold] = useState(false)
  const [more, expand] = useState(false)
  const expanded = !folded || searching
  const all = more || searching
  const visible = useMemo(() => all ? rows : rows.filter((row, i) => i < 4 || row.id === active), [active, all, rows])
  const ids = members.map(agent => agent.id)
  return <section className="au-history-group">
    <div className="au-history-heading">
      <button type="button" aria-expanded={rows.length ? expanded : undefined} onClick={() => rows.length ? fold(!folded) : open(ids)} title={members.map(a => a.name).join(', ')}>
        <span className="au-history-faces">{members.slice(0, 2).map(a => <Portrait key={a.id} agent={a}/>)}</span>
        <span className="au-history-text">{name}</span>
        {!!rows.length && <CaretRightIcon size={12} className="au-history-caret" aria-hidden="true"/>}
      </button>
      <button type="button" className="au-history-add" aria-label={'New chat with ' + name} title={'New chat with ' + name} onClick={() => open(ids)}>
        <NotePencilIcon size={15}/>
      </button>
    </div>
    {expanded && <div className="au-history-rows">
      {visible.map(thread => <button type="button" aria-current={active === thread.id ? 'page' : undefined} key={thread.id}
        title={thread.title + ' · ' + new Date(thread.updated).toLocaleString()} onClick={() => open(thread.ids, thread)}>
        <span className="au-history-text">{thread.title}</span>
        {working.has(thread.id) && <span className="au-history-dot" role="img" aria-label="Working"/>}
      </button>)}
      {!searching && rows.length > 4 && (all || visible.length < rows.length) &&
        <button type="button" className="au-history-more" onClick={() => expand(!more)}>{more ? 'Show less' : 'Show more'}</button>}
    </div>}
  </section>
}

export function ChatSidebar({ agents, threads, active, currentIds, warning, responses, onOpen }: Props) {
  const [collapsed, collapse] = useState(false)
  const [drawer, showDrawer] = useState(false)
  const [query, search] = useState('')
  const [finding, find] = useState(false)
  const working = useMemo(() => new Set(responses.filter(row => row.streaming).map(threadFor)), [responses])
  const groups = useMemo(() => {
    const saved = readTeams()
    const byId = new Map(agents.map(a => [a.id, a]))
    const groups = new Map<string, { members: OpenClawAgent[]; name: string; rows: ChatThread[] }>()
    const filter = query.trim().toLowerCase()
    const names = new Map(saved.map(team => [rosterKey(team.agentIds), team.name]))
    for (const thread of threads) {
      const key = rosterKey(thread.ids)
      const members = thread.ids.flatMap(id => byId.get(id) ?? [])
      if (!members.length || members.length !== thread.ids.length) continue
      const name = members.length === 1 ? members[0].name : names.get(key)
        || members.slice(0, 2).map(a => a.name.split(' ')[0]).join(' & ') + (members.length > 2 ? ' +' + (members.length - 2) : '')
      if (filter && ![thread.title, name, ...members.map(a => a.name)].some(text => text.toLowerCase().includes(filter))) continue
      if (!groups.has(key)) groups.set(key, { members, name, rows: [] })
      groups.get(key)!.rows.push(thread)
    }
    if (!threads.length && !filter) {
      for (const agent of agents) groups.set(rosterKey([agent.id]), { members: [agent], name: agent.name, rows: [] })
      for (const team of saved) {
        const members = team.agentIds.flatMap(id => byId.get(id) ?? [])
        if (members.length > 1 && members.length === team.agentIds.length) groups.set(rosterKey(team.agentIds), { members, name: team.name, rows: [] })
      }
    }
    return [...groups.entries()]
  }, [agents, threads, query])
  const open: Props['onOpen'] = (ids, thread) => {
    showDrawer(false)
    onOpen(ids, thread)
  }
  const toggle = () => {
    if (window.matchMedia('(max-width: 1050px)').matches) showDrawer(!drawer)
    else collapse(!collapsed)
  }
  return <div className="au-history" data-collapsed={collapsed} data-drawer={drawer}
    onKeyDown={e => { if (e.key === 'Escape') { showDrawer(false); search(''); find(false) } }}>
    <button type="button" className="au-history-toggle" aria-label="Open chat history" title="Open chat history" onClick={toggle}><SidebarSimpleIcon size={18}/></button>
    {drawer && <button className="au-history-shade" type="button" aria-label="Dismiss chat history" onClick={() => showDrawer(false)}/>}
    <aside aria-label="Chat history">
      <div className="au-history-tools">
        <button type="button" onClick={() => open(currentIds.length ? currentIds : agents.slice(0, 1).map(a => a.id))} disabled={!agents.length}>
          <NotePencilIcon size={17}/>New chat
        </button>
        <button type="button" title="Find chats" aria-label="Find chats" aria-expanded={finding} onClick={() => { search(''); find(!finding) }}>
          {finding ? <XIcon size={16}/> : <MagnifyingGlassIcon size={16}/>}
        </button>
        <button type="button" aria-label="Collapse chat history" title="Collapse chat history" onClick={toggle}><SidebarSimpleIcon size={17}/></button>
      </div>
      {finding && <input autoFocus type="search" value={query} aria-label="Find chats by title, agent or team" placeholder="Find chats…" onChange={e => search(e.target.value)}/>}
      <div className="au-history-list">
        {warning && <p role="alert">{warning}</p>}
        {['Agents', 'Teams'].map(label => {
          const subset = groups.filter(([, group]) => (group.members.length === 1) === (label === 'Agents'))
          return subset.length > 0 && <div key={label}>
            <div className="au-history-label">{label}</div>
            {subset.map(([key, group]) => <HistoryGroup key={key} {...group} active={active} working={working} open={open} searching={!!query.trim()}/>)}
          </div>
        })}
        {!groups.length && <p>{query ? 'No chats found.' : 'Chats will appear here by agent and team.'}</p>}
      </div>
    </aside>
  </div>
}
