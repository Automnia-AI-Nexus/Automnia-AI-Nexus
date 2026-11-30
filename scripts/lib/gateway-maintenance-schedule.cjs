const fs = require('node:fs')
const path = require('node:path')

const MONTH_MS = 30 * 24 * 60 * 60_000

// Routine retention is deliberately independent of process uptime. Required
// schema migrations and explicit Doctor/cleanup commands keep their own paths.
function createGatewayMaintenanceSchedule(stateRoot, now = Date.now, log = console) {
  const marker = path.join(stateRoot, 'automnia', 'gateway-maintenance.json')
  const startedAt = now()
  let nextAt = startedAt + MONTH_MS
  try {
    const saved = JSON.parse(fs.readFileSync(marker, 'utf8'))
    if (saved.version === 1 && Number.isFinite(saved.nextAt) && saved.nextAt > 0
      && saved.nextAt <= startedAt + MONTH_MS) nextAt = saved.nextAt
  } catch { /* First launch or damaged marker: establish a new monthly date. */ }
  const persist = () => {
    const temporary = `${marker}.${process.pid}.tmp`
    try {
      fs.mkdirSync(path.dirname(marker), { recursive: true })
      fs.writeFileSync(temporary, JSON.stringify({ version: 1, nextAt }), { mode: 0o600 })
      fs.renameSync(temporary, marker)
    } catch (error) {
      try { fs.unlinkSync(temporary) } catch { /* No partial marker may exist. */ }
      log.warn(`[gateway] Monthly maintenance date could not be saved: ${error.message}`)
    }
  }
  persist()
  return {
    nextAt: () => nextAt,
    complete: () => { nextAt = now() + MONTH_MS; persist() },
  }
}

module.exports = { createGatewayMaintenanceSchedule, MONTH_MS }
