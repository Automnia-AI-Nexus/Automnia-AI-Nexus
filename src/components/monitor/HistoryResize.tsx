import { useLayoutEffect, useRef, useState } from 'react'

const setting = 'automnia:chat-history-width'
const minimum = 224
const maximum = 460

function savedWidth() {
  try {
    const width = Number(localStorage.getItem(setting))
    if (Number.isFinite(width) && width >= minimum && width <= maximum) return width
  } catch { /* preferences may be disabled */ }
  return null
}

function bound(width: number) {
  return Math.min(maximum, Math.max(minimum, Math.round(width)))
}

// Resize the two columns directly so a drag never rerenders the transcript.
// A null preference follows the responsive default, including after a reset.
export function HistoryResize() {
  const handle = useRef<HTMLDivElement>(null)
  const start = useRef<{ x: number; width: number; value: number | null; pointer: number } | null>(null)
  const [width, setWidth] = useState(savedWidth)
  const [dragging, setDragging] = useState(false)
  const [actual, measure] = useState(minimum)

  useLayoutEffect(() => {
    const sidebar = handle.current?.parentElement
    const layout = sidebar?.parentElement
    if (!layout || !sidebar) return
    const observer = new ResizeObserver(() => {
      const size = Math.round(sidebar.getBoundingClientRect().width)
      if (size >= minimum) measure(size)
    })
    observer.observe(sidebar)
    return () => {
      observer.disconnect()
      layout.style.removeProperty('--chat-rail-size')
    }
  }, [])

  useLayoutEffect(() => {
    const layout = handle.current?.parentElement?.parentElement
    if (!layout) return
    if (width === null) layout.style.removeProperty('--chat-rail-size')
    else layout.style.setProperty('--chat-rail-size', width + 'px')
    if (dragging) return
    try {
      if (width === null) localStorage.removeItem(setting)
      else localStorage.setItem(setting, String(width))
    } catch { /* keep the width for this window */ }
  }, [dragging, width])

  const finish = (cancel: boolean) => {
    if (!start.current) return
    if (cancel) setWidth(start.current.value)
    const id = start.current.pointer
    start.current = null
    if (handle.current?.hasPointerCapture(id)) handle.current.releasePointerCapture(id)
    setDragging(false)
  }

  return <div ref={handle} className="au-history-resize" role="separator" tabIndex={0}
    aria-label="Chat history width" aria-orientation="vertical"
    aria-valuenow={actual} aria-valuemin={minimum} aria-valuemax={maximum}
    aria-valuetext={actual + ' pixels'} data-dragging={dragging}
    title="Drag or use arrow keys to resize. Double-click to reset."
    onDoubleClick={() => { if (!start.current) setWidth(null) }}
    onPointerDown={event => {
      if (event.button !== 0 || !event.isPrimary || start.current) return
      const current = event.currentTarget.parentElement?.getBoundingClientRect().width
      if (!current) return
      event.currentTarget.setPointerCapture(event.pointerId)
      start.current = { x: event.clientX, width: current, value: width, pointer: event.pointerId }
      setDragging(true)
    }}
    onPointerMove={event => {
      const origin = start.current
      if (origin?.pointer === event.pointerId) setWidth(bound(origin.width + event.clientX - origin.x))
    }}
    onPointerUp={event => { if (start.current?.pointer === event.pointerId) finish(false) }}
    onLostPointerCapture={event => { if (start.current?.pointer === event.pointerId) finish(true) }}
    onPointerCancel={event => { if (start.current?.pointer === event.pointerId) finish(true) }}
    onKeyDown={event => {
      if (event.key === 'Escape' && dragging) finish(true)
      else if (dragging) return
      else if (event.key === 'Home') setWidth(minimum)
      else if (event.key === 'End') setWidth(maximum)
      else if (event.key === 'Enter') setWidth(null)
      else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        const step = event.shiftKey ? 40 : 10
        setWidth(bound(actual + (event.key === 'ArrowRight' ? step : -step)))
      } else return
      event.stopPropagation()
      event.preventDefault()
    }}/>
}
