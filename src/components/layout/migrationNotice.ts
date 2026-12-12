const month = 30 * 86_400_000
const key = 'automnia.gateway.migrationNoticeAt'

// The status indicator and startup gate remain live on every launch.
// Only the redundant explanatory banner is rate limited.
export function migrationNoticeDue(previous: number, now: number) {
  return !Number.isFinite(previous) || previous <= 0 || previous > now || now - previous >= month
}

export function beginMigrationNotice(now = Date.now()) {
  try {
    if (!migrationNoticeDue(Number(localStorage.getItem(key)), now)) return false
    localStorage.setItem(key, String(now))
  } catch { /* Storage is optional in private windows. */ }
  return true
}
