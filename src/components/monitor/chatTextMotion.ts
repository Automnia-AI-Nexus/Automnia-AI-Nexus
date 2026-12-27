import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'

const motionQuery = '(prefers-reduced-motion: reduce)'
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null
const noMotionSubscription = () => () => {}

const motionListeners = new Set<() => void>()
let stopListening: (() => void) | undefined

function subscribeMotion(onChange: () => void) {
  motionListeners.add(onChange)
  if (!stopListening) {
    const media = window.matchMedia?.(motionQuery)
    const notify = () => motionListeners.forEach(listener => listener())
    media?.addEventListener('change', notify)
    const observer = new MutationObserver(notify)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-dui-motion'] })
    stopListening = () => {
      media?.removeEventListener('change', notify)
      observer.disconnect()
    }
  }
  return () => {
    motionListeners.delete(onChange)
    if (!motionListeners.size) { stopListening?.(); stopListening = undefined }
  }
}

function reducedMotion() {
  return document.documentElement.dataset.duiMotion === 'reduced' || Boolean(window.matchMedia?.(motionQuery).matches)
}

function useChatReducedMotion(active: boolean) {
  return useSyncExternalStore(active ? subscribeMotion : noMotionSubscription, reducedMotion, () => true)
}

function graphemes(value: string) {
  return segmenter ? Array.from(segmenter.segment(value), (part) => part.segment) : Array.from(value)
}

/** Reveal a newly selected command from its first character, even after a fast result. */
export function useTypedWorkCommand(text: string, animateOnMount: boolean) {
  const reduced = useChatReducedMotion(true)
  const shouldAnimate = useRef(animateOnMount)
  const characters = useMemo(() => graphemes(text), [text])
  const length = characters.length
  const [count, setCount] = useState(() => animateOnMount ? 0 : length)
  useEffect(() => {
    if (!shouldAnimate.current) return
    if (reduced) {
      const sync = window.setTimeout(() => setCount(length), 0)
      return () => window.clearTimeout(sync)
    }
    const started = performance.now()
    const duration = Math.min(2500, Math.max(600, length * 18))
    let frame: number
    const advance = () => {
      const next = Math.min(length, Math.max(1, Math.floor((performance.now() - started) / duration * length)))
      setCount(previous => Math.max(previous, next))
      if (next < length) frame = requestAnimationFrame(advance)
    }
    frame = requestAnimationFrame(advance)
    return () => cancelAnimationFrame(frame)
  }, [length, reduced])
  return reduced ? text : characters.slice(0, count).join('')
}

// Keep only a small tail waiting to be revealed if a provider sends a large burst.
function burstPrefix(value: string) {
  if (value.length <= 200) return ''
  const index = value.length - 160
  if (segmenter) {
    // Segment a bounded tail rather than repeatedly scanning an entire long reply.
    const start = Math.max(0, index - 160)
    const boundary = segmenter.segment(value.slice(start)).containing(index - start)?.index
    return value.slice(0, boundary === undefined ? index : start + boundary)
  }
  const character = value.charCodeAt(index)
  return value.slice(0, character >= 0xdc00 && character <= 0xdfff ? index - 1 : index)
}

