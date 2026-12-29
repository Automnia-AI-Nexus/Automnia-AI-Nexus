import { useState } from 'react'
import { ControllerSetup } from './ControllerSetup'
import { useControllerSetup } from './useControllerSetup'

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
    {selected && pref.enabled && <label className="dui-settings-toggle">
      <span><strong>Send after speaking</strong><small>Tap the mic to start. Turn this off to edit the transcript before sending. Uses your Voice settings.</small></span>
      <input type="checkbox" checked={pref.autoSend} onChange={e => update({ autoSend: e.target.checked })}/><i aria-hidden="true"/>
    </label>}
  </>
}

export function ComputerUseSettings() {
  const agents = useNexusStore(s => s.agents)
  const setup = useControllerSetup()
  const ids = setup.status?.agentIds ?? []
  return <>
    <ControllerSetup setup={setup} manage />
    {ids.length > 0 && <p>Before uninstalling, turn off NVIDIA access for {ids.map(id => agents.find(a => a.id === id)?.name || id).join(', ')}.</p>}
  </>
}
