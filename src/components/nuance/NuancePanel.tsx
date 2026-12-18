import { useEffect, useRef, useState, type RefObject } from 'react'
import type { NuanceCall } from './live'
import { characterLabel, type LiveProfile } from './profile'
import { eligibleWorker, type Proposal, type Report } from './worker'
import { scheduleTask } from './schedule'
import { readAgentFullAccess } from '../../api/agentToolAccess'
import { useNexusStore } from '../../store/nexusStore'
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
  const idle = phase === 'idle'
  const agents = useNexusStore(state => state.agents)
  const workers = agents.filter(a => eligibleWorker(a, id))
  const [scope, setScope] = useState('*')
  const selected = workers.filter(a => scope === '*' || 'worker:' + a.id === scope)
  const trackChat = scope === 'solo' || scope === '*' || selected.length > 0
  const [followChat, setFollowChat] = useState(true)
  const follow = trackChat && (followChat || scope === 'solo')
  const [share, setShare] = useState(true)
  const [reviews, setReviews] = useState<Proposal[]>([])
  const [reports, setReports] = useState<Report[]>([])
  const [access, setAccess] = useState<boolean>()
  const reviewBox = useRef<HTMLDivElement>(null)
  const pending = reviews.length
  useEffect(() => { if (pending) reviewBox.current?.scrollIntoView({ block: 'nearest' }) }, [pending])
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
        setStatus('Settings changed. Reconnect to continue.')
      }
    }
    field.current?.focus({ preventScroll: true })
    function visibility() {
      if (document.hidden && call.current) {
        stop()
        setSending(false)
        setPhase('idle')
        setStatus('Call ended when Automnia was hidden.')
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
      field.current?.focus()
    } catch { if (call.current === current) setStatus('Unable to send. Your draft is still here.') }
    finally { if (call.current === current) setSending(false) }
  }

  async function start() {
    if (!desktop || !profile || !idle || call.current) return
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
          review: setReviews,
          progress: report => setReports(previous => [report, ...previous.filter(row => row.id !== report.id)]),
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
          else field.current?.focus()
        },
        ended(message) {
          if (revision !== generation.current) return
          generation.current++
          call.current = null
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
      call.current?.close()
      setStatus('Could not load the video call. Reopen this card and try again.')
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

  return <form className="nuance-panel" data-phase={phase} aria-label={'Nuance call with ' + name}
    onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}
    onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape' && !e.nativeEvent.isComposing) close() }}
    onSubmit={e => { e.preventDefault(); if (idle) void start(); else if (phase === 'live') void send(draft.trim()) }}>
    <audio ref={audio} autoPlay />
    <div className="nuance-heading">
      <strong><span className="nuance-dot" />{name} · Live</strong>
      <button type="button" className="nuance-end" onClick={close}>{idle ? 'Close' : 'End call'}</button>
    </div>
    <div role="status" className="nuance-status">{error || status || (!desktop ? 'Open the updated desktop app.' : !profile ? 'Set up your Nuance key in Agent settings.' :
      idle ? characterLabel(profile.personaId) + ' · Up to 5 min on Nuance credits' : 'Live · ' + characterLabel(profile.personaId))}</div>
    {!idle && blockedDevice && /Mac|Windows/i.test(navigator.userAgent) && <button type="button" onClick={() => {
      const settings = blockedDevice === 'camera' ? window.automniaDesktop?.openCameraSettings : window.automniaDesktop?.openMicrophoneSettings
      void settings?.().catch(() => setStatus('Open privacy settings from your system menu.'))
    }}>Open {blockedDevice} settings</button>}
    {idle && desktop && profile && <div className="nuance-worker">
      <label>Agent mode
        <select value={scope} onChange={e => setScope(e.target.value)}>
          <option value="solo">Regular · My configured model</option>
          <option value="*">Orchestration · All workers ({workers.length}, including new agents) + schedules</option>
          <option value="">Conversation only</option>
          {workers.map(a => <option value={'worker:' + a.id} key={a.id}>{a.name} · {a.id} · {a.role}</option>)}
        </select>
      </label>
      {trackChat && <>
        <div className="nuance-access" data-auto={access}>
          {access === undefined ? 'Checking permissions…' : access ? 'Full Access · Automatic actions' : 'Review actions before running'}
        </div>
        <details className="nuance-sharing">
          <summary>{share ? 'Sharing replies & full paths' : 'Sharing status only'}</summary>
          {scope !== 'solo' && <label><input type="checkbox" checked={followChat} onChange={e => setFollowChat(e.target.checked)} /> Follow team chats</label>}
          <label><input type="checkbox" checked={share} onChange={e => setShare(e.target.checked)} /> Share reply excerpts and workspace paths</label>
          <small>Workers use their own permissions and credits. Assigned tasks can continue after the call.</small>
        </details>
      </>}
    </div>}
    {phase === 'live' && (!!selected.length || !!reports.length) && <div className="nuance-team">
      <div className="nuance-heading"><strong>{selected.length ? 'Team activity' : 'Agent Chat'}</strong>
        {!!selected.length && <span>{access ? 'Auto-assign' : 'Review'}</span>}</div>
      {!reports.length && !pending && <small>{selected.length === 1 ? 'Ask ' + selected[0].name + ' to take a task.' : 'Ask for a task by agent name.'}</small>}
      {reports.map(row => <details key={row.id} className="nuance-work" data-state={row.state}>
        <summary><b>{row.name}</b><span>{row.detail && row.state === 'Working' ? row.detail : row.state}</span></summary>
        <p>{row.result || row.detail || row.state}</p>
      </details>)}
    </div>}
    {!!pending && <div ref={reviewBox} className="nuance-inbox">
      {reviews.map(proposal => <div key={proposal.id} className="nuance-review">
        <strong>Review · {proposal.name} ({proposal.id})</strong>
        <p>{proposal.task}</p>
        <div className="nuance-links">
          <button type="button" onClick={() => proposal.resolve(false)}>Decline</button>
          <button type="button" onClick={() => proposal.resolve(true)}>Approve</button>
        </div>
      </div>)}
    </div>}
    {phase === 'live' && <>
      <div className="nuance-devices">
        <button type="button" title="Stop the current reply. Worker tasks continue." onClick={() => void call.current?.interrupt().then(() => field.current?.focus()).catch(() => setStatus('Could not interrupt.'))}>Interrupt</button>
        {(['microphone','camera'] as const).map(device =>
          <button type="button" key={device} aria-pressed={devices[device]} disabled={switching || !profile?.[device]}
            title={profile?.[device] ? 'Toggle ' + device : 'Allow ' + device + ' in Agent settings first'}
            onClick={() => void toggle(device)}>{device === 'camera' ? 'Camera' : 'Mic'} {devices[device] ? 'on' : 'off'}</button>)}
        {blocked && <button type="button" onClick={() => void call.current?.enableSound().catch(() => setStatus('Audio blocked.'))}>Play sound</button>}
      </div>
      {(last || caption) && <div className="nuance-transcript">
        {last && <p>You · {last}</p>}
        {caption && <p>{name} · {caption}</p>}
      </div>}
    </>}
    {profile && desktop && <div className="nuance-send">
      <input type="text" autoComplete="off" maxLength={2000} ref={field} aria-label={'Message ' + name}
        value={draft} readOnly={sending || phase === 'connecting'} onChange={e => setDraft(e.target.value)}
        placeholder="Type a message…" />
      <button type="submit" disabled={sending || phase === 'connecting' || (!idle && !draft.trim())}>
        {idle ? draft.trim() ? 'Call & send' : 'Start call' : 'Send'}
      </button>
    </div>}
    <div className="nuance-footer">{idle && <button type="button" onClick={settings}>Agent settings</button>}<small>US crisis support 988</small></div>
  </form>
}
