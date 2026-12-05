const fs = require('node:fs')
const path = require('node:path')

function patchBundle(distRoot, prefix, signature, update) {
  const candidates = fs.readdirSync(distRoot)
    .filter((name) => name.startsWith(prefix) && name.endsWith('.mjs'))
    .map((name) => path.join(distRoot, name))
    .filter((file) => fs.readFileSync(file, 'utf8').includes(signature))
  if (candidates.length !== 1) throw new Error(`[openclaw-vendor] Expected one ${prefix} bundle for ${signature}, found ${candidates.length}`)
  const [file] = candidates
  const source = fs.readFileSync(file, 'utf8')
  const patched = update(source.replaceAll('\r\n', '\n'))
  if (patched !== source) fs.writeFileSync(file, patched)
}

function replace(source, original, replacement) {
  if (source.includes(replacement)) return source
  if (source.split(original).length !== 2) throw new Error(`[openclaw-vendor] Gateway performance patch marker changed: ${original}`)
  return source.replace(original, replacement)
}

function patchManagedCronRetention(distRoot) {
  const workAdmission = fs.readdirSync(distRoot).find((name) => /^gateway-work-admission-state-.+\.mjs$/.test(name))
  const workAdmissionAlias = workAdmission && fs.readFileSync(path.join(distRoot, workAdmission), 'utf8')
    .match(/\bgetActiveGatewayRootWorkCount as (\w+)/u)?.[1]
  if (!workAdmissionAlias) throw new Error('[openclaw-vendor] Gateway active work count export changed')
  patchBundle(distRoot, 'maintenance-', 'function startCronMaintenance(', (source) => {
    const helper = 'import { createGatewayMaintenanceSchedule } from \'./automnia-gateway-maintenance.cjs\';\n'
    const workImport = `import { ${workAdmissionAlias} as getAutomniaActiveGatewayWorkCount } from "./${workAdmission}";\n`
    let patched = source.includes(helper) ? source : helper + source
    if (!patched.includes(workImport)) patched = workImport + patched
    patched = replace(patched, 'let scope;', 'let scope;\nlet automniaMaintenanceSchedule;')
    patched = replace(patched, 'scope = e.scope();', [
      'scope = e.scope();',
      '\tautomniaMaintenanceSchedule = process.env.AUTOMNIA_GATEWAY_MAINTENANCE_STATE_DIR',
      '\t\t? createGatewayMaintenanceSchedule(process.env.AUTOMNIA_GATEWAY_MAINTENANCE_STATE_DIR)',
      '\t\t: void 0;',
    ].join('\n'))
    // Normalize an earlier local patch that required an additional env flag.
    patched = patched.replace(/\n\tif \(process\.env\.AUTOMNIA_MANAGED_GATEWAY_STARTUP === "defer" && process\.env\.AUTOMNIA_GATEWAY_MAINTENANCE_STATE_DIR\) \{\n\t\tautomniaMaintenanceSchedule = createGatewayMaintenanceSchedule\(process\.env\.AUTOMNIA_GATEWAY_MAINTENANCE_STATE_DIR\);\n\t\}/u, '')
    patched = replace(patched, 'nextHistorySweepAtMs = nextRegistrySweepAtMs = scope.now() + 5e3;',
      'nextHistorySweepAtMs = nextRegistrySweepAtMs = automniaMaintenanceSchedule ? automniaMaintenanceSchedule.nextAt() : scope.now() + 5e3;')
    patched = replace(patched, 'atMs: e,', 'atMs: automniaMaintenanceSchedule ? Math.max(e, automniaMaintenanceSchedule.nextAt()) : e,')
    patched = patched.replace('\n\tif (automniaMaintenanceSchedule && Date.now() < automniaMaintenanceSchedule.nextAt()) return;', '')
    patched = replace(patched, 'async function sweep(e, t) {', [
      'async function sweep(e, t) {',
      '\tif (automniaMaintenanceSchedule && (Date.now() < automniaMaintenanceSchedule.nextAt() || getAutomniaActiveGatewayWorkCount() > 0)) {',
      '\t\tconst retryAt = Date.now() + 60_000;',
      '\t\tif (nextHistorySweepAtMs <= Date.now()) nextHistorySweepAtMs = retryAt;',
      '\t\tif (nextRegistrySweepAtMs <= Date.now()) nextRegistrySweepAtMs = retryAt;',
      '\t\treturn;',
      '\t}',
    ].join('\n'))
    return replace(patched, '}, "cron:maintenance", e);', [
      '}, "cron:maintenance", e);',
      '\t\tif (n && automniaMaintenanceSchedule) {',
      '\t\t\tautomniaMaintenanceSchedule.complete();',
      '\t\t\tnextHistorySweepAtMs = nextRegistrySweepAtMs = automniaMaintenanceSchedule.nextAt();',
      '\t\t}',
    ].join('\n'))
  })
}

