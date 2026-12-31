// The browser clamps scrollTop as soon as the scroll range shrinks, before
// the next follow frame. Reserve the measured height across transient stream
// replacements. Observe the inner content so real contractions still settle.
export function stabilizeStreamingReply(host: HTMLElement) {
  const content = host.firstElementChild
  if (!content || typeof ResizeObserver === 'undefined') return
  let width = 0
  let reserved = 0
  let height = 0
  let release: number | undefined
  const reserve = () => {
    window.clearTimeout(release)
    release = undefined
    reserved = height
    host.style.minHeight = height + 'px'
  }
  const observer = new ResizeObserver(([entry]) => {
    const size = entry.borderBoxSize?.[0]
    const nextWidth = size?.inlineSize ?? entry.contentRect.width
    height = size?.blockSize ?? entry.contentRect.height
    if (width === nextWidth && height === reserved && release === undefined) return
    if (width !== nextWidth || height >= reserved) {
      width = nextWidth
      reserve()
    } else {
      // A sustained Markdown replacement can take many frames to catch up.
      // Settle only once changes stop, rather than shrinking mid-stream.
      window.clearTimeout(release)
      release = window.setTimeout(reserve, 350)
    }
  })
  observer.observe(content)
  return () => {
    observer.disconnect()
    window.clearTimeout(release)
    host.style.removeProperty('min-height')
  }
}

// A reader who scrolled away must reach the bottom before following resumes.
// Allow for fractional scrollTop with integer clientHeight and scrollHeight.
export function followsAfterScroll(movingUp: boolean, remaining: number) {
  return !movingUp && remaining <= 1
}
