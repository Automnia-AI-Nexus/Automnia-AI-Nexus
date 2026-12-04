type Bounds = { top: number; bottom: number; right: number }

/** Position a fixed menu beside its trigger while keeping it inside the viewport. */
export function quickLinksPosition(anchor: Bounds, viewportWidth: number, viewportHeight: number, menuWidth: number, menuHeight: number) {
  const margin = 16
  const gap = 8
  const usableWidth = Math.max(0, viewportWidth - margin * 2)
  const width = Math.min(menuWidth, usableWidth)
  const right = Math.max(margin, Math.min(viewportWidth - anchor.right, viewportWidth - margin - width))
  const below = Math.max(0, viewportHeight - margin - anchor.bottom - gap)
  const above = Math.max(0, anchor.top - gap - margin)
  const placeAbove = below < Math.min(menuHeight, 160) && above > below
  const maxHeight = placeAbove ? above : below
  const top = placeAbove ? Math.max(margin, anchor.top - gap - Math.min(menuHeight, maxHeight)) : Math.min(viewportHeight - margin, Math.max(margin, anchor.bottom + gap))
  return { top, right, maxHeight }
}