function patchManagedStartupWork(distRoot) {
  const prewarmPath = path.join(distRoot, 'gateway-prewarm.js')
  const prewarm = fs.readFileSync(prewarmPath, 'utf8')
  // Session routes prepare the rows they need on demand. Eagerly warming the
  // whole projection holds dispatch and per-agent DB preparation behind it.
  let patched = replace(prewarm,
    'b.detach = t.attachSessionRowProjection(e);',
    'b.detach = t.attachSessionRowProjection(e);\n\t\t\tconst automniaLazySessionRows = process.env.AUTOMNIA_MANAGED_GATEWAY_STARTUP === "defer" && !t.opts.updateCanary;')
  patched = replace(patched,
    'await s.measure("sessions.materialize", () => e.ensureMaterialized());',
    'if (!automniaLazySessionRows) await s.measure("sessions.materialize", () => e.ensureMaterialized());')
  patched = replace(patched,
    'if (t.opts.controlUiEnabled ?? readRuntimeConfig().gateway?.controlUi?.enabled ?? true) t.connectionWork.track(',
    'if (!automniaLazySessionRows && (t.opts.controlUiEnabled ?? readRuntimeConfig().gateway?.controlUi?.enabled ?? true)) t.connectionWork.track(')
  if (patched !== prewarm) fs.writeFileSync(prewarmPath, patched)

  // Most starts have no plugin migrations to certify. Keep the original
  // ordered reads when there are obligations so the write check stays pinned.
  patchBundle(distRoot, 'plugin-state-migration-readiness-', 'async function confirmPluginStateMigrationReadiness(', (source) => replace(source,
    'async function confirmPluginStateMigrationReadiness(e) {',
    'async function confirmPluginStateMigrationReadiness(e) {\n\tif (process.env.AUTOMNIA_MANAGED_GATEWAY_STARTUP === "defer" && (await readDeferredPluginMigrationsAsync({ env: e.env, includeDeferred: true })).length === 0) return;'))
}

function applyManagedGatewayPerformance(distRoot) {
  for (const name of ['automnia-gateway-maintenance.cjs', 'automnia-gateway-node-preload.cjs']) {
    fs.copyFileSync(path.join(__dirname, name), path.join(distRoot, name))
  }
  patchManagedCronRetention(distRoot)
  patchManagedStartupWork(distRoot)
  patchBundle(distRoot, 'dispatch-from-config-', '"reply.load_runtime_plugin_registry_handle"', (source) => replace(source,
    'const { loadAgentRuntimePluginRegistryHandle: e } = await traceReplyPhase("reply.load_runtime_plugins", loadRuntimePlugins);',
    'const registryLoaders = await traceReplyPhase("reply.load_runtime_plugins", loadRuntimePlugins);\n\t\tconst e = process.env.AUTOMNIA_MANAGED_GATEWAY_STARTUP === "defer" ? registryLoaders.loadAgentRuntimePluginRegistryHandleAsync : registryLoaders.loadAgentRuntimePluginRegistryHandle;'))
}

module.exports = { applyManagedGatewayPerformance }
