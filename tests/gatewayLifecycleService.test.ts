import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import type { ChildProcess, SpawnOptions } from 'node:child_process'
import type { GatewayReadinessSummary } from '../server/services/gateway/gatewayDiagnosticsService'
import {
  buildGatewayRunArgs,
  createGatewayLifecycleService,
  DEFAULT_TELEGRAM_SPOOLED_HANDLER_TIMEOUT_MS,
  resolveTelegramSpooledHandlerTimeoutMs,
  type GatewayLifecycleServiceOptions,
  type GatewayLogEntry,
  type GatewaySpawnSpec,
} from '../server/services/gateway/gatewayLifecycleService'

type HarnessOptions = {
  healthSequence?: boolean[]
  runtimeAvailable?: boolean
  listenerPid?: number | null
  requireOwnedGateway?: boolean
  prepareProviderEnv?: GatewayLifecycleServiceOptions['prepareProviderEnv']
  portBusy?: boolean
  portBusySequence?: boolean[]
  releaseResult?: { released: boolean; detail: string }
  repairClawTalkResult?: string[]
  repairTelegramResult?: string[]
  startupMaintenanceMode?: 'off' | 'deferred' | 'blocking'
  startupHealthGraceMs?: number
  startupHealthConfirmTimeoutMs?: number
  startupHealthPollMs?: number
  gatewayRestartDrainTimeoutMs?: number
  keepAliveAfterGracefulStop?: boolean
  startupOutput?: boolean
  onClawTalkRepair?: () => Promise<void> | void
  onTelegramRepair?: () => Promise<void> | void
  onSpawn?: (child: ChildProcess) => void
  healthFromActiveProcess?: boolean
  delayMs?: (ms: number) => Promise<void>
  healthProbe?: () => Promise<{ healthy: boolean; payload: unknown }>
  probeGatewayTransport?: () => Promise<boolean>
  readinessProbe?: () => Promise<GatewayReadinessSummary>
  readinessSequence?: boolean[]
  getActiveAgentRunCount?: () => number | null | Promise<number | null>
  repairGatewayDatabase?: () => Promise<boolean>
  prepareOpenClawConfigForGatewayStartup?: (reason: string) => Promise<boolean>
  isInvalidOpenClawConfigText?: (value: string) => boolean
}

function fakeChildProcess(onSpawn?: (child: ChildProcess) => void, pid = 4242): ChildProcess {
  const child = Object.assign(new EventEmitter(), {
    pid,
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    stdin: null,
    stdio: [],
    killed: false,
    connected: false,
    exitCode: null,
    signalCode: null,
    spawnargs: [],
    spawnfile: 'openclaw',
    kill: () => true,
    ref: () => child,
    unref: () => child,
  }) as ChildProcess
  onSpawn?.(child)
  return child
}

function createHarness(config: HarnessOptions = {}) {
  const logs: GatewayLogEntry[] = []
  const lifecycleEvents: Record<string, unknown>[] = []
  const spawnSpecs: GatewaySpawnSpec[] = []
  const spawnOptionsSeen: SpawnOptions[] = []
  const envOverrides: Record<string, string | undefined>[] = []
  const registryRefreshReasons: string[] = []
  const startupRepairSummaries: unknown[] = []
  let healthCalls = 0
  let releaseCalls = 0
  let clawTalkRepairCalls = 0
  let telegramRepairCalls = 0
  let spawnCalls = 0
  const terminatedPids = new Set<number>()
  const forceTerminationPids: number[] = []
  const processEvents: string[] = []
  const healthSequence = config.healthSequence ? [...config.healthSequence] : [false]
  const readinessSequence = config.readinessSequence ? [...config.readinessSequence] : [true]
  let readinessCalls = 0
  const portBusySequence = config.portBusySequence ? [...config.portBusySequence] : null
  const spawnedChildren: ChildProcess[] = []

  const options: GatewayLifecycleServiceOptions = {
    gatewayHttpPort: 19999,
    requireOwnedGateway: config.requireOwnedGateway,
    prepareProviderEnv: config.prepareProviderEnv,
    controlCenterPort: 13337,
    openClawConfigPath: 'test-openclaw.json',
    openClawStateRoot: 'test-state',
    startupHealthGraceMs: config.startupHealthGraceMs ?? 15_000,
    startupHealthConfirmTimeoutMs: config.startupHealthConfirmTimeoutMs ?? 50,
    startupHealthPollMs: config.startupHealthPollMs ?? 1,
    gatewayRestartDrainTimeoutMs: config.gatewayRestartDrainTimeoutMs,
    startupMaintenanceMode: config.startupMaintenanceMode,
    isShuttingDown: () => false,
    isOpenClawRuntimeAvailable: () => config.runtimeAvailable !== false,
    openClawRuntimeUnavailableMessage: () => 'missing-runtime',
    openClawSpawnSpec: (args) => {
      const spec = { command: 'openclaw', args: [...args], shell: false }
      spawnSpecs.push(spec)
      return spec
    },
    openClawProcessEnv: (overrides) => {
      envOverrides.push(overrides)
      return { ...process.env, ...overrides }
    },
    openClawRuntimeCwd: () => process.cwd(),
    spawnText: async () => ({
      stdout: config.listenerPid ? String(config.listenerPid) : '',
      stderr: '',
      code: 0,
      timedOut: false,
    }),
    spawnProcess: (_command, _args, spawnOptions) => {
      spawnCalls += 1
      spawnOptionsSeen.push(spawnOptions)
      const pid = 4242 + spawnCalls
      processEvents.push(`spawn:${pid}`)
      return fakeChildProcess((child) => {
        spawnedChildren.push(child)
        config.onSpawn?.(child)
        process.nextTick(() => child.emit('spawn'))
        if (config.startupOutput !== false) {
          setImmediate(() => child.stdout?.emit('data', Buffer.from('http server listening\n')))
        }
      }, pid)
    },
    terminateProcessTree: async (pid, _reason, force) => {
      if (force && pid) forceTerminationPids.push(pid)
      if (pid && (!config.keepAliveAfterGracefulStop || force)) terminatedPids.add(pid)
      processEvents.push(`terminate:${pid}`)
      return { ok: true, detail: 'terminated' }
    },
    checkTcpPort: async () => {
      if (portBusySequence && portBusySequence.length) return portBusySequence.shift() === true
      return config.portBusy === true
    },
    tryReleaseGatewayPort: async () => {
      releaseCalls += 1
      return config.releaseResult || { released: true, detail: 'released' }
    },
    isPidAlive: (pid) => pid > 0 && !terminatedPids.has(pid),
    delayMs: config.delayMs || (async () => undefined),
    getActiveAgentRunCount: config.getActiveAgentRunCount,
    appendBoundedRuntimeOutput: (current, chunk) => `${current}${String(chunk)}`,
    compactGatewayLogMessage: (value, max = 220) => value.slice(0, max),
    redactSensitiveText: (value) => value.replace(/secret/gi, '[redacted]'),
    stripAnsi: (value) => value,
    sanitizeGatewayStartupMessage: (message, max = 220) => message.slice(0, max),
    formatGatewayProcessOutput: () => '',
    pushGatewayLog: (stream, message, level) => {
      logs.push({
        id: logs.length + 1,
        timestamp: new Date().toISOString(),
        stream,
        message,
        ...(level ? { level } : {}),
      })
    },
    appendGatewayLifecycleEvent: (entry) => {
      lifecycleEvents.push(entry)
    },
    getGatewayLogs: () => logs,
    isRuntimeMonitorEntryVisible: () => true,
    invalidateRuntimeStatusCache: () => undefined,
    gatewayStabilityUnavailable: (source) => ({
      summary: {
        active: null,
        waiting: null,
        queued: null,
        maxQueueDepth: null,
        recentWarnings: source === 'diagnostics.stability' ? ['diagnostic unavailable'] : [],
      },
    }),
    fetchGatewayHealthPayload: async () => {
      if (config.healthProbe) return config.healthProbe()
      if (config.healthFromActiveProcess) {
        return { healthy: spawnCalls > terminatedPids.size, payload: {} }
      }
      const index = Math.min(healthCalls, healthSequence.length - 1)
      healthCalls += 1
      return { healthy: healthSequence[index] === true, payload: {} }
    },
    fetchGatewayReadinessPayload: config.readinessProbe || (async () => {
      const index = Math.min(readinessCalls, readinessSequence.length - 1)
      readinessCalls += 1
      const ready = readinessSequence[index] === true
      return {
        reachable: true,
        ready,
        coreReady: ready,
        degraded: false,
        checkedAt: new Date().toISOString(),
        failing: ready ? [] : ['agent routes'],
        uptimeMs: 1_000,
        eventLoop: null,
      }
    }),
    probeGatewayTransport: config.probeGatewayTransport,
    repairClawTalkPluginManifestContracts: async () => {
      clawTalkRepairCalls += 1
      await config.onClawTalkRepair?.()
      return config.repairClawTalkResult || []
    },
    repairTelegramAgentRoutingRuntime: async () => {
      telegramRepairCalls += 1
      await config.onTelegramRepair?.()
      return config.repairTelegramResult || []
    },
    refreshOpenClawPluginRegistry: async (reason) => {
      registryRefreshReasons.push(reason)
      return { code: 0 }
    },
    ensureGatewayStartupPluginDefaults: async (repairSummary) => {
      startupRepairSummaries.push(repairSummary || null)
    },
    prepareOpenClawConfigForGatewayStartup: config.prepareOpenClawConfigForGatewayStartup || (async () => true),
    repairGatewayDatabase: config.repairGatewayDatabase,
    isInvalidOpenClawConfigText: config.isInvalidOpenClawConfigText || (() => false),
    scheduleOpenClawSessionLockSweep: () => undefined,
    sweepOpenClawSessionLocks: async () => undefined,
    stopControlCenterGatewayClient: () => undefined,
    log: {
      info: () => undefined,
      log: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    },
  }

  const service = createGatewayLifecycleService(options)
  return {
    envOverrides,
    registryRefreshReasons,
    startupRepairSummaries,
    get healthCalls() {
      return healthCalls
    },
    get readinessCalls() {
      return readinessCalls
    },
    lifecycleEvents,
    logs,
    processEvents,
    forceTerminationPids,
    service,
    spawnedChildren,
    spawnSpecs,
    spawnOptionsSeen,
    get releaseCalls() {
      return releaseCalls
    },
    get clawTalkRepairCalls() {
      return clawTalkRepairCalls
    },
    get telegramRepairCalls() {
      return telegramRepairCalls
    },
    get spawnCalls() {
      return spawnCalls
    },
    setNextHealth(healthy: boolean) {
      healthSequence.length = Math.max(healthCalls + 1, 1)
      healthSequence.fill(healthy)
    },
  }
}

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((innerResolve) => {
    resolve = innerResolve
  })
  return { promise, resolve }
}

