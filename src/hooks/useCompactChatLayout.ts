import { useSyncExternalStore } from 'react'

const compactChatQuery = '(max-width: 45rem)'

function subscribe(listener: () => void) {
  const query = window.matchMedia(compactChatQuery)
  query.addEventListener('change', listener)
  return () => query.removeEventListener('change', listener)
}

export function useCompactChatLayout() {
  return useSyncExternalStore(subscribe, () => window.matchMedia(compactChatQuery).matches, () => false)
}
