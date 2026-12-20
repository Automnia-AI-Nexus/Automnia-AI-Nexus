import { useEffect, useRef, useState, type RefObject } from 'react'
import { CaretDownIcon } from '@phosphor-icons/react/dist/csr/CaretDown'
import { GearSixIcon } from '@phosphor-icons/react/dist/csr/GearSix'
import { MicrophoneIcon } from '@phosphor-icons/react/dist/csr/Microphone'
import { MicrophoneSlashIcon } from '@phosphor-icons/react/dist/csr/MicrophoneSlash'
import { StopCircleIcon } from '@phosphor-icons/react/dist/csr/StopCircle'
import { VideoCameraSlashIcon } from '@phosphor-icons/react/dist/csr/VideoCameraSlash'
import { PaperPlaneTiltIcon } from '@phosphor-icons/react/dist/csr/PaperPlaneTilt'
import { PhoneDisconnectIcon } from '@phosphor-icons/react/dist/csr/PhoneDisconnect'
import { ShareNetworkIcon } from '@phosphor-icons/react/dist/csr/ShareNetwork'
import { ShieldCheckIcon } from '@phosphor-icons/react/dist/csr/ShieldCheck'
import { UsersThreeIcon } from '@phosphor-icons/react/dist/csr/UsersThree'
import { VideoCameraIcon } from '@phosphor-icons/react/dist/csr/VideoCamera'
import { XIcon } from '@phosphor-icons/react/dist/csr/X'
import type { NuanceCall } from './live'
import { characterLabel, type LiveProfile } from './profile'
import { eligibleWorker, type Proposal, type Report } from './worker'
import { scheduleTask } from './schedule'
import { readAgentFullAccess } from '../../api/agentToolAccess'
import { useNexusStore } from '../../store/nexusStore'
import '../monitor/schedule-fields.css'
import './nuance.css'

type Props = {
  id: string
  name: string
  profile?: LiveProfile | null
  error?: string
  video: RefObject<HTMLVideoElement | null>
  close: () => void
  settings: () => void
}

