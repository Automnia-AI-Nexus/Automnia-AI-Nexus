// The session moves between DOM parents without remounting. Listen on the
// floating parent so gestures never intercept events on the original card.
export function attachDockControls(dock: HTMLElement) {
  const { style } = dock
  let drag: { id: number; x: number; y: number; rect: DOMRect; edge?: string } | undefined
  let moved = false

  function adjust(rect: DOMRect, dx: number, dy: number, edge?: string) {
    if (edge) {
      const left = edge === 'left'
      style.setProperty('--call-width', (rect.width + (left ? -dx : dx)) + 'px')
      style.setProperty('--call-height', (rect.height + dy) + 'px')
      // Anchor the opposite edge even when the stylesheet limits the size.
      style.setProperty('--call-x', left ? `calc(${rect.right}px - var(--dock-width))` : rect.left + 'px')
    } else {
      style.setProperty('--call-x', (rect.left + dx) + 'px')
      style.setProperty('--call-y', (rect.top + dy) + 'px')
    }
  }

  function start(event: PointerEvent) {
    if (event.button !== 0 || !event.isPrimary || !(event.target instanceof Element)) return
    const handle = event.target.closest<HTMLElement>('.nuance-stage, .nuance-move, .nuance-resize')
    if (!handle) return
    handle.setPointerCapture(event.pointerId)
    moved = false
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, rect: dock.getBoundingClientRect(), edge: handle.dataset.edge }
  }

  function move(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.id) return
    const dx = event.clientX - drag.x
    const dy = event.clientY - drag.y
    if (!moved && Math.hypot(dx, dy) < 4) return
    moved = true
    adjust(drag.rect, dx, dy, drag.edge)
  }

  function end(event: PointerEvent) {
    if (drag?.id === event.pointerId) drag = undefined
  }

  function switchSide(event: MouseEvent) {
    if (!(event.target instanceof Element) || !event.target.matches('.nuance-move') || (moved && event.detail)) return
    const rect = dock.getBoundingClientRect()
    if (rect.left + rect.width / 2 < window.innerWidth / 2) style.removeProperty('--call-x')
    else style.setProperty('--call-x', 'var(--dock-left)')
  }

  function keyboard(event: KeyboardEvent) {
    if (!(event.target instanceof Element) || !event.target.matches('.nuance-move')) return
    const dx = event.key === 'ArrowLeft' ? -10 : event.key === 'ArrowRight' ? 10 : 0
    const dy = event.key === 'ArrowUp' ? -10 : event.key === 'ArrowDown' ? 10 : 0
    if (!dx && !dy) return
    event.preventDefault()
    const resize = event.shiftKey && !event.target.closest('[data-compact=true]')
    adjust(dock.getBoundingClientRect(), dx, dy, resize ? 'right' : undefined)
  }

  const controller = new window.AbortController()
  const options = { signal: controller.signal }
  dock.addEventListener('pointerdown', start, options)
  dock.addEventListener('pointermove', move, options)
  dock.addEventListener('pointerup', end, options)
  dock.addEventListener('pointercancel', end, options)
  dock.addEventListener('lostpointercapture', end, options)
  dock.addEventListener('click', switchSide, { ...options, capture: true })
  dock.addEventListener('keydown', keyboard, { ...options, capture: true })
  return () => {
    controller.abort()
    for (const key of ['--call-x', '--call-y', '--call-width', '--call-height']) style.removeProperty(key)
  }
}
