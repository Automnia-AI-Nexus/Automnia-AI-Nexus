import { useEffect, useState } from 'react'
import { apiErrorMessage, apiRequest } from '../../api/client'

import { useNexusStore } from '../../store/nexusStore'
import { readBar, saveBar, type BarPreference } from './commandBar'

export function CommandBarSettings() {
  const [pref, setPref] = useState(readBar)
  const agents = useNexusStore(s => s.agents)
  const selected = agents.find(a => a.id === pref.agentId)
  const update = (patch: Partial<BarPreference>) => {
    const next = { ...pref, ...patch }
    setPref(next)
    saveBar(next)
  }
  if (!window.automniaDesktop?.commandBar) return <p>Open the updated desktop app to use the command bar.</p>
  return <>
    <label className="dui-settings-field"><span><strong>Agent</strong><small>New commands and live directions go to this agent.</small></span>
      <select aria-label="Command bar agent" value={selected?.id || ''} onChange={e => update({ agentId: e.target.value })}>
        <option disabled value="">Choose an agent</option>
        {agents.map(a => <option value={a.id} key={a.id}>{a.name}{agents.some(other => other.id !== a.id && other.name === a.name) ? " · " + a.id : ""}</option>)}
      </select>
    </label>
    <label className="dui-settings-toggle" data-disabled={!selected}>
      <span><strong>Show when minimized</strong><small>Type or speak at the top of your desktop. Restore Automnia to hide the bar.</small></span>
      <input type="checkbox" disabled={!selected} checked={!!selected && pref.enabled} onChange={e => update({ enabled: e.target.checked })}/><i aria-hidden="true"/>
    </label>
    {pref.enabled && <label className="dui-settings-toggle">
      <span><strong>Send after speaking</strong><small>Tap the mic to start. Turn this off to edit the transcript before sending. Uses your Voice settings.</small></span>
      <input type="checkbox" checked={pref.autoSend} onChange={e => update({ autoSend: e.target.checked })}/><i aria-hidden="true"/>
    </label>}
  </>
}

type Action = 'install' | 'uninstall' | 'test'
type Status = {
  supported: boolean
  installed: boolean
  browserInstalled?: boolean
  terminalInstalled?: boolean
  grants: number
  agentIds?: string[]
  version: string
  label?: string
  hint?: string
  issue?: string
  downloadMB?: number
  operation?: Action
  progress?: number
}
const url = '/api/settings/noca'
const work = { install: 'Downloading and verifying…', uninstall: 'Uninstalling…', test: 'Checking desktop access…' }

export function ComputerUseSettings() {
  const agents = useNexusStore(s => s.agents)
  const [status, setStatus] = useState<Status>()
  const [pending, setPending] = useState<Action>()
  const [message, setMessage] = useState('')
  const [revision, setRevision] = useState(0)
  const busy = pending || status?.operation
  useEffect(() => {
    const abort = new AbortController()
    let timer: number | undefined
    const refresh = async () => {
      const reply = await apiRequest<Status>(url, { cache: 'no-store', signal: abort.signal })
      if (abort.signal.aborted) return
      if (reply.ok) {
        setStatus(reply.data)
        if (reply.data.operation || pending) timer = window.setTimeout(refresh, 1200)
      } else if (!pending) {
        setStatus(undefined)
        setMessage(apiErrorMessage(reply.error))
      }
    }
    void refresh()
    return () => { abort.abort(); window.clearTimeout(timer) }
  }, [pending, revision])

  const run = async (action: Action) => {
    if (busy) return
    setPending(action)
    setMessage('')
    try {
      const result = await apiRequest<Status>(url, { method: 'POST', body: { action }, timeoutMs: 520_000 })
      if (!result.ok) return setMessage(apiErrorMessage(result.error))
      setStatus(result.data)
      setMessage(action === 'test' ? 'Desktop connection verified.' : action === 'uninstall'
        ? 'NOCA removed from this computer.' : 'Installed. Choose NVIDIA NOCA in a trusted agent’s Permissions to use it.')
    } finally { setPending(undefined); setRevision(i => i + 1) }
  }

  const count = status?.grants ?? 0
  return <>
    <div className="dui-settings-field">
      <span><strong>NVIDIA NOCA{status?.installed ? ' ' + status.version : ''}</strong>
        <small>{!status ? (message || 'Checking installation…') : status.installed
          ? 'Installed on ' + status.label + ' · ' + count + (count === 1 ? ' agent enabled' : ' agents enabled')
          : status.supported ? 'Optional download from NVIDIA · ' + status.downloadMB + ' MB' : 'Unavailable on this computer'}</small>
      </span>
      <div className="dui-settings-actions">
        {!status && message && <button type="button" onClick={() => { setMessage(''); setRevision(value => value + 1) }}>Retry</button>}
        {status?.supported && (status.installed ? <>
          {(!status.browserInstalled || !status.terminalInstalled) && <button type="button" disabled={!!busy} onClick={() => void run('install')}>Add browser and terminal</button>}
          <button type="button" disabled={!!busy || !!status.issue} onClick={() => void run('test')}>Test desktop</button>
          <button type="button" disabled={!!busy || count > 0} onClick={() => void run('uninstall')}>Uninstall</button>
        </> : <button type="button" disabled={!!busy} onClick={() => void run('install')}>Install NOCA</button>)}
      </div>
    </div>
    <p>Enable controllers separately in each agent’s Permissions. NVIDIA Browser and Terminal use authenticated HTTPS on ports 8001 and 8002 on all network interfaces. Terminal runs with your account’s permissions. On Windows, you can decline network access for both controllers. Automnia connects locally.</p>
    {busy === 'install' && <progress aria-label="NOCA download" max={100} value={status?.progress} className="w-full" />}
    <div role="status" className="text-xs">
      {busy ? (busy === 'install' && status?.progress === 100 ? 'Verifying the controller…' : work[busy]) : status && message}
    </div>
    {status?.issue ? <p>{status.issue}</p> : status?.label !== 'Windows' && status?.hint && <p>{status.hint}</p>}
    {status?.installed && count > 0 && <p>{status.agentIds?.map(id => agents.find(a => a.id === id)?.name || id).join(', ')} · Turn off NOCA in each agent’s Permissions before uninstalling.</p>}
  </>
}
