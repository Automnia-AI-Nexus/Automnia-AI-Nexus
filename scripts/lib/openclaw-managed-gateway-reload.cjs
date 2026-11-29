const fs = require('node:fs')
const path = require('node:path')

const lifecycleOwnsRestart = 'process.env.AUTOMNIA_MANAGED_GATEWAY_RESTART_ON_CONFIG_RELOAD === "0"'
const restartBranch = '\t\tif (Z.restartGateway) {\n'
const recoveryBranch = '\t\t\tif (!r || !e.requestRecoveryRestart) {'

function applyManagedGatewayReloadPolicy(distRoot) {
  const bundles = fs.readdirSync(distRoot).filter((name) => /^server-reload-managed-[^/]+\.mjs$/.test(name))
  if (bundles.length !== 1) throw new Error(`[openclaw-vendor] Expected one managed config reload bundle, found ${bundles.length}`)

  const file = path.join(distRoot, bundles[0])
  const source = fs.readFileSync(file, 'utf8')
  if (source.includes(lifecycleOwnsRestart)) return
  if (source.split(restartBranch).length !== 2 || source.split(recoveryBranch).length !== 2) {
    throw new Error('[openclaw-vendor] Managed config reload restart branches changed')
  }

  // Keep the live configuration baseline intact until Automnia performs a
  // drained restart. Report unapplied writes as such to config RPC callers.
  const deferRestart = [
    `\t\t\tif (${lifecycleOwnsRestart}) {`,
    '\t\t\t\te.log.warn("Config saved. Restart Gateway from the Runtime Monitor to apply restart-required changes.");',
    '\t\t\t\tawait commitReloadBaseline({ runtimeApplied: false });',
    '\t\t\t\tsettleCandidateApplications(n, "failed");',
    '\t\t\t\treturn completeApplication();',
    '\t\t\t}',
    '',
  ].join('\n')
  const patched = source
    .replace(restartBranch, restartBranch + deferRestart)
    .replace(recoveryBranch, `\t\t\tif (!r || !e.requestRecoveryRestart || ${lifecycleOwnsRestart}) {`)
  fs.writeFileSync(file, patched)
}

module.exports = { applyManagedGatewayReloadPolicy }