test('buildGatewayRunArgs constructs the OpenClaw gateway command', () => {
  assert.deepEqual(buildGatewayRunArgs(18789), ['gateway', 'run', '--port', '18789', '--allow-unconfigured'])
})

test('health monitor contains probe errors and continues checking', async (context) => {
  context.mock.timers.enable({ apis: ['setInterval'] })
  let calls = 0
  const harness = createHarness({ healthProbe: async () => {
    calls += 1
    if (calls === 1) throw new Error('secret probe failure')
    return { healthy: true, payload: {} }
  } })
  harness.service.startGatewayHealthMonitor()
  context.mock.timers.tick(15_000)
  await new Promise((resolve) => setImmediate(resolve))
  assert.match(harness.logs.map((entry) => entry.message).join('\n'), /\[redacted\] probe failure/)
  assert.equal(harness.service.gatewayStatusSnapshot(false).restartScheduled, false)
  context.mock.timers.tick(15_000)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(calls, 2)
  harness.service.stopGatewayHealthMonitor()
})

test('health monitor leaves a live Gateway running through sustained readiness failure', async (context) => {
  context.mock.timers.enable({ apis: ['setInterval'] })
  let ready = false
  const harness = createHarness({
    healthProbe: async () => ({ healthy: harness.spawnCalls > 0, payload: {} }),
    readinessProbe: async () => ({
      reachable: true,
      ready,
      coreReady: ready,
      degraded: !ready,
      checkedAt: new Date().toISOString(),
      failing: ready ? [] : ['reload'],
      uptimeMs: 1_000,
      eventLoop: null,
    }),
    onSpawn: () => { ready = true },
  })
  assert.equal(await harness.service.ensureGatewayReady(), true)
  ready = false
  for (let probe = 0; probe < 22; probe += 1) {
    context.mock.timers.tick(15_000)
    await new Promise((resolve) => setImmediate(resolve))
  }
  assert.equal(await harness.service.isGatewayHealthy(), false)
  assert.equal(harness.spawnCalls, 1)
  assert.equal(harness.processEvents.some((event) => event.startsWith('terminate:')), false)
  ready = true
  assert.equal(await harness.service.isGatewayHealthy(), true)
  harness.service.stopGatewayHealthMonitor()
})

test('health monitor lets a responsive WebSocket veto recovery despite failed HTTP probes', async (context) => {
  context.mock.timers.enable({ apis: ['setInterval'] })
  let healthy = false
  let transportChecks = 0
  const harness = createHarness({
    healthProbe: async () => ({ healthy, payload: {} }),
    onSpawn: () => { healthy = true },
    probeGatewayTransport: async () => {
      transportChecks += 1
      return true
    },
  })
  assert.equal(await harness.service.ensureGatewayReady(), true)
  healthy = false
  for (let probe = 0; probe < 24; probe += 1) {
    context.mock.timers.tick(15_000)
    await new Promise((resolve) => setImmediate(resolve))
  }
  assert.equal(transportChecks, 1)
  assert.equal(harness.spawnCalls, 1)
  assert.equal(harness.processEvents.some((event) => event.startsWith('terminate:')), false)
  harness.service.stopGatewayHealthMonitor()
})

test('health monitor recovers an idle managed Gateway only after sustained liveness failure and active turns finish', async (context) => {
  context.mock.timers.enable({ apis: ['setInterval'] })
  let healthy = false
  let activeRuns = 1
  const harness = createHarness({
    healthProbe: async () => ({ healthy, payload: {} }),
    getActiveAgentRunCount: () => activeRuns,
    onSpawn: () => { healthy = true },
  })

  await harness.service.ensureGatewayRunning()
  assert.equal(harness.spawnCalls, 1)
  healthy = false
  harness.service.startGatewayHealthMonitor()

  for (let probe = 0; probe < 20; probe += 1) {
    context.mock.timers.tick(15_000)
    await new Promise((resolve) => setImmediate(resolve))
  }
  assert.equal(harness.spawnCalls, 1)
  assert.equal(harness.processEvents.some((event) => event.startsWith('terminate:')), false)
  assert.doesNotMatch(harness.logs.map((entry) => entry.message).join('\n'), /waiting for 1 active agent run/)
  context.mock.timers.tick(15_000)
  await new Promise((resolve) => setImmediate(resolve))
  assert.match(harness.logs.map((entry) => entry.message).join('\n'), /waiting for 1 active agent run/)

  activeRuns = 0
  context.mock.timers.tick(15_000)
  for (let turn = 0; turn < 10 && harness.spawnCalls < 2; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve))
  }

  assert.equal(harness.spawnCalls, 2)
  assert.ok(harness.processEvents.some((event) => event.startsWith('terminate:')))
  assert.equal(await harness.service.isGatewayHealthy(), true)
  harness.service.stopGatewayHealthMonitor()
})

test('health monitor does not overlap probes or restart after being stopped', async (context) => {
  context.mock.timers.enable({ apis: ['setInterval'] })
  let finishProbe!: (value: { healthy: boolean; payload: unknown }) => void
  let calls = 0
  const harness = createHarness({ healthProbe: () => {
    calls += 1
    return new Promise((resolve) => { finishProbe = resolve })
  } })
  harness.service.startGatewayHealthMonitor()
  context.mock.timers.tick(30_000)
  assert.equal(calls, 1)
  harness.service.stopGatewayHealthMonitor()
  finishProbe({ healthy: false, payload: null })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(harness.service.gatewayStatusSnapshot(false).restartScheduled, false)
})

test('a restarted health monitor can probe while an earlier probe is still pending', async (context) => {
  context.mock.timers.enable({ apis: ['setInterval'] })
  const probes: Array<(value: { healthy: boolean; payload: unknown }) => void> = []
  const harness = createHarness({ healthProbe: () => new Promise((resolve) => probes.push(resolve)) })
  harness.service.startGatewayHealthMonitor()
  context.mock.timers.tick(15_000)
  harness.service.stopGatewayHealthMonitor()
  harness.service.startGatewayHealthMonitor()
  context.mock.timers.tick(15_000)
  assert.equal(probes.length, 2)
  probes[0]({ healthy: false, payload: null })
  await new Promise((resolve) => setImmediate(resolve))
  context.mock.timers.tick(15_000)
  assert.equal(probes.length, 2, 'the stale probe must not clear the current in-flight check')
  assert.equal(harness.service.gatewayStatusSnapshot(false).restartScheduled, false)
  probes[1]({ healthy: true, payload: {} })
  await new Promise((resolve) => setImmediate(resolve))
  harness.service.stopGatewayHealthMonitor()
})

test('a probe started before recovery was paused cannot affect the resumed monitor', async (context) => {
  context.mock.timers.enable({ apis: ['setInterval'] })
  const probes: Array<(value: { healthy: boolean; payload: unknown }) => void> = []
  const harness = createHarness({ healthProbe: () => new Promise((resolve) => probes.push(resolve)) })
  harness.service.startGatewayHealthMonitor()
  context.mock.timers.tick(15_000)
  harness.service.pauseAutoRestart()
  harness.service.resumeAutoRestartAfterConfigRepair()
  context.mock.timers.tick(15_000)
  assert.equal(probes.length, 2)
  probes[0]({ healthy: false, payload: null })
  await new Promise((resolve) => setImmediate(resolve))
  context.mock.timers.tick(15_000)
  assert.equal(probes.length, 2)
  assert.equal(harness.service.gatewayStatusSnapshot(false).restartScheduled, false)
  probes[1]({ healthy: true, payload: {} })
  await new Promise((resolve) => setImmediate(resolve))
  harness.service.stopGatewayHealthMonitor()
})

