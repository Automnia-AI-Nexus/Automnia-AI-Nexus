import { useCallback, useEffect, useRef, useState } from 'react'
import { Tooltip } from '@base-ui/react/tooltip'

export function CopyResponseButton({ text }: { text: string }) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'error'>('idle')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const generation = useRef(0)
  const [portalContainer, setPortalContainer] = useState<HTMLElement | null>(null)
  const attachTrigger = useCallback((node: HTMLElement | null) => {
    if (node) setPortalContainer(node.closest<HTMLElement>('[data-dui-panel="command-console"]'))
  }, [])

  useEffect(() => () => {
    generation.current += 1
    if (timer.current) clearTimeout(timer.current)
  }, [])

  const copy = async () => {
    const attempt = ++generation.current
    if (timer.current) clearTimeout(timer.current)
    try {
      if (window.automniaDesktop?.copyText) await window.automniaDesktop.copyText(text)
      else await navigator.clipboard.writeText(text)
      if (generation.current !== attempt) return
      setStatus('copied')
    } catch {
      if (generation.current !== attempt) return
      setStatus('error')
    }
    timer.current = setTimeout(() => { if (generation.current === attempt) setStatus('idle') }, 2500)
  }

  const label = status === 'copied' ? 'Response copied' : status === 'error' ? 'Could not copy response' : 'Copy response'
  return <>
    <Tooltip.Provider delay={350}>
      <Tooltip.Root>
        <Tooltip.Trigger ref={attachTrigger} type="button" className="dy-response-copy" data-status={status} aria-label={label} closeOnClick={false} onClick={() => void copy()}>
          {status === 'copied'
            ? <svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m3 8 3 3 7-7" /></svg>
            : <svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="5.5" y="2" width="8" height="9" rx="1.5" /><path d="M10.5 11v1.5A1.5 1.5 0 0 1 9 14H3.5A1.5 1.5 0 0 1 2 12.5V6a1.5 1.5 0 0 1 1.5-1.5h2" /></svg>}
        </Tooltip.Trigger>
        <Tooltip.Portal container={portalContainer} className="dy-response-tooltip-portal">
          <Tooltip.Positioner side="top" sideOffset={7} className="dy-response-tooltip-positioner">
            <Tooltip.Popup className="dy-response-tooltip">{label}</Tooltip.Popup>
          </Tooltip.Positioner>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
    <span className="sr-only" role="status">{status === 'idle' ? '' : label}</span>
  </>
}
