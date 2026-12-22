import { readTeams, watchTeams } from '../../store/savedTeams'
import { useEffect, useLayoutEffect, useState } from 'react'
import { Popover } from '@base-ui/react/popover'
import { CaretDownIcon } from '@phosphor-icons/react/dist/csr/CaretDown'
import { CaretLeftIcon } from '@phosphor-icons/react/dist/csr/CaretLeft'
import { CaretUpIcon } from '@phosphor-icons/react/dist/csr/CaretUp'
import { RepeatIcon } from '@phosphor-icons/react/dist/csr/Repeat'
import { ListChecksIcon } from '@phosphor-icons/react/dist/csr/ListChecks'
import { TimerIcon } from '@phosphor-icons/react/dist/csr/Timer'
import { HashIcon } from '@phosphor-icons/react/dist/csr/Hash'
import { CaretRightIcon } from '@phosphor-icons/react/dist/csr/CaretRight'
import { CheckIcon } from '@phosphor-icons/react/dist/csr/Check'
import { UsersThreeIcon } from '@phosphor-icons/react/dist/csr/UsersThree'
import { TreeStructureIcon } from '@phosphor-icons/react/dist/csr/TreeStructure'
import { ArrowsSplitIcon } from '@phosphor-icons/react/dist/csr/ArrowsSplit'
import { ArrowRightIcon } from '@phosphor-icons/react/dist/csr/ArrowRight'
import { CrosshairIcon } from '@phosphor-icons/react/dist/csr/Crosshair'
import { CirclesThreeIcon } from '@phosphor-icons/react/dist/csr/CirclesThree'
import { ClockIcon } from '@phosphor-icons/react/dist/csr/Clock'
import { StopIcon } from '@phosphor-icons/react/dist/csr/Stop'
import { ChatCircleIcon } from '@phosphor-icons/react/dist/csr/ChatCircle'
import { Button } from '../ui'
import { useNexusStore } from '../../store/nexusStore'
import { cardActivityStatus } from '../../store/agentActivitySelector'
import { agentPortraitSrc } from '../../utils/portrait'
import { teamModes, teamCapabilities, teamMembers, teamReadiness, type TeamChoice } from '../../store/teamChat'
import type { AgentResponse, MissionDraft, MissionRun, OpenClawAgent } from '../../types/nexus'
import { MDSValidator } from '../../engine/MDSValidator'
import { toLocalDateTimeInput, validTeamStart } from './cronEditState'
import './schedule-fields.css'
import './chat-team.css'

const icons = { hierarchical: TreeStructureIcon, parallel: ArrowsSplitIcon, specialist: CrosshairIcon, sequential: ArrowRightIcon, swarm: CirclesThreeIcon }
type Props = {
  agents: OpenClawAgent[]
  choice: TeamChoice | null
  change: (next: TeamChoice | null) => void
  getPrompt: () => string
  files: boolean
  partySize: number
  useParty: () => void
  viewTeam: (ids: string[], missionId: string) => void
}

function belongsToTeam(entry: AgentResponse, run: MissionRun) {
  return entry.missionId === run.id && (run.id.startsWith('adhoc-') || entry.job?.source === 'Teamwork')
}

function teamStatus(agentId: string, responses: AgentResponse[], run?: MissionRun) {
  const scheduler = run?.scheduler
  const entries = responses.filter(entry => entry.agentId === agentId && (!run || belongsToTeam(entry, run)))
  const live = entries.find(entry => entry.streaming && entry.transport !== 'command-console-queue')
  if (live) {
    const activity = cardActivityStatus(live)
    const label = activity.kind === 'reply' ? 'Writing' : activity.label.startsWith('Using ') ? 'Using tools' : activity.label
    return { label, tone: 'active', detail: activity.detail }
  }
  if (entries.some(entry => entry.streaming)) return { label: 'Queued' }
  if (!run) return { label: 'Idle' }
  const jobs = scheduler?.jobs?.filter(job => job.agentId === agentId &&
    (job.scheduleKind === 'recurring' || job.round === scheduler.round)) || []
  const executing = jobs.find(job => job.status === 'running')
  const latest = entries[0]
  if (executing && (!latest || !latest.id.startsWith('cron:' + executing.cronId + ':'))) {
    return { label: 'Working', tone: 'active' }
  }
  const outcome = jobs.find(job => job.status === 'failed' || job.lastRunStatus === 'failed')
  if (outcome || (latest && !latest.ok && latest.job?.round === scheduler?.round)) return { label: 'Failed', tone: 'error' }
  if (scheduler?.status === 'waiting') return { label: 'Waiting' }
  if (jobs.some(job => job.status === 'created')) return { label: 'Queued' }
  if ((latest && latest.job?.round === scheduler?.round) || jobs.some(job => job.status === 'completed')) return { label: 'Done' }
  return { label: 'Waiting' }
}

