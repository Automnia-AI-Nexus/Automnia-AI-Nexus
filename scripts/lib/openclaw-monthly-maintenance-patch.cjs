const fs = require('node:fs')
const path = require('node:path')

const marker = '// Automnia: persist monthly routine retention across Gateway launches'

function patchMonthlyGatewayMaintenance(source) {
  if (source.includes(marker)) return source
  // The managed performance patch already applies the monthly scheduler and
  // active-work guard earlier in vendor preparation. Do not run this legacy
  // rewrite over the same anchors a second time.
  if (source.includes('getAutomniaActiveGatewayWorkCount') && source.includes('automniaMaintenanceSchedule')) return source
  const edits = [
    ['let scope;', 'let scope;\nlet automniaMaintenanceSchedule;'],
    ['async function sweep(e, t) {', 'async function sweep(e, t) {\n\tif (automniaMaintenanceSchedule && Date.now() < automniaMaintenanceSchedule.nextAt()) return;'],
    ['\t\t}, "cron:maintenance", e);', '\t\t}, "cron:maintenance", e);\n\t\tif (n && automniaMaintenanceSchedule) {\n\t\t\tautomniaMaintenanceSchedule.complete();\n\t\t\tnextHistorySweepAtMs = nextRegistrySweepAtMs = automniaMaintenanceSchedule.nextAt();\n\t\t}'],
    ['\tscope = e.scope();', '\tscope = e.scope();\n\tif (process.env.AUTOMNIA_MANAGED_GATEWAY_STARTUP === "defer" && process.env.AUTOMNIA_GATEWAY_MAINTENANCE_STATE_DIR) {\n\t\tautomniaMaintenanceSchedule = createGatewayMaintenanceSchedule(process.env.AUTOMNIA_GATEWAY_MAINTENANCE_STATE_DIR);\n\t}'],
    ['\t\t\tatMs: e,', '\t\t\tatMs: automniaMaintenanceSchedule ? Math.max(e, automniaMaintenanceSchedule.nextAt()) : e,'],
    ['nextHistorySweepAtMs = nextRegistrySweepAtMs = scope.now() + 5e3;', 'nextHistorySweepAtMs = nextRegistrySweepAtMs = automniaMaintenanceSchedule ? automniaMaintenanceSchedule.nextAt() : scope.now() + 5e3;'],
  ]
  let patched = source
  for (const [before, after] of edits) {
    if (!patched.includes(before) || patched.indexOf(before) !== patched.lastIndexOf(before)) {
      throw new Error(`[openclaw-vendor] Monthly maintenance patch anchor changed: ${before}`)
    }
    patched = patched.replace(before, after)
  }
  return `${marker}\nimport { createGatewayMaintenanceSchedule } from './automnia-gateway-maintenance.cjs';\n${patched}`
}

function ensureMonthlyGatewayMaintenance(vendorRoot) {
  const dist = path.join(vendorRoot, 'dist')
  const candidates = fs.readdirSync(dist).filter((name) => /^maintenance-.*\.mjs$/.test(name))
    .filter((name) => fs.readFileSync(path.join(dist, name), 'utf8').includes('function startCronMaintenance(e, t) {'))
  if (candidates.length !== 1) throw new Error(`[openclaw-vendor] Expected one cron maintenance bundle, found ${candidates.length}`)
  const file = path.join(dist, candidates[0])
  const source = fs.readFileSync(file, 'utf8')
  const patched = patchMonthlyGatewayMaintenance(source)
  if (patched !== source) fs.writeFileSync(file, patched)
  fs.copyFileSync(path.join(__dirname, 'gateway-maintenance-schedule.cjs'), path.join(dist, 'automnia-gateway-maintenance.cjs'))
}

module.exports = { patchMonthlyGatewayMaintenance, ensureMonthlyGatewayMaintenance }
