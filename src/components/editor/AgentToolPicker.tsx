import { useEffect, useMemo, useRef, useState } from 'react'
import { apiErrorMessage, apiRequest } from '../../api/client'

type Tool = { id: string; label: string; description?: string }
type Group = { id: string; label: string; tools: Tool[] }
type CatalogResult = { catalog: { groups: Group[] } }
function validCatalog(groups: unknown): groups is Group[] {
  return Array.isArray(groups) && groups.every(group => group && typeof group.id === 'string'
    && typeof group.label === 'string' && Array.isArray(group.tools)
    && group.tools.every((tool: Tool) => tool && typeof tool.id === 'string' && tool.id.trim()
      && typeof tool.label === 'string' && (tool.description == null || typeof tool.description === 'string')))
}

const deviceTools = [
  { id: 'browser', label: 'Browser use', description: 'NVIDIA Browser or built-in browser' },
  { id: 'noca_terminal', label: 'NVIDIA Terminal', description: 'Use a persistent shell for commands. Requires Full Access on this computer.' },
  { id: 'computer', label: 'Computer use', description: 'Windows, Linux and macOS desktops, signed-in apps, screenshots, built-in controller, NVIDIA NOCA' },
] as const
type DeviceAccess = Record<'browser' | 'computer' | 'showBrowser', boolean> & { noca_computer?: boolean; noca_browser?: boolean; noca_terminal?: boolean }
type NocaStatus = {
  browserInstalled?: boolean; terminalInstalled?: boolean; installed: boolean; supported: boolean; version: string; builtin: boolean
  label?: string; hint?: string; issue?: string; downloadMB?: number
}

function ComputerAccess({ agentId, automation, onAutomation }: {
  agentId: string
  automation?: DeviceAccess
  onAutomation: (name: keyof DeviceAccess, enabled: boolean) => void
}) {
  const [status, setStatus] = useState<NocaStatus>()
  const [pending, setPending] = useState('')
  const [message, setMessage] = useState('')
  const operating = useRef(false)
  const url = '/api/party/agent/' + encodeURIComponent(agentId) + '/noca'
  useEffect(() => {
    const controller = new AbortController()
    void apiRequest<NocaStatus>(url, { signal: controller.signal }).then(result => {
      if (controller.signal.aborted || operating.current) return
      if (result.ok) setStatus(result.data)
      else setMessage(apiErrorMessage(result.error))
    })
    return () => controller.abort()
  }, [url])
  const setup = async (action: 'install' | 'test' | 'status') => {
    if (operating.current) return
    operating.current = true
    setMessage('')
    setPending(action === 'install' ? 'Downloading and verifying NOCAâ€¦' : 'Checking NOCAâ€¦')
    try {
      const result = await apiRequest<NocaStatus>(url, action === 'status' ? {} : {
        method: 'POST', body: { action }, timeoutMs: 520_000,
      })
      if (result.ok) {
        setStatus(result.data)
        if (result.data.installed && action === 'test') setMessage('NOCA passed its connection test.')
        if (action === 'install') setMessage('Installed. Choose NVIDIA NOCA above to grant access.')
      } else {
        setMessage(apiErrorMessage(result.error))
        if (action !== 'status') {
          const latest = await apiRequest<NocaStatus>(url)
          if (latest.ok) setStatus(latest.data)
        }
      }
    } finally { operating.current = false; setPending('') }
  }
  const complete = status?.installed && status.browserInstalled && status.terminalInstalled
  const selected = automation?.noca_computer ? 'noca_computer' : automation?.computer ? 'computer' : 'off'
  return <div className="space-y-1 rounded p-2 text-xs">
    <label className="flex flex-wrap items-center justify-between gap-2">
      <strong>Computer use</strong>
      <select className="rounded bg-slate-900 px-2 py-1 text-xs" value={selected} disabled={!!pending}
        onChange={event => {
          const value = event.target.value
          if (value === 'off') onAutomation(selected === 'noca_computer' ? 'noca_computer' : 'computer', false)
          else onAutomation(value === 'computer' ? 'computer' : 'noca_computer', true)
        }}>
        <option value="off">Off</option>
        <option value="computer" disabled={!status || status.builtin === false}>Built-in controller</option>
        {(status?.supported || automation?.noca_computer) && <option value="noca_computer" disabled={!status?.installed || !!status.issue}>NVIDIA NOCA</option>}
      </select>
    </label>
    <span className="block">Controls this desktop and signed-in apps. Your selected model receives screenshots and app content.</span>
    {(status || message || pending) && <div className="flex flex-wrap items-center gap-x-3 gap-y-1 break-words text-slate-400">
      <span role="status">{pending || message || status?.issue || (status?.installed ? 'NVIDIA NOCA ' + status.version + ' installed' : 'Optional NVIDIA controller for ' + status?.label)}</span>
      {!pending && status?.supported !== false && (!complete || !status?.issue) && <button type="button" className="text-slate-200 underline underline-offset-2"
        onClick={() => void setup(!status ? 'status' : complete ? 'test' : 'install')}>
        {!status ? 'Retry' : complete ? 'Test desktop' : 'Install NOCA (' + status.downloadMB + ' MB)'}
      </button>}
      {status?.hint && !status.issue && status.label !== 'Windows' && !message.includes(status.hint) && <details className="basis-full">
        <summary className="cursor-pointer text-slate-300">{status.label} setup</summary>
        <p>{status.hint}</p>
        {status.builtin === false && <p>The built-in controller requires a connected CUA driver.</p>}
      </details>}
    </div>}
  </div>
}