test('a healthy probe from a replaced Gateway cannot complete the replacement startup', async (context) => {
  context.mock.timers.enable({ apis: ['setInterval'] })
  let probeCount = 0
  let resolveOldProbe!: (value: { healthy: boolean; payload: unknown }) => void
  let resolveReplacementProbe!: (value: { healthy: boolean; payload: unknown }) => void
  const oldProbe = new Promise<{ healthy: boolean; payload: unknown }>((resolve) => { resolveOldProbe = resolve })
  const replacementProbe = new Promise<{ healthy: boolean; payload: unknown }>((resolve) => { resolveReplacementProbe = resolve })
  const harness = createHarness({
    startupMaintenanceMode: 'off',
    startupHealthGraceMs: 60_000,
    startupHealthConfirmTimeoutMs: 50,
    startupHealthPollMs: 1,
    healthProbe: () => {
      probeCount += 1
      if (probeCount === 1 || probeCount === 4) return Promise.resolve({ healthy: false, payload: null })
      if (probeCount === 2) return Promise.resolve({ healthy: true, payload: {} })
      if (probeCount === 3) return oldProbe
      if (probeCount === 5) return replacementProbe
      return Promise.resolve({ healthy: false, payload: null })
    },
  })

  await harness.service.ensureGatewayRunning()
  context.mock.timers.tick(15_000)
  assert.equal(probeCount, 3)

  const restart = harness.service.tryRestartGatewayService({ force: true, reason: 'replace during health probe' })
  for (let turn = 0; turn < 100 && (harness.spawnCalls < 2 || probeCount < 5); turn += 1) {
    await new Promise((resolve) => setImmediate(resolve))
  }
  assert.equal(harness.spawnCalls, 2)
  assert.equal(probeCount, 5)
  harness.spawnedChildren[1]?.stderr?.emit('data', Buffer.from('startup migrations are already running\n'))
  assert.equal(harness.service.gatewayStatusSnapshot(false).migration.active, true)
  const replacementLastHealthyAt = harness.service.gatewayStatusSnapshot(false).lastHealthyAt

  resolveOldProbe({ healthy: true, payload: {} })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(harness.service.gatewayStatusSnapshot(false).migration.active, true)
  assert.equal(harness.service.gatewayStatusSnapshot(false).lastHealthyAt, replacementLastHealthyAt)
  resolveReplacementProbe({ healthy: true, payload: {} })
  await restart
  assert.equal(harness.service.gatewayStatusSnapshot(false).migration.active, false)
  harness.service.stopGatewayHealthMonitor()
})

test('an unexpected process exit schedules recovery without waiting for health or pipe closure', async () => {
  let spawned = false
  let exited = false
  const harness = createHarness({
    healthProbe: async () => {
      if (exited) throw new Error('secret probe failure')
      return { healthy: spawned, payload: {} }
    },
    onSpawn: () => { spawned = true },
  })
  await harness.service.ensureGatewayRunning()
  exited = true
  harness.spawnedChildren[0]?.emit('exit', 3221225477, null)
  harness.spawnedChildren[0]?.emit('close', 3221225477, null)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(harness.service.gatewayStatusSnapshot(false).restartScheduled, true)
  assert.match(harness.logs.map((entry) => entry.message).join('\n'), /process exited \(code=0xC0000005, signal=none\)/)
  harness.service.clearRestartTimer()
  harness.service.stopGatewayHealthMonitor()
})

test('a brief healthy Gateway restart does not erase crash-loop backoff', async (context) => {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] })
  let healthy = false
  let spawned = 0
  const harness = createHarness({
    startupMaintenanceMode: 'off',
    startupHealthConfirmTimeoutMs: 60_000,
    startupHealthPollMs: 15_000,
    delayMs: async (ms) => context.mock.timers.tick(ms),
    healthProbe: async () => ({ healthy, payload: {} }),
    onSpawn: () => {
      spawned += 1
      if (spawned === 2) setTimeout(() => { healthy = true }, 30_000)
      else healthy = spawned >= 3
    },
  })

  await harness.service.ensureGatewayRunning()
  harness.spawnedChildren[0]?.emit('exit', 1, null)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(harness.service.gatewayStatusSnapshot(false).restartCount, 1)

  context.mock.timers.tick(1_000)
  for (let turn = 0; turn < 100 && harness.spawnCalls < 2; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve))
  }
  for (let turn = 0; turn < 100 && harness.service.gatewayStatusSnapshot(false).ensureInFlight; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve))
  }

  assert.equal(harness.spawnCalls, 2)
  assert.ok(harness.service.gatewayStatusSnapshot(false).lastHealthyAt)
  assert.equal(harness.service.gatewayStatusSnapshot(false).restartCount, 1)

  healthy = false
  harness.spawnedChildren[1]?.emit('exit', 1, null)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(harness.service.gatewayStatusSnapshot(false).restartCount, 2)
  assert.match(harness.logs.map((entry) => entry.message).join('\n'), /restart scheduled in 2000ms \(attempt #2\)/)

  context.mock.timers.tick(2_000)
  for (let turn = 0; turn < 100 && harness.spawnCalls < 3; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve))
  }
  for (let turn = 0; turn < 100 && harness.service.gatewayStatusSnapshot(false).ensureInFlight; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve))
  }
  assert.equal(harness.spawnCalls, 3)
  assert.ok(harness.service.gatewayStatusSnapshot(false).lastHealthyAt)
  assert.equal(harness.service.gatewayStatusSnapshot(false).restartCount, 2)

  context.mock.timers.tick(15_000)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(harness.service.gatewayStatusSnapshot(false).restartCount, 2)
  context.mock.timers.tick(30_000)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(harness.service.gatewayStatusSnapshot(false).restartCount, 0)
  harness.service.clearRestartTimer()
  harness.service.stopGatewayHealthMonitor()
})

test('an agent database schema failure invokes Doctor once and pauses when repair fails', async () => {
  let repairs = 0
  const harness = createHarness({
    healthFromActiveProcess: true,
    repairGatewayDatabase: async () => { repairs += 1; return false },
  })
  await harness.service.ensureGatewayRunning()
  const child = harness.spawnedChildren[0]
  child.stderr?.emit('data', Buffer.from('OpenClaw agent database C:/agent.sqlite metadata schema version 1 does not match 38; run openclaw doctor --fix before compacting it.'))
  child.emit('exit', 78, null)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(repairs, 1)
  assert.equal(harness.service.gatewayStatusSnapshot(false).autoRestartPaused, true)
  assert.equal(harness.service.gatewayStatusSnapshot(false).restartScheduled, false)
  assert.match(harness.logs.map((entry) => entry.message).join('\n'), /Doctor could not repair/)
  harness.service.stopGatewayHealthMonitor()
})

test('a permanent startup failure pauses automatic restart', async () => {
  const harness = createHarness({ healthFromActiveProcess: true })
  await harness.service.ensureGatewayRunning()
  harness.spawnedChildren[0].emit('exit', 78, null)
  assert.equal(harness.service.gatewayStatusSnapshot(false).autoRestartPaused, true)
  assert.equal(harness.service.gatewayStatusSnapshot(false).restartScheduled, false)
  harness.service.stopGatewayHealthMonitor()
})

test('an agent database error in the replacement process still triggers repair', async () => {
  let repairs = 0
  let spawned = 0
  const harness = createHarness({
    healthFromActiveProcess: true,
    repairGatewayDatabase: async () => { repairs += 1; return false },
    onSpawn: (child) => {
      spawned += 1
      if (spawned === 2) process.nextTick(() => {
        child.stderr?.emit('data', Buffer.from('OpenClaw agent database C:/agent.sqlite metadata schema version 1 does not match 38; run openclaw doctor --fix before compacting it.'))
        child.emit('exit', 78, null)
      })
    },
  })
  await harness.service.ensureGatewayRunning()
  await harness.service.tryRestartGatewayService({ force: true, reason: 'unit settings restart' })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(repairs, 1)
  assert.equal(harness.service.gatewayStatusSnapshot(false).autoRestartPaused, true)
  harness.service.stopGatewayHealthMonitor()
})

test('Gateway admission wakes promptly after plugin maintenance and cancellation', async () => {
  const started = deferred()
  const finishMutation = deferred()
  const harness = createHarness()
  const mutation = harness.service.withGatewayStoppedForPluginMutation('test', async () => {
    started.resolve()
    await finishMutation.promise
    return 'done'
  })
  await started.promise
  assert.equal(harness.service.isGatewayRestartAdmissionPaused(), true)
  const controller = new AbortController()
  const cancelled = harness.service.waitForGatewayAdmission(controller.signal).then(
    () => 'admitted',
    (error: Error) => error.name,
  )
  const admitted = harness.service.waitForGatewayAdmission().then(() => 'admitted')
  controller.abort()
  assert.equal(await Promise.race([cancelled, new Promise((resolve) => setImmediate(() => resolve('delayed')))]), 'AbortError')
  finishMutation.resolve()
  await mutation
  assert.equal(await Promise.race([admitted, new Promise((resolve) => setImmediate(() => resolve('delayed')))]), 'admitted')
  assert.equal(harness.service.isGatewayRestartAdmissionPaused(), false)
})

