import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { MagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlass'
import { XIcon } from '@phosphor-icons/react/dist/csr/X'
import { animated, useSpring } from '@react-spring/web'
import { UI_SETTINGS_APPLIED_EVENT } from '../settings/uiSettings'
import { useFilter } from '@react-aria/i18n'
import { quickLinksPosition } from './quickLinksPosition'
import type { HelpNavigationTarget } from '../help/HelpAssistantPanel'

const links: { label: string; keywords: string; target: HelpNavigationTarget }[] = [
  { label: 'Open agents', keywords: 'roster party team', target: 'agents' },
  { label: 'Focus command console', keywords: 'chat prompt message', target: 'command-console' },
  { label: 'Recruit an agent', keywords: 'new create add', target: 'recruit' },
  { label: 'Edit selected agent', keywords: 'profile identity', target: 'agent-editor' },
  { label: 'Choose agent model', keywords: 'provider llm', target: 'agent-editor-model' },
  { label: 'Configure agent heartbeat', keywords: 'interval schedule', target: 'agent-editor-heartbeat' },
  { label: 'Open missions', keywords: 'launch objective team', target: 'missions' },
  { label: 'Open calendar', keywords: 'schedules events agenda', target: 'calendar' },
  { label: 'Open monitor', keywords: 'logs runs reports activity', target: 'monitor' },
  { label: 'Manage plugins', keywords: 'extensions integrations', target: 'plugins' },
  { label: 'Configure Telegram', keywords: 'channel chat bot', target: 'plugins-telegram' },
  { label: 'Account settings', keywords: 'license credits authentication', target: 'settings-account' },
  { label: 'Appearance settings', keywords: 'theme contrast text size', target: 'settings-appearance' },
  { label: 'Workspace settings', keywords: 'layout console', target: 'settings-workspace' },
  { label: 'Voice settings', keywords: 'microphone speech recording', target: 'settings-voice' },
  { label: 'Mission settings', keywords: 'defaults schedule', target: 'settings-missions' },
  { label: 'Agent settings', keywords: 'runtime policies', target: 'settings-agents' },
  { label: 'Data settings', keywords: 'backup import export preferences', target: 'settings-data' },
]

type QuickLinksMenuProps = {
  onClose: () => void
  onNavigate: (target: HelpNavigationTarget) => void
  placement?: 'anchored' | 'fixed'
  anchorId?: string
}

function subscribeMotion(callback: () => void) {
  const media = window.matchMedia('(prefers-reduced-motion: reduce)')
  media.addEventListener('change', callback)
  window.addEventListener(UI_SETTINGS_APPLIED_EVENT, callback)
  return () => { media.removeEventListener('change', callback); window.removeEventListener(UI_SETTINGS_APPLIED_EVENT, callback) }
}
function reducedMotion() { return document.documentElement.dataset.duiMotion === 'reduced' || window.matchMedia('(prefers-reduced-motion: reduce)').matches }
function serverMotion() { return true }

function findTrigger(id: string) {
  const trigger = document.getElementById(id)
  if (trigger?.getClientRects().length) return trigger
  return Array.from(document.querySelectorAll<HTMLElement>('.au-history-toggle,.au-history-phone'))
    .find(button => button.getClientRects().length)
}

export function QuickLinksMenu({ onClose, onNavigate, placement = 'anchored', anchorId = 'nexus-quick-links-trigger' }: QuickLinksMenuProps) {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [anchorPosition, setAnchorPosition] = useState<{ top: number; right: number; maxHeight: number } | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const clear = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const revealSelection = useRef(false)
  const listId = useId()
  const motionReduced = useSyncExternalStore(subscribeMotion, reducedMotion, serverMotion)
  const { contains } = useFilter({ sensitivity: 'base' })
  const entrance = useSpring({ from: { opacity: 0, transform: 'translateY(-4px)' }, to: { opacity: 1, transform: 'translateY(0px)' }, immediate: motionReduced, config: { tension: 360, friction: 30 } })
  const words = query.trim().split(/\s+/).filter(Boolean)
  const filtered = links.filter((link) => words.every((word) => contains(`${link.label} ${link.keywords}`, word)))
  const selected = Math.min(active, Math.max(0, filtered.length - 1))
  const execute = (target: HelpNavigationTarget) => {
    onClose()
    onNavigate(target)
  }
  const updateQuery = (value: string) => {
    if (list.current) list.current.scrollTop = 0
    setQuery(value)
    setActive(0)
  }

  useLayoutEffect(() => {
    document.dispatchEvent(new Event('automnia:dialog-popovers-changed'))
    return () => { queueMicrotask(() => document.dispatchEvent(new Event('automnia:dialog-popovers-changed'))) }
  }, [])

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      document.dispatchEvent(new Event('automnia:dialog-popovers-changed'))
      input.current?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [])

  useEffect(() => {
    if (placement !== 'anchored') return
    const positionMenu = () => {
      const anchor = findTrigger(anchorId)
      if (!anchor) return
      const rect = anchor.getBoundingClientRect()
      const position = quickLinksPosition(rect, window.innerWidth, window.innerHeight, menu.current?.offsetWidth || 320, menu.current?.scrollHeight || 544)
      setAnchorPosition((current) => current && current.top === position.top && current.right === position.right && current.maxHeight === position.maxHeight ? current : position)
    }
    positionMenu()
    const observer = new ResizeObserver(positionMenu)
    const trigger = document.getElementById(anchorId)
    const panel = trigger?.closest('aside')
    if (panel) observer.observe(panel)
    if (menu.current) observer.observe(menu.current)
    window.addEventListener('resize', positionMenu)
    document.addEventListener('scroll', positionMenu, true)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', positionMenu)
      document.removeEventListener('scroll', positionMenu, true)
    }
  }, [anchorId, placement, query])

  useEffect(() => {
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('[data-quick-links-root], [data-quick-links-menu]')) return
      onClose()
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return
      event.preventDefault()
      onClose()
      requestAnimationFrame(() => findTrigger(anchorId)?.focus({ preventScroll: true }))
    }
    document.addEventListener('pointerdown', closeOnOutsidePointer)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePointer)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [anchorId, onClose])

  useLayoutEffect(() => {
    if (!revealSelection.current) return
    revealSelection.current = false
    const option = document.getElementById(`${listId}-${selected}`)
    const viewport = list.current
    if (!option || !viewport) return
    const bounds = viewport.getBoundingClientRect()
    const row = option.getBoundingClientRect()
    if (row.top < bounds.top) viewport.scrollTop += row.top - bounds.top
    else if (row.bottom > bounds.bottom) viewport.scrollTop += row.bottom - bounds.bottom
  }, [listId, selected])

  const content = (
    <animated.div
      ref={menu}
      id="quick-links-menu"
      data-quick-links-menu
      role="dialog"
      aria-label="Quick links"
      style={{ ...entrance, ...(placement === 'anchored' && anchorPosition ? anchorPosition : {}) }}
      className="au-glass-menu fixed right-4 top-20 z-[9999] flex max-h-[min(70dvh,34rem)] w-80 max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-xl border border-white/10 bg-[#1b1e21] shadow-2xl shadow-black/50"
      onKeyDown={(event) => {
        if (event.key !== 'Tab' || (clear.current && (event.shiftKey ? event.target === clear.current : event.target === input.current))) return
        event.preventDefault()
        onClose()
        requestAnimationFrame(() => findTrigger(anchorId)?.focus({ preventScroll: true }))
      }}
    >
      <div className="border-b border-white/[0.08] px-3 pb-3 pt-3">
        <div className="mb-2 flex items-center justify-between gap-3">
          <h2 className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-200">Quick Links</h2>
          <span className="text-[11px] text-slate-400">Ctrl/⌘ K</span>
        </div>
        <div className="relative">
        <MagnifyingGlassIcon size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <input
          ref={input}
          role="combobox"
          aria-label="Search quick links"
          aria-autocomplete="list"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={filtered.length ? `${listId}-${selected}` : undefined}
          value={query}
          onChange={(event) => updateQuery(event.target.value)}
          className="w-full rounded-lg border border-white/10 bg-black/20 py-2 pl-9 pr-10 text-[13px] text-slate-100 placeholder:text-slate-500 focus-visible:border-cyan-300/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-200"
          placeholder="Search links..."
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return
            if ((event.key === 'Home' || event.key === 'End') && !query && filtered.length) {
              event.preventDefault()
              revealSelection.current = true
              setActive(event.key === 'Home' ? 0 : filtered.length - 1)
            } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              if (filtered.length > 1) {
                revealSelection.current = true
                setActive((selected + (event.key === 'ArrowDown' ? 1 : -1) + filtered.length) % filtered.length)
              }
            } else if (event.key === 'Enter' && filtered[selected]) {
              event.preventDefault()
              if (!event.repeat) execute(filtered[selected].target)
            }
          }}
        />
        {query && <button ref={clear} type="button" aria-label="Clear quick links search" onClick={() => { updateQuery(''); input.current?.focus({ preventScroll: true }) }} className="absolute right-1 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-md text-slate-400 hover:bg-white/5 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-200"><XIcon size={14} weight="bold" aria-hidden="true" /></button>}
        </div>
        <p role="status" aria-live="polite" className="mt-2 text-[11px] text-slate-400">{filtered.length} {filtered.length === 1 ? 'result' : 'results'}</p>
      </div>
      <div ref={list} id={listId} role="listbox" aria-label="Quick links" className="min-h-0 overflow-y-auto overscroll-contain p-1.5">
        {filtered.map((link, index) => (
          <div
            key={link.target}
            id={`${listId}-${index}`}
            role="option"
            aria-selected={index === selected}
            className={`cursor-pointer rounded-lg px-3 py-2.5 text-[13px] transition-colors ${index === selected ? 'bg-cyan-300/10 text-cyan-50' : 'text-slate-300 hover:bg-white/[0.05] hover:text-white'}`}
            onMouseDown={(event) => event.preventDefault()}
            onMouseMove={() => setActive(index)}
            onClick={() => execute(link.target)}
          >
            {link.label}
          </div>
        ))}
      </div>
      {!filtered.length && <p className="px-4 py-4 text-[13px] text-slate-400">No quick links match that search. Clear the search to see all links.</p>}
    </animated.div>
  )
  const fullscreenPanel = typeof document === 'undefined' ? null : document.querySelector<HTMLElement>('[data-chat-fullscreen="true"]')
  const anchor = typeof document === 'undefined' ? null : document.getElementById(anchorId)
  return fullscreenPanel && anchor && fullscreenPanel.contains(anchor) ? createPortal(content, document.body) : content
}
