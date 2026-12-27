import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { animated, useSpring } from '@react-spring/web'
import { useFilter } from '@react-aria/i18n'
import { ArrowDownIcon } from '@phosphor-icons/react/dist/csr/ArrowDown'
import { UI_SETTINGS_APPLIED_EVENT } from '../settings/uiSettings'
import { Button, Dialog, Input } from '../ui'

const motionQuery = '(prefers-reduced-motion: reduce)'

function subscribeMotion(onChange: () => void) {
  const media = window.matchMedia(motionQuery)
  media.addEventListener('change', onChange)
  window.addEventListener(UI_SETTINGS_APPLIED_EVENT, onChange)
  return () => {
    media.removeEventListener('change', onChange)
    window.removeEventListener(UI_SETTINGS_APPLIED_EVENT, onChange)
  }
}

function prefersReducedMotion() {
  return document.documentElement.dataset.duiMotion === 'reduced' || window.matchMedia(motionQuery).matches
}

export function ChatJumpToLatest({ unread, lastCompletion, replyLabel, onJump }: { unread: number; lastCompletion: number; replyLabel: string; onJump: () => void }) {
  const reduced = useSyncExternalStore(subscribeMotion, prefersReducedMotion, () => true)
  const arrow = useRef<SVGSVGElement>(null)
  const replying = Boolean(replyLabel)
  const previous = useRef({ unread: 0, lastCompletion })
  useLayoutEffect(() => {
    const arrived = unread > previous.current.unread || lastCompletion > previous.current.lastCompletion
    previous.current = { unread, lastCompletion }
    if (reduced || (!arrived && !replying)) return
    const bounce = arrow.current?.animate(
      [0, 4, -2, 1, 0].map(y => ({ transform: `translateY(${y}px)` })),
      { duration: replying ? 1050 : 520, iterations: replying ? Infinity : 1, easing: 'ease-in-out' },
    )
    return () => bounce?.cancel()
  }, [lastCompletion, unread, reduced, replying])
  const entrance = useSpring({ from: { opacity: 0, y: 6 }, to: { opacity: 1, y: 0 }, immediate: reduced, config: { tension: 320, friction: 30, clamp: true } })
  return <animated.div className="dy-command-jump-latest" style={entrance} data-reduced-motion={reduced}>
    {replyLabel && <span className="dy-chat-jump-reply" role="status">{replyLabel}</span>}
    <button type="button" className="dy-command-jump-latest__button" onClick={onJump}
      title="Jump to latest messages" aria-label={`Jump to latest messages${unread ? `, ${unread} new` : ''}`}>
      <ArrowDownIcon ref={arrow} size={16} weight="bold" aria-hidden="true" />
      {unread > 0 && <span aria-hidden="true">{unread > 99 ? '99+' : unread}</span>}
    </button>
  </animated.div>
}

export function ChatPromptHistory({ entries, onClose, onInsert }: { entries: string[]; onClose: () => void; onInsert: (text: string) => void }) {
  const [query, setQuery] = useState('')
  const search = useRef<HTMLInputElement>(null)
  const { contains } = useFilter({ sensitivity: 'base' })
  const uniqueEntries = useMemo(() => [...new Set(entries.map((entry) => entry.trim()).filter(Boolean))], [entries])
  const term = query.trim()
  const matches = term ? uniqueEntries.filter((entry) => contains(entry, term)) : uniqueEntries
  useLayoutEffect(() => { search.current?.focus({ preventScroll: true }) }, [])

  return <Dialog open title="Recent prompts" description="Insert a previous prompt into your draft." onClose={onClose} className="dy-chat-recent-dialog">
    <form className="dy-chat-recent-search" onKeyDown={(event) => { if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault() }} onSubmit={(event) => {
      event.preventDefault()
      if (matches.length === 1) onInsert(matches[0])
    }}>
      <Input ref={search} type="search" aria-label="Search recent prompts" placeholder="Search prompts…" value={query} onChange={(event) => setQuery(event.target.value)} />
      {query && <Button size="compact" variant="quiet" onClick={() => { setQuery(''); search.current?.focus() }}>Clear</Button>}
    </form>
    <p className="dy-chat-recent-count" role="status">{matches.length} {matches.length === 1 ? 'prompt' : 'prompts'}{term ? ' found' : ''}</p>
    {!matches.length && <p className="dy-chat-recent-empty">{term ? 'No prompts match your search. Try another phrase or clear the search.' : 'Your sent prompts will appear here, ready to reuse.'}</p>}
    {matches.length > 0 && <ul className="dy-chat-recent-list">
      {matches.map((entry) => <li key={entry}>
        <Button size="compact" variant="quiet" className="dy-chat-recent-item" onClick={() => onInsert(entry)}>
          <span>{entry}</span>
        </Button>
      </li>)}
    </ul>}
  </Dialog>
}