test('Codex harness refresh holds new turns quietly while the current Gateway run drains', async () => {
  let activeRuns = 0
  const harness = createHarness({
    healthFromActiveProcess: true,
    getActiveAgentRunCount: () => activeRuns,
    delayMs: async () => new Promise((resolve) => setImmediate(resolve)),
  })

  await harness.service.ensureGatewayRunning()
  activeRuns = 1
  const releaseAdmission = harness.service.holdGatewayAdmission('Codex plugin activation', true)
  const admitted = harness.service.waitForGatewayAdmission().then(() => true)
  const restart = harness.service.tryRestartGatewayService({
    force: true,
    reason: 'Codex plugin activation requires a fresh Gateway harness',
    quietDuringAgentRunDrain: true,
  })
  await new Promise((resolve) => setImmediate(resolve))

  assert.equal(harness.service.isGatewayRestartAdmissionPaused(), true)
  assert.doesNotMatch(harness.logs.map((entry) => entry.message).join('\n'), /Gateway turn admission paused|waiting for 1 active agent run/)
  activeRuns = 0

  const result = await restart
  assert.equal(result.restarted, true)
  assert.equal(harness.spawnCalls, 2)
  assert.equal(harness.service.isGatewayRestartAdmissionPaused(), true, 'the Codex activation hold stays until its owner releases it')

  releaseAdmission()
  assert.equal(harness.service.isGatewayRestartAdmissionPaused(), false)
  assert.equal(await admitted, true)
  harness.service.stopGatewayHealthMonitor()
})

test('plugin maintenance keeps a successful mutation and queues Gateway recovery after an unhealthy restart', async () => {
  const harness = createHarness({
    healthSequence: [false, false, true],
    startupHealthGraceMs: 1,
    startupHealthConfirmTimeoutMs: 1,
    startupHealthPollMs: 0,
  })

  await harness.service.ensureGatewayRunning()
  harness.setNextHealth(false)
  const result = await harness.service.withGatewayStoppedForPluginMutation('install plugin codex', async () => 'installed')

  assert.equal(result.value, 'installed')
  assert.equal(result.restarted, false)
  assert.equal(result.recoveryScheduled, true)
  assert.match(result.detail, /Gateway recovery is pending an automatic retry/)
  assert.equal(harness.service.lifecycleSnapshot().lastRestartOutcome, 'scheduled')
  assert.equal(harness.service.gatewayStatusSnapshot(false).autoRestartPaused, false)
  assert.match(harness.logs.map((entry) => entry.message).join('\n'), /will retry automatically/)

  harness.service.clearRestartTimer()
  harness.service.stopGatewayHealthMonitor()
})

test('plugin mutation rechecks agent activity before force-stopping after graceful shutdown stalls', async (context) => {
  context.mock.timers.enable({ apis: ['Date'] })
  let activeRunReads = 0
  let operationRan = false
  const harness = createHarness({
    healthFromActiveProcess: true,
    startupMaintenanceMode: 'off',
    startupHealthConfirmTimeoutMs: 1,
    startupHealthPollMs: 15_000,
    keepAliveAfterGracefulStop: true,
    getActiveAgentRunCount: () => ++activeRunReads <= 2 ? 0 : 1,
    delayMs: async (ms) => context.mock.timers.tick(ms),
  })

  await harness.service.ensureGatewayRunning()
  await assert.rejects(
    harness.service.withGatewayStoppedForPluginMutation('install plugin codex', async () => {
      operationRan = true
      return 'installed'
    }),
    /1 agent run\(s\) were active/,
  )

  assert.equal(activeRunReads, 3)
  assert.equal(operationRan, false)
  assert.deepEqual(harness.forceTerminationPids, [])
  assert.equal(harness.spawnCalls, 1)
  assert.equal(harness.service.gatewayStatusSnapshot(false).processRunning, true)
  assert.equal(harness.service.isGatewayRestartAdmissionPaused(), false)
  harness.service.stopGatewayHealthMonitor()
})

test('ensureGatewayRunning records unavailable runtime without spawning', async () => {
  const harness = createHarness({ runtimeAvailable: false, healthSequence: [false, false] })

  await harness.service.ensureGatewayRunning()

  assert.equal(harness.spawnCalls, 0)
  assert.match(harness.logs.map((entry) => entry.message).join('\n'), /failed to start: Error: missing-runtime/)
  assert.equal(harness.service.gatewayStatusSnapshot(false).state, 'offline')
})

test('migration-lock output remains visible across Gateway startup retries until health recovers', async () => {
  const harness = createHarness({
    healthSequence: [false, false, false],
    onSpawn: (child) => {
      setTimeout(() => {
        child.stderr?.emit('data', Buffer.from(
          '[openclaw] Reason: OpenClaw startup migrations are already running for this state directory; retry after 2026-08-12T23:34:17.556Z.\n',
        ))
      }, 0)
    },
  })

  await harness.service.ensureGatewayRunning()
  await new Promise((resolve) => setTimeout(resolve, 10))

  const status = harness.service.gatewayStatusSnapshot(false)
  assert.equal(status.migration.active, true)
  assert.equal(status.migration.retryAfterAt, '2026-08-12T23:34:17.556Z')
  assert.match(status.migration.message, /startup migrations/i)

  harness.setNextHealth(true)
  assert.equal(await harness.service.isGatewayHealthy(), true)
  assert.equal(harness.service.gatewayStatusSnapshot(true).migration.active, false)
})

test('automatic recovery leaves an unhealthy external listener alone', async () => {
  const harness = createHarness({ healthSequence: [false], listenerPid: 4321, portBusy: true })

  const result = await harness.service.tryRestartGatewayService({ reason: 'unit external listener' })
  harness.service.stopGatewayHealthMonitor()

  assert.equal(result.restarted, false)
  assert.match(result.detail, /Automatic recovery preserves any existing listener/)
  assert.equal(harness.releaseCalls, 0)
  assert.equal(harness.spawnCalls, 0)
  assert.equal(harness.service.gatewayStatusSnapshot(false, 4321).state, 'unresponsive')
})

test('ensureGatewayRunning starts a replacement after an occupied listener exits on its own', async () => {
  const harness = createHarness({
    healthSequence: [false, false, true],
    portBusySequence: [true],
  })

  await harness.service.ensureGatewayRunning()
  harness.service.stopGatewayHealthMonitor()

  assert.equal(harness.releaseCalls, 0)
  assert.equal(harness.spawnCalls, 1)
  assert.deepEqual(harness.spawnSpecs[0]?.args, ['gateway', 'run', '--port', '19999', '--allow-unconfigured'])
  assert.equal(harness.service.gatewayStatusSnapshot(true).state, 'healthy')
})

test('a manual stop cancels an in-flight startup until an explicit start resumes it', async () => {
  const repairEntered = deferred()
  const finishRepair = deferred()
  const harness = createHarness({
    healthFromActiveProcess: true,
    onTelegramRepair: async () => {
      repairEntered.resolve()
      await finishRepair.promise
    },
  })

  const pendingStart = harness.service.ensureGatewayRunning()
  await repairEntered.promise
  const stop = await harness.service.stopGatewayRuntime()
  assert.equal(stop.stopped, true)

  finishRepair.resolve()
  await pendingStart
  assert.equal(harness.spawnCalls, 0)
  assert.equal(harness.service.gatewayStatusSnapshot(false).autoRestartPaused, true)

  await harness.service.ensureGatewayRunning()
  assert.equal(harness.spawnCalls, 0)

  await harness.service.ensureGatewayRunning(true)
  harness.service.stopGatewayHealthMonitor()
  assert.equal(harness.spawnCalls, 1)
  assert.equal(harness.service.gatewayStatusSnapshot(true).autoRestartPaused, false)
})

test('ensureGatewayRunning attaches to an existing gateway listener that becomes healthy', async () => {
  const harness = createHarness({
    healthSequence: [false, false, true],
    listenerPid: 4321,
    portBusySequence: [true],
  })

  await harness.service.ensureGatewayRunning()
  harness.service.stopGatewayHealthMonitor()

  assert.equal(harness.releaseCalls, 0)
  assert.equal(harness.spawnCalls, 0)
  assert.match(harness.logs.map((entry) => entry.message).join('\n'), /attached to existing healthy gateway listener pid=4321/)
  assert.equal(harness.service.gatewayStatusSnapshot(true, 4321).state, 'healthy')
})

test('ensureGatewayRunning starts independent plugin repairs in parallel', async () => {
  const clawTalkRepair = deferred()
  const telegramRepair = deferred()
  const repairStarts: string[] = []
  const harness = createHarness({
    healthSequence: [false, false, true],
    onClawTalkRepair: async () => {
      repairStarts.push('clawtalk')
      await clawTalkRepair.promise
    },
    onTelegramRepair: async () => {
      repairStarts.push('telegram')
      await telegramRepair.promise
    },
  })

  const ensure = harness.service.ensureGatewayRunning()
  await new Promise((resolve) => setImmediate(resolve))

  assert.deepEqual(repairStarts.sort(), ['clawtalk', 'telegram'])
  clawTalkRepair.resolve()
  telegramRepair.resolve()
  await ensure
  harness.service.stopGatewayHealthMonitor()

  assert.equal(harness.clawTalkRepairCalls, 1)
  assert.equal(harness.telegramRepairCalls, 1)
  assert.equal(harness.spawnCalls, 1)
})

test('ensureGatewayRunning never spawns a second gateway while the owned startup process is still alive', async () => {
  const harness = createHarness({
    healthSequence: [false],
    delayMs: (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 5))),
  })

  await harness.service.ensureGatewayRunning()
  assert.equal(harness.spawnCalls, 1)

  await harness.service.ensureGatewayRunning()
  harness.service.stopGatewayHealthMonitor()

  assert.equal(harness.spawnCalls, 1)
  assert.ok(harness.logs.some((entry) => entry.message.includes('refusing to spawn a duplicate')))
})

