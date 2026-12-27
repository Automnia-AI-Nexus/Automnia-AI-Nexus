import { useEffect, useEffectEvent, useState } from 'react'

// Mount one timer per temporary message. A replacement gets its own full
// reading time, even when it has the same text as the previous message.
export function useNoticeExpiry(message: unknown, dismiss: () => void, duration = 5500) {
  const [leaving, setLeaving] = useState<unknown>()
  const expire = useEffectEvent(dismiss)
  useEffect(() => {
    if (!message) return
    const fade = window.setTimeout(() => setLeaving(message), duration)
    const clear = window.setTimeout(() => {
      setLeaving(undefined)
      expire()
    }, duration + 260)
    return () => { window.clearTimeout(fade); window.clearTimeout(clear) }
  }, [message, duration])
  return !!message && leaving === message ? 'leaving' : 'visible'
}
