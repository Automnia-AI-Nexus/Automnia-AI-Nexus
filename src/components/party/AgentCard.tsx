import './agent-terminal.css'
import { MinusCircleIcon } from '@phosphor-icons/react/dist/csr/MinusCircle'
import { PlusCircleIcon } from '@phosphor-icons/react/dist/csr/PlusCircle'
import { ChatCircleIcon } from '@phosphor-icons/react/dist/csr/ChatCircle'
import { PencilSimpleIcon } from '@phosphor-icons/react/dist/csr/PencilSimple'
import { durationLabel } from '../settings/durationInput'
import { NuanceSession } from '../nuance/session'
import { useLiveProfile } from '../nuance/profile'
import { cardWork, type AgentCardActivityStatus, type CardWork } from '../../store/agentActivitySelector'
import { AgentCardWork, AgentQuickMessage, type QuickMessageProps } from './AgentCardWork'
import { createPortal, flushSync } from 'react-dom'
import { lazy, Suspense, memo, useContext, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import type { OpenClawAgent } from '../../types/nexus'
import { useNexusStore } from '../../store/nexusStore'
import { agentPortraitSrc } from '../../utils/portrait'
import { describeAgentModel } from '../../utils/agentModelDisplay'
import type { AgentCardTheme } from '../settings/workspaceSettings'

const AgentTerminal = lazy(() => import('./AgentTerminal'))

function portraitSrcForAgent(agent: OpenClawAgent) {
  return agentPortraitSrc(agent.id, agent.portrait)
}

interface AgentCardProps extends QuickMessageProps {
  agent: OpenClawAgent
  onOpenUnread?: () => void
  isSelected: boolean
  slotNumber?: number | null
  partyIndex?: number | null
  inParty?: boolean
  isBusy?: boolean
  missionRunning?: boolean
  cardTheme: AgentCardTheme
  displayMode?: 'grid8' | 'grid10' | 'list'
  activityStatus?: AgentCardActivityStatus
  externalWork?: CardWork
  quickOpen: boolean
  isPinned?: boolean
  onTogglePinned?: (agentId: string) => void
}

function useCardTilt(enabled: boolean) {
  const frame = useRef(0)
  const reset = (card?: HTMLDivElement) => {
    cancelAnimationFrame(frame.current)
    frame.current = 0
    card?.removeAttribute('data-tilting')
    card?.style.removeProperty('--agent-card-rotate-x')
    card?.style.removeProperty('--agent-card-rotate-y')
  }
  useEffect(() => () => cancelAnimationFrame(frame.current), [])
  const move = (event: ReactPointerEvent<HTMLDivElement>) => {
    const card = event.currentTarget
    if (!enabled || event.buttons || event.pointerType === 'touch' ||
      document.documentElement.hasAttribute('data-thermal-pressure') || document.documentElement.dataset.duiMotion === 'reduced') {
      if (frame.current || card.dataset.tilting) reset(card)
      return
    }
    if (frame.current) return
    const { clientX, clientY } = event
    frame.current = requestAnimationFrame(() => {
      frame.current = 0
      if (!card.isConnected || matchMedia('(prefers-reduced-motion: reduce)').matches) return
      const rect = card.getBoundingClientRect()
      if (!rect.width || !rect.height) return
      const angle = (n: number) => Math.max(-1.15, Math.min(1.15, n * 2.3)).toFixed(2) + 'deg'
      card.style.setProperty('--agent-card-rotate-x', angle(.5 - (clientY - rect.top) / rect.height))
      card.style.setProperty('--agent-card-rotate-y', angle((clientX - rect.left) / rect.width - .5))
      card.dataset.tilting = 'true'
    })
  }
  return { move, reset }
}

export const AgentCard = memo(function AgentCard({ agent, onOpenUnread, isSelected, slotNumber, partyIndex, inParty, isBusy = false, missionRunning, cardTheme, displayMode = 'grid8', activityStatus, externalWork, quickOpen, onQuickChange, drafts, isPinned = false, onTogglePinned }: AgentCardProps) {
  const selectAgent = useNexusStore((s) => s.selectAgent)
  const togglePartyMember = useNexusStore((s) => s.togglePartyMember)
  const partyFull = useNexusStore((s) => s.activePartyIds.length >= 6)
  const openEditor = useNexusStore((s) => s.openEditor)
  const [failedPortraitSrc, setFailedPortraitSrc] = useState<string | null>(null)

  const live = useLiveProfile(agent.id, agent.className)
  const { active, anchor, open: openSession } = useContext(NuanceSession)
  const showCall = active === agent.id
  const otherCall = live.enabled && !!active && !showCall
  const listMode = displayMode === 'list'
  const work = cardWork(activityStatus, isBusy, externalWork)
  const openReply = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    onOpenUnread?.()
    window.dispatchEvent(new CustomEvent('automnia:navigate', { detail: 'command-console' }))
  }
  const activity = onOpenUnread && !isBusy && !activityStatus ? <button type="button" className="registry-reply" aria-label={`Open unread reply from ${agent.name}`}
      onClick={openReply} disabled={otherCall} title={work ? work.source + ' · ' + work.action : undefined}>New reply</button>
    : work && <AgentCardWork key={work.source} name={agent.name} work={work} />
  const inP = Boolean(inParty)
  const displaySlot = slotNumber ?? (partyIndex != null ? partyIndex + 1 : 0)
  const portraitSrc = portraitSrcForAgent(agent)
  const showPortrait = Boolean(portraitSrc && failedPortraitSrc !== portraitSrc)

  const handleDragStart = (event: React.DragEvent) => {
    event.dataTransfer.setData('text/agent-id', agent.id)
    if (inP && partyIndex != null) {
      event.dataTransfer.setData('text/party-index', String(partyIndex))
    }
    event.dataTransfer.effectAllowed = 'copyMove'
  }

  const handleCardClick = (event: React.MouseEvent<HTMLDivElement>) => {
    // A double click emits two click events. Treat it as one selection action;
    // party membership is controlled by the explicit Deploy/Remove button.
    if (event.detail > 1) return
    selectAgent(agent.id, { toggle: true })
  }

  const openQuickMessage = () => {
    selectAgent(agent.id)
    if (!showCall) onQuickChange(agent.id)
  }

  const [terminal, setTerminal] = useState(false)
  const flipping = useRef(false)
  const [menu, setMenu] = useState<{ x: number; y: number }>()
  const pending = useRef<{ timer: number; x: number; y: number } | null>(null)
  const face = useRef<HTMLDivElement>(null)
  const flip = () => {
    setMenu(undefined)
    const card = face.current
    if (!card || showCall || flipping.current) return
    const turn = () => {
      if (!card.isConnected) return
      flushSync(() => setTerminal(!terminal))
      if (terminal) card.focus({ preventScroll: true })
    }
    if (document.documentElement.dataset.duiMotion === 'reduced' || matchMedia('(prefers-reduced-motion: reduce)').matches) return turn()
    flipping.current = true
    // Swap faces edge-on. The front remains in flow to preserve grid and list geometry.
    const edge = terminal ? -90 : 90
    const rotate = (from: number, to: number, easing: string) => card.animate(
      [{ rotate: 'y ' + from + 'deg' }, { rotate: 'y ' + to + 'deg' }], { duration: 165, easing },
    ).finished
    void rotate(0, edge, 'ease-in').then(() => {
      if (!card.isConnected) return
      turn()
      return rotate(-edge, 0, 'ease-out')
    }).catch(() => { /* detached card */ }).finally(() => { flipping.current = false })
  }
  useEffect(() => () => window.clearTimeout(pending.current?.timer), [])
  const handleContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!terminal && (e.target as HTMLElement).closest('form, input, textarea')) return
    e.preventDefault()
    const { clientX: x, clientY: y } = e
    const last = pending.current
    if (last) {
      window.clearTimeout(last.timer)
      pending.current = null
      if (Math.hypot(last.x - x, last.y - y) < 12) return flip()
    }
    pending.current = { x, y, timer: window.setTimeout(() => {
      pending.current = null
      if (!terminal && face.current?.isConnected) setMenu({ x, y })
    }, 350) }
  }

  const simpleMode = displayMode === 'grid8'
  const denseMode = displayMode === 'grid10'
  const compactMode = displayMode === 'grid8' || denseMode
  const cardMinHeight = listMode ? 'min-h-[124px]' : denseMode ? 'min-h-[360px]' : compactMode ? 'min-h-[310px]' : 'min-h-[390px]'
  const skillCount = agent.unlockedSkills.length
  const heartbeatMs = agent.heartbeat?.tickIntervalMs || 0
  const configuredModelDisplay = describeAgentModel(agent.model?.primary)
  const modelDisplay = describeAgentModel(agent.effectiveModel?.primary || agent.model?.primary)
  const routeDiffersFromConfigured = Boolean(
    agent.effectiveModel?.primary
    && agent.model?.primary
    && agent.effectiveModel.primary.trim().toLowerCase() !== agent.model.primary.trim().toLowerCase(),
  )
  const modelTitle = routeDiffersFromConfigured
    ? `${modelDisplay.cardLabel} · active route (configured: ${configuredModelDisplay.cardLabel})`
    : modelDisplay.title
  const listDetailItems = [
    { label: 'Provider', value: modelDisplay.providerLabel },
    { label: 'Model', value: modelDisplay.modelLabel },
    { label: 'Timing', value: heartbeatMs > 0 ? durationLabel(heartbeatMs) : 'off' },
    { label: 'Skills', value: String(skillCount) },
    { label: 'Sandbox', value: agent.sandbox?.mode || 'default' },
  ]
  const detailItems = denseMode ? [
    { label: 'Model', value: modelDisplay.cardLabel },
    { label: 'Thinking', value: agent.runtimePolicy?.thinkingDefault || 'off' },
    { label: 'Heartbeat', value: heartbeatMs > 0 ? durationLabel(heartbeatMs) : 'off' },
    { label: 'Skills', value: String(skillCount) },
    { label: 'Sandbox', value: agent.sandbox?.mode || 'default' },
    { label: 'Fallbacks', value: String(agent.model?.fallbacks?.length || 0) },
  ] : []

  const tilt = useCardTilt(!listMode && !terminal)
  return (<>
    <div ref={face}
      onPointerMove={tilt.move}
      onPointerLeave={event => tilt.reset(event.currentTarget)}
      onPointerCancel={event => tilt.reset(event.currentTarget)}
      onPointerDown={event => tilt.reset(event.currentTarget)}
      data-agent-card="true"
      data-agent-id={agent.id}
      data-agent-rarity={agent.rarity || 'common'}
      data-agent-card-theme={cardTheme}
      data-agent-display-mode={displayMode}
      data-agent-in-party={inP ? 'true' : 'false'}
      data-agent-running={work ? 'true' : 'false'}
      data-agent-activity={work?.kind || 'idle'}
      data-agent-pinned={isPinned ? 'true' : 'false'}
      data-agent-selected={isSelected ? 'true' : 'false'}
      data-agent-model-label={modelDisplay.cardLabel}
      data-agent-configured-model-label={configuredModelDisplay.cardLabel}
      data-agent-model-provider={modelDisplay.providerLabel}
      role="group"
      data-terminal-open={terminal}
      tabIndex={terminal ? -1 : 0}
      aria-label={`${agent.name}, ${agent.role}. ${modelDisplay.cardLabel}${routeDiffersFromConfigured ? ` active route; configured model is ${configuredModelDisplay.cardLabel}` : ''}. ${isPinned ? 'Pinned favorite.' : ''} ${inP ? `In party slot ${displaySlot}.` : 'Not in party.'} ${isSelected ? 'Selected for Agent Chat.' : 'Not selected for Agent Chat.'}`}
      aria-description="Double-click for a quick message. Right-click for options or double right-click for the terminal."
      aria-keyshortcuts="Shift+Enter Shift+F10"
      draggable={!terminal && !missionRunning && !quickOpen && !showCall}
      onDragStart={handleDragStart}
      onClick={terminal ? undefined : handleCardClick}
      onDoubleClick={event => {
        if (!terminal && event.button === 0 && !(event.target as Element).closest('button, form')) openQuickMessage()
      }}
      onKeyDown={(event) => {
        if (terminal) return
        if (event.target === event.currentTarget && (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) {
          event.preventDefault()
          const { left, top } = event.currentTarget.getBoundingClientRect()
          setMenu({ x: left + 16, y: top + 16 })
          return
        }
        if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return
        event.preventDefault()
        if (event.key === 'Enter' && event.shiftKey) return openQuickMessage()
        selectAgent(agent.id, { toggle: true })
      }}
      onContextMenu={handleContextMenu}
      className={[
        'agent-card-shell agent-card-pro agent-card-3d agent-card-modern relative flex h-full cursor-pointer border p-0 select-none overflow-visible',
        listMode ? 'flex-row' : 'flex-col',
        cardMinHeight,
        'border-white/[0.12] bg-[#101214]',
        isSelected ? 'ring-2 ring-amber-300/55 !border-amber-200/60 z-10' : '',
      ].join(' ')}
    >
      <div inert={terminal} className={listMode ? 'agent-card-media-wrap relative z-10 w-[136px] shrink-0 p-3 pr-0' : denseMode ? 'agent-card-media-wrap relative z-10 px-3 pt-3' : compactMode ? 'agent-card-media-wrap relative z-10 px-3.5 pt-3.5' : 'agent-card-media-wrap relative z-10 px-4 pt-4'}>
        <div className={[
          'agent-card-media relative w-full overflow-hidden border border-white/[0.08]',
          listMode ? 'h-full min-h-[124px]' : denseMode ? 'aspect-[16/11]' : compactMode ? 'aspect-[16/11]' : 'aspect-[16/10]',
          'portrait-stage', showPortrait ? '' : 'agent-card-media--empty',
        ].join(' ')}>
          {showPortrait ? (
            <div className="relative h-full w-full bg-slate-950">
              <img
                src={portraitSrc}
                alt={agent.name}
                className="agent-card-portrait-img h-full w-full object-cover"
                style={{ '--agent-portrait-focus': `center ${agent.portraitFocusY ?? 38}%` } as React.CSSProperties}
                loading="lazy"
                onError={() => setFailedPortraitSrc(portraitSrc || null)}
              />
            </div>
          ) : (
            <img className="agent-card-emblem" src="/brand/automnia-ai-nexus-emblem-v2.png" alt="" draggable={false} />
          )}

          <div className="agent-card-portrait-shade" aria-hidden="true" />
          <div className="agent-card-media-top absolute left-3 right-3 top-3 z-20 flex items-start justify-between gap-2">
            {onTogglePinned && (
              <button
                type="button"
                data-agent-pin-toggle={agent.id}
                aria-label={isPinned ? `Unpin ${agent.name}` : `Pin ${agent.name}`}
                aria-pressed={isPinned}
                title={isPinned ? 'Remove from pinned agents' : 'Pin this agent'}
                onClick={(event) => { event.stopPropagation(); onTogglePinned(agent.id) }}
                className="dy-agent-star inline-flex size-8 shrink-0 items-center justify-center transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-200"
              >
                <svg aria-hidden="true" viewBox="0 0 24 24" fill={isPinned ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="size-4">
                  <path d="m12 3 2.75 5.58 6.16.9-4.45 4.34 1.05 6.13L12 17.06l-5.51 2.9 1.05-6.14L3.1 9.48l6.15-.9L12 3Z" />
                </svg>
              </button>
            )}
            {!listMode && !showCall && activity}
          </div>
        </div>
      </div>

      {showCall && <div className="nuance-anchor" ref={anchor} />}
      {/* Keep the grid's natural size during a call, without exposing the covered controls. */}
      {(!showCall || !listMode) && <div inert={showCall || terminal} className={listMode ? 'agent-card-body relative z-10 flex min-w-0 flex-1 flex-col p-3' : denseMode ? 'agent-card-body relative z-10 flex flex-1 flex-col p-3 pt-2.5' : compactMode ? 'agent-card-body relative z-10 flex flex-1 flex-col p-3.5 pt-3' : 'agent-card-body relative z-10 flex flex-1 flex-col p-4 pt-3.5'}>
        <div className="agent-card-heading mb-3 flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h3 title={agent.name} className={`agent-card-name mt-1.5 ${listMode ? 'truncate' : 'line-clamp-2'} text-[18px] font-black leading-tight text-slate-50`}>
              {agent.name}
            </h3>
            <p
              className="agent-card-role mt-1 min-w-0 truncate text-[11px] font-semibold leading-snug text-white/72"
              title={agent.role}
              aria-label={`Role: ${agent.role}`}
            >
              {agent.role}
            </p>
          </div>
        </div>

        {listMode && (
          <div className="agent-card-list-details" aria-label="Agent runtime and configuration summary">
            {listDetailItems.map((item) => (
              <div key={item.label} data-field={item.label}>
                <span>{item.label}</span>
                <strong className={item.label === 'Model' ? 'agent-card-model-value' : undefined} title={item.value}>{item.value}</strong>
              </div>
            ))}
          </div>
        )}

        {simpleMode && (
          <div className="agent-card-simple-meta" aria-label="Agent model and runtime summary">
            <div className="agent-card-simple-meta__model" title={modelTitle}>
              <span>Model</span>
              <strong className="agent-card-model-value" title={modelTitle}>{modelDisplay.cardLabel}</strong>
              {routeDiffersFromConfigured && (
                <small className="mt-0.5 block truncate text-[9px] font-semibold text-white/55" title={`Configured model: ${configuredModelDisplay.cardLabel}`}>
                  Selected: {configuredModelDisplay.cardLabel}
                </small>
              )}
            </div>
            <div className="agent-card-simple-meta__tools" title={`${skillCount} enabled skills`}>
              <span>Skills</span>
              <strong>{skillCount}</strong>
            </div>
          </div>
        )}

        {denseMode && (
          <div className="agent-card-details" aria-label="Detailed agent configuration">
            {detailItems.map((item) => (
              <div key={item.label} data-field={item.label}>
                <span>{item.label}</span>
                <strong className={item.label === 'Model' ? 'agent-card-model-value' : undefined} title={item.value}>{item.value}</strong>
              </div>
            ))}
          </div>
        )}

        {listMode && activity}
        {quickOpen && !showCall ? (
          <AgentQuickMessage id={agent.id} name={agent.name} drafts={drafts} onQuickChange={onQuickChange} />
        ) : (
          <div className="agent-card-actions mt-auto grid grid-cols-[minmax(0,1fr)_auto_auto] gap-2 border-t border-white/[0.07] pt-3">
            <button
              type="button"
              aria-label={inP ? `Remove ${agent.name} from active party` : `Deploy ${agent.name} to active party`}
              onClick={(e) => { e.stopPropagation(); togglePartyMember(agent.id) }}
              disabled={!!missionRunning || (!inP && partyFull)}
              title={missionRunning ? 'Party locked during active mission' : !inP && partyFull ? 'All six party slots are occupied' : inP ? 'Remove from active party' : 'Add to active party'}
              className="agent-card-action-primary inline-flex items-center justify-center gap-1.5 border px-3 py-2 text-[9px] font-black uppercase leading-none transition-all duration-200 disabled:cursor-not-allowed disabled:opacity-30"
            >
              {listMode ? (inP ? <MinusCircleIcon size={18} aria-hidden="true" /> : <PlusCircleIcon size={18} aria-hidden="true" />) : <>
                <span aria-hidden="true" className="agent-card-action-icon">{inP ? '-' : '+'}</span>
                {inP ? 'Remove' : 'Deploy'}
              </>}
            </button>
            <button
              type="button"
              aria-label={live.enabled ? `Start Live with ${agent.name}` : `Chat with ${agent.name}`}
              disabled={otherCall}
              title={otherCall ? 'End the current call first' : live.enabled ? 'Open Nuance Live' : 'Open Command Console'}
              onClick={(event) => {
                event.stopPropagation()
                if (live.enabled) { selectAgent(agent.id); onQuickChange(null); return openSession(agent.id) }
                if (onOpenUnread) return openReply(event)
                selectAgent(agent.id)
                window.dispatchEvent(new CustomEvent('automnia:navigate', { detail: 'command-console' }))
              }}
              className={`agent-card-action-chat inline-flex items-center justify-center border transition-colors ${isSelected ? 'is-selected' : ''}`}
            >
              {listMode ? <ChatCircleIcon size={18} aria-hidden="true" /> : live.enabled ? 'Live' : 'Chat'}
            </button>
            {!listMode ? (
              <button
                type="button"
                aria-label={`Edit ${agent.name}`}
                onClick={(e) => { e.stopPropagation(); openEditor(agent.id) }}
                className="agent-card-action-secondary inline-flex items-center justify-center border px-3 py-2 text-[9px] font-black uppercase leading-none transition-all duration-200"
                title="Configure agent"
              >
                Edit
              </button>
            ) : (
              <button
                type="button"
                aria-label={`Edit ${agent.name}`}
                title={`Edit ${agent.name}`}
                onClick={(e) => { e.stopPropagation(); openEditor(agent.id) }}
                className="agent-card-list-edit agent-card-action-secondary inline-flex items-center justify-center gap-1.5 border px-2.5 py-2 text-[9px] font-black uppercase leading-none transition-all duration-200"
              >
                <PencilSimpleIcon size={18} aria-hidden="true" />
              </button>
            )}
          </div>
        )}
      </div>}
      {terminal && <Suspense fallback={<div className="agent-tty">Loading terminal…</div>}>
        <AgentTerminal agent={agent} close={flip} settings={() => openEditor(agent.id)} />
      </Suspense>}
    </div>
    {menu && createPortal(<div className="registry-menu-layer" onClick={() => setMenu(undefined)}
      onContextMenu={e => { e.preventDefault(); setMenu(undefined) }} onKeyDown={e => {
        if (e.key === 'Escape') { e.stopPropagation(); setMenu(undefined); face.current?.focus() }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault()
          const items = Array.from(e.currentTarget.querySelectorAll('button:enabled'))
          const index = items.indexOf(e.target as Element)
          ;(items[(index + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length] as HTMLButtonElement)?.focus()
        }
      }}>
      <div className="registry-menu" role="menu" aria-label={agent.name} style={{ left: Math.max(8, Math.min(menu.x, innerWidth - 210)), top: Math.max(8, Math.min(menu.y, innerHeight - 150)) }}
        onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setMenu(undefined) }}>
        <button type="button" role="menuitem" autoFocus onClick={flip} disabled={showCall}>Flip to terminal</button>
        <button type="button" role="menuitem" onClick={openQuickMessage} disabled={showCall}>Quick message</button>
        <button type="button" role="menuitem" onClick={() => openEditor(agent.id)}>Edit settings</button>
      </div>
    </div>, document.body)}

  </>
  )
})
