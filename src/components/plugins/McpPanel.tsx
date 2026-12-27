import { ControlGlyph } from '../ui/ControlGlyph'
import { useNoticeExpiry } from '../../hooks/useNoticeExpiry'
import { useEffect, useRef, useState } from 'react'
import { ArrowsClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowsClockwise'
import { PlusIcon } from '@phosphor-icons/react/dist/csr/Plus'
import { Button } from '../ui'
import { useNexusStore } from '../../store/nexusStore'
import { changeMcpServer, fetchMcpRegistry, fetchMcpTools, pluginRequestError } from '../../api/plugins'
import { mcpEnvPrefix, type McpMutation, type McpRegistry, type McpServer, type McpTool, type McpTransport } from '../../types/mcp'
import { mcpDefinition, mcpDraft, importMcp, transportNames } from './mcpEditor'

function ServerEditor({ server, busy, save, cancel }: {
  server?: McpServer; busy: boolean; save: (request: McpMutation) => void; cancel: () => void
}) {
  const [draft, setDraft] = useState(() => mcpDraft(server?.name, server?.definition))
  const [json, setJson] = useState('')
  const [error, setError] = useState('')
  const update = (patch: Partial<typeof draft>) => { setDraft(current => ({ ...current, ...patch })); setError('') }
  const local = draft.transport === 'stdio'
  const prefix = mcpEnvPrefix(draft.name || 'docs')
  const example = local ? 'API_KEY=${' + prefix + 'KEY}' : 'Authorization=Bearer ${' + prefix + 'TOKEN}'
  const importInput = () => {
    try {
      update(importMcp(json))
      setJson('')
    } catch (error) { setError(pluginRequestError(error)) }
  }
  return <form className="au-connect-card au-connect-form" onSubmit={event => {
    event.preventDefault()
    try { save({ action: 'save', name: draft.name.trim(), revision: server?.revision, definition: mcpDefinition(draft) }) }
    catch (error) { setError(pluginRequestError(error)) }
  }}>
    <div className="au-connect-between"><h3>{server ? 'Edit server' : 'Add MCP server'}</h3>
      <Button type="button" variant="quiet" size="compact" disabled={busy} onClick={cancel}>Cancel</Button>
    </div>
    {!server && <details><summary>Import server JSON</summary>
      <p>Paste one definition or a single entry in mcpServers. Remove secrets first. Review the fields before saving.</p>
      <textarea autoComplete="off" aria-label="MCP server JSON" value={json} maxLength={32000} onChange={e => setJson(e.target.value)}
        rows={4} spellCheck={false} placeholder={'{"mcpServers":{"docs":{"url":"https://example.org/mcp"}}}'}/>
      <Button type="button" size="compact" variant="quiet" disabled={!json.trim()} onClick={importInput}>Fill form</Button>
    </details>}
    <label>Server name<input required autoComplete="off" placeholder="docs" value={draft.name}
      disabled={Boolean(server)} maxLength={63} pattern="[a-zA-Z0-9][a-zA-Z0-9_\-]*" onChange={e => update({ name: e.target.value })}/></label>
    <div className="au-connect-segments" role="group" aria-label="Transport">
      {(Object.keys(transportNames) as McpTransport[]).map(type => <button key={type} type="button" aria-pressed={draft.transport === type}
        onClick={() => { if (type !== draft.transport) update({ transport: type, mappings: '', oauth: false, scope: '' }) }}>{transportNames[type]}</button>)}
    </div>
    {local ? <>
      <label>Executable<input required value={draft.command} onChange={e => update({ command: e.target.value })} placeholder="node or an absolute executable path"/></label>
      <label>Arguments · one per line<textarea rows={3} spellCheck={false} value={draft.args} onChange={e => update({ args: e.target.value })} placeholder="/path/to/server.js"/></label>
      <label>Working directory · optional<input value={draft.cwd} onChange={e => update({ cwd: e.target.value })} placeholder="Absolute path"/></label>
      <p>Use a trusted installed executable. Local servers run with your account permissions. Keep credentials out of arguments.</p>
    </> : <>
      <label>Server URL<input required type="url" autoComplete="off" spellCheck={false} placeholder={draft.transport === 'sse' ? 'https://example.org/sse' : 'https://example.org/mcp'}
        value={draft.url} onChange={e => update({ url: e.target.value })}/></label>
      <p>Use HTTPS or a local address such as http://127.0.0.1:3000/mcp. Keep tokens out of the URL.</p>
      <label className="au-connect-check"><input type="checkbox" checked={draft.oauth} onChange={e => update({ oauth: e.target.checked })}/>Use shared Automnia OAuth</label>
      {draft.oauth && <label>OAuth scopes · optional<input value={draft.scope} onChange={e => update({ scope: e.target.value })} placeholder="Space-separated scopes"/></label>}
    </>}
    <div className="au-connect-pair">
      <label>Allowed tools<input required value={draft.include} onChange={e => update({ include: e.target.value })} placeholder="search, read_*"/></label>
      <label>Excluded tools · optional<input value={draft.exclude} onChange={e => update({ exclude: e.target.value })} placeholder="delete_*"/></label>
    </div>
    <p>Use comma-separated tool names. Start with read-only tools. An asterisk (*) includes every tool, including future additions.</p>
    <details open={Boolean(draft.mappings) || undefined}>
      <summary>{local ? 'Environment' : 'Headers'} and timeouts</summary>
      <label>{local ? 'Environment references' : 'Header references'}<textarea rows={2} autoComplete="off" spellCheck={false}
        value={draft.mappings} placeholder={example} onChange={e => update({ mappings: e.target.value })}/></label>
      <p>Define variables starting with <code>{prefix}</code> in the gateway environment first. Use one reference per line. For example, <code>{example}</code>.</p>
      <div className="au-connect-pair">
        <label>Connect timeout (ms)<input type="number" required min={100} max={120000} value={draft.connection} onChange={e => update({ connection: e.target.value })}/></label>
        <label>Request timeout (ms)<input type="number" required min={100} max={900000} value={draft.timeout} onChange={e => update({ timeout: e.target.value })}/></label>
      </div>
    </details>
    {error && <p role="alert">{error}</p>}
    <div className="au-connect-between"><p>Saving leaves the server disabled.</p>
      <Button size="compact" type="submit" variant="primary" disabled={busy}>Save server</Button></div>
  </form>
}

function AgentTools() {
  const agents = useNexusStore(state => state.agents)
  const [selected, setSelected] = useState('')
  const agent = agents.some(item => item.id === selected) ? selected : agents[0]?.id || ''
  return <AgentToolCheck key={agent} agent={agent} onSelect={setSelected}/>
}

function AgentToolCheck({ agent, onSelect }: { agent: string; onSelect: (id: string) => void }) {
  const agents = useNexusStore(state => state.agents)
  const [tools, setTools] = useState<McpTool[]>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  async function check() {
    setLoading(true)
    setTools(undefined)
    setError('')
    try { setTools(await fetchMcpTools(agent)) }
    catch (error) { setError(pluginRequestError(error)) }
    finally { setLoading(false) }
  }
  return <div className="au-connect-card au-connect-form">
    <h3>Tools in Agent Chat</h3>
    <p>Inspect the tools discovered in an agent’s current chat. Checking does not run a tool.</p>
    <div className="au-connect-actions">
      <select aria-label="Agent for MCP tools" disabled={loading} value={agent} onChange={e => onSelect(e.target.value)}>
        {agents.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
      <Button variant="secondary" size="compact" onClick={check} loading={loading} disabled={!agent || loading}>Check tools</Button>
    </div>
    {error && <p role="alert">{error}</p>}
    {tools && <div role="status">{tools.length ? tools.map((tool, i) => <p key={i}><code>{tool.server} · {tool.name}</code>{tool.denied && ' · Blocked in this chat'}</p>)
      : <p>No MCP tools reported. Check the server’s sign-in and allowed tools, then try after the next agent turn.</p>}</div>}
  </div>
}

export function McpPanel({ onBusy }: { onBusy: (busy: boolean) => void }) {
  const [registry, setRegistry] = useState<McpRegistry>()
  const [editor, setEditor] = useState<McpServer | 'new'>()
  const [review, setReview] = useState<{ name: string; action: 'enable' | 'remove' }>()
  const [notice, setNotice] = useState('')
  const noticePhase = useNoticeExpiry(notice, () => setNotice(''))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const generation = useRef(0)
  async function load() {
    const current = ++generation.current
    setError(''); setNotice(''); setReview(undefined)
    try {
      const data = await fetchMcpRegistry()
      if (current === generation.current) setRegistry(data)
    } catch (err) { if (current === generation.current) setError(pluginRequestError(err)) }
  }
  useEffect(() => {
    void load()
    const invalidate = () => { generation.current += 1 }
    return invalidate
  }, [])
  const change = async (request: McpMutation) => {
    if (busy) return
    generation.current++
    setBusy(true); onBusy(true); setNotice(''); setError('')
    try {
      const next = await changeMcpServer(request)
      setRegistry(next)
      setEditor(undefined)
      setReview(undefined)
      setNotice(request.action === 'save' ? 'Saved disabled. Review the server to enable it.' :
        request.action === 'remove' ? 'Server removed.' : request.action === 'disable' ? 'Disabled for future sessions.' : 'Enabled. Check tools after the next agent turn.')
    } catch (err) { setError(pluginRequestError(err)) }
    finally { setBusy(false); onBusy(false) }
  }
  return <div className="au-connections au-mcp">
    <div className="au-connect-intro">
      <ControlGlyph name="PlugsConnected" size={24}/>
      <div><h3>MCP servers</h3><p>Connect local and remote tools to eligible Automnia agents.</p></div>
      {!editor && <div className="au-connect-actions">
        <Button size="compact" variant="quiet" disabled={busy} onClick={load} aria-label="Refresh MCP servers" leadingIcon={<ArrowsClockwiseIcon size={15}/>}>Refresh</Button>
        <Button size="compact" variant="primary" disabled={!registry || busy} onClick={() => { setEditor('new'); setNotice(''); setError(''); setReview(undefined) }}
          leadingIcon={<PlusIcon size={15}/>}>Add server</Button>
      </div>}
    </div>
    {notice && <p role="status" data-notice-phase={noticePhase}>{notice}</p>}
    {registry?.reloadRequired && <p role="alert">Gateway reload is off. Restart the gateway after saving changes.</p>}
    {editor ? <ServerEditor server={editor === 'new' ? undefined : editor} busy={busy} save={change} cancel={() => { setEditor(undefined); setError('') }}/> : <>
      {!registry && !error && <p role="status">Reading server settings…</p>}
      {registry?.servers.length === 0 && <div className="au-connect-card au-connect-empty">
        <h3>Bring your own server</h3>
        <p>Enter an HTTPS endpoint, a local command or a server JSON definition. You choose the tools agents can use before enabling the connection.</p>
        <div className="au-connect-actions">{Object.values(transportNames).map(label => <code key={label}>{label}</code>)}</div>
      </div>}
      {registry?.servers.map(server => {
        const { name, revision, definition, enabled } = server
        const reviewing = review?.name === name
        return <div key={name} className="au-connect-card au-connect-form">
          <div className="au-connect-between">
            <div><h3>{name}</h3><p>{transportNames[server.transport as McpTransport]} · {server.auth === 'None' ? 'No authentication' : server.auth}</p></div>
            <span className="au-connect-status" data-enabled={enabled}>{enabled ? 'Enabled' : 'Disabled'}</span>
          </div>
          {definition ? <>
            <code>{definition.url || definition.command}</code>
            <p>Allowed tools · {definition.toolFilter.include.join(', ')}{definition.toolFilter.exclude && ' · Excluded ' + definition.toolFilter.exclude.join(', ')}</p>
            {enabled && definition.auth && <p>To sign in, ask the agent to connect to {name} in a private owner chat. Only authorize the intended provider. This account is shared with eligible agents.</p>}
          </> : <p>Managed externally. Edit or re-enable this server in its original configuration. Credentials stay hidden.</p>}
          {definition && (!reviewing ? <div className="au-connect-actions">
            {enabled ? <Button size="compact" variant="secondary" disabled={busy}
              onClick={() => change({ action: 'disable', name, revision })}>Disable</Button> : definition && <>
                <Button size="compact" variant="primary" disabled={busy} onClick={() => setReview({ name, action: 'enable' })}>Review & enable</Button>
                <Button size="compact" variant="quiet" disabled={busy} onClick={() => { setEditor(server); setReview(undefined); setError(''); setNotice('') }}>Edit</Button>
              </>}
            {!enabled && <Button size="compact" variant="quiet" disabled={busy} onClick={() => setReview({ name, action: 'remove' })}>Remove</Button>}
          </div> : <>
            {review.action === 'enable' ? <>
              <pre>{JSON.stringify(definition, null, 2)}</pre>
              <p>{definition?.command ? 'This launches local code with your account permissions.' : 'This server receives tool inputs from your agents.'} Enabling applies to all eligible agents. Tool approval behavior depends on their runtime. Only enable a server you trust.</p>
            </> : <p>Remove {name} from Automnia? This does not revoke credentials at the provider.</p>}
            <div className="au-connect-actions">
              <Button size="compact" variant="quiet" disabled={busy} onClick={() => setReview(undefined)}>Cancel</Button>
              <Button size="compact" variant={review.action === 'enable' ? 'primary' : 'danger'} disabled={busy} onClick={() => change(review.action === 'enable'
                ? { action: 'enable', trusted: true, name, revision } : { action: 'remove', name, revision })}>{review.action === 'enable' ? 'Trust & enable' : 'Confirm removal'}</Button>
            </div>
          </>)}
        </div>
      })}
      {registry && <AgentTools key={JSON.stringify(registry.servers.map(({ name, enabled, revision }) => [name, enabled, revision]))}/>}
    </>}
    {error && <p role="alert">{error}</p>}
  </div>
}
