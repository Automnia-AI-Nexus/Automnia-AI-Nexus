const fs = require('node:fs')
const path = require('node:path')

const MONTH_MS = 30 * 24 * 60 * 60_000

function createGatewayMaintenanceSchedule(stateRoot, now = Date.now, log = console) {
  const marker = path.join(stateRoot, 'automnia', 'gateway-maintenance.json')
  const startedAt = now()
  let nextAt = startedAt + MONTH_MS
  const persist = () => {
    const temporary = `${marker}.${process.pid}.tmp`
    try {
      fs.mkdirSync(path.dirname(marker), { recursive: true })
      fs.writeFileSync(temporary, JSON.stringify({ version: 1, nextAt }), { mode: 0o600 })
      fs.renameSync(temporary, marker)
    } catch (error) {
      try { fs.unlinkSync(temporary) } catch { /* The write may not have created a file. */ }
      log.warn(`[gateway] Monthly maintenance date could not be saved: ${error.message}`)
    }
  }
  try {
    const saved = JSON.parse(fs.readFileSync(marker, 'utf8'))
    if (saved.version !== 1 || !Number.isFinite(saved.nextAt) || saved.nextAt <= 0 || saved.nextAt > nextAt) {
      throw new Error('Invalid maintenance date')
    }
    nextAt = saved.nextAt
  } catch {
    persist()
  }
  return {
    nextAt: () => nextAt,
    complete: () => {
      nextAt = now() + MONTH_MS
      persist()
    },
  }
}

module.exports = { createGatewayMaintenanceSchedule }