/** Smooth irregular provider chunks without delaying a completed response. */
export function useStreamedReplyText(text: string, streaming: boolean) {
  const reduced = useChatReducedMotion(streaming)
  const resume = useRef<(() => void) | null>(null)
  const target = useRef(text)
  const [shown, setShown] = useState(() => streaming && !reduced ? burstPrefix(text) : text)
  const shownRef = useRef(shown)

  useEffect(() => {
    target.current = text
    if (!streaming || reduced) shownRef.current = text
    else resume.current?.()
  }, [text, streaming, reduced])

  useEffect(() => {
    if (!streaming || reduced) return
    let lastTick = performance.now()
    let fraction = 0
    let rate = 76
    const sync = window.setTimeout(() => setShown(shownRef.current), 0)
    let timer: number | undefined
    const tick = () => {
      timer = undefined
      const now = performance.now()
      const elapsed = Math.min(64, now - lastTick)
      // Large markdown replies are expensive to reparse. Limit visual updates
      // to 30 Hz for them while keeping short text in sync with display frames.
      if (target.current.length > 4000 && elapsed < 32) {
        timer = requestAnimationFrame(tick)
        return
      }
      lastTick = now
      const next = target.current
      let visible = shownRef.current
      // A replacement or correction is authoritative, not another text delta.
      if (!next.startsWith(visible)) {
        shownRef.current = next
        setShown(next)
        return
      }
      let pending = next.slice(visible.length)
      if (!pending) return
      const prefix = burstPrefix(pending)
      visible += prefix
      pending = pending.slice(prefix.length)
      const characters = graphemes(pending)
      // Carry partial characters between frames. Rounding each frame made
      // the same reply type at different speeds on 60 Hz and 120 Hz screens.
      const desiredRate = Math.max(76, characters.length / 0.28)
      rate += (desiredRate - rate) * (1 - Math.exp(-elapsed / 58))
      const budget = fraction + rate * elapsed / 1000
      const count = Math.floor(budget)
      fraction = budget - count
      if (!count && !prefix) {
        timer = requestAnimationFrame(tick)
        return
      }
      visible += characters.slice(0, count).join('')
      shownRef.current = visible
      setShown(visible)
      if (visible !== next) timer = requestAnimationFrame(tick)
    }
    resume.current = () => {
      if (timer !== undefined || shownRef.current === target.current) return
      lastTick = performance.now()
      fraction = 0.5
      rate = 76
      timer = requestAnimationFrame(tick)
    }
    resume.current()
    return () => { resume.current = null; window.clearTimeout(sync); if (timer !== undefined) cancelAnimationFrame(timer) }
  }, [streaming, reduced])

  // Never hide final output, corrections, or text requested with reduced motion.
  return !streaming || reduced || !text.startsWith(shown) ? text : shown
}

/** Pace the compact activity label, coalescing rapid changes to the latest event. */
export function usePacedWorkStatus(status: string, streaming: boolean, narrativeId = status) {
  const reduced = useChatReducedMotion(streaming)
  const resume = useRef<(() => void) | null>(null)
  const target = useRef({ text: status, id: narrativeId })
  const presented = useRef(!streaming || reduced)
  const [visual, setVisual] = useState({ text: streaming && !reduced ? '' : status, typing: streaming && !reduced })

  useEffect(() => {
    target.current = { text: status, id: narrativeId }
    resume.current?.()
  }, [status, narrativeId])
  useEffect(() => {
    if (!streaming || reduced) { presented.current = true; return }
    let current = target.current.text
    let currentId = target.current.id
    let characters = graphemes(current)
    let count = presented.current ? characters.length : 0
    presented.current = true
    let completedAt = performance.now()
    let startedAt = completedAt
    const sync = window.setTimeout(() => setVisual({ text: count ? current : '', typing: count < characters.length }), 0)
    let timer: number | undefined
    const tick = () => {
      const now = performance.now()
      const next = target.current
      // A growing snapshot of the same public update extends the reveal;
      // it must not erase and retype the sentence with every provider chunk.
      if (currentId === next.id && current !== next.text) {
        const append = next.text.startsWith(current)
        current = next.text
        characters = graphemes(current)
        if (!append) {
          count = characters.length
          completedAt = now
          setVisual({ text: current, typing: false })
          return
        }
        const duration = Math.min(680, Math.max(180, characters.length * 15))
        startedAt = now - count / Math.max(1, characters.length) * duration
      }
      if (count === characters.length && currentId !== next.id && now - completedAt >= 320) {
        current = next.text
        currentId = next.id
        characters = graphemes(current)
        count = 0
        startedAt = now
      }
      if (count >= characters.length) return
      const duration = Math.min(680, Math.max(180, characters.length * 15))
      const nextCount = Math.min(characters.length, Math.max(count, 1, Math.floor((now - startedAt) / duration * characters.length)))
      if (nextCount === count) return
      count = nextCount
      if (count === characters.length) completedAt = now
      setVisual({ text: characters.slice(0, count).join(''), typing: count < characters.length })
    }
    // Stop the animation clock entirely between tool updates, including
    // when a model waits minutes for an approval or a long-running command.
    const advance = () => {
      timer = undefined
      tick()
      if (count < characters.length || currentId !== target.current.id) {
        timer = requestAnimationFrame(advance)
      }
    }
    resume.current = () => {
      if (timer === undefined) timer = requestAnimationFrame(advance)
    }
    resume.current()
    return () => { resume.current = null; window.clearTimeout(sync); if (timer !== undefined) cancelAnimationFrame(timer) }
  }, [streaming, reduced])

  return !streaming || reduced ? { text: status, typing: false } : visual
}