test('ensureGatewayRunning passes startup repair results into defaults without duplicate registry refresh', async () => {
  const harness = createHarness({
    healthSequence: [false, false, true],
    repairClawTalkResult: ['clawtalk-root'],
    repairTelegramResult: ['telegram-runtime'],
  })

  await harness.service.ensureGatewayRunning()
  harness.service.stopGatewayHealthMonitor()

  assert.equal(harness.clawTalkRepairCalls, 1)
  assert.equal(harness.telegramRepairCalls, 1)
  assert.deepEqual(harness.registryRefreshReasons, ['clawtalk-startup-repair'])
  assert.deepEqual(harness.startupRepairSummaries[0], {
    repairedClawTalkManifests: ['clawtalk-root'],
    repairedTelegramRuntimes: ['telegram-runtime'],
    clawTalkRegistryRefreshed: true,
  })
})

test('normal startup spawns without rebuilding the persisted plugin registry', async () => {
  const harness = createHarness({ healthSequence: [false, false, true] })

  await harness.service.ensureGatewayRunning()
  harness.service.stopGatewayHealthMonitor()

  assert.equal(harness.spawnCalls, 1)
  assert.deepEqual(harness.registryRefreshReasons, [])
  assert.equal(harness.spawnOptionsSeen[0]?.detached, process.platform !== 'win32')
})

test('fast startup skips optional maintenance but repairs Telegram bundles before spawning', async () => {
  const order: string[] = []
  const harness = createHarness({
    startupMaintenanceMode: 'off',
    healthSequence: [false, false, true],
    repairClawTalkResult: ['should-not-run'],
    repairTelegramResult: ['telegram-runtime'],
    onTelegramRepair: () => order.push('telegram-repair'),
    onSpawn: () => order.push('spawn'),
  })

  await harness.service.ensureGatewayRunning()
  harness.service.stopGatewayHealthMonitor()

  assert.equal(harness.spawnCalls, 1)
  assert.equal(harness.clawTalkRepairCalls, 0)
  assert.equal(harness.telegramRepairCalls, 1)
  assert.deepEqual(order, ['telegram-repair', 'spawn'])
  assert.deepEqual(harness.registryRefreshReasons, [])
  assert.deepEqual(harness.startupRepairSummaries, [])
  assert.ok(harness.logs.some((entry) => entry.message.includes('before Gateway spawn')))
  assert.match(harness.logs.map((entry) => entry.message).join('\n'), /maintenance disabled for fast start/i)
})

test('deferred startup prepares Telegram before spawning and waits for health before other maintenance', async () => {
  let healthCalls = 0
  let maintenanceStarted = 0
  let resolveStartupProbe!: (value: { healthy: boolean; payload: unknown }) => void
  const startupProbe = new Promise<{ healthy: boolean; payload: unknown }>((resolve) => {
    resolveStartupProbe = resolve
  })
  const harness = createHarness({
    startupMaintenanceMode: 'deferred',
    startupHealthConfirmTimeoutMs: 5_000,
    healthProbe: () => {
      healthCalls += 1
      return healthCalls === 1
        ? Promise.resolve({ healthy: false, payload: null })
        : startupProbe
    },
    onClawTalkRepair: () => { maintenanceStarted += 1 },
  })

  const startup = harness.service.ensureGatewayReady()
  for (let turn = 0; turn < 100 && (!harness.spawnCalls || healthCalls < 2); turn += 1) {
    await new Promise((resolve) => setImmediate(resolve))
  }
  assert.equal(harness.spawnCalls, 1)
  assert.equal(harness.telegramRepairCalls, 1, 'the Gateway has the Telegram patch when it starts')
  assert.equal(healthCalls, 2)

  await new Promise((resolve) => setTimeout(resolve, 1_600))
  const maintenanceStartedBeforeHealth = maintenanceStarted
  resolveStartupProbe({ healthy: true, payload: {} })
  assert.equal(await startup, true)
  for (let turn = 0; turn < 100 && maintenanceStarted === 0; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve))
  }
  harness.service.stopGatewayHealthMonitor()

  assert.equal(maintenanceStartedBeforeHealth, 0)
  assert.equal(maintenanceStarted, 1)
  assert.equal(harness.telegramRepairCalls, 1, 'deferred maintenance reuses the Telegram repair result')
  assert.equal(healthCalls, 2, 'deferred maintenance shares startup health without another probe')
})

test('fast startup does not repeat the failed health probe before checking the port and spawning', async () => {
  let healthCalls = 0
  const healthCallsAtSpawn: number[] = []
  const harness = createHarness({
    startupMaintenanceMode: 'off',
    healthProbe: async () => ({ healthy: ++healthCalls > 1, payload: {} }),
    onSpawn: () => healthCallsAtSpawn.push(healthCalls),
  })

  await harness.service.ensureGatewayRunning()
  harness.service.stopGatewayHealthMonitor()

  assert.deepEqual(healthCallsAtSpawn, [1])
  assert.equal(healthCalls, 2)
  assert.equal(harness.spawnCalls, 1)
})

test('client startup reuses its recent failed health probe before checking the port and spawning', async () => {
  let healthCalls = 0
  const healthCallsAtSpawn: number[] = []
  const harness = createHarness({
    startupMaintenanceMode: 'off',
    healthProbe: async () => ({ healthy: ++healthCalls > 0, payload: {} }),
    onSpawn: () => healthCallsAtSpawn.push(healthCalls),
  })

  await harness.service.ensureGatewayRunning(false, true)
  harness.service.stopGatewayHealthMonitor()

  assert.deepEqual(healthCallsAtSpawn, [0])
  assert.equal(healthCalls, 1, 'the remaining health probe confirms the spawned Gateway')
  assert.equal(harness.spawnCalls, 1)
})

test('Gateway health confirmation starts on the child spawn event without waiting for log output', async () => {
  let healthCalls = 0
  const harness = createHarness({
    startupMaintenanceMode: 'off',
    startupOutput: false,
    healthProbe: async () => ({ healthy: ++healthCalls > 1, payload: {} }),
  })
  const startedAt = Date.now()

  const ready = await harness.service.ensureGatewayReady()
  harness.service.stopGatewayHealthMonitor()

  assert.equal(ready, true)
  assert.equal(healthCalls, 2)
  assert.ok(Date.now() - startedAt < 1_000, 'startup should not wait for the old fixed log fallback')
  assert.equal(harness.spawnCalls, 1)
})

test('managed startup emits a redacted phase summary when OpenClaw reports ready', async () => {
  const harness = createHarness({
    startupMaintenanceMode: 'off',
    startupOutput: false,
    healthFromActiveProcess: true,
    onSpawn: (child) => {
      process.nextTick(() => child.stdout?.emit('data', Buffer.from([
        '[gateway] startup phase: cli.environment.config-recovery starting total=100ms',
        '[gateway] startup phase: cli.environment.config-recovery completed total=135ms rssMb=1188.5 heapUsedMb=245.2 workers=12 token=secret-fixture',
        '[gateway] startup phase: gateway.model-preparation starting total=140ms',
        '[gateway] startup phase: gateway.model-preparation completed total=240ms workers=13',
        'Gateway ready',
      ].join('\n') + '\n')))
    },
  })

  const ready = await harness.service.ensureGatewayReady()
  harness.service.stopGatewayHealthMonitor()
  const summaries = harness.logs.filter((entry) => entry.message.startsWith('OpenClaw startup phase summary'))

  assert.equal(ready, true)
  assert.equal(summaries.length, 1)
  assert.match(summaries[0].message, /gateway\.model-preparation 100ms/)
  assert.match(summaries[0].message, /RSS 1189 MiB/)
  assert.match(summaries[0].message, /12 workers/)
  assert.doesNotMatch(summaries[0].message, /secret-fixture|token=/i)
})

test('sidecar phase names ending in ready do not mark Gateway ready before /readyz confirms core admission', async () => {
  const harness = createHarness({
    startupMaintenanceMode: 'off',
    startupOutput: false,
    healthFromActiveProcess: true,
    readinessSequence: [false, true],
    startupHealthConfirmTimeoutMs: 100,
    startupHealthPollMs: 1,
    delayMs: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    onSpawn: (child) => {
      process.nextTick(() => child.stdout?.emit('data', Buffer.from(
        '[gateway] startup phase: sidecars.worker-environments.github-ready 0.9ms total=1ms\n',
      )))
    },
  })

  const ready = await harness.service.ensureGatewayReady()
  harness.service.stopGatewayHealthMonitor()
  const timeline = harness.service.gatewayStatusSnapshot(false).startup.timeline

  assert.equal(ready, true)
  assert.equal(harness.spawnCalls, 1)
  assert.ok(harness.logs.some((entry) => entry.message.includes('sidecars.worker-environments.github-ready')))
  const readyEvents = timeline.filter((event) => event.phase === 'ready' && event.status === 'completed')
  assert.equal(readyEvents.length, 1)
  assert.match(readyEvents[0].message, /confirmed by \/readyz/)
})

