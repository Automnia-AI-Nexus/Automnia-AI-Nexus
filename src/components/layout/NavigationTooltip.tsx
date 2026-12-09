import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

export function NavigationTooltip() {
  const [tooltip, setTooltip] = useState<{ label: string; left: number; top: number } | null>(null)
  const tooltipRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    if (!tooltip || !tooltipRef.current) return
    const element = tooltipRef.current
    const box = element.getBoundingClientRect()
    element.style.left = `${Math.max(8, Math.min(tooltip.left, window.innerWidth - box.width - 8))}px`
    element.style.top = `${Math.max(8, Math.min(tooltip.top - box.height / 2, window.innerHeight - box.height - 8))}px`
  }, [tooltip])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const hide = () => { clearTimeout(timer); setTooltip(null) }
    const navigationTarget = (target: EventTarget | null) => target instanceof Element
      ? target.closest<HTMLElement>('.dy-human-rail [data-nav-label]')
      : null
    const show = (event: Event) => {
      if (event instanceof PointerEvent && event.pointerType === 'touch') return
      const target = navigationTarget(event.target)
      if (!target) return
      const relatedTarget = (event as PointerEvent | FocusEvent).relatedTarget
      if (relatedTarget instanceof Node && target.contains(relatedTarget)) return
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (!target.isConnected || !target.dataset.navLabel) return
        const box = target.getBoundingClientRect()
        setTooltip({ label: target.dataset.navLabel, left: box.right + 8, top: box.top + box.height / 2 })
      }, event.type === 'focusin' ? 0 : 250)
    }
    const leave = (event: Event) => {
      const target = navigationTarget(event.target)
      if (!target) return
      const relatedTarget = (event as PointerEvent | FocusEvent).relatedTarget
      if (relatedTarget instanceof Node && target.contains(relatedTarget)) return
      hide()
    }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') hide() }
    document.addEventListener('pointerover', show)
    document.addEventListener('focusin', show)
    document.addEventListener('pointerout', leave)
    document.addEventListener('focusout', leave)
    document.addEventListener('click', hide)
    document.addEventListener('keydown', escape)
    document.addEventListener('scroll', hide, true)
    window.addEventListener('resize', hide)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('pointerover', show)
      document.removeEventListener('focusin', show)
      document.removeEventListener('pointerout', leave)
      document.removeEventListener('focusout', leave)
      document.removeEventListener('click', hide)
      document.removeEventListener('keydown', escape)
      document.removeEventListener('scroll', hide, true)
      window.removeEventListener('resize', hide)
    }
  }, [])
  return tooltip ? createPortal(<div ref={tooltipRef} role="tooltip" className="dui-navigation-tooltip" style={{ left: tooltip.left, top: tooltip.top }}>{tooltip.label}</div>, document.body) : null
}
