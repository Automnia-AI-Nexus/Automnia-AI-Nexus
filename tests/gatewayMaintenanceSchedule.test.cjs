const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const { createGatewayMaintenanceSchedule, MONTH_MS } = require('../scripts/lib/gateway-maintenance-schedule.cjs')
const { ensureMonthlyGatewayMaintenance, patchMonthlyGatewayMaintenance } = require('../scripts/lib/openclaw-monthly-maintenance-patch.cjs')

test('routine retention is monthly across restarts, including a first launch and an overdue date', (context) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'automnia-maintenance-'))
  context.after(() => fs.rmSync(root, { recursive: true, force: true }))
  let now = 100_000
  const first = createGatewayMaintenanceSchedule(root, () => now)
  assert.equal(first.nextAt(), now + MONTH_MS)
  const due = first.nextAt()
  now += 24 * 60 * 60_000
  assert.equal(createGatewayMaintenanceSchedule(root, () => now).nextAt(), due)
  now = due + 24 * 60 * 60_000
  const overdue = createGatewayMaintenanceSchedule(root, () => now)
  assert.equal(overdue.nextAt(), due)
  overdue.complete()
  assert.equal(createGatewayMaintenanceSchedule(root, () => now).nextAt(), now + MONTH_MS)
  fs.writeFileSync(path.join(root, 'automnia', 'gateway-maintenance.json'), 'broken')
  assert.equal(createGatewayMaintenanceSchedule(root, () => now).nextAt(), now + MONTH_MS)
})

test('unwritable maintenance marker defers routine work without breaking Gateway startup', (context) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'automnia-maintenance-'))
  context.after(() => fs.rmSync(root, { recursive: true, force: true }))
  fs.writeFileSync(path.join(root, 'automnia'), 'a file blocks the directory')
  const warnings = []
  const schedule = createGatewayMaintenanceSchedule(root, () => 10, { warn: (message) => warnings.push(message) })
  assert.equal(schedule.nextAt(), 10 + MONTH_MS)
  assert.equal(warnings.length, 1)
})

test('monthly maintenance compatibility patch leaves the managed performance patch intact', () => {
  const source = [
    'import { createGatewayMaintenanceSchedule } from "./automnia-gateway-maintenance.cjs";',
    'import { getAutomniaActiveGatewayWorkCount } from "./gateway-work-admission-state.mjs";',
    'let automniaMaintenanceSchedule;',
  ].join('\n')
  assert.equal(patchMonthlyGatewayMaintenance(source), source)
})

test('vendor preparation patches one monthly maintenance bundle and copies its scheduler', (context) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'automnia-maintenance-vendor-'))
  const dist = path.join(root, 'dist')
  fs.mkdirSync(dist)
  context.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const source = [
    'let scope;',
    'async function sweep(e, t) {',
    '\t\t}, "cron:maintenance", e);',
    '\tscope = e.scope();',
    '\t\t\tatMs: e,',
    'nextHistorySweepAtMs = nextRegistrySweepAtMs = scope.now() + 5e3;',
    'function startCronMaintenance(e, t) {',
    '}',
  ].join('\n')
  fs.writeFileSync(path.join(dist, 'maintenance-test.mjs'), source)

  ensureMonthlyGatewayMaintenance(root)

  const patched = fs.readFileSync(path.join(dist, 'maintenance-test.mjs'), 'utf8')
  assert.ok(patched.startsWith('// Automnia: persist monthly routine retention across Gateway launches'))
  assert.ok(patched.includes('automniaMaintenanceSchedule'))
  assert.ok(fs.existsSync(path.join(dist, 'automnia-gateway-maintenance.cjs')))
})