function TeamActivity({ run, agents }: { run?: MissionRun; agents: OpenClawAgent[] }) {
  const responses = useNexusStore(s => s.agentResponses)
  const ids = run?.selectedAgents || agents.map(agent => agent.id)
  const members = ids.map(id => {
    const agent = agents.find(item => item.id === id)
    return { id, name: agent?.name || id, portrait: agentPortraitSrc(id, agent?.portrait), status: teamStatus(id, responses, run) }
  })
  const count = members.filter(member => member.status.tone === 'active').length
  if (!run && !members.some(member => member.status.label !== 'Idle')) return null
  const schedule = run?.scheduler
  const next = schedule?.nextRoundAt && new Date(schedule.nextRoundAt)
  const mode = teamModes.find(item => item[0] === run?.collaborationMode)?.[1]
  const round = schedule?.round ? 'Round ' + schedule.round + (schedule.maxCycles ? ' of ' + schedule.maxCycles : '') : ''
  const state = count ? count + ' working' : schedule?.status === 'waiting' ? 'Scheduled'
    : schedule?.status === 'failed' ? 'Failed' : members.some(member => member.status.label === 'Queued') ? 'Queued' : 'Waiting'
  return <section className="au-team-live" aria-label="Team activity">
    {run && <>
      <div className="au-team-live__title">{run.title}</div>
      <div className="au-team-live__meta">
        <span>{[mode, round].filter(Boolean).join(' · ')}</span>
        <span data-working={count > 0}>{state}</span>
      </div>
    </>}
    <ul aria-label="Agent activity" aria-live="polite">
      {members.map(({ id, name, portrait, status }) => <li key={id}>
        <span className="au-team-live__avatar" aria-hidden="true">
          {name.slice(0, 1).toUpperCase()}
          {portrait && <img src={portrait} alt="" onError={event => { event.currentTarget.hidden = true }} />}
        </span>
        <span className="au-team-live__name" title={name}>{name}</span>
        <span className="au-team-live__status" data-tone={status.tone} title={status.detail}>{status.label}</span>
      </li>)}
    </ul>
    {next && <div className="au-team-live__next">
      <ClockIcon size={14}/>Next run
      <time dateTime={schedule?.nextRoundAt || undefined} title={next.toLocaleString()}>
        {next.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
      </time>
    </div>}
    {schedule?.lastError && <p role="alert">{schedule.lastError}</p>}
  </section>
}

export function ChatTeamControl(props: Props) {
  const [open, setOpen] = useState(false)
  const active = useNexusStore(s => s.activeMission)
  const pending = useNexusStore(s => s.missionLaunchPending)
  const scheduled = active?.status === 'running' && !active.id.startsWith('adhoc-') ? active : null
  const working = useNexusStore(s => scheduled ? new Set(s.agentResponses.filter(entry =>
    entry.streaming && belongsToTeam(entry, scheduled)).map(entry => entry.agentId)).size : 0)
  const current = teamModes.find(m => m[0] === props.choice?.mode)
  const Icon = scheduled ? ClockIcon : current ? icons[current[0]] : UsersThreeIcon
  const label = pending ? 'Starting…' : working ? working + ' working' : scheduled
    ? (scheduled.scheduler?.status === 'running' && scheduled.scheduler.round ? 'Round ' + scheduled.scheduler.round : 'Scheduled')
    : current?.[1] || 'Teamwork'
  return <Popover.Root open={open} onOpenChange={setOpen}>
    <Popover.Trigger className="au-team-button" data-dialog-popover-trigger data-selected={!!current || !!scheduled}
      aria-label={label === 'Teamwork' ? label : 'Teamwork · ' + label} title={label === 'Teamwork' ? label : 'Teamwork · ' + label}>
      <Icon size={18} weight="duotone" aria-hidden="true"/>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Positioner side="bottom" align="end" sideOffset={8} collisionPadding={12} style={{ zIndex: 10001 }}>
        <Popover.Popup className="au-team-menu au-glass-menu" aria-label="Teamwork" onWheel={e => e.stopPropagation()}>
          <TeamMenu key={JSON.stringify(props.agents.map(a => a.id))} {...props} close={() => setOpen(false)} />
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>
}

function TeamMenu({ agents, choice, change, getPrompt, files, close, partySize, useParty, viewTeam }: Props & { close: () => void }) {
  useLayoutEffect(() => {
    const notify = () => document.dispatchEvent(new Event('automnia:dialog-popovers-changed'))
    notify()
    return () => queueMicrotask(notify)
  }, [])
  const roster = useNexusStore(s => s.agents)
  const defaults = useNexusStore(s => s.missionDraft)
  const [teams, setTeams] = useState(readTeams)
  useEffect(() => watchTeams(() => setTeams(readTeams())), [])
  const [presetId, setPresetId] = useState('')
  const available = (ids: string[]) => roster.filter(a => ids.includes(a.id)).length === ids.length && new Set(ids).size === ids.length && ids.length >= 2
  const preset = teams.find(t => t.id === presetId)
  const [specialist, setSpecialist] = useState(false)
  const [mode, setMode] = useState(choice?.mode ?? 'parallel')
  const [capability, setCapability] = useState(choice?.capability ?? defaults.missionType)
  const [timing, setTiming] = useState<MissionDraft['durationMode']>('instant')
  const [interval, setIntervalMinutes] = useState(30)
  const [duration, setDuration] = useState(defaults.durationValue || 2)
  const [unit, setUnit] = useState(defaults.durationUnit || 'hours')
  const [checkedAt, checkAt] = useState(() => Date.now())
  const [startTime, setStartTime] = useState<string | null>(null)
  const startDate = startTime !== null ? new Date(startTime) : null
  useEffect(() => {
    if (!startTime) return
    const remaining = Date.parse(startTime) - Date.now()
    if (!Number.isFinite(remaining) || remaining > 2_147_483_646) return
    const timer = window.setTimeout(() => checkAt(Date.now()), Math.max(0, remaining + 1))
    return () => window.clearTimeout(timer)
  }, [startTime])
  const [cycles, setCycles] = useState(3)
  const [scheduled, setScheduled] = useState(false)
  const [launched, setLaunched] = useState(false)
  const [objective, setObjective] = useState(getPrompt)
  const active = useNexusStore(s => s.activeMission)
  const pending = useNexusStore(s => s.missionLaunchPending)
  const history = useNexusStore(s => s.missionHistory)
  const [historyId, setHistoryId] = useState('')
  const latest = history.find(item => item.id === historyId) || history[0]
  const report = useNexusStore(s => s.missionReports.find(r => r.missionId === latest?.id))
  const busy = useNexusStore(s => s.busyAgentIds)
  const event = useNexusStore(s => s.missionFeed[0])
  const [order, setOrder] = useState(() => [...new Set([...(choice?.order ?? []), ...agents.map(a => a.id)])])
  const targets = scheduled && presetId ? (preset?.agentIds ?? []).flatMap(id => roster.find(a => a.id === id) ?? []) : agents
  const members = teamMembers(targets, { mode, capability, order })
  const issue = scheduled && presetId && !preset ? 'This team was removed. Choose another team.'
    : scheduled && preset && !available(preset.agentIds) ? 'This saved team has unavailable members. Choose another team.'
    : targets.length < 2 ? 'Choose at least two available agents.' : teamReadiness(targets, { mode, capability, order }, busy)
  const move = (index: number, offset: -1 | 1) => {
    const next = [...new Set([...order, ...members.map(member => member.id)])]
    if (!members[index] || !members[index + offset]) return
    const from = next.indexOf(members[index].id)
    const to = next.indexOf(members[index + offset].id)
    if (from < 0 || to < 0) return
    const swap = next[from]
    next[from] = next[to]
    next[to] = swap
    setOrder(next)
  }
  const description = objective.trim()
  const draft: MissionDraft = {
    title: description.replace(/\s+/g, ' ').slice(0, 90), description, missionType: capability,
    collaborationMode: mode, durationMode: timing, durationValue: duration, durationUnit: unit,
    complexity: defaults.complexity, riskTolerance: defaults.riskTolerance,
    requiredEvidence: defaults.requiredEvidence,
  }
  const invalid = (n: number, max: number) => !Number.isInteger(n) || n < 1 || n > max
  const scheduleError = scheduled && (files ? 'Scheduled runs accept text only. Remove the attachments or run in chat.'
    : description.length > 2000 ? 'Shorten the objective to 2,000 characters.'
    : !validTeamStart(startTime, checkedAt) ? 'Choose a valid future local time.'
    : members.length > 8 ? 'Choose up to eight agents.'
    : timing !== 'instant' && invalid(interval, 1440) ? 'Choose an interval of 1–1,440 minutes.'
    : timing === 'timed' && invalid(duration, 52) ? 'Choose a duration from 1 to 52.'
    : timing === 'continuous' && invalid(cycles, 1000) ? 'Choose 1–1,000 rounds.'
    : MDSValidator.readinessReport(members, draft).issues.find(i => i.severity === 'error')?.message)
  const running = active?.status === 'running'
  const run = running ? null : latest
  const agentCount = running ? active.selectedAgents.length : targets.length
  const canChoose = !pending && !running && (scheduled || agents.length > 1)
  const startSchedule = () => {
    const first = agents.length < 2 ? teams.find(team => available(team.agentIds)) : undefined
    setPresetId(first?.id ?? '')
    if (first) setOrder(first.agentIds)
    setMode(choice?.mode ?? defaults.collaborationMode)
    setScheduled(true)
  }
  const choose = (next: TeamChoice['mode']) => {
    setMode(next)
    if (next === 'specialist' && !specialist) { setSpecialist(true); return }
    if (teamReadiness(agents, { mode: next, capability, order }, busy)) return
    change({ mode: next, capability, order })
    close()
  }
  const submit = (submittedAt: number) => {
    if (!scheduled || !canChoose || !description || issue || scheduleError) return
    if (!validTeamStart(startTime, submittedAt)) { checkAt(submittedAt); return }
    const current = useNexusStore.getState()
    if (preset && !readTeams().some(t => t.id === preset.id && JSON.stringify(t.agentIds) === JSON.stringify(preset.agentIds))) {
      setTeams(readTeams())
      return
    }
    if (current.missionLaunchPending || current.activeMission?.status === 'running') return
    current.deployMission({ ids: members.map(a => a.id), draft, cadence: timing === 'instant' ? 1800 : interval * 60, firstRunAt: startDate?.toISOString(), cycles: timing === 'continuous' ? cycles : undefined })
    setHistoryId('')
    setLaunched(true)
    setScheduled(false)
  }
  const turns = members.length + Number(mode !== 'sequential' && members.length > 1)
  const details = scheduled || specialist
  const ModeIcon = icons[mode]
  const back = () => { setPresetId(''); setOrder(choice?.order ?? agents.map(a => a.id)); setScheduled(false); setSpecialist(false); setMode(choice?.mode ?? 'parallel') }
  return <>
    <div className="au-team-heading">
      {details && <button type="button" className="au-team-back" aria-label="Back to modes" onClick={back}><CaretLeftIcon size={15}/></button>}
      {!details && <UsersThreeIcon size={18} weight="duotone" aria-hidden="true"/>}
      <Popover.Title>{scheduled ? 'Schedule team' : specialist ? 'Specialist' : 'Teamwork'}</Popover.Title>
      <span>{agentCount} {agentCount === 1 ? 'agent' : 'agents'}</span>
    </div>
    <div className="au-team-body" data-details={details}>
      {pending && <p role="status">Checking agents and saving the schedule…</p>}
      {!details && <TeamActivity run={running ? active : undefined} agents={running ? roster : agents}/>}
      {run && !details && <details open={launched} className="au-team-run">
        <summary><CaretRightIcon size={13}/><span>{run.title}</span><small>{run.status}</small></summary>
        {history.length > 1 && <label>History<select value={run.id} onChange={e => setHistoryId(e.target.value)}>
          {history.map(r => <option key={r.id} value={r.id}>{new Date(r.startedAt).toLocaleDateString()} · {r.title}</option>)}
        </select></label>}
        <p>{teamModes.find(m => m[0] === run.collaborationMode)?.[1]}{run.scheduler?.round ? ' · Round ' + run.scheduler.round : ''}</p>
        {report?.evidence && <p>{report.evidence.completedRuns} completed · {report.evidence.failedRuns} failed · {report.evidence.verificationFailures} verification issues</p>}
        {run.scheduler?.lastError && <p role="alert">{run.scheduler.lastError}</p>}
        {run.scheduler?.jobs?.length ? <>
          <div className="au-team-controls">
            <button type="button" onClick={() => { viewTeam(run.selectedAgents, run.id); close() }}><ChatCircleIcon size={15}/>View team chat</button>
          </div>
          {run.scheduler.jobs.slice(0, 16).map(job => <p key={job.id} className="au-team-result">
            <b>{roster.find(agent => agent.id === job.agentId)?.name || job.agentId} · {job.role}</b>
            {job.summary || job.status}
          </p>)}
        </> : null}
      </details>}
      {launched && !pending && !running && event && <p role="status">{event.message}</p>}
      {running && (choice || !active.id.startsWith('adhoc-')) && <div className="au-team-controls">
        {choice ? <button type="button" onClick={() => { change(null); close() }}>Normal chat</button>
          : <button type="button" onClick={() => { viewTeam(active.selectedAgents, active.id); close() }}><ChatCircleIcon size={15}/>View team chat</button>}
        {!active.id.startsWith('adhoc-') && <button type="button" className="au-team-stop" onClick={() => useNexusStore.getState().stopMission()}><StopIcon size={11} weight="fill"/>Stop run</button>}
      </div>}
      {!running && !pending && !details && <>
        {agents.length < 2 && <p>Choose at least two agents to use team modes.</p>}
        {agents.length < 2 && teams.length > 0 && <div className="au-team-footer"><button type="button" className="au-team-schedule" onClick={startSchedule}><ClockIcon size={17}/>Schedule saved team<CaretRightIcon size={13}/></button></div>}
        {agents.length < 2 && partySize > 1 && <Button size="compact" onClick={useParty}>Use active party ({partySize})</Button>}
        {roster.length > agents.length ? <label>Add agent<select aria-label="Add teammate" value="" onChange={e => {
          const state = useNexusStore.getState()
          if (!state.selectedAgentIds.length) agents.forEach((agent, index) => state.selectAgent(agent.id, { toggle: index > 0 }))
          state.selectAgent(e.target.value, { toggle: true })
        }}>
          <option value="" disabled>Choose…</option>
          {roster.filter(a => !agents.some(target => target.id === a.id)).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select></label> : agents.length < 2 && <Button size="compact" onClick={() => { close(); window.dispatchEvent(new CustomEvent('automnia:navigate', { detail: 'agents' })) }}>Open Agents</Button>}
      </>}
      {canChoose && <>
        {!details && <div className="au-team-modes" role="group" aria-label="Team mode">
          {teamModes.map(([id, title, hint]) => {
            const Icon = icons[id]
            const selected = choice?.mode === id
            return <button type="button" key={id} aria-pressed={selected} onClick={() => choose(id)}>
              <Icon size={19} weight="duotone"/><span>{title}<small>{hint}</small></span>
              {selected ? <CheckIcon size={16} weight="bold"/> : id === 'specialist' && <CaretRightIcon size={13}/>}
            </button>
          })}
        </div>}
        {scheduled && <label className="au-setting"><UsersThreeIcon size={18}/>Team<select aria-label="Scheduled team" value={presetId} onChange={e => {
          const next = teams.find(team => team.id === e.target.value)
          setPresetId(e.target.value)
          setOrder(next?.agentIds ?? choice?.order ?? agents.map(a => a.id))
        }}>
          <option value="">Chat recipients ({agents.length})</option>
          {teams.map(team => <option key={team.id} value={team.id} disabled={!available(team.agentIds)}>
            {team.name} ({team.agentIds.length}){available(team.agentIds) ? '' : ' · Unavailable'}
          </option>)}
        </select></label>}
        {scheduled && <textarea className="au-field" aria-label="Scheduled objective" placeholder="What should the team deliver?" value={objective} onChange={e => setObjective(e.target.value)} rows={2} />}
        {scheduled && <label className="au-setting"><ModeIcon size={18} weight="duotone"/>Mode<select aria-label="Scheduled team mode" value={mode} onChange={e => setMode(e.target.value as TeamChoice['mode'])}>
          {teamModes.map(([id, title]) => <option value={id} key={id}>{title}</option>)}
        </select></label>}
        {details && <label className="au-setting"><ListChecksIcon size={18}/>{mode === 'specialist' ? 'Skill' : 'Task'}<select value={capability} onChange={e => setCapability(e.target.value as TeamChoice['capability'])}>
          {Object.entries(teamCapabilities).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select></label>}
        <details className="au-team-roster" key={details ? 'setup' : 'modes'} open={!!issue && members.length > 1}>
          <summary className={details ? 'au-setting' : undefined}>
            {details && <UsersThreeIcon size={18}/>}Team order{!details && ' · '}
            <span>{members[0]?.name || 'No match'}{members.length > 1 && ' +' + (members.length - 1)}</span>
            {details && <CaretDownIcon size={13}/>}
          </summary>
          <ol className="au-team-order" aria-label="Team order">{members.map((a, i) => <li key={a.id} title={a.role + ' · ' + a.id}>
            <span>{a.name}</span>{i === 0 && members.length > 1 && mode !== 'sequential' && <small>Lead</small>}
            <button type="button" disabled={!i} aria-label={'Move ' + a.name + ' earlier'} title="Move earlier" onClick={() => move(i, -1)}><CaretUpIcon size={14}/></button>
            <button type="button" disabled={i === members.length - 1} aria-label={'Move ' + a.name + ' later'} title="Move later" onClick={() => move(i, 1)}><CaretDownIcon size={14}/></button>
          </li>)}</ol>
        </details>
        {!details && choice && <p>{turns} model {turns === 1 ? 'turn' : 'turns'} per message · Shared replies</p>}
        {!details && <div className="au-team-footer">
          <button type="button" className="au-team-schedule" onClick={startSchedule}><ClockIcon size={17}/>Schedule<CaretRightIcon size={13}/></button>
          {choice && <button type="button" onClick={() => { change(null); close() }}>Normal chat</button>}
        </div>}
        {specialist && <Button size="compact" variant="primary" disabled={!!issue} onClick={() => choose('specialist')}>Use Specialist</Button>}
        {scheduled && <>
          <div className="au-setting-group">
          <label className="au-setting"><ClockIcon size={18}/>Start<select aria-label="Start time" value={startTime !== null ? 'later' : 'now'} onChange={e => setStartTime(e.target.value === 'later' ? toLocalDateTimeInput(new Date(Date.now() + 3600000).toISOString()) : null)}>
            <option value="now">Now</option><option value="later">Later</option>
          </select></label>
          {startTime !== null && <input className="au-field" aria-label="Local time" type="datetime-local" value={startTime} onChange={e => setStartTime(e.target.value)} />}
          <label className="au-setting"><RepeatIcon size={18}/>Run<select value={timing} onChange={e => setTiming(e.target.value as MissionDraft['durationMode'])}>
            <option value="instant">Once</option><option value="timed">For a duration</option>
            <option value="continuous">Set rounds</option><option value="indefinite">Until stopped</option>
          </select></label>
          {timing !== 'instant' && <label className="au-setting"><TimerIcon size={18}/>Pause (min)<input aria-label="Minutes after each round" type="number" min={1} max={1440} value={interval || ''} onChange={e => setIntervalMinutes(Number(e.target.value))}/></label>}
          {timing === 'timed' && <div className="au-setting"><ClockIcon size={18}/>Duration<input aria-label="Duration" type="number" min={1} max={52} value={duration || ''} onChange={e => setDuration(Number(e.target.value))}/>
            <select aria-label="Duration unit" value={unit} onChange={e => setUnit(e.target.value as MissionDraft['durationUnit'])}>
              <option value="hours">Hours</option><option value="days">Days</option><option value="weeks">Weeks</option>
            </select>
          </div>}
          {timing === 'continuous' && <label className="au-setting"><HashIcon size={18}/>Rounds<input type="number" min={1} max={1000} value={cycles || ''} onChange={e => setCycles(Number(e.target.value))}/></label>}
          </div>
          {(startTime !== null || timing !== 'instant') && <p>Keep Automnia open for scheduled runs.</p>}
          <div className="au-team-submit">
            <small>{turns} {turns === 1 ? 'turn' : 'turns'}{timing !== 'instant' && ' per round'}</small>
            <Button size="compact" variant="primary" disabled={!description || !!issue || !!scheduleError} onClick={() => submit(Date.now())}
              trailingIcon={<ArrowRightIcon size={15}/>}>{startTime !== null ? 'Schedule' : 'Start now'}</Button>
          </div>
        </>}
        {(issue || scheduleError) && <p role="alert">{issue || scheduleError}</p>}
      </>}
    </div>
  </>
}
