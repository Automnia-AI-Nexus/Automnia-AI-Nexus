import { apiRequest } from '../../api/client'
import { isShiftStartResponse } from '../../api/responseValidation'

export async function scheduleTask(agent: string, task: string, schedule: string, idempotencyKey: string) {
  const once = schedule.includes('T')
  const result = await apiRequest('/api/shifts/start', {
    method: 'POST', timeoutMs: 100_000, validate: isShiftStartResponse,
    body: {
      calendar: true, idempotencyKey, agent, message: task, name: 'Nuance · ' + task.replace(/\s+/g, ' ').slice(0, 60),
      scheduleKind: once ? 'at' : 'cron', schedule: once ? new Date(schedule).toISOString() : schedule,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, session: 'isolated', wake: 'now', announce: false,
    },
  })
  return result.ok
}
