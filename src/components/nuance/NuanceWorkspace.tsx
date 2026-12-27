import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useNexusStore } from '../../store/nexusStore'
import type { OpenClawAgent } from '../../types/nexus'
import { agentPortraitSrc } from '../../utils/portrait'
import './nuance.css'
import { useLiveProfile } from './profile'
import { NuanceSession } from './session'
import { attachDockControls } from './dock'

const NuancePanel = lazy(async () => ({ default: (await import('./NuancePanel')).NuancePanel }))

function Session({ agent, close }: { agent: OpenClawAgent; close: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const live = useLiveProfile(agent.id, agent.className)
  const portrait = agentPortraitSrc(agent.id, agent.portrait)
  return <>
    <div className="nuance-stage">
      {portrait && <img className="nuance-call-cover" alt="" src={portrait} key={portrait} draggable={false}
        onError={e => { e.currentTarget.hidden = true }} style={{ objectPosition: `center ${agent.portraitFocusY ?? 50}%` }} />}
      <video ref={video} className="nuance-portrait" muted playsInline autoPlay
        onPlaying={e => { e.currentTarget.style.opacity = '1' }}
        onEmptied={e => { e.currentTarget.style.opacity = '0' }}
        aria-label="Live Nuance AI video" />
    </div>
    <Suspense fallback={<span role="status">Opening Nuance…</span>}>
      <NuancePanel id={agent.id} name={agent.name} video={video}
        profile={live.profile} error={live.error} close={close}
        settings={() => {
          close()
          window.dispatchEvent(new CustomEvent('automnia:navigate', { detail: { target: 'settings-nuance', agentId: agent.id } }))
        }} />
    </Suspense>
    <div className="nuance-resize" data-edge="left" title="Resize call" />
    <div className="nuance-resize" data-edge="right" title="Resize call" />
  </>
}

// Keep one portal target for the entire call. Switching React portal targets
// remounts the media elements and disconnects even a call that's still joining.
export function NuanceWorkspace({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<string | null>(null)
  const agent = useNexusStore(s => active ? s.agents.find(a => a.id === active) : undefined)
  const dock = useRef<HTMLDivElement>(null)
  const [host] = useState(() => typeof document === 'undefined' ? null :
    Object.assign(document.createElement('div'), { className: 'nuance-session' }))
  const anchor = useCallback((element: HTMLDivElement | null) => {
    const parent = element ?? dock.current
    if (!host || !parent || host.parentElement === parent) return
    if (host.isConnected && parent.isConnected && 'moveBefore' in parent && typeof parent.moveBefore === 'function') parent.moveBefore(host, null)
    else parent.appendChild(host)
  }, [host])
  const context = useMemo(() => ({
    active, anchor, open: (id: string) => setActive(current => current ?? id),
  }), [active, anchor])
  useEffect(() => {
    if (!active) host?.remove()
    else if (dock.current) return attachDockControls(dock.current)
  }, [active, host])
  if (active && !agent) setActive(null)
  return <NuanceSession.Provider value={context}>
    <div className="nuance-dock" ref={dock} />
    {children}
    {host && agent && createPortal(<Session key={agent.id} agent={agent} close={() => setActive(null)} />, host)}
  </NuanceSession.Provider>
}
