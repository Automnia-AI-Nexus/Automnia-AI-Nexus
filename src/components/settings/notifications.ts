import { readPreferenceValue } from './preferenceStorage'

export function notificationsEnabled() {
  const saved = readPreferenceValue('automnia-background-notifications-v1')
  return saved === 'on' || (saved == null && typeof window !== 'undefined' && !!window.automniaDesktop?.showNotificationWindow)
}