export function AgentToolPicker({ automation, automationBusy, onAutomation, agentId, allow, deny, fullAccess = false, disabled = false, onChange }: {
  automation?: DeviceAccess
  automationBusy: boolean
  onAutomation: (name: keyof DeviceAccess, enabled: boolean) => void
  agentId: string; allow: string; deny: string
  fullAccess?: boolean; disabled?: boolean
  onChange: (allow: string, deny: string) => void
}) {
  const [groups, setGroups] = useState<Group[]>([])
  const [status, setStatus] = useState('Loading available toolsâ€¦')
  const [query, setQuery] = useState('')
  const [retry, setRetry] = useState(0)
  const [pluginGroups, setPluginGroups] = useState<Group[] | null>(null)
  const [pluginLoading, setPluginLoading] = useState(false)
  const [pluginError, setPluginError] = useState('')
  const pluginRequestRef = useRef<AbortController | null>(null)
  useEffect(() => () => pluginRequestRef.current?.abort(), [])
  const loadPluginTools = async () => {
    if (pluginRequestRef.current) return
    const controller = new AbortController()
    pluginRequestRef.current = controller
    setPluginLoading(true)
    setPluginError('')
    try {
      const result = await apiRequest<CatalogResult>(`/api/party/agent/${encodeURIComponent(agentId)}/tool-catalog?includePlugins=true`, {
        timeoutMs: 95_000, signal: controller.signal,
      })
      if (controller.signal.aborted) return
      if (result.ok && validCatalog(result.data?.catalog?.groups)) setPluginGroups(result.data.catalog.groups)
      else setPluginError(result.ok ? 'The Gateway returned an incomplete plugin catalog.' : apiErrorMessage(result.error))
    } catch {
      if (!controller.signal.aborted) setPluginError('Could not load plugin tools.')
    } finally {
      if (!controller.signal.aborted) setPluginLoading(false)
      pluginRequestRef.current = null
    }
  }
  useEffect(() => {
    let cancelled = false
    const controller = new AbortController()
    const retryDelays = [1_500, 3_000, 6_000, 10_000]
    let retryCount = 0
    let retryTimer: number | null = null
    let firstRequestSettled = false
    let loadCatalog: () => Promise<void> = async () => undefined
    const slowLoadTimer = window.setTimeout(() => {
      if (!cancelled && !firstRequestSettled) setStatus('Loading toolsâ€¦')
    }, 4_000)
    const scheduleRetry = (message: string) => {
      if (retryCount >= retryDelays.length) {
        setStatus(message)
        return
      }
      const nextRetry = retryCount + 1
      setStatus(`Loading toolsâ€¦ Checking again (${nextRetry}/${retryDelays.length})`)
      retryTimer = window.setTimeout(() => {
        retryCount = nextRetry
        void loadCatalog()
      }, retryDelays[retryCount])
    }
    loadCatalog = async () => {
      try {
        const result = await apiRequest<CatalogResult>(`/api/party/agent/${encodeURIComponent(agentId)}/tool-catalog`, {
          timeoutMs: 15_000,
          signal: controller.signal,
        })
        if (cancelled) return
        firstRequestSettled = true
        window.clearTimeout(slowLoadTimer)
        if (result.ok && validCatalog(result.data?.catalog?.groups)) {
          setGroups(result.data.catalog.groups)
          setStatus('')
          return
        }
        const message = result.ok ? 'Some tools could not load. Retry.' : `Could not load tools: ${apiErrorMessage(result.error)}`
        if (result.ok || result.status === 0 || result.status === 503) scheduleRetry(message)
        else setStatus(message)
      } catch {
        if (cancelled) return
        firstRequestSettled = true
        window.clearTimeout(slowLoadTimer)
        scheduleRetry('Could not load tools. Please retry.')
      }
    }
    void loadCatalog()
    return () => {
      cancelled = true
      window.clearTimeout(slowLoadTimer)
      if (retryTimer !== null) window.clearTimeout(retryTimer)
      controller.abort()
    }
  }, [agentId, retry])
  const split = (value: string) => value.split(',').map(s => s.trim()).filter(Boolean)
  const allowed = split(allow), denied = split(deny)
  const toolsLoading = status.startsWith('Loading available tools') || status.startsWith('Loading tools')
  const advanced = [...allowed, ...denied].some(id => id.includes(':') || (id.includes('*') && id !== '*'))
  const allowSet = new Set(allowed)
  const denySet = new Set(denied)
  const selected = (id: string) => (!allowSet.size || allowSet.has('*') || allowSet.has(id)) && !denySet.has('*') && !denySet.has(id)
  const visibleGroups = useMemo(() => {
    const merged = new Map<string, Group>()
    const seen = new Set(['browser', 'computer', 'noca_computer', 'noca_browser', 'noca_terminal'])
    for (const group of [...groups, ...(pluginGroups ?? [])]) {
      const bucket = merged.get(group.id) ?? { ...group, tools: [] as Tool[] }
      for (const tool of group.tools) {
        if (seen.has(tool.id)) continue
        seen.add(tool.id)
        bucket.tools.push(tool)
      }
      merged.set(group.id, bucket)
    }
    return [...merged.values()]
  }, [groups, pluginGroups])
  const term = query.trim().toLowerCase()
  const devices = deviceTools.filter(tool => ('device access ' + tool.label + ' ' + tool.description).toLowerCase().includes(term))
  const filtered = term ? visibleGroups.map(group => ({
    ...group, tools: group.tools.filter(t => `${group.label} ${t.id} ${t.label} ${t.description || ''}`.toLowerCase().includes(term)),
  })) : visibleGroups
  const ToolRow = fullAccess ? 'div' : 'label'
  const tools = [...new Map(visibleGroups.flatMap(group => group.tools).map(tool => [tool.id, tool])).values()]
  const select = (ids: string[]) => onChange(ids.join(', '), ids.length ? '' : '*')
  return <section className="space-y-3" aria-label="Agent tools">
    <input aria-label="Search tools" placeholder="Search toolsâ€¦" value={query} onChange={e => setQuery(e.target.value)} className="w-full rounded bg-slate-900 p-2 text-xs" />
    {devices.length > 0 && <fieldset disabled={!automation || disabled || automationBusy} className="space-y-1">
      <legend className="text-xs font-semibold">Device access</legend>
      {devices.map(tool => tool.id === 'computer'
        ? <ComputerAccess key={agentId + tool.id} agentId={agentId} automation={automation} onAutomation={onAutomation} />
        : tool.id === 'browser' ? <label key={tool.id} className="flex flex-wrap items-center justify-between gap-2 rounded p-2 text-xs">
          <strong>Browser control</strong>
          <select aria-label="Browser control" className="rounded bg-slate-900 px-2 py-1"
            value={automation?.noca_browser ? 'noca_browser' : automation?.browser ? 'browser' : 'off'}
            onChange={e => e.target.value === 'off'
              ? onAutomation(automation?.noca_browser ? 'noca_browser' : 'browser', false)
              : onAutomation(e.target.value === 'browser' ? 'browser' : 'noca_browser', true)}>
            <option value="off">Off</option>
            <option value="noca_browser">NVIDIA Browser</option>
            <option value="browser">Built-in browser</option>
          </select>
          <span className="basis-full">Each controller uses its own agent profile. NVIDIA requires Chrome or Chromium.</span>
        </label> : <label key={tool.id} className="flex gap-2 rounded p-2 text-xs">
        <input type="checkbox" disabled={!fullAccess && !automation?.noca_terminal} checked={Boolean(automation?.[tool.id])} onChange={e => onAutomation(tool.id, e.target.checked)} />
        <span><strong>{tool.label}</strong><span className="block">{tool.description}</span></span>
      </label>)}
      {automation?.browser && devices.some(tool => tool.id === 'browser') && <label className="flex gap-2 p-2 text-xs">
        <input type="checkbox" checked={automation.showBrowser} onChange={e => onAutomation('showBrowser', e.target.checked)} />
        Show browser for sign-in on next launch
      </label>}
    </fieldset>}
    <h3 className="text-sm font-bold">Other tools</h3>
    {!fullAccess && <div className="flex flex-wrap items-center gap-2 text-xs">
        <button type="button" disabled={disabled || toolsLoading || !tools.length} onClick={() => onChange('*', '')}>Enable all other tools</button>
        <button type="button" disabled={disabled || toolsLoading || !tools.length} onClick={() => select([])}>Disable all other tools</button>
      <span role="status">{toolsLoading ? 'Loading toolsâ€¦' : status ? 'Tool catalog unavailable' : tools.length ? advanced ? 'Advanced rules active' : `${tools.filter(t => selected(t.id)).length} / ${tools.length} selected` : 'No tools available'}</span>
    </div>}
    {!fullAccess && advanced && <p className="text-xs text-amber-300">Group or wildcard rules are configured below. Choose Enable all or Disable all to switch to individual selection.</p>}
    {fullAccess && !status && !tools.length && <p role="status" className="text-xs">No tools available</p>}
    {!status && term && !devices.length && !filtered.some(group => group.tools.length) && <p role="status">No matching tools.</p>}
    {status && <p role="status" className="flex items-center flex-wrap gap-2 text-xs">{status} {!toolsLoading && <button type="button" disabled={toolsLoading} onClick={() => {setStatus('Loading available toolsâ€¦');setRetry(v => v + 1)}}>Retry</button>}</p>}
    {!status && <div className="text-xs">
      <button type="button" className="underline" disabled={disabled || pluginLoading} onClick={() => void loadPluginTools()}>{pluginLoading ? 'Loading plugin toolsâ€¦' : pluginGroups ? 'Refresh plugin tools' : 'Load plugin tools'}</button>
      {pluginError && <p role="status">{pluginError}</p>}
    </div>}
    <div className="permission-groups">
      {filtered.map(group => {
        const visible = group.tools
        return visible.length ? <details key={group.id} open={!!term}>
          <summary>
            <strong>{group.label}</strong>
            <span>{fullAccess || advanced ? visible.length + (visible.length === 1 ? ' tool' : ' tools')
              : visible.filter(tool => selected(tool.id)).length + ' / ' + visible.length + ' selected'}</span>
          </summary>
          <fieldset aria-label={group.label}>
            {visible.map(tool => <ToolRow key={tool.id} className="flex items-start gap-2 rounded bg-white/[0.03] p-2 text-xs">
              {!fullAccess && <input type="checkbox" disabled={disabled || advanced || toolsLoading || Boolean(status)} checked={!advanced && selected(tool.id)} onChange={e => {
                // A built-in catalog can be missing installed plugin tools.
                // Preserve wildcard access and edit just this tool's exception.
                if ((!allowSet.size || allowSet.has('*')) && !denySet.has('*')) {
                  const blocked = new Set(denied)
                  if (e.target.checked) blocked.delete(tool.id)
                  else blocked.add(tool.id)
                  onChange(allow, [...blocked].join(', '))
                  return
                }
                const ids = new Set([...tools.filter(t => selected(t.id)).map(t => t.id), ...(denySet.has('*') ? [] : allowed.filter(id => id !== '*'))])
                for (const id of denied) ids.delete(id)
                if (e.target.checked) ids.add(tool.id); else ids.delete(tool.id)
                select([...ids])
              }} />}
              <span title={tool.id}><span className="font-semibold">{tool.label}</span><span className="block text-slate-400">{tool.description}</span></span>
            </ToolRow>)}
          </fieldset>
        </details> : null
      })}
    </div>
  </section>
}
