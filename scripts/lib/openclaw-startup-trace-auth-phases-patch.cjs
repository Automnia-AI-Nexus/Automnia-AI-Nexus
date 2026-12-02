const fs = require('node:fs')
const path = require('node:path')

const AUTH_STARTUP_PROGRESS_PHASES = [
  'config.auth.snapshot-validate',
  'config.auth.runtime-overrides',
  'config.auth.startup-overrides',
  'config.auth.secret-surface',
  'config.auth.secret-preflight',
  'config.auth.preflight-override',
  'config.auth.ensure',
  'config.auth.runtime-startup-overrides',
  'config.auth.secrets-activate',
]

// The config preparer already times these stages; expose only fixed phase names,
// never the secret values or resolver output, in Gateway startup progress.
function ensureOpenClawStartupTraceAuthPhases(vendorRoot) {
  const distRoot = path.join(vendorRoot, 'dist')
  const candidates = fs.readdirSync(distRoot)
    .filter((name) => /^server-startup-trace-[^/]+\.mjs$/.test(name))
    .map((name) => ({ file: path.join(distRoot, name), source: fs.readFileSync(path.join(distRoot, name), 'utf8') }))
    .filter(({ source }) => source.includes('const STARTUP_PROGRESS_PHASES') && source.includes('"config.auth"'))

  if (candidates.length !== 1) {
    throw new Error(`[openclaw-vendor] Expected one Gateway startup trace bundle, found ${candidates.length}`)
  }

  const { file, source } = candidates[0]
  const missingPhases = AUTH_STARTUP_PROGRESS_PHASES.filter((phase) => !source.includes(`"${phase}"`))
  if (missingPhases.length === 0) return false

  const authPhaseLine = /\t"config\.auth",\r?\n/u
  const occurrences = source.match(/\t"config\.auth",\r?\n/gu)?.length ?? 0
  if (occurrences !== 1) {
    throw new Error(`[openclaw-vendor] Expected one Gateway config-auth progress phase, found ${occurrences}`)
  }

  const lineEnding = source.includes('\r\n') ? '\r\n' : '\n'
  const replacement = `\t"config.auth",${lineEnding}${missingPhases.map((phase) => `\t"${phase}",`).join(lineEnding)}${lineEnding}`
  const patched = source.replace(authPhaseLine, replacement)
  if (patched === source) throw new Error('[openclaw-vendor] Gateway config-auth progress phase marker changed')
  fs.writeFileSync(file, patched)
  return true
}

module.exports = { AUTH_STARTUP_PROGRESS_PHASES, ensureOpenClawStartupTraceAuthPhases }
