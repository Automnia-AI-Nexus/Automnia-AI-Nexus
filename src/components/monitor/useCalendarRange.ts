import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { calendarRange } from './agentCalendarDates'

export function useCalendarRange(cells: Date[], month: boolean, selected: number[], commit: (times: number[]) => void) {
  const [preview, setPreview] = useState<number[] | null>(null)
  const cancelDrag = useRef<(() => void) | null>(null)
  const suppressClick = useRef(false)
  useEffect(() => () => cancelDrag.current?.(), [cells])

  function begin(event: ReactPointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0) return
    cancelDrag.current?.()
    suppressClick.current = false
    const target = event.target as Element
    if (target.closest('button:not(.dy-agent-calendar__slot, .dy-calendar-open-day), input, select, [draggable=true]')) return
    const cell = target.closest<HTMLElement>('[data-slot-index]')
    if (!cell || cell.querySelector('.dy-agent-calendar__slot:disabled')) return
    const first = Number(cell.dataset.slotIndex)
    const grid = event.currentTarget
    const pointer = event.pointerId
    const handlers = new AbortController()
    const options = { signal: handlers.signal }
    let last = first
    let range: number[] | null = null
    let frame = 0
    let x = event.clientX
    let y = event.clientY
    const update = () => {
      frame = 0
      const rect = grid.getBoundingClientRect()
      const hit = document.elementFromPoint(x, Math.max(rect.top + 2, Math.min(y, rect.bottom - 2)))?.closest<HTMLElement>('[data-slot-index]')
      if (hit && grid.contains(hit)) {
        const index = Number(hit.dataset.slotIndex)
        if (index !== last) {
          last = index
          range = calendarRange(cells, first, last, selected, month, Date.now())
          setPreview(range)
        }
      }
      if (x < rect.left || x > rect.right) return
      const dy = y < rect.top + 22 ? -8 : y > rect.bottom - 22 ? 8 : 0
      if (dy && (dy < 0 ? grid.scrollTop > 0 : grid.scrollTop + grid.clientHeight < grid.scrollHeight - 1)) {
        grid.scrollTop += dy
        frame = requestAnimationFrame(update)
      }
    }
    const cancel = () => {
      handlers.abort()
      cancelAnimationFrame(frame)
      cancelDrag.current = null
      suppressClick.current = range !== null
      setPreview(null)
    }
    cancelDrag.current = cancel
    window.addEventListener('pointermove', move => {
      if (move.pointerId !== pointer) return
      if (!(move.buttons & 1)) return cancel()
      x = move.clientX
      y = move.clientY
      if (!frame) frame = requestAnimationFrame(update)
    }, options)
    window.addEventListener('pointerup', up => {
      if (up.pointerId !== pointer) return
      if (frame) {
        cancelAnimationFrame(frame)
        x = up.clientX
        y = up.clientY
        update()
      }
      cancel()
      if (range?.length) commit(range)
    }, options)
    window.addEventListener('pointercancel', e => { if (e.pointerId === pointer) cancel() }, options)
    window.addEventListener('blur', cancel, options)
    window.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.stopPropagation(); cancel() }
    }, { ...options, capture: true })
  }

  return { begin, preview, suppressClick }
}
