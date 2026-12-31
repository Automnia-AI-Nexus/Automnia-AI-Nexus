import { useEffect, useState } from 'react'
import { ControllerSetup } from './ControllerSetup'
import { useControllerSetup } from './useControllerSetup'

import { useNexusStore } from '../../store/nexusStore'
import { barKey, readBar, saveBar, type BarPreference } from './commandBar'

function useBarPreference() {
  const [pref, setPref] = useState(readBar)
  useEffect(() => {
    const sync = () => setPref(readBar())
    window.addEventListener(barKey, sync)
    sync()
    return () => window.removeEventListener(barKey, sync)
  }, [])
  return pref
}

export function AgentCommandBar({ agentId }: { agentId: string }) {
  const pref = useBarPreference()
  const other = useNexusStore(s => s.agents.find(agent => agent.id === pref.agentId)?.name)
  if (!window.automniaDesktop?.commandBar) return null
  const enabled = pref.enabled && pref.agentId === agentId
  return <div className="device-row">
    <label>
      <span><strong>Desktop command bar</strong><small>{!enabled && pref.enabled && other
        ? 'Switch the bar from ' + other + ' to this agent when Automnia is minimized.'
        : 'Send commands and answer questions at the top of your screen when Automnia is minimized.'}</small></span>
      <input type="checkbox" role="switch" checked={enabled}
        onChange={event => saveBar({ ...pref, agentId, enabled: event.target.checked })} />
    </label>
  </div>
}

export function CommandBarSettings() {
  const pref = useBarPreference()
  const agents = useNexusStore(s => s.agents)
  const selected = agents.find(a => a.id === pref.agentId)
  const update = (patch: Partial<BarPreference>) => {
    const next = { ...pref, ...patch }
    saveBar(next)
  }
  if (!window.automniaDesktop?.commandBar) return <p>Open the updated desktop app to use the command bar.</p>
  return <>
    <label className="dui-settings-field" data-setting-label="Command bar agent"><span><strong>Agent</strong><small>New commands and live directions go to this agent.</small></span>
      <select aria-label="Command bar agent" value={selected?.id || ''} onChange={e => update({ agentId: e.target.value })}>
        <option disabled value="">Choose an agent</option>
        {agents.map(a => <option value={a.id} key={a.id}>{a.name}{agents.some(other => other.id !== a.id && other.name === a.name) ? " · " + a.id : ""}</option>)}
      </select>
    </label>
    <label className="dui-settings-toggle" data-setting-label="Show command bar when minimized" data-disabled={!selected}>
      <span><strong>Show when minimized</strong><small>Type or speak at the top of your desktop. Restore Automnia to hide the bar.</small></span>
      <input type="checkbox" disabled={!selected} checked={!!selected && pref.enabled} onChange={e => update({ enabled: e.target.checked })}/><i aria-hidden="true"/>
    </label>
    {selected && pref.enabled && <label className="dui-settings-toggle" data-setting-label="Send after speaking" data-setting-hint="Command bar voice transcript">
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
    {setup.status?.supported && <label className="dui-settings-field" data-setting-label="NOCA speed" data-setting-hint="NVIDIA computer use standard fast mode">
      <span><strong>NOCA speed</strong><small>Fast checks for windows, focus and page changes sooner. Use Standard for slower apps. Applies to all agents on this computer.</small></span>
      <select aria-label="NOCA speed" disabled={!!setup.busy || setup.saving} value={setup.status.speed ?? 'standard'}
        onChange={event => void setup.changeSpeed(event.target.value === 'fast' ? 'fast' : 'standard')}>
        <option value="standard">Standard</option>
        <option value="fast">Fast</option>
      </select>
    </label>}
    {ids.length > 0 && <p>Before uninstalling, turn off NOCA access for {ids.map(id => agents.find(a => a.id === id)?.name || id).join(', ')}.</p>}
  </>
}
