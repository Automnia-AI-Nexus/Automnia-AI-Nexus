import { useEffect, useRef, useState, type RefObject } from 'react'
import type { NuanceCall } from './live'
import type { LiveProfile } from './profile'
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
  const [devices, setDevices] = useState({ microphone: false, camera: false })
  const [switching, setSwitching] = useState(false)
  const [blocked, setBlocked] = useState(false)
  const idle = phase === 'idle'

  useEffect(() => {
    const stop = () => {
      generation.current++
      call.current?.close()
      call.current = null
    }
    function changed(e: Event) {
      if ((e as CustomEvent).detail === id) {
        stop()
        setPhase('idle')
        setStatus('Settings changed. Reconnect to continue.')
      }
    }
    field.current?.focus({ preventScroll: true })
    function visibility() {
      if (document.hidden && call.current) {
        stop()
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
    } catch { setStatus('Unable to send. Your draft is still here.') }
    finally { setSending(false) }
  }

  async function start() {
    if (!desktop || !profile || !idle || call.current) return
    const revision = ++generation.current
    setPhase('connecting')
    setStatus('Connecting…')
    setBlocked(false)
    setDevices({ microphone: false, camera: false })
    setCaption('')
    setLast('')
    try {
      const { NuanceCall } = await import('./live')
      if (revision !== generation.current || !video.current || !audio.current || document.hidden) {
        setPhase('idle')
        return
      }
      audio.current.muted = false
      const current = new NuanceCall(desktop, {
        video: video.current, audio: audio.current,
        status: setStatus, caption: setCaption, soundBlocked: setBlocked,
        hardware: (microphone, camera) => setDevices({ microphone, camera }),
        ready() {
          if (revision !== generation.current) return
          setPhase('live')
          setStatus('')
          if (draft.trim()) void send(draft.trim())
          else field.current?.focus()
        },
        ended(message) {
          if (revision !== generation.current) return
          call.current = null
          setPhase('idle')
          setStatus(message)
          if (video.current) video.current.srcObject = null
          if (audio.current) audio.current.srcObject = null
        },
      })
      call.current = current
      await current.start(id, name)
    } catch {
      call.current?.close()
      setStatus('Could not load the video call. Reopen this card and try again.')
      setPhase('idle')
    }
  }

  async function toggle(device: 'microphone' | 'camera') {
    setSwitching(true)
    try { await call.current?.toggle(device); setStatus('') }
    catch { setStatus('Could not open the ' + device + '. Check system permissions.') }
    finally { setSwitching(false) }
  }

  return <form className="nuance-panel" aria-label={'Nuance call with ' + name}
    onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}
    onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape' && !e.nativeEvent.isComposing) close() }}
    onSubmit={e => { e.preventDefault(); if (idle) void start(); else if (phase === 'live') void send(draft.trim()) }}>
    <audio ref={audio} autoPlay />
    <div className="nuance-heading">
      <strong>{name} · AI</strong>
      <button type="button" className="nuance-end" onClick={close}>{idle ? 'Close' : 'End call'}</button>
    </div>
    <div role="status">{error || status || (!desktop ? 'Open the updated desktop app.' : !profile ? 'Set up your Nuance key in Agent settings.' :
      idle ? 'Mira · Up to 5 min using Nuance credits. Mic and camera off.' : 'Live · Nuance Labs')}</div>
    {idle && <button type="button" onClick={settings}>Agent settings</button>}
    {phase === 'live' && <>
      <div className="nuance-devices">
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
    <small>AI conversation · US crisis support 988</small>
  </form>
}