export function NuancePanel({ id, name, profile, error, video, close, settings }: Props) {
  const desktop = window.automniaDesktop?.nuance
  const call = useRef<NuanceCall | null>(null)
  const audio = useRef<HTMLAudioElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const generation = useRef(0)
  const [phase, setPhase] = useState<'idle' | 'connecting' | 'live'>('idle')
  const [status, setStatus] = useState('')
  const [caption, setCaption] = useState('')
  const [draft, setDraft] = useState('')
  const [last, setLast] = useState('')
  const [sending, setSending] = useState(false)
  const [blockedDevice, setBlockedDevice] = useState<'camera' | 'microphone'>()
  const [devices, setDevices] = useState({ microphone: false, camera: false })
  const [switching, setSwitching] = useState(false)
  const [blocked, setBlocked] = useState(false)
  const [compact, setCompact] = useState(() => window.innerWidth < 640)
  const [left, setLeft] = useState(false)
  const idle = phase === 'idle'
  const agents = useNexusStore(state => state.agents)
  const workers = agents.filter(a => eligibleWorker(a, id))
  const names = new Set<string>()
  const duplicates = new Set<string>()
  for (const { name } of workers) {
    if (names.has(name)) duplicates.add(name)
    names.add(name)
  }
  const [scope, setScope] = useState('*')
  const selected = workers.filter(a => scope === '*' || 'worker:' + a.id === scope)
  const trackChat = scope === 'solo' || scope === '*' || selected.length > 0
  const missingWorker = scope.startsWith('worker:') && !selected.length
  const [followChat, setFollowChat] = useState(true)
  const follow = trackChat && (followChat || scope === 'solo')
  const [share, setShare] = useState(true)
  const [reviews, setReviews] = useState<Proposal[]>([])
  const [reports, setReports] = useState<Report[]>([])
  useEffect(() => {
    setReports(rows => rows.some(row => !agents.some(agent => agent.id === row.id))
      ? rows.filter(row => agents.some(agent => agent.id === row.id)) : rows)
  }, [agents])
  const [access, setAccess] = useState<boolean>()
  const reviewBox = useRef<HTMLDivElement>(null)
  const pending = reviews.length
  useEffect(() => {
    if (pending && !compact) reviewBox.current?.scrollIntoView({ block: 'nearest' })
  }, [pending, compact])
  useEffect(() => {
    let revision = 0
    function refresh(event?: Event) {
      if (event && (event as CustomEvent).detail?.agentId !== id) return
      const request = ++revision
      void readAgentFullAccess(id).catch(() => false).then(value => {
        if (request === revision) setAccess(value)
      })
    }
    refresh()
    window.addEventListener('automnia:agent-tool-access-changed', refresh)
    return () => {
      revision++
      window.removeEventListener('automnia:agent-tool-access-changed', refresh)
    }
  }, [id])

  useEffect(() => {
    const stop = () => {
      generation.current++
      call.current?.close()
      call.current = null
    }
    function changed(e: Event) {
      if ((e as CustomEvent).detail === id) {
        stop()
        setSending(false)
        setPhase('idle')
        setReviews([])
        setCompact(false)
        setStatus('Settings changed. Reconnect to continue.')
      }
    }
    field.current?.focus({ preventScroll: true })
    function visibility() {
      if (document.hidden && call.current?.pauseDevices()) {
        setStatus('Sharing paused while hidden. Turn devices back on when ready.')
      }
    }
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('automnia:nuance-profile', changed)
    window.addEventListener('pagehide', stop)
    return () => {
      document.removeEventListener('visibilitychange', visibility)
      stop()
      window.removeEventListener('pagehide', stop)
      window.removeEventListener('automnia:nuance-profile', changed)
    }
  }, [id])

  async function send(text: string) {
    const current = call.current
    if (!current || !text || sending) return
    setSending(true)
    try {
      await current.send(text)
      if (current !== call.current) return
      setLast(text)
      setCaption('')
      setDraft('')
      setStatus('')
    } catch { if (call.current === current) setStatus('Unable to send. Your draft is still here.') }
    finally { if (call.current === current) setSending(false) }
  }

  async function start() {
    if (!desktop || !profile || !idle || call.current || missingWorker) return
    const revision = ++generation.current
    setPhase('connecting')
    setSending(false)
    setSwitching(false)
    setStatus('Connecting…')
    setBlocked(false)
    setBlockedDevice(undefined)
    setDevices({ microphone: false, camera: false })
    setCaption('')
    setLast('')
    setReports([])
    setReviews([])
    try {
      const { NuanceCall } = await import('./live')
      if (revision !== generation.current) return
      if (!video.current || !audio.current || document.hidden) {
        setPhase('idle')
        setStatus('Return to Automnia and start the call again.')
        return
      }
      audio.current.muted = false
      const current = new NuanceCall(desktop, {
        worker: trackChat ? {
          modelTools: true, schedule: scope === 'solo' ? undefined : scheduleTask,
          coordinator: id, allWorkers: scope === '*', ids: selected.map(a => a.id), store: useNexusStore, share, followChat: follow,
          fullAccess: async () => {
            const allowed = await readAgentFullAccess(id).catch(() => false)
            if (generation.current === revision) setAccess(allowed)
            return allowed
          },
          review: proposals => {
            if (generation.current !== revision) return
            if (proposals.length) setCompact(false)
            setReviews(proposals)
          },
          progress: report => {
            if (generation.current === revision) setReports(previous => [report, ...previous.filter(row => row.id !== report.id)])
          },
        } : undefined,
        video: video.current, audio: audio.current,
        status: message => { if (generation.current === revision) setStatus(message) },
        caption: text => { if (generation.current === revision) setCaption(text) },
        soundBlocked: value => { if (generation.current === revision) setBlocked(value) },
        hardware: (microphone, camera) => {
          if (generation.current === revision) setDevices({ microphone, camera })
        },
        ready() {
          if (revision !== generation.current) return
          setPhase('live')
          setStatus('')
          if (draft.trim()) void send(draft.trim())
        },
        ended(message) {
          if (revision !== generation.current) return
          generation.current++
          call.current = null
          setReviews([])
          setCompact(false)
          setPhase('idle')
          setSending(false)
          setStatus(message)
          if (video.current) video.current.srcObject = null
          if (audio.current) audio.current.srcObject = null
        },
      })
      call.current = current
      await current.start(id, name)
    } catch {
      if (revision !== generation.current) return
      generation.current++
      call.current?.close()
      call.current = null
      setReviews([])
      setCompact(false)
      setStatus('Could not start the call. Try again.')
      setPhase('idle')
    }
  }

  async function toggle(device: 'microphone' | 'camera') {
    const current = call.current
    if (!current) return
    setBlockedDevice(undefined)
    setSwitching(true)
    try { await current.toggle(device); if (current === call.current) setStatus('') }
    catch (error) {
      if (current !== call.current) return
      const kind = error instanceof Error ? error.name : ''
      if (kind === 'NotAllowedError' || kind === 'SecurityError') {
        setBlockedDevice(device)
        setStatus('Allow ' + device + ' access in system or app privacy settings, then retry.')
      } else if (kind === 'NotFoundError' || kind === 'OverconstrainedError') setStatus('Connect a ' + device + ' and retry.')
      else if (kind === 'NotReadableError') setStatus('Close other apps using the ' + device + ', then retry.')
      else if (error instanceof Error && /^(Device|Microphone)DisabledError$/.test(kind)) setStatus(error.message)
      else setStatus('Could not open the ' + device + '. Check the device and retry.')
    }
    finally { if (current === call.current) setSwitching(false) }
  }

  const character = profile && characterLabel(profile.personaId)
  const showCharacter = character && character.toLowerCase() !== name.trim().toLowerCase()
  const notice = error || status || (!desktop ? 'Open the updated desktop app.' :
    !profile ? 'Set up your Nuance key in Agent settings.' :
    missingWorker && idle ? 'Agent unavailable. Choose another mode.' : '')

  const submitLabel = idle ? draft.trim() ? 'Call & send' : 'Start call' : phase === 'connecting' ? 'Connecting…' : 'Send'
  const teamSummary = reports.length
    ? reports.length + (reports.length === 1 ? ' update' : ' updates')
    : access ? 'Auto-assign' : 'Review'

  return <form className="nuance-panel au-glass-menu" data-phase={phase} data-compact={compact} data-side={left ? 'left' : 'right'} aria-label={'Nuance call with ' + name}
    onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}
    onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape' && !e.nativeEvent.isComposing) close() }}
    onSubmit={e => { e.preventDefault(); if (idle) void start(); else if (phase === 'live') void send(draft.trim()) }}>
    <audio ref={audio} autoPlay />
    <header className="nuance-header">
      <div className="nuance-identity">
        <strong title={showCharacter ? name + ' · ' + character : name}>{name}</strong>
        {phase === 'live' && <span>Live</span>}
        <button type="button" className="nuance-move" title={left ? 'Move call to the right' : 'Move call to the left'}
          aria-label={left ? 'Move call to the right' : 'Move call to the left'} onClick={() => setLeft(!left)} />
      </div>
      <button type="button" disabled={pending > 0} className="nuance-minimize" aria-label={compact ? 'Expand call' : 'Minimize call'}
        title={compact ? 'Expand call' : 'Minimize call'} onClick={() => setCompact(!compact)} aria-expanded={!compact}>
        <CaretDownIcon size={16} style={{ transform: compact ? 'rotate(180deg)' : undefined }} />
      </button>
      {idle && <button type="button" className="nuance-icon" aria-label="Agent settings" title="Agent settings" onClick={settings}>
        <GearSixIcon size={17} aria-hidden />
      </button>}
      {phase === 'live' && <>
        <button type="button" aria-label="Interrupt reply" title="Stop the current reply. Worker tasks continue."
          onClick={() => void call.current?.interrupt().then(() => field.current?.focus()).catch(() => setStatus('Could not interrupt.'))}>
          <StopCircleIcon size={17} aria-hidden />
        </button>
        {(['microphone', 'camera'] as const).map(device => {
          const Icon = device === 'camera'
            ? (devices.camera ? VideoCameraIcon : VideoCameraSlashIcon)
            : (devices.microphone ? MicrophoneIcon : MicrophoneSlashIcon)
          return <button type="button" key={device} aria-label={device === 'camera' ? 'Camera' : 'Microphone'}
            aria-pressed={devices[device]} disabled={switching || !profile?.[device]}
            title={profile?.[device] ? (devices[device] ? 'Turn off ' : 'Turn on ') + device : 'Allow ' + device + ' in Agent settings first'}
            onClick={() => void toggle(device)}><Icon size={17} aria-hidden /></button>
        })}
      </>}
      <button type="button" className={idle ? 'nuance-icon' : 'nuance-end'} onClick={close}
        aria-label={idle ? 'Close' : 'End call'} title={idle ? 'Close' : 'End call'}>
        {idle ? <XIcon size={16} aria-hidden /> : <PhoneDisconnectIcon size={17} aria-hidden />}
      </button>
      {idle && profile && desktop && <small>Up to 5 min · Nuance credits</small>}
    </header>
    <div className="nuance-body">
      <div role="status" className="nuance-status">{notice}</div>
      {phase === 'live' && blocked && <button type="button" onClick={() => void call.current?.enableSound().catch(() => setStatus('Audio blocked.'))}>Play sound</button>}
      {!idle && blockedDevice && /Mac|Windows/i.test(navigator.userAgent) && <button type="button" onClick={() => {
        const settings = blockedDevice === 'camera' ? window.automniaDesktop?.openCameraSettings : window.automniaDesktop?.openMicrophoneSettings
        void settings?.().catch(() => setStatus('Open privacy settings from your system menu.'))
      }}>Open {blockedDevice} settings</button>}
      {idle && desktop && profile && <div className="nuance-worker">
        <label className="au-setting">
          <UsersThreeIcon size={17} aria-hidden /> <b>Mode</b>
          <select aria-label="Agent mode" value={scope} onChange={e => setScope(e.target.value)}
            title={scope === '*' ? 'Orchestrate all current and future agents and manage schedules' :
              scope === 'solo' ? 'Use my configured model' : selected[0]?.name || 'Conversation only'}>
            <option value="solo">My model</option>
            <option value="*">All agents ({workers.length})</option>
            <option value="">Chat only</option>
            {missingWorker && <option disabled value={scope}>Unavailable</option>}
            {!!workers.length && <optgroup label="Single agent">
              {workers.map(a => <option value={'worker:' + a.id} key={a.id} title={a.role + ' · ' + a.id}>
                {a.name}{duplicates.has(a.name) && ' · ' + a.id}
              </option>)}
            </optgroup>}
          </select>
        </label>
        {trackChat && <>
          <div className="au-setting nuance-access" data-auto={access}
            title={access ? 'Full access allows automatic actions' : 'Review actions before they run'}>
            <ShieldCheckIcon size={17} aria-hidden /> <b>Access</b>
            <span>{access === undefined ? 'Checking…' : access ? 'Full access · Auto' : 'Ask first'}</span>
          </div>
          <details className="nuance-sharing">
            <summary className="au-setting" aria-label={share ? 'Sharing replies and full paths' : 'Sharing status only'}>
              <ShareNetworkIcon size={17} aria-hidden /> <b>Sharing</b>
              <span>{share ? 'Replies & paths' : 'Status only'}</span>
              <CaretDownIcon size={14} aria-hidden />
            </summary>
            <div className="nuance-options">
              {scope !== 'solo' && <label><input type="checkbox" checked={followChat} onChange={e => setFollowChat(e.target.checked)} /> Follow team chats</label>}
              <label><input type="checkbox" checked={share} onChange={e => setShare(e.target.checked)} /> Share reply excerpts and full workspace paths</label>
              {scope === '*' && <small>Includes new agents and scheduling.</small>}
              {scope !== 'solo' && <small>Agents use their own permissions and credits. Tasks can continue after the call.</small>}
            </div>
          </details>
        </>}
      </div>}
      {!!pending && <div ref={reviewBox} className="nuance-inbox" role="region" aria-label="Review requests">
        <small role="status">{pending} {pending === 1 ? 'request' : 'requests'} · Each expires after 45 seconds</small>
        {reviews.map(proposal => <div key={proposal.id} className="nuance-review">
          <strong>Review · {proposal.name} ({proposal.id})</strong>
          <p>{proposal.task}</p>
          <div className="nuance-links">
            <button type="button" aria-label={'Decline request from ' + proposal.name} onClick={() => proposal.resolve(false)}>Decline</button>
            <button type="button" aria-label={'Approve request from ' + proposal.name} onClick={() => proposal.resolve(true)}>Approve</button>
          </div>
        </div>)}
      </div>}
      {phase === 'live' && (!!selected.length || !!reports.length) && <details className="nuance-team">
        <summary aria-label="Team activity">
          <UsersThreeIcon size={16} aria-hidden />
          {selected.length ? 'Team · ' + selected.length : 'Agent Chat'}
          <span>{teamSummary}</span>
          <CaretDownIcon size={13} aria-hidden />
        </summary>
        {!reports.length && !pending && <small>{selected.length === 1 ? 'Ask ' + selected[0].name + ' to take a task.' : 'Ask for a task by agent name.'}</small>}
        {reports.map(row => <details key={row.id} className="nuance-work" data-state={row.state}>
          <summary><b>{row.name}</b><span>{row.detail && row.state === 'Working' ? row.detail : row.state}</span></summary>
          <p>{row.result || row.detail || row.state}</p>
        </details>)}
      </details>}
      {phase === 'live' && (last || caption) && <div className="nuance-transcript">
        {last && <p>You · {last}</p>}
        {caption && <p>{name} · {caption}</p>}
      </div>}
    </div>
    {profile && desktop && <div className="nuance-send">
      <input type="text" autoComplete="off" maxLength={2000} ref={field} aria-label={'Message ' + name}
        value={draft} readOnly={sending || phase === 'connecting'} onChange={e => setDraft(e.target.value)}
        placeholder="Message…" />
      <button type="submit" aria-label={submitLabel} title={submitLabel}
        disabled={sending || phase === 'connecting' || (idle ? missingWorker : !draft.trim())}>
        {phase === 'live' ? <PaperPlaneTiltIcon size={16} aria-hidden /> : <VideoCameraIcon size={16} aria-hidden />}
        <span>{submitLabel}</span>
      </button>
    </div>}
    <footer className="nuance-footer"><small>US crisis support · 988</small></footer>
  </form>
}
