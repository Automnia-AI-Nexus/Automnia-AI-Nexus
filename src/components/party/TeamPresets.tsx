import { readTeams, watchTeams, writeTeams, type TeamPreset } from '../../store/savedTeams'
import { useEffect, useId, useState } from 'react'
import { useNexusStore } from '../../store/nexusStore'
import { MAX_PARTY_SIZE, sanitizePartyIds } from '../../store/agentConfigState'
import { Button, Dialog } from '../ui'
import './team-presets.css'

export function TeamPresets() {
  const [open, setOpen] = useState(false)
  const [teams, setTeams] = useState(readTeams)
  const [name, setName] = useState('')
  const [message, setMessage] = useState('')
  const activePartyIds = useNexusStore((state) => state.activePartyIds)
  const missionRunning = useNexusStore((state) => state.activeMission?.status === 'running' || state.missionLaunchPending)
  const agents = useNexusStore(state => state.agents)
  useEffect(() => watchTeams(() => setTeams(readTeams())), [])
  const nameId = useId()
  const save = (next: TeamPreset[]) => {
    try {
      if (!writeTeams(teams, next)) {
        setTeams(readTeams())
        setMessage('Another window changed your teams. Review the updated list and try again.')
        return false
      }
      return true
    } catch {
      setMessage('Unable to update saved teams. Check local storage and try again.')
      return false
    }
  }
  return <>
    <Button variant="secondary" size="compact" className="active-party-action" onClick={() => { setTeams(readTeams()); setMessage(''); setOpen(true) }}>Teams</Button>
    <Dialog open={open} onClose={() => setOpen(false)} className="team-presets-dialog" title="Saved teams" description="Save your current team and load it whenever you need it.">
      <div className="team-presets">
        <div className="team-presets__heading">
          <div><strong>Current team</strong><span>{activePartyIds.length} of {MAX_PARTY_SIZE} agents selected</span></div>
          <Button variant="secondary" disabled={missionRunning} onClick={() => {
            if (useNexusStore.getState().activeMission?.status === 'running' || useNexusStore.getState().missionLaunchPending) { setMessage('Wait for the active mission before starting a new team.'); return }
            useNexusStore.setState({ activePartyIds: [], confirmedPartyIds: [], selectedAgentId: null, selectedAgentIds: [] })
            setName('')
            setMessage('')
            setOpen(false)
          }}>New</Button>
        </div>
        <label className="team-presets__label" htmlFor={nameId}>Team name</label>
        <div className="team-presets__save">
        <input id={nameId} value={name} onChange={(event) => setName(event.target.value)} maxLength={80} placeholder="Give your team a name" />
        <Button disabled={!name.trim() || !activePartyIds.length} onClick={() => {
          if (teams.some(team => team.name.toLowerCase() === name.trim().toLowerCase())) { setMessage('A team already uses this name. Choose a different name.'); return }
          if (teams.length >= 20) { setMessage('You can save 20 teams. Remove one to make space.'); return }
          if (save([...teams, { id: crypto.randomUUID(), name: name.trim(), agentIds: [...activePartyIds] }])) { setName(''); setMessage('Team saved on this device.') }
        }}>Save team</Button>
        </div>
        <div className="team-presets__list-heading"><strong>Saved teams</strong><span>{teams.length} / 20</span></div>
        {!teams.length && <p className="team-presets__empty">Your saved teams will appear here.</p>}
        <div className="team-presets__list">{teams.map((team) => <div key={team.id} className="team-presets__row">
          <span className="team-presets__identity"><strong>{team.name}</strong><small>{team.agentIds.map(id => agents.find(agent => agent.id === id)?.name || 'Unavailable').join(' · ')}</small></span>
          <Button size="compact" disabled={missionRunning} onClick={() => {
            const current = useNexusStore.getState()
            if (current.activeMission?.status === 'running' || current.missionLaunchPending) { setMessage('Wait for the active mission before switching teams.'); return }
            const ids = sanitizePartyIds(team.agentIds, current.agents)
            if (!ids.length) { setMessage('None of this team’s agents are still available.'); return }
            useNexusStore.setState({ activePartyIds: ids, confirmedPartyIds: [], selectedAgentId: null, selectedAgentIds: [] })
            setMessage(ids.length === team.agentIds.length ? `${team.name} loaded. Review and confirm the party.` : `${team.name} loaded with ${ids.length} available agents. Missing agents were skipped.`)
          }}>Load</Button>
          <Button size="compact" variant="quiet" aria-label={`Remove saved team ${team.name}`} onClick={() => { if (save(teams.filter((entry) => entry.id !== team.id))) setMessage('Saved team removed.') }}>Remove</Button>
        </div>)}</div>
        {missionRunning && <p className="team-presets__notice">Team switching is paused during the active mission.</p>}
        {message && <p role="status" className="team-presets__notice">{message}</p>}
      </div>
    </Dialog>
  </>
}