test('pinned retention scheduler clamps startup and invalidation to the persisted monthly date', async (context) => {
  context.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const dist = path.resolve(__dirname, '../vendor/openclaw/dist')
  const bundle = fs.readdirSync(dist).find((name) => /^maintenance-.*\.mjs$/.test(name)
    && fs.readFileSync(path.join(dist, name), 'utf8').includes('function startCronMaintenance('))
  assert.ok(bundle)
  const source = fs.readFileSync(path.join(dist, bundle), 'utf8')
  const body = source.slice(source.indexOf('let schedule,scope;'), source.indexOf('export{startCronMaintenance'))
  const scheduled = []
  let sessionChanged
  let historyChanged
  let maintenanceRuns = 0
  let nextDue = Date.now() + MONTH_MS
  const originalEnv = { ...process.env }
  context.after(() => {
    for (const key of ['AUTOMNIA_MANAGED_GATEWAY_STARTUP', 'AUTOMNIA_GATEWAY_MAINTENANCE_STATE_DIR']) {
      if (originalEnv[key] === undefined) delete process.env[key]
      else process.env[key] = originalEnv[key]
    }
  })
  process.env.AUTOMNIA_MANAGED_GATEWAY_STARTUP = 'defer'
  process.env.AUTOMNIA_GATEWAY_MAINTENANCE_STATE_DIR = '/test-only'
  const stubs = {
    log: { info() {}, warn() {} },
    createGatewayMaintenanceSchedule: () => ({ nextAt: () => nextDue, complete: () => { nextDue = Date.now() + MONTH_MS } }),
    AsyncLocalStorage: { bind: (fn) => fn },
    subscribeCronRunHistoryChanges: (fn) => { historyChanged = fn; return () => {} },
    registerOpenClawStateDatabaseLifecycleListener: () => () => {},
    sessionChanges: { subscribeFacts: (fn) => { sessionChanged = fn; return () => {} } },
    sessionChangeScopeAffectsStoredRows: () => true,
    isCronRunSessionKey: () => true,
    automniaActiveWork: () => 0,
    readRuntimeConfig: () => ({ agents: { defaults: { promptCacheKeepWarm: false } } }),
    clearPromptCacheKeepWarmState() {},
    notePromptCacheKeepWarmChange() {},
    isMemoryPressureHigh: () => false,
    normalizeDatabasePath: (p) => p,
    resolveOpenClawStateSqlitePath: () => 'state',
    isConstrainedProcessLowOnMemory: () => false,
    runWithGatewayIndependentRootWorkAdmission: async (fn) => fn(),
    captureOpenClawStateWorkerContext: () => ({ admission: { assertCurrent() {} } }),
    maintainCronRunHistory: async () => { maintenanceRuns++; return { nextSweepAtMs: null } },
    runSessionRegistryMaintenance: async () => ({ nextSweepAtMs: null, pruned: 0, skippedStores: 0 }),
    isGatewayRestartDrainError: () => false,
    isAgentDatabaseDeletionSnapshotChangedError: () => false,
  }
  const api = new Function(...Object.keys(stubs), `${body}\nreturn { startCronMaintenance, stopCronMaintenance };`)(...Object.values(stubs))
  api.startCronMaintenance({ scope: () => ({ signal: new AbortController().signal, now: Date.now, schedule: (job) => scheduled.push(job), stop: async () => {} }) }, () => 'cron')
  // Prompt cache checks run independently of monthly retention.
  context.mock.timers.tick(5001)
  await scheduled.at(-1).run()
  assert.equal(scheduled.at(-1).atMs, nextDue)
  sessionChanged({ all: true, scope: 'config' })
  historyChanged('state')
  context.mock.timers.tick(60001)
  await scheduled.at(-1).run()
  assert.equal(scheduled.at(-1).atMs, nextDue)
  assert.equal(maintenanceRuns, 0)
  context.mock.timers.tick(MONTH_MS + 1)
  await scheduled.at(-1).run()
  assert.equal(maintenanceRuns, 1)
  assert.equal(scheduled.at(-1).atMs, nextDue)
  assert.ok(nextDue > Date.now() + MONTH_MS - 1000)
  await api.stopCronMaintenance()
})