test('Gateway startup remains healthy through the recorded 363-second cold-start window', async (context) => {
  context.mock.timers.enable({ apis: ['Date'] })
  const startupAt = Date.now()
  const reachedFiveMinutes = deferred()
  const continueStartup = deferred()
  const harness = createHarness({
    startupMaintenanceMode: 'off',
    startupHealthConfirmTimeoutMs: 480_000,
    startupHealthPollMs: 1_500,
    delayMs: async (ms) => {
      context.mock.timers.tick(ms)
      if (Date.now() - startupAt === 300_000) {
        reachedFiveMinutes.resolve()
        await continueStartup.promise
      }
    },
    healthProbe: async () => ({ healthy: Date.now() - startupAt >= 363_000, payload: {} }),
  })

  const pendingReady = harness.service.ensureGatewayReady()
  await reachedFiveMinutes.promise
  const atFiveMinutes = harness.service.gatewayStatusSnapshot(false)
  continueStartup.resolve()
  const ready = await pendingReady
  const status = harness.service.gatewayStatusSnapshot(ready)
  harness.service.stopGatewayHealthMonitor()

  assert.equal(atFiveMinutes.state, 'starting')
  assert.equal(atFiveMinutes.processRunning, true)
  assert.equal(ready, true)
  assert.equal(Date.now() - startupAt, 363_000)
  assert.equal(harness.spawnCalls, 1)
  assert.equal(status.state, 'healthy')
  assert.doesNotMatch(harness.logs.map((entry) => entry.message).join('\n'), /health check did not confirm/i)
})

test('ensureGatewayReady returns healthy without repeating the caller health probe', async () => {
  let healthCalls = 0
  const harness = createHarness({
    startupMaintenanceMode: 'off',
    healthProbe: async () => ({ healthy: ++healthCalls === 1, payload: {} }),
  })

  const ready = await harness.service.ensureGatewayReady()
  harness.service.stopGatewayHealthMonitor()

  assert.equal(ready, true)
  assert.equal(healthCalls, 1)
  assert.equal(harness.spawnCalls, 0)
})

test('a live Gateway is not ready for agent turns until /readyz confirms agent routes', async (context) => {
  context.mock.timers.enable({ apis: ['Date'] })
  const harness = createHarness({
    healthSequence: [true],
    readinessSequence: [false],
    portBusy: true,
    listenerPid: 4321,
    startupHealthConfirmTimeoutMs: 50,
    delayMs: async (ms) => { context.mock.timers.tick(ms) },
  })

  const ready = await harness.service.ensureGatewayReady()
  harness.service.stopGatewayHealthMonitor()

  assert.equal(ready, false)
  assert.ok(harness.readinessCalls > 0)
  assert.equal(harness.spawnCalls, 0, 'an unready existing listener must not be replaced by a duplicate Gateway')
  assert.equal(harness.service.gatewayStatusSnapshot(false).lastHealthyAt, null)
  assert.match(harness.logs.map((entry) => entry.message).join('\n'), /agent readiness is not confirmed/i)
})

test('Gateway readiness fails closed when core agent admission is not ready', async (context) => {
  context.mock.timers.enable({ apis: ['Date'] })
  const harness = createHarness({
    healthSequence: [true],
    readinessProbe: async () => ({
      reachable: true,
      ready: true,
      coreReady: false,
      degraded: false,
      checkedAt: new Date().toISOString(),
      failing: ['agent-database:default'],
      uptimeMs: 1_000,
      eventLoop: null,
    }),
    portBusy: true,
    listenerPid: 4321,
    startupHealthConfirmTimeoutMs: 50,
    delayMs: async (ms) => { context.mock.timers.tick(ms) },
  })

  const ready = await harness.service.ensureGatewayReady()
  harness.service.stopGatewayHealthMonitor()

  assert.equal(ready, false)
  assert.equal(harness.service.gatewayStatusSnapshot(false).lastHealthyAt, null)
  assert.equal(harness.spawnCalls, 0)
})

test('pending default agent database inspection keeps startup pending and defers recovery', async (context) => {
  context.mock.timers.enable({ apis: ['Date', 'setInterval'] })
  const delays: number[] = []
  let readinessCalls = 0
  let healthCalls = 0
  const harness = createHarness({
    startupMaintenanceMode: 'off',
    startupHealthGraceMs: 0,
    startupHealthConfirmTimeoutMs: 1,
    startupHealthPollMs: 1,
    healthProbe: async () => ({ healthy: healthCalls++ > 0, payload: {} }),
    readinessProbe: async () => {
      readinessCalls += 1
      if (readinessCalls > 1) {
        return {
          reachable: false,
          ready: false,
          coreReady: false,
          degraded: true,
          checkedAt: new Date().toISOString(),
          failing: [],
          uptimeMs: null,
          eventLoop: null,
        }
      }
      return {
        reachable: true,
        ready: false,
        coreReady: false,
        degraded: true,
        checkedAt: new Date().toISOString(),
        failing: ['agent-database:hn-architect'],
        pendingAgentDatabaseIds: ['hn-architect'],
        uptimeMs: 1_000,
        eventLoop: null,
      }
    },
    delayMs: async (ms) => {
      delays.push(ms)
      context.mock.timers.tick(ms)
    },
  })

  const ready = await harness.service.ensureGatewayReady()

  assert.equal(ready, false, 'pending database inspection must not be reported as ready')
  assert.equal(harness.spawnCalls, 1)
  assert.ok(delays.includes(5_000), 'startup readiness probes should back off while database admission is pending')
  assert.equal(harness.service.gatewayStatusSnapshot(false).state, 'starting')
  assert.equal(harness.service.gatewayStatusSnapshot(false).healthy, false)

  for (let probe = 0; probe < 12; probe += 1) {
    context.mock.timers.tick(15_000)
    await new Promise((resolve) => setImmediate(resolve))
  }

  assert.ok(readinessCalls >= 2, 'the monitor should experience an unreachable readiness response')
  assert.equal(harness.spawnCalls, 1, 'a pending required database must not trigger recovery during its bounded admission grace')
  assert.equal(harness.processEvents.some((event) => event.startsWith('terminate:')), false)
  assert.match(harness.logs.map((entry) => entry.message).join('\n'), /agent database inspection.*keeping the listener running/i)
  harness.service.stopGatewayHealthMonitor()
})

test('pending default agent database inspection survives transient liveness timeouts', async (context) => {
  context.mock.timers.enable({ apis: ['Date', 'setInterval'] })
  const delays: number[] = []
  let healthCalls = 0
  const harness = createHarness({
    startupMaintenanceMode: 'off',
    startupHealthGraceMs: 0,
    startupHealthConfirmTimeoutMs: 1,
    startupHealthPollMs: 1,
    healthProbe: async () => {
      healthCalls += 1
      return { healthy: healthCalls === 2, payload: {} }
    },
    readinessProbe: async () => {
      return {
        reachable: true,
        ready: false,
        coreReady: false,
        degraded: true,
        checkedAt: new Date().toISOString(),
        failing: ['agent-database:hn-architect'],
        pendingAgentDatabaseIds: ['hn-architect'],
        uptimeMs: 1_000,
        eventLoop: null,
      }
    },
    delayMs: async (ms) => {
      delays.push(ms)
      context.mock.timers.tick(ms)
    },
  })

  const ready = await harness.service.ensureGatewayReady()

  assert.equal(ready, false, 'pending database inspection must not be reported as ready')
  assert.ok(delays.includes(5_000))

  for (let probe = 0; probe < 12; probe += 1) {
    context.mock.timers.tick(15_000)
    await new Promise((resolve) => setImmediate(resolve))
  }

  assert.equal(harness.spawnCalls, 1, 'transient liveness timeouts must not clear the bounded pending-admission grace')
  assert.equal(harness.processEvents.some((event) => event.startsWith('terminate:')), false)
  assert.ok(healthCalls > 1, 'the health monitor should observe liveness failures after pending admission is known')
  harness.service.stopGatewayHealthMonitor()
})

test('a channel readiness failure does not block ready agent routes', async () => {
  const harness = createHarness({
    healthSequence: [true],
    readinessProbe: async () => ({
      reachable: true,
      ready: false,
      coreReady: true,
      degraded: true,
      checkedAt: new Date().toISOString(),
      failing: ['telegram'],
      uptimeMs: 1_000,
      eventLoop: null,
    }),
  })

  const ready = await harness.service.ensureGatewayReady()
  harness.service.stopGatewayHealthMonitor()

  assert.equal(ready, true)
  assert.ok(harness.service.gatewayStatusSnapshot(true).lastHealthyAt)
  assert.equal(harness.spawnCalls, 0)
})

test('startup readiness wait shares the active lifecycle health probe', async () => {
  let healthCalls = 0
  const thirdProbeEntered = deferred()
  let resolveStartupProbe!: (health: { healthy: boolean; payload: unknown }) => void
  const startupProbe = new Promise<{ healthy: boolean; payload: unknown }>((resolve) => {
    resolveStartupProbe = resolve
  })
  const harness = createHarness({
    startupMaintenanceMode: 'off',
    healthProbe: async () => {
      healthCalls += 1
      if (healthCalls === 3) {
        thirdProbeEntered.resolve()
        return startupProbe
      }
      return { healthy: healthCalls > 3, payload: {} }
    },
  })

  const pendingReady = harness.service.ensureGatewayReady()
  await thirdProbeEntered.promise
  const pendingStartupWait = harness.service.waitForGatewayStartupHealthIfStarting()
  const healthCallsWhileStartupProbePending = healthCalls
  resolveStartupProbe({ healthy: true, payload: {} })
  const [ready, startup] = await Promise.all([pendingReady, pendingStartupWait])
  harness.service.stopGatewayHealthMonitor()

  assert.equal(healthCallsWhileStartupProbePending, 3)
  assert.equal(healthCalls, 3)
  assert.equal(ready, true)
  assert.deepEqual(startup, { waited: true, healthy: true })
})

