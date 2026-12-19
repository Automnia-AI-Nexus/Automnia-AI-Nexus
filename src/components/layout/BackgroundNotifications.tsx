import { useEffect } from 'react'
import { useNexusStore } from '../../store/nexusStore'
import { runOutcomeLabel } from '../../utils/runOutcome'
import { notificationsEnabled } from '../settings/notifications'

export function BackgroundNotifications() {
  useEffect(() => {
    const running = new Set<string>()
    for (const entry of useNexusStore.getState().agentResponses) if (entry.streaming) running.add(entry.id)
    const notifications = new Set<Notification>()
    const recent = new Map<string, number>()
    function completed(agentId: string, tag: string, ok: boolean, external = false) {
      // Channel snapshots can also include a chat turn that just finished.
      if (external && (useNexusStore.getState().busyAgentIds.includes(agentId) || Date.now() - (recent.get(agentId) || 0) < 8000)) return
      recent.set(agentId, Date.now())
      if (ok && !document.hidden && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const card = document.querySelector<HTMLElement>(`[data-registry-agent="${CSS.escape(agentId)}"]`)
        card?.animate?.([
          { boxShadow: '0 0 0 0 transparent' },
          { boxShadow: '0 0 0 2px #79ebca99, 0 0 18px #79ebca33', offset: 0.2 },
          { boxShadow: '0 0 0 0 transparent' },
        ], { duration: 1800, easing: 'ease-out' })
      }
      if ((!document.hidden && document.hasFocus()) || typeof Notification === 'undefined' || Notification.permission !== 'granted' || !notificationsEnabled()) return
      const name = useNexusStore.getState().agents.find((agent) => agent.id === agentId)?.name || 'Your agent'
      try {
        const notification = new Notification(external ? `${name} is no longer running` : ok ? `${name} finished responding` : `${name} needs attention`, { body: external ? 'Open Automnia to check the outcome.' : ok ? 'Your response is ready in Automnia.' : 'Open Automnia to review the response status.', tag: `automnia-response-${tag}` })
        notifications.add(notification)
        notification.onclose = () => notifications.delete(notification)
        notification.onclick = () => {
          if (window.automniaDesktop?.showNotificationWindow) window.automniaDesktop.showNotificationWindow()
          else window.focus()
          useNexusStore.getState().setTab('agents')
          notification.close()
        }
        // Keep long sessions bounded even when the OS never emits close.
        if (notifications.size > 20) { const oldest = notifications.values().next().value; oldest?.close(); if (oldest) notifications.delete(oldest) }
      } catch { /* Notification delivery is optional and must not interrupt a response. */ }
    }
    const idle = (event: Event) => {
      const id = (event as CustomEvent<string>).detail
      if (typeof id === 'string') completed(id, 'registry-' + id, true, true)
    }
    window.addEventListener('automnia:registry-idle', idle)
    const unsubscribe = useNexusStore.subscribe((state, previous) => {
      if (state.agentResponses === previous.agentResponses) return
      const currentIds = new Set(state.agentResponses.map((entry) => entry.id))
      for (const id of running) if (!currentIds.has(id)) running.delete(id)
      for (const entry of state.agentResponses) {
        if (entry.streaming || (entry.transport === 'command-console-queue' && entry.ok && entry.progressLabel === 'Released')) { running.add(entry.id); continue }
        if (!running.delete(entry.id)) continue
        if (runOutcomeLabel(entry) === 'Cancelled') {
          recent.set(entry.agentId, Date.now())
          continue
        }
        completed(entry.agentId, entry.id, entry.ok)
      }
    })
    return () => { window.removeEventListener('automnia:registry-idle', idle); unsubscribe(); for (const notification of notifications) notification.close() }
  }, [])
  return null
}