test('non-forced restart confirms readiness without claiming a restart or duplicating the health probe', async () => {
  const harness = createHarness({ healthSequence: [true] })

  const result = await harness.service.tryRestartGatewayService()
  harness.service.stopGatewayHealthMonitor()

  assert.equal(result.restarted, false)
  assert.match(result.detail, /Gateway is healthy; no restart was needed/)
  assert.equal(harness.healthCalls, 1)
  assert.equal(harness.spawnCalls, 0)
})

test('ensureGatewayReady starts a cold Gateway from a recent failed probe and reports readiness', async () => {
  let spawned = false
  let healthCalls = 0
  const harness = createHarness({
    startupMaintenanceMode: 'off',
    healthProbe: async () => { healthCalls += 1; return { healthy: spawned, payload: {} } },
    onSpawn: () => { spawned = true },
  })

  const ready = await harness.service.ensureGatewayReady(false, false)
  harness.service.stopGatewayHealthMonitor()

  assert.equal(ready, true)
  assert.equal(healthCalls, 1)
  assert.equal(harness.spawnCalls, 1)
})

test('ensureGatewayRunning preserves an occupied port even when listener PID lookup fails', async () => {
  const harness = createHarness({
    healthSequence: [false, false],
    portBusySequence: [true, true],
    releaseResult: { released: false, detail: 'still listening' },
  })

  await harness.service.ensureGatewayRunning()
  harness.service.stopGatewayHealthMonitor()

  assert.equal(harness.releaseCalls, 0)
  assert.equal(harness.spawnCalls, 0)
  assert.equal(harness.service.gatewayStatusSnapshot(false).state, 'unresponsive')
})

test('forced restart releases the port and starts the gateway with Control Center stream URLs', async () => {
  const harness = createHarness({ healthSequence: [false, false, true, true] })

  const result = await harness.service.tryRestartGatewayService({ force: true, allowExternalTakeover: true, reason: 'unit forced restart' })
  harness.service.stopGatewayHealthMonitor()

  assert.equal(result.restarted, true)
  assert.equal(harness.releaseCalls, 1)
  assert.equal(harness.spawnCalls, 1)
  assert.deepEqual(harness.spawnSpecs[0]?.args, ['gateway', 'run', '--port', '19999', '--allow-unconfigured'])
  assert.equal(harness.envOverrides[0]?.CONTROL_CENTER_AGENT_TURN_STREAM_URL, 'http://127.0.0.1:13337/api/openclaw/agent-turn/stream')
  assert.equal(harness.envOverrides[0]?.AUTOMNIA_MANAGED_GATEWAY_RESTART_ON_CONFIG_RELOAD, '0')
  assert.equal(harness.envOverrides[0]?.CLAWTALK_CONTROL_CENTER_AGENT_TURN_STREAM_URL, 'http://127.0.0.1:13337/api/openclaw/agent-turn/stream')
  assert.equal(harness.envOverrides[0]?.CLAWTALK_CONTROL_CENTER_CONSOLE_FINAL_URL, 'http://127.0.0.1:13337/api/openclaw/clawtalk-console/final')
  assert.equal(
    harness.envOverrides[0]?.OPENCLAW_TELEGRAM_SPOOLED_HANDLER_TIMEOUT_MS,
    String(resolveTelegramSpooledHandlerTimeoutMs()),
  )
  assert.equal(harness.service.lifecycleSnapshot().lastRestartOutcome, 'succeeded')
  assert.equal(harness.healthCalls, 3, 'successful startup readiness is reused without a second confirmation probe')
})

test('Telegram ingress adoption timeout stays bounded and preserves valid overrides', () => {
  assert.equal(DEFAULT_TELEGRAM_SPOOLED_HANDLER_TIMEOUT_MS, 300_000)
  assert.equal(resolveTelegramSpooledHandlerTimeoutMs(undefined), 300_000)
  assert.equal(resolveTelegramSpooledHandlerTimeoutMs('900000'), 900_000)
  assert.equal(resolveTelegramSpooledHandlerTimeoutMs('0'), 300_000)
  assert.equal(resolveTelegramSpooledHandlerTimeoutMs('invalid'), 300_000)
})

test('forced restart waits for an active startup before replacing the gateway', async () => {
  const repair = deferred()
  const harness = createHarness({
    healthFromActiveProcess: true,
    onClawTalkRepair: async () => repair.promise,
    delayMs: (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 5))),
  })

  const initialStartup = harness.service.ensureGatewayRunning()
  await new Promise((resolve) => setImmediate(resolve))
  const restart = harness.service.tryRestartGatewayService({ force: true, reason: 'unit restart during startup' })
  await new Promise((resolve) => setImmediate(resolve))
  repair.resolve()

  const result = await restart
  await initialStartup
  harness.service.stopGatewayHealthMonitor()

  assert.equal(result.restarted, true)
  assert.equal(harness.spawnCalls, 2)
  assert.deepEqual(harness.processEvents, ['spawn:4243', 'terminate:4243', 'spawn:4244'])
})

test('output and errors from a replaced Gateway child cannot change current startup state', async () => {
  const harness = createHarness({ healthFromActiveProcess: true })
  await harness.service.ensureGatewayRunning()
  const replacedChild = harness.spawnedChildren[0]
  await new Promise((resolve) => setImmediate(resolve))

  const restart = await harness.service.tryRestartGatewayService({ force: true, reason: 'unit stale child output' })
  await new Promise((resolve) => setImmediate(resolve))

  assert.equal(restart.restarted, true)
  assert.equal(harness.spawnCalls, 2)
  const timelineBeforeStaleEvents = harness.service.gatewayStatusSnapshot(true).startup.timeline
  const logsBeforeStaleEvents = [...harness.logs]

  replacedChild.stdout?.emit('data', Buffer.from('Gateway reported ready\n'))
  replacedChild.stderr?.emit('data', Buffer.from(
    'OpenClaw startup migrations are already running for this state directory; retry after 2026-11-30T02:00:00.000Z.\n',
  ))
  replacedChild.emit('error', new Error('late error from replaced Gateway process'))

  const snapshot = harness.service.gatewayStatusSnapshot(true)
  assert.deepEqual(snapshot.startup.timeline, timelineBeforeStaleEvents)
  assert.equal(snapshot.migration.active, false)
  assert.deepEqual(harness.logs, logsBeforeStaleEvents)
  harness.service.stopGatewayHealthMonitor()
})

test('settings restart keeps the same gateway until active runs finish', async () => {
  const waiting = deferred()
  const finished = deferred()
  let activeRuns = 1
  const harness = createHarness({
    healthFromActiveProcess: true,
    getActiveAgentRunCount: () => activeRuns,
    delayMs: async () => {
      waiting.resolve()
      await finished.promise
    },
  })
  await harness.service.ensureGatewayRunning()
  const restart = harness.service.tryRestartGatewayService({ force: true, reason: 'settings changed' })
  await waiting.promise
  assert.deepEqual(harness.processEvents, ['spawn:4243'])
  assert.equal(harness.service.gatewayStatusSnapshot(true).healthy, true)
  activeRuns = 0
  finished.resolve()
  assert.equal((await restart).restarted, true)
  assert.deepEqual(harness.processEvents, ['spawn:4243', 'terminate:4243', 'spawn:4244'])
  harness.service.stopGatewayHealthMonitor()
})

test('forced restart rechecks agent activity immediately before stopping the Gateway', async () => {
  let activeRunReads = 0
  const harness = createHarness({
    healthFromActiveProcess: true,
    gatewayRestartDrainTimeoutMs: 0,
    getActiveAgentRunCount: () => {
      activeRunReads += 1
      return activeRunReads === 1 ? 0 : 1
    },
  })
  await harness.service.ensureGatewayRunning()

  const result = await harness.service.tryRestartGatewayService({ force: true, reason: 'late agent admission race' })

  assert.equal(activeRunReads, 2, 'restart performs a final fresh activity read after the drain reports idle')
  assert.equal(result.restarted, false)
  assert.match(result.detail, /agent run.*still active/i)
  assert.equal(harness.processEvents.some((event) => event.startsWith('terminate:')), false)
  assert.equal(harness.spawnCalls, 1)
  harness.service.stopGatewayHealthMonitor()
})

test('invalid-config recovery recognizes a diagnostic split across stderr chunks', async (context) => {
  context.mock.timers.enable({ apis: ['setInterval'] })
  let configRecoveryCalls = 0
  const configRecoveryReasons: string[] = []
  const invalidConfigInputs: string[] = []
  const harness = createHarness({
    healthSequence: [false],
    startupOutput: false,
    startupHealthGraceMs: 0,
    startupHealthConfirmTimeoutMs: 1,
    isInvalidOpenClawConfigText: (value) => {
      invalidConfigInputs.push(value)
      return /invalid config/i.test(value)
    },
    prepareOpenClawConfigForGatewayStartup: async (reason) => {
      configRecoveryCalls += 1
      configRecoveryReasons.push(reason)
      return true
    },
  })
  assert.equal(await harness.service.ensureGatewayReady(), false)
  const startupValidationCalls = configRecoveryCalls

  const child = harness.spawnedChildren[0]
  child?.stderr?.emit('data', Buffer.from('Invalid confi'))
  child?.stderr?.emit('data', Buffer.from('g: unsupported setting\n'))
  child?.emit('exit', 78, null)
  await new Promise((resolve) => setImmediate(resolve))

  assert.ok(invalidConfigInputs.some((value) => /invalid config/i.test(value)), JSON.stringify(invalidConfigInputs))
  assert.equal(configRecoveryCalls, startupValidationCalls + 1)
  assert.equal(configRecoveryReasons.at(-1), 'gateway invalid-config exit')
  assert.equal(harness.service.gatewayStatusSnapshot(false).restartScheduled, true)
  harness.service.clearRestartTimer()
  harness.service.stopGatewayHealthMonitor()
})

test('migration lock status recognizes a message split across stdout chunks', async (context) => {
  context.mock.timers.enable({ apis: ['setInterval'] })
  const harness = createHarness({
    healthSequence: [false],
    startupOutput: false,
    startupHealthGraceMs: 0,
    startupHealthConfirmTimeoutMs: 1,
  })
  assert.equal(await harness.service.ensureGatewayReady(), false)

  const child = harness.spawnedChildren[0]
  child?.stdout?.emit('data', Buffer.from('OpenClaw startup migrations are already run'))
  child?.stdout?.emit('data', Buffer.from('ning for this state directory; retry after 2026-12-'))
  child?.stdout?.emit('data', Buffer.from('02T04:00:00Z.\n'))

  const migration = harness.service.gatewayStatusSnapshot(false).migration
  assert.equal(migration.active, true)
  assert.equal(migration.retryAfterAt, '2026-12-02T04:00:00Z')
  harness.service.stopGatewayHealthMonitor()
})

test('invalid-config exits get one validated recovery retry before automatic retries pause', async (context) => {
  context.mock.timers.enable({ apis: ['setInterval'] })
  let configRecoveryCalls = 0
  let resolveConfigRecovery!: (configReady: boolean) => void
  let configRecovery = Promise.resolve(true)
  const harness = createHarness({
    healthSequence: [false],
    startupOutput: false,
    startupHealthGraceMs: 0,
    startupHealthConfirmTimeoutMs: 1,
    isInvalidOpenClawConfigText: (value) => /invalid config/i.test(value),
    prepareOpenClawConfigForGatewayStartup: async (reason) => {
      configRecoveryCalls += 1
      return reason === 'gateway invalid-config exit' ? configRecovery : true
    },
  })

  assert.equal(await harness.service.ensureGatewayReady(), false)
  const firstStartupValidationCalls = configRecoveryCalls
  configRecovery = new Promise((resolve) => {
    resolveConfigRecovery = resolve
  })
  const firstChild = harness.spawnedChildren[0]
  firstChild?.stderr?.emit('data', Buffer.from('Invalid con'))
  firstChild?.stderr?.emit('data', Buffer.from('fig: unsupported setting\n'))
  firstChild?.emit('exit', 78, null)
  await new Promise((resolve) => setImmediate(resolve))

  assert.equal(configRecoveryCalls, firstStartupValidationCalls + 1)
  assert.equal(harness.service.gatewayStatusSnapshot(false).restartScheduled, false)
  context.mock.timers.tick(15_000)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(harness.service.gatewayStatusSnapshot(false).restartScheduled, false, 'health monitoring must not bypass config recovery')

  resolveConfigRecovery(true)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(harness.service.gatewayStatusSnapshot(false).restartScheduled, true)
  assert.match(String(harness.service.gatewayStatusSnapshot(false).lastRestartReason), /config validated after invalid-config exit/)

  harness.service.clearRestartTimer()
  assert.equal(await harness.service.ensureGatewayReady(), false)
  const secondStartupValidationCalls = configRecoveryCalls
  const secondChild = harness.spawnedChildren[1]
  secondChild?.stderr?.emit('data', Buffer.from('Invalid config: unsupported setting\n'))
  secondChild?.emit('exit', 78, null)
  await new Promise((resolve) => setImmediate(resolve))

  assert.equal(configRecoveryCalls, secondStartupValidationCalls, 'a repeated invalid-config exit should not trigger another automatic repair loop')
  assert.equal(harness.service.gatewayStatusSnapshot(false).restartScheduled, false)
  assert.match(harness.logs.map((entry) => entry.message).join('\n'), /automatic retries are paused until a manual start or restart/i)
  harness.service.stopGatewayHealthMonitor()
})

test('gatewayStatusSnapshot exposes Monitor healthy, offline, and restarting states', async () => {
  const offlineHarness = createHarness({ healthSequence: [false] })
  assert.equal(offlineHarness.service.gatewayStatusSnapshot(false).state, 'offline')

  const restartingHarness = createHarness({ healthSequence: [false, false, true, false] })
  await restartingHarness.service.ensureGatewayRunning()
  assert.equal(restartingHarness.service.gatewayStatusSnapshot(true).state, 'healthy')

  restartingHarness.spawnedChildren[0]?.emit('close', 1)
  await new Promise((resolve) => setImmediate(resolve))

  const restartingSnapshot = restartingHarness.service.gatewayStatusSnapshot(false)
  assert.equal(restartingSnapshot.state, 'restarting')
  assert.equal(restartingSnapshot.restartScheduled, true)
  assert.equal(restartingSnapshot.lastRestartOutcome, 'scheduled')
  assert.match(String(restartingSnapshot.lastRestartReason), /gateway process exited unexpectedly/)
  restartingHarness.service.clearRestartTimer()
  restartingHarness.service.stopGatewayHealthMonitor()
})

test('the HTTP listener wakes a missed startup poll and still requires core readiness', async t => {
  const sleeping = deferred()
  const fallback = deferred()
  const harness = createHarness({
    startupMaintenanceMode: 'off', startupOutput: false,
    healthSequence: [false, false, true], readinessSequence: [false, true],
    startupHealthConfirmTimeoutMs: 10_000,
    delayMs: () => { sleeping.resolve(); return fallback.promise },
  })
  t.after(() => harness.service.stopGatewayHealthMonitor())
  const launch = harness.service.ensureGatewayReady()
  await sleeping.promise
  harness.spawnedChildren[0].stdout!.emit('data', Buffer.from('HTTP server listening\n'))
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(harness.readinessCalls, 1)
  assert.equal(harness.service.gatewayStatusSnapshot(false).lastHealthyAt, null)
  fallback.resolve()
  assert.equal(await launch, true)
  assert.equal(harness.readinessCalls, 2)
})

test('desktop relaunch can outlast a closing listener without adopting a busy port', async t => {
  for (const remainsBusy of [true, false]) {
    const harness = createHarness({
      requireOwnedGateway: true, portBusySequence: [true, remainsBusy, false],
      healthSequence: [false, false, true], startupMaintenanceMode: 'off',
    })
    t.after(() => harness.service.stopGatewayHealthMonitor())
    assert.equal(await harness.service.ensureGatewayReady(), !remainsBusy)
    assert.equal(harness.spawnCalls, remainsBusy ? 0 : 1)
    assert.equal(harness.releaseCalls, 0)
    assert.equal(harness.service.recentlyAdmitted(), !remainsBusy)
  }
})

test('stopping during provider preparation cancels the pending gateway spawn', async t => {
  const started = deferred()
  const finish = deferred()
  const harness = createHarness({
    startupMaintenanceMode: 'off',
    prepareProviderEnv: async () => { started.resolve(); await finish.promise; return {} },
  })
  t.after(() => harness.service.stopGatewayHealthMonitor())
  const pending = harness.service.ensureGatewayReady()
  await started.promise
  harness.service.pauseAutoRestart()
  finish.resolve()
  assert.equal(await pending, false)
  assert.equal(harness.spawnCalls, 0)
})

test('a listener announced during a negative readiness probe skips the next poll delay', async t => {
  let probes = 0
  let sleeps = 0
  const harness = createHarness({
    startupOutput: false, startupMaintenanceMode: 'off', healthSequence: [false, false, true],
    startupHealthConfirmTimeoutMs: 10_000,
    delayMs: async () => { if (probes === 1) sleeps++ },
    readinessProbe: async () => {
      const ready = ++probes > 1
      if (!ready) harness.spawnedChildren[0].stdout!.emit('data', Buffer.from('HTTP server listening\n'))
      return { reachable: true, ready, coreReady: ready, degraded: false, checkedAt: new Date().toISOString(),
        failing: [], uptimeMs: 1000, eventLoop: null }
    },
  })
  t.after(() => harness.service.stopGatewayHealthMonitor())
  assert.equal(await harness.service.ensureGatewayReady(), true)
  assert.equal(probes, 2)
  assert.equal(sleeps, 0)
})

test('fast startup overlaps provider discovery with Telegram repair and waits for both', async t => {
  const repair = deferred()
  let discovering = false
  const harness = createHarness({
    startupMaintenanceMode: 'deferred', healthSequence: [false, false, true],
    onTelegramRepair: () => repair.promise,
    prepareProviderEnv: async () => { discovering = true; return {} },
  })
  t.after(() => harness.service.stopGatewayHealthMonitor())
  const launch = harness.service.ensureGatewayRunning()
  await new Promise(resolve => setImmediate(resolve))
  try {
    assert.equal(harness.telegramRepairCalls, 1)
    assert.equal(discovering, true)
    assert.equal(harness.spawnCalls, 0)
  } finally { repair.resolve() }
  await launch
  assert.equal(harness.spawnCalls, 1)
})
