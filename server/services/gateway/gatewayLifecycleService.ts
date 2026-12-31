import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { StringDecoder } from 'node:string_decoder'
import { existsSync } from 'node:fs'
import path from 'node:path'
import type { BoundedProcessResult } from '../process/boundedProcessService'
import type { GatewayReadinessSummary } from './gatewayDiagnosticsService'
import { createGatewayStartupTraceCollector } from './gatewayStartupTrace'

// Child pipes can split a UTF-8 character, a redaction target or a structured
// channel event anywhere. Keep each stream and child independent.
export function gatewayLineReader(emit: (text: string) => void) {
  const decoder = new StringDecoder('utf8')
  let pending = ''
  let skipping = false
  return {
    write(chunk: Buffer | string) {
      const text = typeof chunk === 'string' ? chunk : decoder.write(chunk)
      const lines = (pending + text).split('\n')
      pending = lines.pop() || ''
      for (const line of lines) {
        if (!skipping) emit(line.replace(/\r$/, ''))
        skipping = false
      }
      if (pending.length > 256 * 1024) {
        if (!skipping) emit('[Gateway output line exceeded 256 KiB]')
        skipping = true
      }
      if (skipping) pending = ''
      return text
    },
    end() {
      const last = pending + decoder.end()
      if (!skipping && last) emit(last)
      pending = ''
    },
  }
}

export const DEFAULT_TELEGRAM_SPOOLED_HANDLER_TIMEOUT_MS = 5 * 60 * 1000
const DEFAULT_GATEWAY_RESTART_DRAIN_TIMEOUT_MS = 2 * 60 * 60 * 1000
const GATEWAY_RESTART_GRACEFUL_STOP_TIMEOUT_MS = 15_000
const GATEWAY_RESTART_FORCE_EXIT_TIMEOUT_MS = 15_000
const GATEWAY_RESTART_IDLE_CONFIRMATION_MS = 250
const GATEWAY_STARTUP_DIAGNOSTIC_CONTEXT_CHARS = 4096
const PLUGIN_MUTATION_DRAIN_TIMEOUT_MS = 315_000
const PLUGIN_MUTATION_FORCE_EXIT_TIMEOUT_MS = 15_000
const PLUGIN_MUTATION_PORT_RELEASE_TIMEOUT_MS = 30_000

export function resolveTelegramSpooledHandlerTimeoutMs(configured = process.env.OPENCLAW_TELEGRAM_SPOOLED_HANDLER_TIMEOUT_MS) {
  const timeoutMs = Number(configured)
  return Number.isSafeInteger(timeoutMs) && timeoutMs > 0
    ? timeoutMs
    : DEFAULT_TELEGRAM_SPOOLED_HANDLER_TIMEOUT_MS
}

export type GatewayRestartOutcome = 'scheduled' | 'started' | 'succeeded' | 'failed' | 'skipped'

export type GatewayRestartLifecycleSnapshot = {
  at: string
  reason: string
  outcome: GatewayRestartOutcome
  eventAt?: string
}

export type GatewayRestartDiagnostics = {
  severity: 'info' | 'warning'
  needsAttention: boolean
  summary: string
  recentAttempts: number
  recentFailures: number
  failureStreak: number
  latestOutcome: GatewayRestartOutcome | null
  latestReason: string | null
  latestAt: string | null
  activeWork: number
  queuedWork: number
  repairAction?: string
}

export type GatewayLogEntry = {
  id: number
  timestamp: string
  stream: 'stdout' | 'stderr' | 'lifecycle' | 'gateway' | 'channel'
  message: string
  level?: string
  source?: string
  channel?: string
  direction?: 'inbound' | 'outbound' | 'system'
}

export type GatewayStartupPhase =
  | 'requested'
  | 'config'
  | 'registry'
  | 'spawned'
  | 'http'
  | 'ready'
  | 'prewarm'
  | 'healthy'
  | 'exit'
  | 'failed'
  | 'warning'

export type GatewayStartupStatus = 'started' | 'completed' | 'warning' | 'failed'

export type GatewayStartupTimelineEvent = {
  id: number
  timestamp: string
  phase: GatewayStartupPhase
  status: GatewayStartupStatus
  message: string
  elapsedMs: number
  durationMs?: number
  pid?: number | null
}

export type GatewayStabilityStatus = {
  summary: {
    active?: number | null
    waiting?: number | null
    queued?: number | null
    maxQueueDepth?: number | null
    recentWarnings: string[]
  }
}

export type GatewayLifecycleSnapshot = {
  lastStartedAt: string | null
  lastHealthyAt: string | null
  lastExitAt: string | null
  lastExitCode: number | null
  lastRestartAt: string | null
  lastRestartReason: string | null
  lastRestartOutcome: GatewayRestartOutcome | null
}

export type GatewaySpawnSpec = {
  command: string
  args: readonly string[]
  shell: boolean
}

export type GatewayStartupMaintenanceMode = 'off' | 'deferred' | 'blocking'

export type SpawnTextResult = BoundedProcessResult

// Confirm a sustained failure across monitor ticks, and leave a first startup
// additional time beyond its explicit health deadline before replacing it.
const GATEWAY_HEALTH_CHECK_INTERVAL_MS = 15_000
// Require five minutes of sampled liveness failures. Missed ticks during host
// sleep or event-loop stalls cannot count as failures.
const GATEWAY_HEALTH_FAILURES_BEFORE_RECOVERY = 21
const GATEWAY_STARTUP_STALL_RECOVERY_GRACE_MS = 120_000
const GATEWAY_PENDING_AGENT_DATABASE_READY_POLL_MS = 5_000
const GATEWAY_PENDING_AGENT_DATABASE_RECOVERY_GRACE_MS = 5 * 60_000
const GATEWAY_RESTART_BACKOFF_RESET_STABILITY_MS = 30_000

type GatewayHealthResult = {
  healthy: boolean
  payload: unknown
}

type PluginRegistryRefreshResult = {
  code: number | null
}

type GatewayStabilityUnavailableSource = 'diagnostics.stability' | 'gateway-client-not-ready'

export type GatewayStartupPluginRepairSummary = {
  repairedClawTalkManifests?: string[]
  repairedTelegramRuntimes?: string[]
  clawTalkRegistryRefreshed?: boolean
}

export type GatewayMigrationStatus = {
  active: boolean
  startedAt: string | null
  lastSeenAt: string | null
  retryAfterAt: string | null
  message: string
}

export type GatewayLifecycleServiceOptions = {
  gatewayHttpPort: number
  controlCenterPort: number
  controlCenterToken: string
  openClawConfigPath: string
  openClawStateRoot: string
  startupHealthGraceMs: number
  startupHealthConfirmTimeoutMs: number
  startupHealthPollMs: number
  /**
   * Keep filesystem/plugin/config maintenance out of the critical startup
   * path by default. The desktop app uses `off`; tests and explicit recovery
   * callers can retain the historical `blocking` behavior.
   */
  startupMaintenanceMode?: GatewayStartupMaintenanceMode
  isShuttingDown: () => boolean
  isGatewayStartAllowed?: () => boolean
  requireOwnedGateway?: boolean
  isOpenClawRuntimeAvailable: () => boolean
  openClawRuntimeUnavailableMessage: () => string
  openClawSpawnSpec: (args: string[]) => GatewaySpawnSpec
  onRecoveryReady?: () => void
  prepareProviderEnv?: () => Promise<Record<string, string>>
  openClawProcessEnv: (overrides: Record<string, string | undefined>) => NodeJS.ProcessEnv
  openClawRuntimeCwd: () => string
  spawnText: (command: string, args: string[], options?: { timeoutMs?: number; windowsHide?: boolean }) => Promise<SpawnTextResult>
  spawnProcess?: (command: string, args: readonly string[], options: SpawnOptions) => ChildProcess
  terminateProcessTree: (pid: number | undefined, reason?: string, force?: boolean) => Promise<{ ok: boolean; detail: string }>
  checkTcpPort: (host: string, port: number, timeoutMs?: number) => Promise<boolean>
  tryReleaseGatewayPort: () => Promise<{ released: boolean; detail: string }>
  isPidAlive: (pid: number) => boolean
  delayMs: (ms: number) => Promise<void>
  getActiveAgentRunCount?: () => number | null | Promise<number | null>
  gatewayRestartDrainTimeoutMs?: number
  appendBoundedRuntimeOutput: (current: string, chunk: unknown) => string
  compactGatewayLogMessage: (value: string, max?: number) => string
  redactSensitiveText: (value: string) => string
  stripAnsi: (value: string) => string
  sanitizeGatewayStartupMessage: (message: string, max?: number) => string
  formatGatewayProcessOutput: (prefix: string, message: string) => string
  pushGatewayLog: (stream: GatewayLogEntry['stream'], message: string, level?: string) => void
  appendGatewayLifecycleEvent: (entry: Record<string, unknown>) => void | Promise<void>
  getGatewayLogs: () => GatewayLogEntry[]
  isRuntimeMonitorEntryVisible: (timestamp: string | null | undefined) => boolean
  invalidateRuntimeStatusCache: () => void
  gatewayStabilityUnavailable: (source: GatewayStabilityUnavailableSource, error?: string) => GatewayStabilityStatus
  fetchGatewayHealthPayload: () => Promise<GatewayHealthResult>
  fetchGatewayReadinessPayload: () => Promise<GatewayReadinessSummary>
  probeGatewayTransport?: () => Promise<boolean>
  repairClawTalkPluginManifestContracts: () => Promise<string[]>
  repairTelegramAgentRoutingRuntime: () => Promise<string[]>
  refreshOpenClawPluginRegistry: (reason: string) => Promise<PluginRegistryRefreshResult>
  ensureGatewayStartupPluginDefaults: (repairSummary?: GatewayStartupPluginRepairSummary) => Promise<void>
  prepareOpenClawConfigForGatewayStartup: (reason: string) => Promise<boolean>
  repairGatewayDatabase?: () => Promise<boolean>
  isInvalidOpenClawConfigText: (value: string) => boolean
  scheduleOpenClawSessionLockSweep: (reason: string) => void
  sweepOpenClawSessionLocks: (reason: string, options: { minIntervalMs?: number; minAgeMs?: number; quiet?: boolean }) => Promise<unknown>
  stopControlCenterGatewayClient: (reason: string) => void
  log?: Pick<typeof console, 'info' | 'log' | 'warn' | 'error'>
}

export function buildGatewayRunArgs(port: number): string[] {
  return ['gateway', 'run', '--port', String(port), '--allow-unconfigured']
}

function gatewayRestartOutcomeLevel(outcome: GatewayRestartOutcome) {
  return outcome === 'failed' ? 'warning' : 'info'
}

export function createGatewayLifecycleService(options: GatewayLifecycleServiceOptions) {
  const log = options.log || console
  const spawnProcess = options.spawnProcess || spawn
  const gatewayStartupTimeline: GatewayStartupTimelineEvent[] = []
  const gatewayStartupPhaseStartedAtMs = new Map<GatewayStartupPhase, number>()
  const startupTrace = createGatewayStartupTraceCollector()
  const startupTimelineLimit = 18
  const restartTimelineLimit = 5
  let lastStartupTraceSummary = ''

  let gatewayProcess: ChildProcess | null = null
  let gatewayRestartTimer: NodeJS.Timeout | null = null
  let gatewayRestartCount = 0
  let gatewayDatabaseRepairAttempted = false
  let gatewayInvalidConfigRecoveryAttempted = false
  let gatewayInvalidConfigRecoverySequence = 0
  let startupSignal = 0
  const startupWaiters = new Set<() => void>()
  function wakeStartupProbe() {
    startupSignal++
    for (const wake of startupWaiters) wake()
  }
  let gatewayEnsureInFlight: Promise<boolean> | null = null
  let gatewayEnsureInFlightGeneration: number | null = null
  let gatewayEnsureGeneration = 0
  let gatewayEnsureStartedAtMs = 0
  let gatewayStartupHealthProbeInFlight: {
    generation: number
    startupSequence: number
    child: ChildProcess | null
    promise: Promise<boolean>
  } | null = null
  let gatewayRestartInFlight: Promise<{ restarted: boolean; detail: string }> | null = null
  let expectedRestartChild: ChildProcess | null = null
  let pluginOfflineMutationQueue: Promise<void> = Promise.resolve()
  let pluginOfflineMutationPending = 0
  let pluginOfflineMutationRecoveryReason: string | null = null
  const gatewayRestartAdmissionPauses = new Set<symbol>()
  const gatewayAdmissionWaiters = new Set<() => void>()
  let gatewayProcessOwnedByControlCenter = false
  let gatewayAutoRestartPaused = false
  let gatewayManuallyStopped = false
  let gatewayListenerUnresponsive = false
  let gatewayLastStartedAt: string | null = null
  let gatewayLastHealthyAt: string | null = null
  let gatewayLastExitAt: string | null = null
  let gatewayLastExitCode: number | null = null
  let gatewayLastRestartAt: string | null = null
  let gatewayLastRestartReason: string | null = null
  let gatewayLastRestartOutcome: GatewayRestartOutcome | null = null
  let gatewayStartupGraceUntilMs = 0
  let gatewayListenerPidCache: { checkedAt: number; pid: number | null } | null = null
  let gatewayStartupTimelineSeq = 0
  let gatewayStartupTimelineStartedAtMs = 0
  let gatewayHealthCheckInterval: NodeJS.Timeout | null = null
  let gatewayHealthCheckInFlight: symbol | null = null
  let gatewayHealthFailureCount = 0
  let gatewayHealthRecoveryDeferredLogged = false
  let gatewayPendingAgentDatabaseIds: string[] = []
  let gatewayPendingAgentDatabaseRecoveryUntilMs = 0
  let gatewayPendingAgentDatabaseRecoveryLogged = false
  let gatewayProcessHasBeenHealthy = false
  let gatewayProcessHealthySinceMs: number | null = null
  let gatewayHealthMonitorGeneration = 0
  let gatewayMigrationStartedAt: string | null = null
  let gatewayMigrationLastSeenAt: string | null = null
  let gatewayMigrationRetryAfterAt: string | null = null

  const gatewayMigrationMessage = 'OpenClaw is applying startup migrations. The Gateway will connect when the migrations finish.'

  function pauseGatewayRestartAdmission(reason: string, quiet = false): () => void {
    const token = Symbol(reason)
    gatewayRestartAdmissionPauses.add(token)
    if (!quiet) options.pushGatewayLog('lifecycle', `Gateway turn admission paused: ${reason}`)
    return () => {
      if (!gatewayRestartAdmissionPauses.delete(token)) return
      if (gatewayRestartAdmissionPauses.size === 0) {
        if (!quiet) options.pushGatewayLog('lifecycle', `Gateway turn admission resumed after: ${reason}`)
        for (const wake of gatewayAdmissionWaiters) wake()
      }
    }
  }

  async function waitForGatewayAdmission(signal?: AbortSignal): Promise<void> {
    while (gatewayRestartAdmissionPauses.size > 0) {
      if (signal?.aborted) {
        const error = new Error('Gateway agent turn aborted while waiting for restart admission')
        error.name = 'AbortError'
        throw error
      }
      await new Promise<void>((resolve, reject) => {
        const cleanup = () => {
          gatewayAdmissionWaiters.delete(wake)
          signal?.removeEventListener('abort', abort)
        }
        const wake = () => {
          cleanup()
          resolve()
        }
        const abort = () => {
          cleanup()
          const error = new Error('Gateway agent turn aborted while waiting for restart admission')
          error.name = 'AbortError'
          reject(error)
        }
        gatewayAdmissionWaiters.add(wake)
        signal?.addEventListener('abort', abort, { once: true })
        if (signal?.aborted) abort()
      })
    }
    if (signal?.aborted) {
      const error = new Error('Gateway agent turn aborted before dispatch')
      error.name = 'AbortError'
      throw error
    }
  }

  function migrationRetryAfterFromText(value: string): string | null {
    const match = value.match(/\b(20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)\b/)
    return match?.[1] || null
  }

  function isGatewayMigrationInProgressText(value: string): boolean {
    return /startup migrations? are already running|migrations? (?:are )?(?:already )?(?:running|in progress)|migration[^\n]*retry after .*\d{4}-\d{2}-\d{2}T/i.test(value)
  }

  function markGatewayMigrationInProgress(value: string): void {
    if (!isGatewayMigrationInProgressText(value)) return
    const now = new Date().toISOString()
    if (!gatewayMigrationStartedAt) gatewayMigrationStartedAt = now
    gatewayMigrationLastSeenAt = now
    gatewayMigrationRetryAfterAt = migrationRetryAfterFromText(value) || gatewayMigrationRetryAfterAt
    options.invalidateRuntimeStatusCache()
  }

  function completeGatewayMigration(): void {
    if (!gatewayMigrationStartedAt) return
    gatewayMigrationStartedAt = null
    gatewayMigrationLastSeenAt = null
    gatewayMigrationRetryAfterAt = null
    options.invalidateRuntimeStatusCache()
  }

  function gatewayMigrationStatus(): GatewayMigrationStatus {
    return {
      active: Boolean(gatewayMigrationStartedAt),
      startedAt: gatewayMigrationStartedAt,
      lastSeenAt: gatewayMigrationLastSeenAt,
      retryAfterAt: gatewayMigrationRetryAfterAt,
      message: gatewayMigrationMessage,
    }
  }

  function clearRestartTimer(): void {
    if (!gatewayRestartTimer) return
    clearTimeout(gatewayRestartTimer)
    gatewayRestartTimer = null
  }

  function clearListenerPidCache(): void {
    gatewayListenerPidCache = null
  }

  function pauseAutoRestart(): void {
    gatewayAutoRestartPaused = true
    // Cancel an ensure attempt already awaiting startup work. Clearing only
    // the retry timer can otherwise let that attempt spawn after an operator
    // has stopped the Gateway.
    gatewayEnsureGeneration += 1
    gatewayHealthCheckInFlight = null
    clearRestartTimer()
  }

  function pauseAutoRestartForInvalidConfig(detail: string): void {
    pauseAutoRestart()
    const message = `Gateway auto-restart paused: OpenClaw config is still invalid after repair. ${detail}`
    log.warn(`[gateway] ${message}`)
    options.pushGatewayLog('lifecycle', message)
  }

  function pauseAutoRestartForRuntimeUnavailable(detail: string): void {
    pauseAutoRestart()
    const message = `Gateway auto-restart paused: OpenClaw runtime is unavailable. ${detail}`
    log.warn(`[gateway] ${message}`)
    options.pushGatewayLog('lifecycle', message)
  }

  function resumeAutoRestart(): void {
    if (gatewayAutoRestartPaused) {
      gatewayAutoRestartPaused = false
      gatewayEnsureGeneration += 1
    }
  }

  function resumeAutoRestartAfterConfigRepair(): void {
    resumeAutoRestart()
    gatewayRestartCount = 0
    options.pushGatewayLog('lifecycle', 'OpenClaw config repaired and validated; gateway startup may continue')
  }

  function lifecycleSnapshot(): GatewayLifecycleSnapshot {
    return {
      lastStartedAt: gatewayLastStartedAt,
      lastHealthyAt: gatewayLastHealthyAt,
      lastExitAt: gatewayLastExitAt,
      lastExitCode: gatewayLastExitCode,
      lastRestartAt: gatewayLastRestartAt,
      lastRestartReason: gatewayLastRestartReason,
      lastRestartOutcome: gatewayLastRestartOutcome,
    }
  }

  function publishGatewayStartupTrace(outcome: 'ready' | 'health-confirmed' | 'still-starting' | 'process-exited' | 'process-error' | 'replaced'): void {
    startupTrace.finish()
    const summary = startupTrace.summary()
    if (!summary || summary === lastStartupTraceSummary) return
    lastStartupTraceSummary = summary
    options.pushGatewayLog('lifecycle', `${summary}; outcome=${outcome}`)
  }

  function markGatewayResponsive(): void {
    gatewayHealthFailureCount = 0
    gatewayHealthRecoveryDeferredLogged = false
    if (gatewayListenerUnresponsive) options.invalidateRuntimeStatusCache()
    gatewayListenerUnresponsive = false
  }

  function markGatewayHealthy(): void {
    const firstManagedHealth = Boolean(gatewayProcess && gatewayProcessOwnedByControlCenter && !gatewayProcessHasBeenHealthy)
    clearPendingAgentDatabaseAdmission()
    resetGatewayInvalidConfigRecovery()
    markGatewayResponsive()
    gatewayLastHealthyAt = new Date().toISOString()
    if (gatewayProcess && gatewayProcessOwnedByControlCenter) {
      if (!gatewayProcessHasBeenHealthy) gatewayProcessHealthySinceMs = Date.now()
      gatewayProcessHasBeenHealthy = true
    }
    if (firstManagedHealth) {
      recordGatewayStartupEvent('ready', 'completed', 'Gateway agent readiness confirmed by /readyz', { pid: gatewayProcess?.pid ?? null })
      publishGatewayStartupTrace('health-confirmed')
    }
  }

  function resetGatewayRestartBackoffAfterStableHealth(): void {
    if (gatewayRestartCount <= 0) return
    const child = gatewayProcess
    if (!child || !gatewayProcessOwnedByControlCenter) {
      gatewayRestartCount = 0
      return
    }
    if (
      !gatewayProcessHasBeenHealthy
      || gatewayProcessHealthySinceMs === null
      || !child.pid
      || !options.isPidAlive(child.pid)
      || Date.now() - gatewayProcessHealthySinceMs < GATEWAY_RESTART_BACKOFF_RESET_STABILITY_MS
    ) return

    gatewayRestartCount = 0
    options.pushGatewayLog('lifecycle', 'Gateway remained healthy for 30 seconds; restart backoff reset.')
  }

  function resetGatewayInvalidConfigRecovery(): void {
    gatewayInvalidConfigRecoveryAttempted = false
    gatewayInvalidConfigRecoverySequence += 1
  }

  function recoverAfterInvalidConfigExit(): void {
    if (gatewayInvalidConfigRecoveryAttempted) {
      pauseAutoRestart()
      options.pushGatewayLog(
        'lifecycle',
        'Gateway exited again after invalid-config recovery; automatic retries are paused until a manual start or restart.',
        'warning',
      )
      return
    }

    gatewayInvalidConfigRecoveryAttempted = true
    const recoverySequence = ++gatewayInvalidConfigRecoverySequence
    pauseAutoRestart()
    options.pushGatewayLog(
      'lifecycle',
      'Gateway exited with invalid config output; validating and repairing config before one retry.',
      'warning',
    )
    void options.prepareOpenClawConfigForGatewayStartup('gateway invalid-config exit').then((configReady) => {
      if (recoverySequence !== gatewayInvalidConfigRecoverySequence || options.isShuttingDown() || gatewayManuallyStopped) return
      if (!configReady) return

      resumeAutoRestart()
      gatewayRestartCount = 0
      options.pushGatewayLog('lifecycle', 'Gateway config validation passed after startup exit; scheduling one recovery retry.')
      scheduleGatewayRestart('gateway config validated after invalid-config exit')
    }).catch((error) => {
      if (recoverySequence !== gatewayInvalidConfigRecoverySequence || options.isShuttingDown() || gatewayManuallyStopped) return
      pauseAutoRestart()
      const detail = options.sanitizeGatewayStartupMessage(options.redactSensitiveText(String(error)), 180)
      options.pushGatewayLog('lifecycle', `Gateway config recovery failed; automatic retries remain paused: ${detail}`, 'warning')
    })
  }

  function recordGatewayRestartLifecycleLedger(
    at: string,
    reason: string,
    outcome: GatewayRestartOutcome,
  ): void {
    const sanitizedReason = options.sanitizeGatewayStartupMessage(reason || 'unspecified gateway restart', 180)
    void Promise.resolve(options.appendGatewayLifecycleEvent({
      event: 'gateway.restart.lifecycle',
      timestamp: new Date().toISOString(),
      stream: 'lifecycle',
      level: gatewayRestartOutcomeLevel(outcome),
      source: 'control-center',
      direction: 'system',
      lifecycle: 'restart',
      restartRequestedAt: at,
      restartReason: sanitizedReason,
      restartOutcome: outcome,
      message: `Gateway restart ${outcome}: ${sanitizedReason}`,
    })).catch(() => undefined)
  }

  function restartLifecycleSnapshotFromMemory(): GatewayRestartLifecycleSnapshot | null {
    if (!gatewayLastRestartAt || !gatewayLastRestartReason || !gatewayLastRestartOutcome) return null
    return {
      at: gatewayLastRestartAt,
      reason: gatewayLastRestartReason,
      outcome: gatewayLastRestartOutcome,
      eventAt: gatewayLastRestartAt,
    }
  }

  function recordGatewayRestartRequest(
    reason: string,
    outcome: GatewayRestartOutcome,
  ): void {
    gatewayLastRestartAt = new Date().toISOString()
    gatewayLastRestartReason = options.sanitizeGatewayStartupMessage(reason || 'unspecified gateway restart', 180)
    gatewayLastRestartOutcome = outcome
    recordGatewayRestartLifecycleLedger(gatewayLastRestartAt, gatewayLastRestartReason, outcome)
    options.invalidateRuntimeStatusCache()
  }

  function markGatewayRestartOutcome(outcome: GatewayRestartOutcome): void {
    if (!gatewayLastRestartAt) return
    if (gatewayLastRestartOutcome === outcome) return
    gatewayLastRestartOutcome = outcome
    recordGatewayRestartLifecycleLedger(
      gatewayLastRestartAt,
      gatewayLastRestartReason || 'unspecified gateway restart',
      outcome,
    )
    options.invalidateRuntimeStatusCache()
  }

  function resetGatewayStartupTimeline(message: string): void {
    publishGatewayStartupTrace('replaced')
    startupTrace.reset()
    lastStartupTraceSummary = ''
    gatewayStartupTimeline.length = 0
    gatewayStartupPhaseStartedAtMs.clear()
    gatewayStartupTimelineStartedAtMs = Date.now()
    recordGatewayStartupEvent('requested', 'started', message)
  }

  function recordGatewayStartupEvent(
    phase: GatewayStartupPhase,
    status: GatewayStartupStatus,
    message: string,
    eventOptions: { pid?: number | null; durationMs?: number } = {},
  ): void {
    const now = Date.now()
    if (!gatewayStartupTimelineStartedAtMs) gatewayStartupTimelineStartedAtMs = now

    let durationMs = eventOptions.durationMs
    if (status === 'started') {
      gatewayStartupPhaseStartedAtMs.set(phase, now)
    } else {
      const startedAt = gatewayStartupPhaseStartedAtMs.get(phase)
      if (durationMs === undefined && startedAt) durationMs = Math.max(0, now - startedAt)
      gatewayStartupPhaseStartedAtMs.delete(phase)
    }

    gatewayStartupTimeline.push({
      id: ++gatewayStartupTimelineSeq,
      timestamp: new Date(now).toISOString(),
      phase,
      status,
      message: options.sanitizeGatewayStartupMessage(message),
      elapsedMs: Math.max(0, now - gatewayStartupTimelineStartedAtMs),
      ...(durationMs !== undefined ? { durationMs } : {}),
      ...(eventOptions.pid !== undefined ? { pid: eventOptions.pid } : {}),
    })

    if (gatewayStartupTimeline.length > startupTimelineLimit) {
      gatewayStartupTimeline.splice(0, gatewayStartupTimeline.length - startupTimelineLimit)
    }
    options.invalidateRuntimeStatusCache()
  }

  async function gatewayListenerPidForPort(port: number) {
    const now = Date.now()
    if (gatewayListenerPidCache && now - gatewayListenerPidCache.checkedAt < 7_500) return gatewayListenerPidCache.pid
    let pid: number | null = null
    if (process.platform === 'win32') {
      const result = await options.spawnText('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `(Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty OwningProcess)`,
      ], {
        windowsHide: true,
        timeoutMs: 2500,
      })
      const parsed = Number((result.stdout || '').trim().split(/\s+/)[0])
      if (Number.isFinite(parsed) && parsed > 0) pid = parsed
    } else {
      const result = await options.spawnText('sh', ['-c', `command -v lsof >/dev/null 2>&1 && lsof -tiTCP:${port} -sTCP:LISTEN | head -n 1 || true`], {
        timeoutMs: 2500,
      })
      const parsed = Number((result.stdout || '').trim().split(/\s+/)[0])
      if (Number.isFinite(parsed) && parsed > 0) pid = parsed
    }
    gatewayListenerPidCache = { checkedAt: now, pid }
    return pid
  }

  async function isGatewayLivenessHealthy(): Promise<boolean> {
    if (options.requireOwnedGateway && (!gatewayProcess || !gatewayProcessOwnedByControlCenter)) return false
    const health = await options.fetchGatewayHealthPayload()
    return health.healthy
  }

  async function isGatewayHealthy(): Promise<boolean> {
    return isGatewayReady()
  }

  function clearPendingAgentDatabaseAdmission(): void {
    gatewayPendingAgentDatabaseIds = []
    gatewayPendingAgentDatabaseRecoveryUntilMs = 0
    gatewayPendingAgentDatabaseRecoveryLogged = false
  }

  function rememberPendingAgentDatabaseAdmission(readiness: GatewayReadinessSummary): void {
    // A database-preparation write can briefly stall the Gateway HTTP thread.
    // Keep a previously confirmed pending admission through that probe gap;
    // the grace remains bounded and resets when the managed child changes.
    if (!readiness.reachable && gatewayPendingAgentDatabaseIds.length > 0) return

    const ids = readiness.pendingAgentDatabaseIds || []
    const pendingFailures = new Set(ids.map((id) => `agent-database:${id}`))
    const isPendingAdmission = readiness.reachable
      && !readiness.coreReady
      && ids.length > 0
      && readiness.failing.length > 0
      && readiness.failing.some((failure) => pendingFailures.has(failure))
      && readiness.failing.every((failure) => pendingFailures.has(failure))
    if (!isPendingAdmission) {
      clearPendingAgentDatabaseAdmission()
      return
    }
    gatewayPendingAgentDatabaseIds = ids.slice(0, 8)
  }

  function deferGatewayRecoveryForPendingAgentDatabase(): boolean {
    if (!gatewayPendingAgentDatabaseIds.length) return false
    if (!gatewayPendingAgentDatabaseRecoveryUntilMs) {
      gatewayPendingAgentDatabaseRecoveryUntilMs = Date.now() + GATEWAY_PENDING_AGENT_DATABASE_RECOVERY_GRACE_MS
    }
    if (Date.now() >= gatewayPendingAgentDatabaseRecoveryUntilMs) return false

    gatewayListenerUnresponsive = false
    if (!gatewayPendingAgentDatabaseRecoveryLogged) {
      const remainingMs = gatewayPendingAgentDatabaseRecoveryUntilMs - Date.now()
      options.pushGatewayLog(
        'lifecycle',
        `Gateway core readiness is waiting for agent database inspection (${gatewayPendingAgentDatabaseIds.join(', ')}); keeping the listener running for up to ${Math.ceil(remainingMs / 1000)}s.`,
        'warning',
      )
      gatewayPendingAgentDatabaseRecoveryLogged = true
    }
    return true
  }

  async function isGatewayReady(initialLivenessCheckResult?: boolean): Promise<boolean> {
    if (options.requireOwnedGateway && (!gatewayProcess || !gatewayProcessOwnedByControlCenter)) return false
    const ensureGeneration = gatewayEnsureGeneration
    const child = gatewayProcess
    // For an owned listener the two HTTP endpoints are independent. Neither
    // endpoint alone admits a turn. Keep unmanaged listener probing sequential.
    const concurrent = initialLivenessCheckResult === undefined && options.requireOwnedGateway && child
      ? Promise.resolve().then(() => options.fetchGatewayReadinessPayload()).catch(() => null)
      : undefined
    const live = initialLivenessCheckResult ?? await isGatewayLivenessHealthy().catch(() => false)
    if (!live) {
      if (ensureGeneration === gatewayEnsureGeneration && child === gatewayProcess && !child) clearPendingAgentDatabaseAdmission()
      return false
    }
    try {
      const readiness = concurrent ? await concurrent : await options.fetchGatewayReadinessPayload()
      if (!readiness) return false
      const ready = readiness.reachable && readiness.coreReady
      if (ensureGeneration === gatewayEnsureGeneration && child === gatewayProcess) {
        rememberPendingAgentDatabaseAdmission(readiness)
      }
      // A readiness probe can finish after a forced restart has replaced its
      // child. Stale results must not mark the replacement as ready.
      if (ready && ensureGeneration === gatewayEnsureGeneration && child === gatewayProcess) {
        markGatewayHealthy()
        completeGatewayMigration()
      }
      return ready && ensureGeneration === gatewayEnsureGeneration && child === gatewayProcess
    } catch {
      if (ensureGeneration === gatewayEnsureGeneration && child === gatewayProcess && !child) clearPendingAgentDatabaseAdmission()
      return false
    }
  }

  async function isGatewayStartupHealthy(): Promise<boolean> {
    const generation = gatewayEnsureGeneration
    const startupSequence = gatewayStartupTimelineSeq
    const child = gatewayProcess
    const current = gatewayStartupHealthProbeInFlight
    const probe = current
      && current.generation === generation
      && current.startupSequence === startupSequence
      && current.child === child
      ? current
      : {
          generation,
          startupSequence,
          child,
          promise: isGatewayReady(),
        }
    gatewayStartupHealthProbeInFlight = probe
    try {
      return await probe.promise
    } finally {
      if (gatewayStartupHealthProbeInFlight === probe) gatewayStartupHealthProbeInFlight = null
    }
  }

  function gatewayStartupGraceRemainingMs(now = Date.now()): number {
    return Math.max(0, gatewayStartupGraceUntilMs - now)
  }

  function markGatewayStartupGrace(): void {
    gatewayStartupGraceUntilMs = Math.max(gatewayStartupGraceUntilMs, Date.now() + options.startupHealthGraceMs)
  }

  async function waitForGatewayStartupHealth(timeoutMs = options.startupHealthConfirmTimeoutMs): Promise<boolean> {
    const deadline = Date.now() + timeoutMs
    const startingChild = gatewayProcess
    while (Date.now() <= deadline) {
      if (startingChild && gatewayProcess !== startingChild) return false
      const beforeProbe = startupSignal
      if (await isGatewayStartupHealthy()) return true
      if (startingChild && (gatewayProcess !== startingChild || (startingChild.pid && !options.isPidAlive(startingChild.pid)))) return false
      // A listener announcement during the asynchronous probe would otherwise
      // be lost before registration. Recheck immediately, never trust a log as health.
      if (beforeProbe !== startupSignal) continue
      const pollMs = gatewayPendingAgentDatabaseIds.length
        ? Math.max(options.startupHealthPollMs, GATEWAY_PENDING_AGENT_DATABASE_READY_POLL_MS)
        : options.startupHealthPollMs
      // A listener announcement can arrive just after a missed poll.
      // Wake only this child's wait. Logs never grant admission.
      let wake!: () => void
      const signal = new Promise<void>(resolve => { wake = resolve })
      startupWaiters.add(wake)
      try {
        await Promise.race([options.delayMs(pollMs), signal])
      } finally {
        startupWaiters.delete(wake)
      }
    }
    return false
  }

  async function waitForExistingGatewayHealth(listenerPid: number): Promise<boolean> {
    if (options.requireOwnedGateway && (!gatewayProcess || !gatewayProcessOwnedByControlCenter)) return false
    const timeoutMs = Math.min(options.startupHealthConfirmTimeoutMs, 15_000)
    const deadline = Date.now() + timeoutMs
    markGatewayStartupGrace()
    options.pushGatewayLog('lifecycle', `existing gateway listener pid=${listenerPid} detected; waiting for health before recovery`)
    while (Date.now() <= deadline) {
      if (!options.isPidAlive(listenerPid)) break
      if (await isGatewayStartupHealthy()) {
        gatewayStartupGraceUntilMs = 0
        resetGatewayRestartBackoffAfterStableHealth()
        if (gatewayLastRestartOutcome === 'scheduled' || gatewayLastRestartOutcome === 'started') {
          markGatewayRestartOutcome('succeeded')
        }
        options.pushGatewayLog('lifecycle', `attached to existing healthy gateway listener pid=${listenerPid}`)
        return true
      }
      await options.delayMs(options.startupHealthPollMs)
    }
    gatewayStartupGraceUntilMs = 0
    return false
  }

  async function waitForGatewayStartupHealthIfStarting(): Promise<{ waited: boolean; healthy: boolean }> {
    const hasStartupWork = () => Boolean(
      gatewayEnsureInFlight
      || gatewayRestartTimer
      || (gatewayProcess?.pid && options.isPidAlive(gatewayProcess.pid))
      || gatewayStartupGraceRemainingMs() > 0,
    )

    if (!hasStartupWork()) return { waited: false, healthy: false }

    const timeoutMs = Math.max(
      options.startupHealthConfirmTimeoutMs,
      options.startupHealthGraceMs + options.startupHealthConfirmTimeoutMs,
    )
    const startupStartedAt = gatewayEnsureStartedAtMs || gatewayStartupTimelineStartedAtMs || Date.now()
    const deadline = startupStartedAt + timeoutMs
    options.pushGatewayLog('lifecycle', 'waiting for the in-progress Gateway startup to become healthy')

    while (Date.now() <= deadline) {
      if (await isGatewayStartupHealthy()) return { waited: true, healthy: true }
      if (!hasStartupWork()) return { waited: true, healthy: false }

      const remainingMs = Math.max(1, deadline - Date.now())
      const delay = options.delayMs(Math.min(options.startupHealthPollMs, remainingMs))
      const inFlight = gatewayEnsureInFlight
      if (inFlight) {
        await Promise.race([inFlight.catch(() => undefined), delay])
      } else {
        await delay
      }
    }

    return { waited: true, healthy: await isGatewayStartupHealthy() }
  }

  function startGatewayHealthMonitor(): void {
    if (gatewayHealthCheckInterval) return
    const generation = ++gatewayHealthMonitorGeneration
    gatewayHealthCheckInterval = setInterval(() => {
      if (!isGatewayEnsureCurrent(gatewayEnsureGeneration)) return
      if (gatewayEnsureInFlight || gatewayRestartInFlight || pluginOfflineMutationPending > 0 || gatewayStartupGraceRemainingMs() > 0) return
      if (gatewayHealthCheckInFlight) return
      const probe = Symbol('gateway health probe')
      const ensureGeneration = gatewayEnsureGeneration
      const child = gatewayProcess
      const isCurrentProbe = () => generation === gatewayHealthMonitorGeneration
        && isGatewayEnsureCurrent(ensureGeneration) && child === gatewayProcess && !gatewayRestartInFlight
      gatewayHealthCheckInFlight = probe
      void (async () => {
        try {
          const live = await isGatewayLivenessHealthy()
          if (!isCurrentProbe()) return
          if (live) {
            markGatewayResponsive()
            // Readiness can be degraded during migrations or config reloads.
            // It informs admission and diagnostics, never process replacement.
            if (await isGatewayReady(live) && isCurrentProbe()) resetGatewayRestartBackoffAfterStableHealth()
            return
          }
          gatewayHealthFailureCount += 1
          if (deferGatewayRecoveryForPendingAgentDatabase()) return
          if (!child) {
            const listening = await options.checkTcpPort('127.0.0.1', options.gatewayHttpPort, 700)
            if (!isCurrentProbe() || gatewayEnsureInFlight) return
            if (!listening) {
              scheduleGatewayRestart('health monitor found the gateway listener offline')
              return
            }
          }
          if (!gatewayListenerUnresponsive) {
            gatewayListenerUnresponsive = true
            options.invalidateRuntimeStatusCache()
            options.pushGatewayLog('lifecycle', 'Gateway did not pass its liveness probe. Monitoring the existing listener.', 'warning')
          }
          const processPid = child?.pid
          const managedProcessRunning = Boolean(
            gatewayProcessOwnedByControlCenter
            && processPid
            && options.isPidAlive(processPid),
          )
          if (child && managedProcessRunning && gatewayHealthFailureCount >= GATEWAY_HEALTH_FAILURES_BEFORE_RECOVERY) {
            const startedAtMs = gatewayLastStartedAt ? Date.parse(gatewayLastStartedAt) : NaN
            const startupRecoveryDelayMs = options.startupHealthConfirmTimeoutMs
              + options.startupHealthGraceMs
              + GATEWAY_STARTUP_STALL_RECOVERY_GRACE_MS
            const startupHasHadTime = gatewayProcessHasBeenHealthy
              || (Number.isFinite(startedAtMs) && Date.now() - startedAtMs >= startupRecoveryDelayMs)
            if (startupHasHadTime) {
              let activeRuns: number | null = 0
              if (options.getActiveAgentRunCount) {
                try {
                  activeRuns = await options.getActiveAgentRunCount()
                } catch {
                  activeRuns = null
                }
              }
              if (!isCurrentProbe() || gatewayHealthFailureCount < GATEWAY_HEALTH_FAILURES_BEFORE_RECOVERY) return
              if (activeRuns !== 0) {
                if (!gatewayHealthRecoveryDeferredLogged) {
                  const activity = activeRuns === null ? 'active agent work could not be confirmed' : `${activeRuns} active agent run(s)`
                  options.pushGatewayLog('lifecycle', `Gateway health recovery is waiting for ${activity}.`, 'warning')
                  gatewayHealthRecoveryDeferredLogged = true
                }
              } else {
                void tryRestartGatewayService({
                  force: true,
                  recoveryChild: child,
                  reason: 'health monitor confirmed managed Gateway unresponsive',
                })
                  .then((result) => {
                    if (!result.restarted) {
                      const detail = options.sanitizeGatewayStartupMessage(options.redactSensitiveText(result.detail), 220)
                      options.pushGatewayLog('lifecycle', `Gateway health recovery did not complete: ${detail}`, 'warning')
                    }
                  })
                  .catch((error) => {
                    const detail = options.sanitizeGatewayStartupMessage(options.redactSensitiveText(String(error)), 220)
                    options.pushGatewayLog('lifecycle', `Gateway health recovery failed: ${detail}`, 'warning')
                  })
              }
            }
          }
        } catch (error) {
          if (!isCurrentProbe()) return
          gatewayHealthFailureCount = 0
          const detail = options.sanitizeGatewayStartupMessage(options.redactSensitiveText(String(error)), 180)
          log.warn(`[gateway] health monitor probe failed: ${detail}`)
          options.pushGatewayLog('lifecycle', `Gateway health monitor probe failed: ${detail}`, 'warning')
        } finally {
          if (gatewayHealthCheckInFlight === probe) gatewayHealthCheckInFlight = null
        }
      })()
    }, GATEWAY_HEALTH_CHECK_INTERVAL_MS)
    gatewayHealthCheckInterval.unref?.()
  }

  function stopGatewayHealthMonitor(): void {
    if (gatewayHealthCheckInterval) {
      clearInterval(gatewayHealthCheckInterval)
      gatewayHealthCheckInterval = null
      gatewayHealthMonitorGeneration += 1
      gatewayHealthCheckInFlight = null
      gatewayHealthFailureCount = 0
    }
  }

  let managedConsoleSummaries = false

  function spawnGateway(providerEnv: Record<string, string>): Promise<{ pid: number }> {
    return new Promise((resolve, reject) => {
      if (!options.isOpenClawRuntimeAvailable()) {
        reject(new Error(options.openClawRuntimeUnavailableMessage()))
        return
      }
      const spec = options.openClawSpawnSpec(buildGatewayRunArgs(options.gatewayHttpPort))
      const cwd = options.openClawRuntimeCwd()
      const preload = path.join(cwd, 'dist', 'automnia-gateway-node-preload.cjs')
      const nodeOptions = (process.platform === 'win32' || process.platform === 'darwin') && existsSync(preload)
        ? [process.env.NODE_OPTIONS, `--require "${preload.replaceAll('\\', '/')}"`].filter(Boolean).join(' ')
        : process.env.NODE_OPTIONS
      const env = options.openClawProcessEnv({
        ...providerEnv,
        // Telegram's watchdog only covers claim→handler adoption. Once adopted,
        // long model work is governed by the agent turn timeout. Keep the
        // watchdog at its five-minute recovery window so a pre-adoption stall
        // cannot leave a durable Telegram update claimed for hours.
        OPENCLAW_TELEGRAM_SPOOLED_HANDLER_TIMEOUT_MS: String(resolveTelegramSpooledHandlerTimeoutMs()),
        // The Gateway is a local untrusted boundary from the billing point
        // of view. Give injected channel runtimes the same bearer credential
        // used by the Control Center so traffic-gate checks cannot be spoofed
        // by an unauthenticated local request.
        CONTROL_CENTER_TOKEN: options.controlCenterToken,
        // Let the managed Gateway expose its live listener before expensive
        // plugin/channel sidecars finish loading.  Sidecars still start
        // asynchronously after the listener is available.
        AUTOMNIA_MANAGED_GATEWAY_STARTUP: 'defer',
        AUTOMNIA_GATEWAY_MAINTENANCE_STATE_DIR: options.openClawStateRoot,
        AUTOMNIA_MANAGED_GATEWAY_RESTART_ON_CONFIG_RELOAD: '0',
        NODE_OPTIONS: nodeOptions,
        // The injected ClawTalk and Telegram helpers prefer this alias when
        // both names exist. Refresh it as well so a stale parent-process
        // value cannot make the local traffic gate appear unauthorized.
        CLAWTALK_CONTROL_CENTER_TOKEN: options.controlCenterToken,
        CONTROL_CENTER_PORT: String(options.controlCenterPort),
        CONTROL_CENTER_AGENT_TURN_STREAM_URL: `http://127.0.0.1:${options.controlCenterPort}/api/openclaw/agent-turn/stream`,
        CLAWTALK_CONTROL_CENTER_AGENT_TURN_STREAM_URL: `http://127.0.0.1:${options.controlCenterPort}/api/openclaw/agent-turn/stream`,
        CLAWTALK_CONTROL_CENTER_CONSOLE_FINAL_URL: `http://127.0.0.1:${options.controlCenterPort}/api/openclaw/clawtalk-console/final`,
      })
      // On Linux preload only for the managed Node launcher. CLI arguments
      // avoid exporting the hook to unrelated tools through NODE_OPTIONS.
      const args = process.platform === 'linux' && !spec.shell && path.isAbsolute(cwd)
        && spec.args[0] === path.join(cwd, 'openclaw.mjs')
        && process.env.AUTOMNIA_GATEWAY_CHUNK_LOADER !== '0' && existsSync(preload)
        ? ['--require', preload, ...spec.args] : spec.args
      const child = spawnProcess(spec.command, args, {
        cwd,
        env,
        shell: spec.shell,
        stdio: 'pipe',
        detached: process.platform !== 'win32',
        ...(process.platform === 'win32' ? { windowsHide: true } : {}),
      })
      let settled = false
      let stdout = ''
      let stderr = ''
      let sawInvalidConfig = false
      let sawHttpListening = false
      let sawAgentRuntimePrewarm = false
      let sawProviderAuthPrewarm = false
      const settle = (callback: () => void) => {
        if (settled) return
        settled = true
        callback()
      }
      const inspectStartupDiagnostics = (previousOutput: string, text: string) => {
        const previousContext = previousOutput.slice(-GATEWAY_STARTUP_DIAGNOSTIC_CONTEXT_CHARS)
        const diagnosticText = `${previousContext}${text}`
        if (!sawInvalidConfig && options.isInvalidOpenClawConfigText(diagnosticText)) sawInvalidConfig = true

        const migrationInChunk = isGatewayMigrationInProgressText(text)
        const migrationCompletedAcrossChunks = !isGatewayMigrationInProgressText(previousContext)
          && isGatewayMigrationInProgressText(diagnosticText)
        const retryAfterCompletedAcrossChunks = !gatewayMigrationRetryAfterAt
          && migrationRetryAfterFromText(diagnosticText) !== null
        if (migrationInChunk || migrationCompletedAcrossChunks || retryAfterCompletedAcrossChunks) {
          markGatewayMigrationInProgress(migrationInChunk ? text : diagnosticText)
        }
      }
      gatewayLastStartedAt = new Date().toISOString()
      gatewayLastExitAt = null
      gatewayLastExitCode = null
      options.pushGatewayLog(
        'lifecycle',
        `starting OpenClaw gateway on port ${options.gatewayHttpPort} (pid=${child.pid ?? 'n/a'}, config=${options.openClawConfigPath}, state=${options.openClawStateRoot})`,
      )
      const pipeLogs = (stream: 'stdout' | 'stderr', prefix: string) => gatewayLineReader(line => {
        const output = options.formatGatewayProcessOutput(prefix, line)
        if (output) process[stream].write(output)
        options.pushGatewayLog(stream, line)
      })
      const outLines = pipeLogs('stdout', '[gateway]')
      const errLines = pipeLogs('stderr', '[gateway-err]')
      child.stdout?.on('data', (chunk) => {
        if (gatewayProcess !== child) return
        const text = outLines.write(chunk)
        startupTrace.ingest('stdout', text)
        const previousOutput = stdout
        stdout = options.appendBoundedRuntimeOutput(stdout, text)
        inspectStartupDiagnostics(previousOutput, text)
        const lowerText = (previousOutput.slice(-64) + text).toLowerCase()
        if (!sawHttpListening && lowerText.includes('http server listening')) {
          sawHttpListening = true
          wakeStartupProbe()
          recordGatewayStartupEvent('http', 'completed', 'Gateway HTTP server is listening', { pid: child.pid ?? null })
        }
        if (!sawAgentRuntimePrewarm && lowerText.includes('agent runtime plugins pre-warmed')) {
          sawAgentRuntimePrewarm = true
          recordGatewayStartupEvent('prewarm', 'completed', 'Agent runtime plugins pre-warmed', { pid: child.pid ?? null })
        }
        if (!sawProviderAuthPrewarm && lowerText.includes('provider auth state pre-warmed')) {
          sawProviderAuthPrewarm = true
          recordGatewayStartupEvent('prewarm', 'completed', 'Provider auth state pre-warmed', { pid: child.pid ?? null })
        }
        if (lowerText.includes('http server listening')) {
          settle(() => resolve({ pid: child.pid ?? 0 }))
        }
      })
      child.stderr?.on('data', (chunk) => {
        if (gatewayProcess !== child) return
        const text = errLines.write(chunk)
        startupTrace.ingest('stderr', text)
        const previousOutput = stderr
        stderr = options.appendBoundedRuntimeOutput(stderr, text)
        inspectStartupDiagnostics(previousOutput, text)
      })
      child.on('error', (err) => {
        if (gatewayProcess !== child) return
        publishGatewayStartupTrace('process-error')
        options.pushGatewayLog('lifecycle', `gateway process error: ${err.message}`)
        recordGatewayStartupEvent('failed', 'failed', `Gateway process error: ${err.message}`, { pid: child.pid ?? null })
        settle(() => reject(err))
      })
      // Begin the bounded health confirmation as soon as the OS has spawned
      // the child. Waiting for a particular stdout phrase (or the old 10s
      // fallback) adds avoidable startup latency when OpenClaw changes logs.
      child.once('spawn', () => settle(() => resolve({ pid: child.pid ?? 0 })))
      let exitHandled = false
      const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
        if (exitHandled || gatewayProcess !== child) return
        exitHandled = true
        outLines.end()
        errLines.end()
        publishGatewayStartupTrace('process-exited')
        const expectedRestartExit = expectedRestartChild === child
        if (expectedRestartExit) expectedRestartChild = null
        const exitCode = code === null ? 'unknown' : `${code < 0 || code > 255 ? `0x${(code >>> 0).toString(16).toUpperCase()}` : code}`
        const exitDetail = `code=${exitCode}, signal=${signal || 'none'}`
        log.log(`[gateway] process exited (${exitDetail})`)
        gatewayLastExitAt = new Date().toISOString()
        gatewayLastExitCode = code
        options.pushGatewayLog('lifecycle', `process exited (${exitDetail})`)
        recordGatewayStartupEvent(
          'exit',
          code === 0 || options.isShuttingDown() ? 'completed' : 'failed',
          `Gateway process exited (${exitDetail})`,
          { pid: child.pid ?? null },
        )
        gatewayProcess = null
        wakeStartupProbe()
        clearPendingAgentDatabaseAdmission()
        gatewayProcessOwnedByControlCenter = false
        gatewayProcessHasBeenHealthy = false
        gatewayProcessHealthySinceMs = null
        gatewayHealthFailureCount = 0
        gatewayHealthRecoveryDeferredLogged = false
        gatewayStartupGraceUntilMs = 0
        gatewayListenerUnresponsive = false
        clearListenerPidCache()
        options.invalidateRuntimeStatusCache()
        if (!gatewayRestartInFlight) options.scheduleOpenClawSessionLockSweep('gateway process exit')
        const detail = options.compactGatewayLogMessage(options.redactSensitiveText(options.stripAnsi(`${stderr}\n${stdout}`)).trim(), 1200)
        if (!options.isShuttingDown() && !gatewayAutoRestartPaused && (code !== 0 || signal)) {
          options.pushGatewayLog('lifecycle', `Unexpected Gateway exit: pid=${child.pid ?? 'unknown'}, code=${code ?? 'unknown'}, signal=${signal || 'none'}${detail ? `; last output: ${detail}` : ''}`, 'error')
        }
        settle(() => reject(new Error(`Gateway exited prematurely (${exitDetail})${detail ? `: ${detail}` : ''}`)))
        if (isGatewayEnsureCurrent(gatewayEnsureGeneration) && !expectedRestartExit) {
          const output = `${stderr}\n${stdout}`
          const databaseRepairNeeded = /agent database[\s\S]{0,600}(?:metadata schema version|uses schema version|schema ownership metadata)[\s\S]{0,300}doctor --fix/i.test(output)
          if (code === 78 && databaseRepairNeeded) {
            pauseAutoRestart()
            if (gatewayDatabaseRepairAttempted || !options.repairGatewayDatabase) {
              options.pushGatewayLog('lifecycle', 'Gateway database repair did not resolve the startup problem. Automatic retries are paused. Open Doctor for details.', 'warning')
              return
            }
            gatewayDatabaseRepairAttempted = true
            const repairGeneration = gatewayEnsureGeneration
            options.pushGatewayLog('lifecycle', 'Agent database needs repair. Checking for active work before running OpenClaw Doctor.', 'warning')
            void (async () => {
              const active = await waitForGatewayAgentRunsToDrain('database repair', undefined, () => gatewayEnsureGeneration === repairGeneration)
              if (!active.drained || gatewayEnsureGeneration !== repairGeneration || options.isShuttingDown()) {
                options.pushGatewayLog('lifecycle', 'Gateway database repair is waiting for active agent work to finish. Automatic retries are paused.', 'warning')
                return
              }
              const repaired = await options.repairGatewayDatabase!()
              if (gatewayEnsureGeneration !== repairGeneration || options.isShuttingDown()) return
              if (!repaired) {
                options.pushGatewayLog('lifecycle', 'OpenClaw Doctor could not repair the agent database. Automatic retries are paused. Open Doctor for details.', 'warning')
                return
              }
              resumeAutoRestart()
              gatewayRestartCount = 0
              scheduleGatewayRestart('agent database repaired')
            })().catch((error) => {
              options.pushGatewayLog('lifecycle', `Gateway database repair failed: ${options.redactSensitiveText(String(error))}`, 'warning')
            })
            return
          }
          if (code === 78 && !sawInvalidConfig) {
            pauseAutoRestart()
            options.pushGatewayLog('lifecycle', 'Gateway startup requires attention. Automatic retries are paused. Open Doctor for details.', 'warning')
            return
          }
          if (sawInvalidConfig) {
            recoverAfterInvalidConfigExit()
            return
          }
          const ensureGeneration = gatewayEnsureGeneration
          void isGatewayHealthy().then((healthy) => {
            if (!isGatewayEnsureCurrent(ensureGeneration) || gatewayProcess) return
            if (healthy) {
              gatewayRestartCount = 0
              return
            }
            scheduleGatewayRestart(`gateway process exited unexpectedly (${exitDetail})`)
          }).catch((error) => {
            if (!isGatewayEnsureCurrent(ensureGeneration) || gatewayProcess) return
            const healthDetail = options.sanitizeGatewayStartupMessage(options.redactSensitiveText(String(error)), 180)
            options.pushGatewayLog('lifecycle', `Gateway exit health probe failed: ${healthDetail}`, 'warning')
            scheduleGatewayRestart('gateway process exited and health probe failed')
          })
        }
      }
      child.once('exit', onExit)
      child.once('close', (code, signal) => onExit(code, signal ?? null))
      clearPendingAgentDatabaseAdmission()
      gatewayProcess = child
      managedConsoleSummaries = existsSync(path.join(cwd, 'dist', 'automnia-console-summaries.cjs'))
      gatewayProcessOwnedByControlCenter = true
      gatewayProcessHasBeenHealthy = false
      gatewayProcessHealthySinceMs = null
      gatewayHealthFailureCount = 0
      gatewayHealthRecoveryDeferredLogged = false
    })
  }

  function scheduleGatewayRestart(reason = 'gateway health recovery'): void {
    if (!isGatewayEnsureCurrent(gatewayEnsureGeneration)) return
    if (gatewayRestartTimer || gatewayRestartInFlight || pluginOfflineMutationPending > 0) return
    const backoffMs = Math.min(1000 * Math.pow(2, gatewayRestartCount), 30000)
    gatewayRestartCount += 1
    log.log(`[gateway] scheduling restart in ${backoffMs}ms (attempt #${gatewayRestartCount})`)
    recordGatewayRestartRequest(reason, 'scheduled')
    options.pushGatewayLog('lifecycle', `restart scheduled in ${backoffMs}ms (attempt #${gatewayRestartCount})`)
    clearRestartTimer()
    gatewayRestartTimer = setTimeout(() => {
      gatewayRestartTimer = null
      if (pluginOfflineMutationPending > 0) {
        options.pushGatewayLog('lifecycle', `restart deferred until the plugin state transaction completes: ${reason}`)
        return
      }
      markGatewayRestartOutcome('started')
      const generation = gatewayEnsureGeneration
      void ensureGatewayRunningIfAllowed().then(ready => {
        if (ready && isGatewayEnsureCurrent(generation)) options.onRecoveryReady?.()
      }).catch((error) => {
        markGatewayRestartOutcome('failed')
        options.pushGatewayLog('lifecycle', `Gateway recovery failed: ${String(error)}`, 'warning')
      })
    }, backoffMs)
    gatewayRestartTimer.unref?.()
    options.invalidateRuntimeStatusCache()
  }

  async function ensureGatewayRunning(explicit = false, initialHealthCheckKnownUnhealthy = false): Promise<void> {
    await ensureGatewayReady(explicit, initialHealthCheckKnownUnhealthy ? false : undefined)
  }

  async function ensureGatewayReady(explicit = false, initialHealthCheckResult?: boolean): Promise<boolean> {
    if (pluginOfflineMutationPending > 0) {
      await pluginOfflineMutationQueue
      // The health result can be stale after a plugin mutation takes the
      // lifecycle lock. Probe again after the mutation completes.
      return ensureGatewayReady(explicit)
    }
    if (explicit) {
      resetGatewayInvalidConfigRecovery()
      gatewayManuallyStopped = false
      gatewayDatabaseRepairAttempted = false
      resumeAutoRestart()
    }
    if (gatewayRestartInFlight) {
      const restartResult = await gatewayRestartInFlight
      return restartResult.restarted || isGatewayReady().catch(() => false)
    }
    if (!isGatewayEnsureCurrent(gatewayEnsureGeneration)) return false
    startGatewayHealthMonitor()
    return ensureGatewayRunningIfAllowed(initialHealthCheckResult)
  }

  function isGatewayEnsureCurrent(generation: number): boolean {
    return generation === gatewayEnsureGeneration && !gatewayAutoRestartPaused && !gatewayManuallyStopped
      && !options.isShuttingDown() && options.isGatewayStartAllowed?.() !== false
  }

  type GatewayStartupMaintenanceResult = {
    configReady: boolean
    repairedClawTalkManifests: string[]
    repairedTelegramRuntimes: string[]
    clawTalkRegistryRefreshed: boolean
  }

  async function runGatewayStartupMaintenance(
    generation: number,
    reason: string,
    preparedTelegramRuntimes?: string[],
  ): Promise<GatewayStartupMaintenanceResult | null> {
    const [clawTalkRepairResult, telegramRepairResult] = await Promise.all([
      options.repairClawTalkPluginManifestContracts().then((repaired) => ({ ok: true as const, repaired })).catch((error) => {
        log.warn('[plugins/clawtalk] startup repair failed:', error)
        return { ok: false as const, repaired: [] as string[] }
      }),
      preparedTelegramRuntimes === undefined
        ? options.repairTelegramAgentRoutingRuntime().then((repaired) => ({ ok: true as const, repaired })).catch((error) => {
            log.warn('[plugins/telegram] startup agent-routing repair failed:', error)
            return { ok: false as const, repaired: [] as string[] }
          })
        : Promise.resolve({ ok: true as const, repaired: preparedTelegramRuntimes }),
    ])
    if (!isGatewayEnsureCurrent(generation)) return null

    const repairedClawTalkManifests = clawTalkRepairResult.repaired
    const repairedTelegramRuntimes = telegramRepairResult.repaired
    let clawTalkRegistryRefreshed = false
    if (repairedClawTalkManifests.length) {
      log.info(`[plugins/clawtalk] repaired package contracts/runtime in ${repairedClawTalkManifests.length} install(s)`)
      const registryResult = await options.refreshOpenClawPluginRegistry('clawtalk-startup-repair').catch((error) => {
        log.warn('[plugins/clawtalk] registry refresh after startup repair failed:', error)
        return null
      })
      clawTalkRegistryRefreshed = registryResult?.code === 0
    }
    if (repairedTelegramRuntimes.length) {
      log.info(`[plugins/telegram] repaired agent-routing runtime in ${repairedTelegramRuntimes.length} install(s)`)
    }
    if (!isGatewayEnsureCurrent(generation)) return null

    await options.sweepOpenClawSessionLocks(reason, { minIntervalMs: 0, minAgeMs: 0 })
    if (!isGatewayEnsureCurrent(generation)) return null
    await options.ensureGatewayStartupPluginDefaults({
      ...(clawTalkRepairResult.ok ? { repairedClawTalkManifests } : {}),
      ...(telegramRepairResult.ok ? { repairedTelegramRuntimes } : {}),
      clawTalkRegistryRefreshed,
    })
    if (!isGatewayEnsureCurrent(generation)) return null

    recordGatewayStartupEvent('config', 'started', 'Validating OpenClaw config')
    const configReady = await options.prepareOpenClawConfigForGatewayStartup(reason)
    if (configReady) {
      recordGatewayStartupEvent('config', 'completed', 'OpenClaw config is valid')
    } else {
      recordGatewayStartupEvent('config', 'failed', 'OpenClaw config validation did not complete')
    }
    return {
      configReady,
      repairedClawTalkManifests,
      repairedTelegramRuntimes,
      clawTalkRegistryRefreshed,
    }
  }

  async function ensureGatewayRunningIfAllowed(initialHealthCheckResult?: boolean): Promise<boolean> {
    if (!isGatewayEnsureCurrent(gatewayEnsureGeneration)) return false
    const generation = gatewayEnsureGeneration
    if (gatewayEnsureInFlight) {
      const pending = gatewayEnsureInFlight
      if (gatewayEnsureInFlightGeneration === generation) return pending
      await pending.catch(() => undefined)
      if (!isGatewayEnsureCurrent(generation)) return false
      return ensureGatewayRunningIfAllowed()
    }
    gatewayEnsureStartedAtMs = Date.now()
    gatewayEnsureInFlightGeneration = generation
    gatewayEnsureInFlight = ensureGatewayRunningInner(generation, initialHealthCheckResult).finally(() => {
      gatewayEnsureInFlight = null
      gatewayEnsureInFlightGeneration = null
      gatewayEnsureStartedAtMs = 0
    })
    return gatewayEnsureInFlight
  }

  async function ensureGatewayRunningInner(generation: number, initialHealthCheckResult?: boolean): Promise<boolean> {
    if (!isGatewayEnsureCurrent(generation)) return false
    if (options.requireOwnedGateway && !gatewayProcess && await options.checkTcpPort('127.0.0.1', options.gatewayHttpPort, 700)) {
      // A recently closed desktop can still be releasing its listener.
      // Never attach to it or kill it, even if it reports healthy.
      await options.delayMs(350)
      if (!isGatewayEnsureCurrent(generation)) return false
      if (await options.checkTcpPort('127.0.0.1', options.gatewayHttpPort, 700)) {
        options.pushGatewayLog('lifecycle', 'The Automnia Gateway port is already occupied. The existing process was left alone. Choose another AUTOMNIA_GATEWAY_PORT.', 'warning')
        return false
      }
    }
    if (!isGatewayEnsureCurrent(generation)) return false
    const initiallyHealthy = await isGatewayReady(initialHealthCheckResult)
    if (initiallyHealthy) {
      if (!isGatewayEnsureCurrent(generation)) return false
      gatewayStartupGraceUntilMs = 0
      resetGatewayRestartBackoffAfterStableHealth()
      if (gatewayLastRestartOutcome === 'scheduled' || gatewayLastRestartOutcome === 'started') {
        markGatewayRestartOutcome('succeeded')
      }
      return true
    }

    const existingGatewayPid = gatewayProcess?.pid
    if (existingGatewayPid && options.isPidAlive(existingGatewayPid)) {
      if (await waitForGatewayStartupHealth()) return isGatewayEnsureCurrent(generation)
      if (!isGatewayEnsureCurrent(generation)) return false
      if (gatewayProcess?.pid === existingGatewayPid && options.isPidAlive(existingGatewayPid)) {
        if (deferGatewayRecoveryForPendingAgentDatabase()) return false
        const detail = `managed Gateway pid=${existingGatewayPid} is still running without confirmed health; refusing to spawn a duplicate`
        log.warn(`[gateway] ${detail}`)
        options.pushGatewayLog('lifecycle', detail)
        return false
      }
    }

    log.log(`[gateway] starting OpenClaw gateway on port ${options.gatewayHttpPort}...`)
    markGatewayStartupGrace()
    resetGatewayStartupTimeline(`Gateway startup requested on port ${options.gatewayHttpPort}`)
    options.pushGatewayLog('lifecycle', `starting requested on port ${options.gatewayHttpPort}`)

    const startupMaintenanceMode = options.startupMaintenanceMode ?? 'blocking'
    // Provider discovery and Telegram bundle repair touch separate files.
    // Keep the final port/ownership check after both, even on fast startup.
    let providerEnv: Record<string, string> = {}
    let preparedTelegramRuntimes: string[] | undefined
    if (startupMaintenanceMode !== 'blocking') {
      const repair = async () => {
        try {
          // Telegram's routing and native-command fixes must be on disk before
          // OpenClaw loads its bundles. Keep this narrow repair active even when
          // optional startup maintenance is disabled or deferred for speed.
          preparedTelegramRuntimes = await options.repairTelegramAgentRoutingRuntime()
          if (preparedTelegramRuntimes.length) {
            const detail = `repaired agent-routing runtime in ${preparedTelegramRuntimes.length} install(s) before Gateway spawn`
            log.info(`[plugins/telegram] ${detail}`)
            options.pushGatewayLog('lifecycle', detail)
          }
        } catch (error) {
          const detail = `pre-spawn agent-routing repair failed: ${String(error)}`
          log.warn(`[plugins/telegram] ${detail}`)
          options.pushGatewayLog('lifecycle', detail, 'warning')
        }
      }
      const [discovery] = await Promise.allSettled([Promise.resolve().then(() => options.prepareProviderEnv?.()), repair()])
      if (!isGatewayEnsureCurrent(generation)) return false
      if (discovery.status === 'rejected') throw discovery.reason
      providerEnv = discovery.value ?? {}
    }
    let maintenanceResult: GatewayStartupMaintenanceResult | null = null
    if (startupMaintenanceMode === 'blocking') {
      try {
        maintenanceResult = await runGatewayStartupMaintenance(generation, 'gateway startup')
      } catch (error) {
        log.error('[gateway] startup maintenance failed:', error)
        options.pushGatewayLog('lifecycle', `startup maintenance failed: ${String(error)}`, 'warning')
        recordGatewayStartupEvent('config', 'failed', `Gateway startup maintenance failed: ${String(error)}`)
        if (gatewayLastRestartOutcome === 'scheduled' || gatewayLastRestartOutcome === 'started') {
          markGatewayRestartOutcome('failed')
        }
        return false
      }
      if (!maintenanceResult || !isGatewayEnsureCurrent(generation)) return false
    } else {
      const message = startupMaintenanceMode === 'deferred'
        ? 'Gateway startup maintenance deferred until after the listener is online'
        : 'Gateway startup maintenance disabled for fast start'
      options.pushGatewayLog('lifecycle', message)
      recordGatewayStartupEvent('config', 'completed', message)
    }

    const repairedClawTalkManifests = maintenanceResult?.repairedClawTalkManifests || []
    const repairedTelegramRuntimes = maintenanceResult?.repairedTelegramRuntimes || []
    // Blocking maintenance can take long enough for another Gateway listener
    // to become healthy while it runs, so confirm again only in that mode.
    // Fast/deferred modes performed the same probe immediately before this
    // no-op section; the TCP ownership check below catches a listener racing
    // with the pending spawn without paying a second HTTP health deadline.
    const healthy = startupMaintenanceMode === 'blocking' ? await isGatewayReady() : false
    if (!isGatewayEnsureCurrent(generation)) return false
    if (healthy) {
      resetGatewayRestartBackoffAfterStableHealth()
      const repairedRuntimeLabels = [
        repairedClawTalkManifests.length ? 'ClawTalk' : '',
        repairedTelegramRuntimes.length ? 'Telegram' : '',
      ].filter(Boolean)
      if (repairedRuntimeLabels.length) {
        // A healthy Gateway is already serving active turns.  Plugin repair is
        // startup maintenance; killing the process from this hot path drops
        // the in-flight request and makes the UI report "Failed to fetch".
        // Keep the repaired files for the next explicit Gateway restart.
        const ownership = gatewayProcessOwnedByControlCenter && gatewayProcess ? 'owned' : 'external'
        const detail = `${ownership} gateway is healthy; repaired ${repairedRuntimeLabels.join(' and ')} runtime will load on the next explicit Gateway restart`
        log.info(`[gateway] ${detail}`)
        options.pushGatewayLog('lifecycle', detail)
        gatewayStartupGraceUntilMs = 0
        return true
      } else {
        log.log(`[gateway] already healthy on port ${options.gatewayHttpPort}`)
        gatewayStartupGraceUntilMs = 0
        return true
      }
    }

    // Resolve optional provider credentials before the final ownership
    // check. A stop or a changed traffic gate during discovery cancels spawn.
    if (startupMaintenanceMode === 'blocking' && options.prepareProviderEnv) providerEnv = await options.prepareProviderEnv()
    if (!isGatewayEnsureCurrent(generation)) return false
    const portBusy = await options.checkTcpPort('127.0.0.1', options.gatewayHttpPort, 700)
    if (!isGatewayEnsureCurrent(generation)) return false
    if (portBusy) {
      const listenerPid = await gatewayListenerPidForPort(options.gatewayHttpPort).catch(() => null)
      if (!isGatewayEnsureCurrent(generation)) return false
      if (listenerPid && options.isPidAlive(listenerPid)) {
        const existingGatewayHealthy = await waitForExistingGatewayHealth(listenerPid)
        if (!isGatewayEnsureCurrent(generation)) return false
        if (existingGatewayHealthy) return true
      }
      if (!isGatewayEnsureCurrent(generation)) return false

      const stillListening = await options.checkTcpPort('127.0.0.1', options.gatewayHttpPort, 700)
      if (!isGatewayEnsureCurrent(generation)) return false
      if (stillListening) {
        if (deferGatewayRecoveryForPendingAgentDatabase()) {
          options.invalidateRuntimeStatusCache()
          return false
        }
        if (!gatewayListenerUnresponsive) {
          options.pushGatewayLog('lifecycle', `Gateway port ${options.gatewayHttpPort} is occupied but agent readiness is not confirmed. Inspect the listener or use Restart Gateway.`, 'warning')
        }
        gatewayListenerUnresponsive = true
        gatewayStartupGraceUntilMs = 0
        if (gatewayLastRestartOutcome === 'started') markGatewayRestartOutcome('skipped')
        options.invalidateRuntimeStatusCache()
        return false
      }
    }

    try {
      if (startupMaintenanceMode === 'blocking' && !maintenanceResult?.configReady) {
        gatewayStartupGraceUntilMs = 0
        if (gatewayLastRestartOutcome === 'scheduled' || gatewayLastRestartOutcome === 'started') {
          markGatewayRestartOutcome('failed')
        }
        recordGatewayStartupEvent('config', 'failed', 'OpenClaw config validation blocked Gateway startup')
        return false
      }
      // OpenClaw reads its persisted cold registry during normal startup.
      // --refresh is a repair operation: launching a second CLI here repeats
      // runtime initialization and delays the Gateway (up to the CLI timeout).
      // Manifest repairs above and plugin install/config flows own refreshes.
      recordGatewayStartupEvent('spawned', 'started', 'Spawning Gateway process')
      const { pid } = await spawnGateway(providerEnv)
      if (!isGatewayEnsureCurrent(generation) || gatewayProcess?.pid !== pid) return false
      recordGatewayStartupEvent('spawned', 'completed', `Gateway process spawned with pid ${pid}`, { pid })
      log.log(`[gateway] started with pid ${pid}`)
      options.pushGatewayLog('lifecycle', `started with pid ${pid}`)

      const startupHealth = waitForGatewayStartupHealth()
      if (startupMaintenanceMode === 'deferred') {
        const startupChild = gatewayProcess
        // Share startup's health result so repairs don't contend with the
        // Gateway's cold start or add another health request.
        void startupHealth.then((healthy) => {
          if (!healthy || !isGatewayEnsureCurrent(generation) || gatewayProcess !== startupChild) return null
          return runGatewayStartupMaintenance(generation, 'deferred gateway startup maintenance', preparedTelegramRuntimes).catch((error) => {
            log.warn('[gateway] deferred startup maintenance failed:', error)
            options.pushGatewayLog('lifecycle', `deferred startup maintenance failed: ${String(error)}`, 'warning')
            return null
          })
        }).then((result) => {
          if (result && !result.configReady) {
            options.pushGatewayLog('lifecycle', 'deferred Gateway startup maintenance found an invalid config; use Doctor for repair details', 'warning')
          }
        }).catch(() => undefined)
      }

      if (await startupHealth) {
        gatewayStartupGraceUntilMs = 0
        recordGatewayStartupEvent('healthy', 'completed', 'Gateway health confirmed', { pid })
        log.log(`[gateway] healthy on http://127.0.0.1:${options.gatewayHttpPort}`)
        resetGatewayRestartBackoffAfterStableHealth()
        if (gatewayLastRestartOutcome === 'scheduled' || gatewayLastRestartOutcome === 'started') {
          markGatewayRestartOutcome('succeeded')
        }
        options.pushGatewayLog('lifecycle', `healthy on http://127.0.0.1:${options.gatewayHttpPort}`)
        return true
      }
      if (!gatewayProcess || gatewayProcess.pid !== pid || !isGatewayEnsureCurrent(generation)) return false
      gatewayStartupGraceUntilMs = 0
      if (deferGatewayRecoveryForPendingAgentDatabase()) {
        options.invalidateRuntimeStatusCache()
        const detail = 'Gateway agent database inspection is still pending; the listener remains running while core readiness stays false.'
        publishGatewayStartupTrace('still-starting')
        log.warn(`[gateway] ${detail}`)
        options.pushGatewayLog('lifecycle', detail, 'warning')
        recordGatewayStartupEvent('warning', 'warning', detail, { pid })
        return false
      }
      gatewayListenerUnresponsive = true
      options.invalidateRuntimeStatusCache()
      const detail = `health check did not confirm within ${options.startupHealthConfirmTimeoutMs}ms, but process is running`
      publishGatewayStartupTrace('still-starting')
      log.warn(`[gateway] ${detail}`)
      options.pushGatewayLog('lifecycle', detail)
      recordGatewayStartupEvent('warning', 'warning', detail, { pid })
      return false
    } catch (err) {
      log.error('[gateway] failed to start:', err)
      options.pushGatewayLog('lifecycle', `failed to start: ${String(err)}`)
      recordGatewayStartupEvent('failed', 'failed', `Gateway startup failed: ${String(err)}`)
      if (!gatewayProcess) gatewayStartupGraceUntilMs = 0
      if (gatewayLastRestartOutcome === 'scheduled' || gatewayLastRestartOutcome === 'started') {
        markGatewayRestartOutcome('failed')
      }
      return false
    }
  }

  function stopGateway(): void {
    if (!gatewayProcess || !gatewayProcessOwnedByControlCenter) return
    const stoppingChild = gatewayProcess
    completeGatewayMigration()
    log.log('[gateway] stopping...')
    options.pushGatewayLog('lifecycle', 'stopping gateway process')
    try {
      void options.terminateProcessTree(gatewayProcess.pid, 'gateway stop')
    } catch {
      // Process may already be gone.
    }
    const exitTimer = setTimeout(() => {
      if (gatewayProcess === stoppingChild && stoppingChild.exitCode === null) {
        try {
          void options.terminateProcessTree(stoppingChild.pid, 'gateway stop escalation', true)
        } catch {
          // Process may already be gone.
        }
      }
    }, 5000)
    gatewayProcess.on('close', () => {
      clearTimeout(exitTimer)
      if (gatewayProcess !== stoppingChild) return
      log.log('[gateway] stopped')
      options.pushGatewayLog('lifecycle', 'gateway stopped')
      gatewayProcess = null
      clearPendingAgentDatabaseAdmission()
      gatewayProcessOwnedByControlCenter = false
      gatewayProcessHasBeenHealthy = false
      gatewayProcessHealthySinceMs = null
    })
  }

  async function stopGatewayRuntime(reason = 'manual stop'): Promise<{ stopped: boolean; detail: string; port: number; pid: number | null }> {
    if (pluginOfflineMutationPending > 0) {
      await pluginOfflineMutationQueue
      return stopGatewayRuntime(reason)
    }
    gatewayManuallyStopped = true
    pauseAutoRestart()
    gatewayListenerUnresponsive = false
    completeGatewayMigration()
    gatewayStartupGraceUntilMs = 0
    stopGatewayHealthMonitor()
    options.stopControlCenterGatewayClient(`${reason}: gateway runtime stop`)

    const pid = gatewayProcessOwnedByControlCenter ? gatewayProcess?.pid : undefined
    if (pid) {
      try {
        await options.terminateProcessTree(pid, 'manual gateway stop')
      } catch {
        // The port release path below is authoritative.
      }
    }

    await new Promise((resolve) => setTimeout(resolve, 500))
    const release = await options.tryReleaseGatewayPort()
    gatewayProcess = null
    clearPendingAgentDatabaseAdmission()
    gatewayProcessOwnedByControlCenter = false
    gatewayProcessHasBeenHealthy = false
    gatewayProcessHealthySinceMs = null
    gatewayRestartCount = 0
    gatewayLastExitAt = new Date().toISOString()
    gatewayLastExitCode = null
    gatewayListenerPidCache = null

    const stillBusy = await options.checkTcpPort('127.0.0.1', options.gatewayHttpPort, 700)
    const stopped = !stillBusy
    await options.sweepOpenClawSessionLocks('gateway stop', { minIntervalMs: 0, minAgeMs: 0 })
    options.pushGatewayLog('lifecycle', `${reason}: gateway ${stopped ? 'stopped' : 'still listening'} on port ${options.gatewayHttpPort}${pid ? ` pid=${pid}` : ''}`)
    return {
      stopped,
      port: options.gatewayHttpPort,
      pid: pid || null,
      detail: release.detail,
    }
  }

  function restartLifecycleTimelineWithMemory(
    restartSnapshot: GatewayRestartLifecycleSnapshot | null,
    restartTimeline: GatewayRestartLifecycleSnapshot[],
  ): GatewayRestartLifecycleSnapshot[] {
    const byRequestedAt = new Map<string, GatewayRestartLifecycleSnapshot>()
    for (const snapshot of restartTimeline) {
      byRequestedAt.set(snapshot.at, snapshot)
    }
    if (restartSnapshot) byRequestedAt.set(restartSnapshot.at, restartSnapshot)
    const memorySnapshot = restartLifecycleSnapshotFromMemory()
    if (memorySnapshot) byRequestedAt.set(memorySnapshot.at, memorySnapshot)
    return Array.from(byRequestedAt.values())
      .sort((a, b) => Date.parse(b.eventAt || b.at) - Date.parse(a.eventAt || a.at))
      .slice(0, restartTimelineLimit)
  }

  function restartDiagnostics(
    healthy: boolean,
    recentRestarts: GatewayRestartLifecycleSnapshot[],
    stability: GatewayStabilityStatus,
  ): GatewayRestartDiagnostics {
    const now = Date.now()
    const recentWindowMs = 15 * 60 * 1000
    const windowedRestarts = recentRestarts.filter((entry) => {
      const at = Date.parse(entry.eventAt || entry.at)
      return Number.isFinite(at) && now - at <= recentWindowMs
    })
    const timeline = windowedRestarts.length ? windowedRestarts : recentRestarts
    const latest = recentRestarts[0] || null
    const recentFailures = timeline.filter((entry) => entry.outcome === 'failed').length
    let failureStreak = 0
    for (const entry of recentRestarts) {
      if (entry.outcome !== 'failed') break
      failureStreak += 1
    }
    const activeWork = Math.max(0, stability.summary.active ?? 0, stability.summary.waiting ?? 0)
    const queuedWork = Math.max(0, stability.summary.queued ?? 0, stability.summary.maxQueueDepth ?? 0)
    const recentWarning = stability.summary.recentWarnings[0]
    const restartChurn = timeline.length >= 3 && !healthy
    const needsAttention = !healthy && (
      failureStreak > 0 ||
      recentFailures > 0 ||
      restartChurn ||
      latest?.outcome === 'started' ||
      latest?.outcome === 'scheduled'
    )
    const repairAction = needsAttention
      ? activeWork > 0 || queuedWork > 0
        ? 'Inspect active Gateway work before forcing a restart; use Doctor if the queue does not drain.'
        : failureStreak > 0 || recentFailures > 1
          ? 'Run Doctor, inspect Gateway logs, then restart the Gateway.'
          : 'Restart Gateway and rerun Doctor if health does not recover.'
      : undefined
    const summary = needsAttention
      ? [
          failureStreak > 0 ? `${failureStreak} restart failure${failureStreak === 1 ? '' : 's'} in a row` : '',
          restartChurn ? `${timeline.length} restart attempts in the last 15m` : '',
          activeWork || queuedWork ? `active work ${activeWork}, queued ${queuedWork}` : '',
          recentWarning ? `latest stability warning: ${recentWarning}` : '',
        ].filter(Boolean).join('; ') || 'Gateway restart recovery needs attention.'
      : latest
        ? `Restart ${latest.outcome}${latest.at ? ` at ${latest.at}` : ''}; ${healthy ? 'Gateway is healthy.' : 'waiting for health recovery.'}`
        : healthy
          ? 'No restart recovery needed; Gateway is healthy.'
          : 'No restart attempts recorded; Gateway is not healthy.'

    return {
      severity: needsAttention ? 'warning' : 'info',
      needsAttention,
      summary: options.sanitizeGatewayStartupMessage(summary, 260),
      recentAttempts: timeline.length,
      recentFailures,
      failureStreak,
      latestOutcome: latest?.outcome || null,
      latestReason: latest?.reason || null,
      latestAt: latest?.at || null,
      activeWork,
      queuedWork,
      ...(repairAction ? { repairAction } : {}),
    }
  }

  function gatewayStatusSnapshot(
    healthy: boolean,
    listenerPid: number | null = null,
    restartSnapshot: GatewayRestartLifecycleSnapshot | null = null,
    restartTimeline: GatewayRestartLifecycleSnapshot[] = [],
    stability: GatewayStabilityStatus = options.gatewayStabilityUnavailable('gateway-client-not-ready'),
  ) {
    const managedPid = gatewayProcess?.pid && options.isPidAlive(gatewayProcess.pid) ? gatewayProcess.pid : null
    const pid = managedPid || listenerPid
    const processRunning = healthy || Boolean(pid && options.isPidAlive(pid))
    const startupGraceRemainingMs = gatewayStartupGraceRemainingMs()
    const startupTimeline = gatewayStartupTimeline.slice()
    const latestStartupEvent = startupTimeline.length ? startupTimeline[startupTimeline.length - 1] : null
    const startedMs = gatewayLastStartedAt ? new Date(gatewayLastStartedAt).getTime() : NaN
    const recentRestarts = restartLifecycleTimelineWithMemory(restartSnapshot, restartTimeline)
    const lastRestart = recentRestarts[0] || restartSnapshot || null
    const lastRestartAt = gatewayLastRestartAt || lastRestart?.at || null
    const lastRestartReason = gatewayLastRestartReason || lastRestart?.reason || null
    const lastRestartOutcome = gatewayLastRestartOutcome || lastRestart?.outcome || null
    const diagnostics = restartDiagnostics(healthy, recentRestarts, stability)
    const stillStarting = processRunning || startupGraceRemainingMs > 0
    const state = healthy
      ? 'healthy'
      : gatewayRestartTimer
        ? 'restarting'
        : gatewayEnsureInFlight
          ? 'starting'
          : gatewayListenerUnresponsive
            ? 'unresponsive'
            : stillStarting
              ? 'starting'
              : 'offline'
    return {
      state,
      healthy,
      processRunning,
      pid,
      ownedByControlCenter: Boolean(managedPid && gatewayProcessOwnedByControlCenter),
      port: options.gatewayHttpPort,
      restartCount: gatewayRestartCount,
      restartScheduled: Boolean(gatewayRestartTimer),
      ensureInFlight: Boolean(gatewayEnsureInFlight),
      startupGraceRemainingMs,
      startup: {
        graceRemainingMs: startupGraceRemainingMs,
        startedAt: startupTimeline[0]?.timestamp || gatewayLastStartedAt,
        lastPhase: latestStartupEvent?.phase || null,
        lastStatus: latestStartupEvent?.status || null,
        timeline: startupTimeline,
      },
      autoRestartPaused: gatewayAutoRestartPaused,
      manuallyStopped: gatewayManuallyStopped,
      lastStartedAt: gatewayLastStartedAt,
      lastHealthyAt: gatewayLastHealthyAt,
      lastExitAt: gatewayLastExitAt,
      lastExitCode: gatewayLastExitCode,
      lastRestartAt,
      lastRestartReason,
      lastRestartOutcome,
      recentRestarts,
      restartDiagnostics: diagnostics,
      migration: gatewayMigrationStatus(),
      uptimeMs: Number.isFinite(startedMs) && (healthy || processRunning) ? Date.now() - startedMs : 0,
      logs: options.getGatewayLogs().filter((entry) => options.isRuntimeMonitorEntryVisible(entry.timestamp)).slice(0, 80),
    }
  }

  function tryRestartGatewayService(optionsArg: {
    force?: boolean
    allowExternalTakeover?: boolean
    reason?: string
    quietDuringAgentRunDrain?: boolean
    recoveryChild?: ChildProcess
  } = {}): Promise<{ restarted: boolean; detail: string }> {
    if (!optionsArg.force) {
      return (async () => {
        const healthy = await ensureGatewayReady()
        return {
          restarted: false,
          detail: healthy
            ? 'Gateway is healthy; no restart was needed.'
            : 'Gateway is unavailable. Automatic recovery preserves any existing listener.',
        }
      })()
    }
    if (gatewayManuallyStopped && !optionsArg.allowExternalTakeover) {
      return Promise.resolve({ restarted: false, detail: 'Gateway was stopped manually. Start it from the Runtime Monitor.' })
    }
    resetGatewayInvalidConfigRecovery()
    if (pluginOfflineMutationPending > 0) {
      return pluginOfflineMutationQueue.then(() => tryRestartGatewayService(optionsArg))
    }
    if (gatewayRestartInFlight) return gatewayRestartInFlight

    const releaseAdmission = pauseGatewayRestartAdmission(
      optionsArg.reason || 'Gateway restart',
      optionsArg.quietDuringAgentRunDrain === true,
    )
    const restartPromise = tryRestartGatewayServiceInner(optionsArg).finally(() => {
      releaseAdmission()
      if (gatewayRestartInFlight === restartPromise) gatewayRestartInFlight = null
    })
    gatewayRestartInFlight = restartPromise
    return restartPromise
  }

  async function waitForGatewayAgentRunsToDrain(
    reason: string,
    requestedTimeoutMs = options.gatewayRestartDrainTimeoutMs ?? DEFAULT_GATEWAY_RESTART_DRAIN_TIMEOUT_MS,
    shouldWait = () => !options.isShuttingDown(),
    optionsArg: { quiet?: boolean } = {},
  ): Promise<{ drained: boolean; activeRuns: number | null }> {
    const timeoutMs = Math.max(0, requestedTimeoutMs)
    const startedAt = Date.now()
    const deadline = startedAt + timeoutMs
    let lastLogAt = 0
    const readActiveRuns = async () => {
      if (!options.getActiveAgentRunCount) return 0
      try {
        const count = await options.getActiveAgentRunCount()
        return typeof count === 'number' && Number.isFinite(count) ? Math.max(0, Math.floor(count)) : null
      } catch {
        return null
      }
    }
    let activeRuns = await readActiveRuns()
    let idleConfirmed = false

    while (true) {
      if (options.isShuttingDown() || !shouldWait()) return { drained: false, activeRuns }
      if (activeRuns === 0) {
        if (idleConfirmed) return { drained: true, activeRuns: 0 }
        idleConfirmed = true
        const quietWindowMs = Math.min(GATEWAY_RESTART_IDLE_CONFIRMATION_MS, Math.max(0, deadline - Date.now()))
        await options.delayMs(quietWindowMs)
        activeRuns = await readActiveRuns()
        continue
      }
      idleConfirmed = false
      if (Date.now() >= deadline) return { drained: false, activeRuns }
      if (!optionsArg.quiet && (!lastLogAt || Date.now() - lastLogAt >= 30_000)) {
        const waitedMs = Date.now() - startedAt
        const activity = activeRuns === null ? 'active agent session state is unavailable' : `${activeRuns} active agent run(s)`
        const message = `Gateway restart waiting for ${activity} (${Math.round(waitedMs / 1000)}s elapsed): ${reason}`
        options.pushGatewayLog('lifecycle', message)
        lastLogAt = Date.now()
      }
      // Recheck promptly after the last agent turn completes so a queued
      // settings restart starts without an extra one-second pause.
      await options.delayMs(Math.min(activeRuns === null ? 1000 : 250, Math.max(1, deadline - Date.now())))
      activeRuns = await readActiveRuns()
    }
  }

  async function tryRestartGatewayServiceInner(optionsArg: {
    force?: boolean
    allowExternalTakeover?: boolean
    reason?: string
    quietDuringAgentRunDrain?: boolean
    recoveryChild?: ChildProcess
  } = {}): Promise<{ restarted: boolean; detail: string }> {
    try {
      if (optionsArg.allowExternalTakeover) gatewayManuallyStopped = false
      if (!gatewayManuallyStopped) resumeAutoRestart()
      const logs: string[] = []
      const restartReason = optionsArg.reason || (optionsArg.force ? 'forced gateway restart' : 'gateway restart recovery')
      // A forced restart may arrive while the initial start is still running.
      // Join that attempt before stopping anything so a second OpenClaw process
      // cannot enter the same state directory during startup migrations.
      const generation = gatewayEnsureGeneration
      const recoveryChild = optionsArg.recoveryChild
      const activeStartup = gatewayEnsureInFlight
      if (activeStartup) await activeStartup.catch(() => undefined)
      if (!isGatewayEnsureCurrent(generation)) return { restarted: false, detail: 'Gateway restart was cancelled.' }
      if (recoveryChild && recoveryChild !== gatewayProcess) return { restarted: false, detail: 'Gateway process changed before recovery.' }
      if (gatewayRestartTimer) clearRestartTimer()

      if (gatewayProcess) {
        const restartingChild = gatewayProcess
        const pid = restartingChild.pid
        const drain = await waitForGatewayAgentRunsToDrain(
          restartReason,
          recoveryChild ? GATEWAY_RESTART_IDLE_CONFIRMATION_MS : undefined,
          () => isGatewayEnsureCurrent(generation),
          { quiet: optionsArg.quietDuringAgentRunDrain },
        )
        if (!isGatewayEnsureCurrent(generation)) return { restarted: false, detail: 'Gateway restart was cancelled.' }
        if (!drain.drained) {
          const detail = drain.activeRuns === null
            ? 'Gateway restart was deferred because active agent session state could not be confirmed; let current work finish, then retry the restart.'
            : `Gateway restart was deferred because ${drain.activeRuns} agent run(s) are still active; let the current work finish, then retry the restart.`
          options.pushGatewayLog('lifecycle', detail, 'warning')
          recordGatewayRestartRequest(restartReason, 'skipped')
          markGatewayRestartOutcome('skipped')
          return { restarted: false, detail }
        }
        if (recoveryChild) {
          const [live, transportResponsive] = await Promise.all([
            isGatewayLivenessHealthy(),
            options.probeGatewayTransport?.().catch(() => false) ?? false,
          ])
          const activeRuns = await options.getActiveAgentRunCount?.()
          if (!isGatewayEnsureCurrent(generation) || recoveryChild !== gatewayProcess || !pid || !options.isPidAlive(pid)) {
            return { restarted: false, detail: 'Gateway process changed before recovery.' }
          }
          if (live || transportResponsive || gatewayHealthFailureCount < GATEWAY_HEALTH_FAILURES_BEFORE_RECOVERY) {
            markGatewayResponsive()
            return { restarted: false, detail: 'Gateway responded before recovery and was left running.' }
          }
          if (options.getActiveAgentRunCount && activeRuns !== 0) {
            return { restarted: false, detail: 'Gateway recovery deferred because agent work may still be running.' }
          }
          options.pushGatewayLog('lifecycle', 'Gateway liveness failed for at least five minutes and final probes could not reach the idle process. Restarting it.', 'warning')
        }
        recordGatewayRestartRequest(restartReason, 'started')
        if (!gatewayProcessOwnedByControlCenter || restartingChild !== gatewayProcess || !pid || !options.isPidAlive(pid)) {
          return { restarted: false, detail: 'Gateway process changed before restart.' }
        }
        expectedRestartChild = restartingChild
        try {
          await options.terminateProcessTree(pid, 'gateway restart')
        } catch {
          // The graceful process shutdown path below is authoritative.
        }
        if (pid && options.isPidAlive(pid)) {
          const deadline = Date.now() + GATEWAY_RESTART_GRACEFUL_STOP_TIMEOUT_MS
          while (Date.now() <= deadline && options.isPidAlive(pid)) {
            await options.delayMs(Math.min(options.startupHealthPollMs, Math.max(1, deadline - Date.now())))
          }
          if (options.isPidAlive(pid)) {
            const finalDrain = await waitForGatewayAgentRunsToDrain(`${restartReason} force-stop safety check`, 0)
            if (!finalDrain.drained) {
              const detail = finalDrain.activeRuns === null
                ? `Owned Gateway pid=${pid} did not exit gracefully; active agent state could not be confirmed, so it remains running.`
                : `Owned Gateway pid=${pid} did not exit gracefully; ${finalDrain.activeRuns} agent run(s) remain active, so it remains running.`
              options.pushGatewayLog('lifecycle', detail, 'warning')
              markGatewayRestartOutcome('skipped')
              expectedRestartChild = null
              return { restarted: false, detail }
            }

            if (gatewayProcess !== restartingChild || !isGatewayEnsureCurrent(generation)) {
              return { restarted: false, detail: 'Gateway process changed during shutdown.' }
            }
            await options.terminateProcessTree(pid, 'gateway restart force escalation', true).catch(() => undefined)
            const forceDeadline = Date.now() + GATEWAY_RESTART_FORCE_EXIT_TIMEOUT_MS
            while (Date.now() <= forceDeadline && options.isPidAlive(pid)) {
              await options.delayMs(Math.min(options.startupHealthPollMs, Math.max(1, forceDeadline - Date.now())))
            }
            if (options.isPidAlive(pid)) {
              const detail = `Owned Gateway pid=${pid} did not exit after graceful and forced shutdown.`
              options.pushGatewayLog('lifecycle', detail, 'warning')
              markGatewayRestartOutcome('failed')
              expectedRestartChild = null
              return { restarted: false, detail }
            }
            options.pushGatewayLog('lifecycle', `Gateway pid=${pid} required forced shutdown after agent work drained; restart is continuing.`)
          }
        }
        gatewayProcess = null
        wakeStartupProbe()
        clearPendingAgentDatabaseAdmission()
        expectedRestartChild = null
        gatewayProcessOwnedByControlCenter = false
        gatewayProcessHasBeenHealthy = false
        gatewayProcessHealthySinceMs = null
      } else {
        const listening = await options.checkTcpPort('127.0.0.1', options.gatewayHttpPort, 700)
        const listenerPid = await gatewayListenerPidForPort(options.gatewayHttpPort).catch(() => null)
        if ((listening || listenerPid) && !optionsArg.allowExternalTakeover) {
          const externalDetail = `external gateway listener${listenerPid ? ` pid=${listenerPid}` : ''} left running; manual restart can take over if needed`
          logs.push(`[gateway-external] ${externalDetail}`)
          startGatewayHealthMonitor()
          recordGatewayRestartRequest(restartReason, 'skipped')
          markGatewayRestartOutcome('skipped')
          return { restarted: false, detail: logs.join('\n') }
        }
        const drain = await waitForGatewayAgentRunsToDrain(
          restartReason,
          undefined,
          () => isGatewayEnsureCurrent(generation),
          { quiet: optionsArg.quietDuringAgentRunDrain },
        )
        if (!drain.drained) {
          const detail = drain.activeRuns === null
            ? 'Gateway takeover was deferred because active agent session state could not be confirmed; let current work finish, then retry.'
            : `Gateway takeover was deferred because ${drain.activeRuns} agent run(s) are still active; let current work finish, then retry.`
          options.pushGatewayLog('lifecycle', detail, 'warning')
          recordGatewayRestartRequest(restartReason, 'skipped')
          markGatewayRestartOutcome('skipped')
          return { restarted: false, detail }
        }
        recordGatewayRestartRequest(restartReason, 'started')
      }

      if (!isGatewayEnsureCurrent(generation)) return { restarted: false, detail: 'Gateway restart was cancelled.' }
      if (optionsArg.allowExternalTakeover) {
        const released = await options.tryReleaseGatewayPort()
        logs.push(`[gateway-port-release] ${released.released ? 'ok' : 'failed'} | ${released.detail}`)
      }
      gatewayRestartCount = 0
      let restarted = await ensureGatewayRunningIfAllowed()
      if (!restarted) {
        const startupAfterRestart = await waitForGatewayStartupHealthIfStarting()
        restarted = startupAfterRestart.waited && startupAfterRestart.healthy
      }
      if (isGatewayEnsureCurrent(generation)) startGatewayHealthMonitor()
      markGatewayRestartOutcome(restarted ? 'succeeded' : 'failed')
      logs.push(`[gateway-health-after-restart] ${restarted ? 'ok' : 'failed'}`)
      return {
        restarted,
        detail: logs.filter(Boolean).join('\n').trim(),
      }
    } catch (error) {
      markGatewayRestartOutcome('failed')
      return { restarted: false, detail: String(error) }
    }
  }

  async function withGatewayStoppedForPluginMutation<T>(
    reason: string,
    operation: () => Promise<T>,
  ): Promise<{ value: T; restarted: boolean; detail: string; recoveryScheduled?: boolean }> {
    pluginOfflineMutationPending += 1
    const run = pluginOfflineMutationQueue.then(async () => {
      const releaseAdmission = pauseGatewayRestartAdmission(`plugin mutation: ${reason}`)
      try {
        return await withGatewayStoppedForPluginMutationInner(reason, operation)
      } finally {
        releaseAdmission()
      }
    })
    const settleRun = run.then((result) => {
      pluginOfflineMutationPending = Math.max(0, pluginOfflineMutationPending - 1)
      const recoveryScheduled = schedulePendingPluginMutationRecovery()
      return recoveryScheduled ? { ...result, recoveryScheduled: true } : result
    }, (error: unknown) => {
      pluginOfflineMutationPending = Math.max(0, pluginOfflineMutationPending - 1)
      schedulePendingPluginMutationRecovery()
      throw error
    })
    pluginOfflineMutationQueue = settleRun.then(() => undefined, () => undefined)
    return settleRun
  }

  function schedulePendingPluginMutationRecovery(): boolean {
    if (pluginOfflineMutationPending > 0 || !pluginOfflineMutationRecoveryReason) return false
    const reason = pluginOfflineMutationRecoveryReason
    pluginOfflineMutationRecoveryReason = null
    if (
      gatewayAutoRestartPaused
      || gatewayManuallyStopped
      || options.isShuttingDown()
      || options.isGatewayStartAllowed?.() === false
    ) return false

    scheduleGatewayRestart(reason)
    return Boolean(gatewayRestartTimer || gatewayRestartInFlight)
  }

  async function withGatewayStoppedForPluginMutationInner<T>(
    reason: string,
    operation: () => Promise<T>,
  ): Promise<{ value: T; restarted: boolean; detail: string; recoveryScheduled?: boolean }> {
    const restartInFlight = gatewayRestartInFlight
    if (restartInFlight) await restartInFlight.catch(() => undefined)

    const wasAutoRestartPaused = gatewayAutoRestartPaused
    const wasHealthMonitorRunning = Boolean(gatewayHealthCheckInterval)
    const hadStartupInFlight = Boolean(gatewayEnsureInFlight)
    const hadRestartScheduled = Boolean(gatewayRestartTimer)
    const originalManagedPid = gatewayProcessOwnedByControlCenter ? gatewayProcess?.pid : undefined
    const wasManagedGatewayRunning = Boolean(originalManagedPid && options.isPidAlive(originalManagedPid))
    const shouldRestoreGateway = wasManagedGatewayRunning || (!wasAutoRestartPaused && (
      hadStartupInFlight || hadRestartScheduled
    ))
    const startup = gatewayEnsureInFlight

    pauseAutoRestart()
    stopGatewayHealthMonitor()

    let value!: T
    let operationError: unknown
    let restartError: unknown
    let restarted = false
    let operationCompleted = false
    let recoveryRetryRequested = false
    let restartDetail = 'Gateway was already offline; no restart was needed.'

    try {
      if (startup) await startup.catch(() => undefined)

      const managedPid = gatewayProcessOwnedByControlCenter ? gatewayProcess?.pid : undefined
      const managedRunning = Boolean(managedPid && options.isPidAlive(managedPid))
      if (!managedRunning) {
        const listenerPid = await gatewayListenerPidForPort(options.gatewayHttpPort).catch(() => null)
        if (listenerPid && options.isPidAlive(listenerPid)) {
          throw new Error(
            `Cannot run ${reason} while external Gateway pid=${listenerPid} owns the OpenClaw state. ` +
            'No local plugin mutation was attempted. Inspect openclaw gateway status, stop that Gateway through its service owner, then retry from Automnia.',
          )
        }
      } else if (managedPid) {
        const activeWork = await waitForGatewayAgentRunsToDrain(reason, PLUGIN_MUTATION_DRAIN_TIMEOUT_MS)
        if (!activeWork.drained) {
          const detail = activeWork.activeRuns === null
            ? `Cannot run ${reason}: active agent session state could not be confirmed, so the Gateway was left running and no plugin files were changed.`
            : `Cannot run ${reason}: ${activeWork.activeRuns} agent run(s) are still active, so the Gateway was left running and no plugin files were changed.`
          throw new Error(detail)
        }
        const gracefulStop = await options.terminateProcessTree(managedPid, `plugin mutation drain: ${reason}`)
        options.pushGatewayLog(
          'lifecycle',
          `${reason}: requested graceful Gateway shutdown${gracefulStop.detail ? `; ${gracefulStop.detail}` : ''}`,
        )
        let deadline = Date.now() + GATEWAY_RESTART_GRACEFUL_STOP_TIMEOUT_MS
        while (Date.now() <= deadline && options.isPidAlive(managedPid)) {
          await options.delayMs(Math.min(options.startupHealthPollMs, Math.max(1, deadline - Date.now())))
        }
        if (options.isPidAlive(managedPid)) {
          const finalDrain = await waitForGatewayAgentRunsToDrain(`${reason} force-stop safety check`, 0)
          if (!finalDrain.drained) {
            const detail = finalDrain.activeRuns === null
              ? `Cannot run ${reason}: managed Gateway pid=${managedPid} did not exit gracefully and active agent state could not be confirmed, so it remains running and no plugin files were changed.`
              : `Cannot run ${reason}: managed Gateway pid=${managedPid} did not exit gracefully while ${finalDrain.activeRuns} agent run(s) were active, so it remains running and no plugin files were changed.`
            options.pushGatewayLog('lifecycle', detail, 'warning')
            throw new Error(detail)
          }
          options.pushGatewayLog('lifecycle', `${reason}: graceful Gateway drain expired; escalating for managed pid=${managedPid}`)
          await options.terminateProcessTree(managedPid, `plugin mutation force stop: ${reason}`, true)
          deadline = Date.now() + PLUGIN_MUTATION_FORCE_EXIT_TIMEOUT_MS
          while (Date.now() <= deadline && options.isPidAlive(managedPid)) {
            await options.delayMs(Math.min(options.startupHealthPollMs, Math.max(1, deadline - Date.now())))
          }
        }
        if (options.isPidAlive(managedPid)) {
          throw new Error(`Cannot run ${reason}: managed Gateway pid=${managedPid} did not stop after graceful shutdown and force escalation.`)
        }
        if (gatewayProcess?.pid === managedPid) {
          gatewayProcess = null
          clearPendingAgentDatabaseAdmission()
          gatewayProcessOwnedByControlCenter = false
          gatewayProcessHasBeenHealthy = false
          gatewayProcessHealthySinceMs = null
        }
        clearListenerPidCache()
      }

      const releaseDeadline = Date.now() + PLUGIN_MUTATION_PORT_RELEASE_TIMEOUT_MS
      let portBusy = await options.checkTcpPort('127.0.0.1', options.gatewayHttpPort, 700)
      while (portBusy && Date.now() <= releaseDeadline) {
        const listenerPid = await gatewayListenerPidForPort(options.gatewayHttpPort).catch(() => null)
        if (listenerPid && options.isPidAlive(listenerPid) && !wasManagedGatewayRunning) {
          throw new Error(
            `Cannot run ${reason}: external Gateway pid=${listenerPid} is using the OpenClaw state. ` +
            'No local plugin mutation was attempted. Inspect openclaw gateway status and stop it through its service owner before retrying.',
          )
        }
        await options.delayMs(Math.min(options.startupHealthPollMs, Math.max(1, releaseDeadline - Date.now())))
        portBusy = await options.checkTcpPort('127.0.0.1', options.gatewayHttpPort, 700)
      }
      if (portBusy) {
        throw new Error(`Cannot run ${reason}: the Gateway listener is still active. No plugin files were changed.`)
      }

      value = await operation()
      operationCompleted = true
    } catch (error) {
      operationError = error
    }

    try {
      if (shouldRestoreGateway) {
        resumeAutoRestart()
        const listenerPid = await gatewayListenerPidForPort(options.gatewayHttpPort).catch(() => null)
        if (listenerPid && options.isPidAlive(listenerPid)) {
          if (gatewayProcessOwnedByControlCenter && gatewayProcess?.pid && options.isPidAlive(gatewayProcess.pid)) {
            const health = await waitForExistingGatewayHealth(listenerPid)
            if (!health) throw new Error(`managed Gateway pid=${listenerPid} was still running but did not become healthy`)
          } else {
            throw new Error(
              `external Gateway pid=${listenerPid} appeared while ${reason} was running; Automnia left it untouched.`,
            )
          }
        } else {
          const ready = await ensureGatewayRunningIfAllowed()
          if (!ready) {
            const health = await waitForGatewayStartupHealthIfStarting()
            if (!health.healthy && !await isGatewayHealthy()) {
              throw new Error(`Gateway did not become healthy after ${reason}.`)
            }
          }
        }
        startGatewayHealthMonitor()
        if (wasAutoRestartPaused) pauseAutoRestart()
        restarted = true
        restartDetail = `Gateway stopped for ${reason} and returned to a healthy state.`
      } else {
        if (!wasAutoRestartPaused) resumeAutoRestart()
        if (wasHealthMonitorRunning) startGatewayHealthMonitor()
      }
    } catch (error) {
      restartError = error
      const recoveryFailure = String(error)
      const mayRetryRecovery = shouldRestoreGateway
        && !wasAutoRestartPaused
        && !gatewayAutoRestartPaused
        && !gatewayManuallyStopped
        && !options.isShuttingDown()
        && options.isGatewayStartAllowed?.() !== false
        && options.isOpenClawRuntimeAvailable()
        && !/external\s+gateway/i.test(recoveryFailure)
      if (mayRetryRecovery) {
        recoveryRetryRequested = true
        pluginOfflineMutationRecoveryReason = `plugin mutation Gateway recovery: ${reason}`
        startGatewayHealthMonitor()
        options.pushGatewayLog(
          'lifecycle',
          `${reason}: Gateway did not become healthy on the first recovery attempt; Automnia will retry automatically.`,
          'warning',
        )
      }
      if (wasAutoRestartPaused) pauseAutoRestart()
    }

    if (operationError) {
      const error = operationError instanceof Error ? operationError : new Error(String(operationError))
      if (restartError) error.message += ` Gateway recovery also failed: ${String(restartError)}`
      throw error
    }
    if (restartError) {
      if (operationCompleted && recoveryRetryRequested) {
        restartDetail = `${reason} completed; Gateway recovery is pending an automatic retry.`
        return { value, restarted, detail: restartDetail }
      }
      throw new Error(`${reason} completed, but Gateway recovery failed: ${String(restartError)}`)
    }

    return { value, restarted, detail: restartDetail }
  }

  return {
    buildGatewayRunArgs,
    clearListenerPidCache,
    clearRestartTimer,
    gatewayListenerPidForPort,
    gatewayStatusSnapshot,
    isGatewayHealthy,
    lifecycleSnapshot,
    hasConsoleSummaries: () => Boolean(gatewayProcess && gatewayProcessOwnedByControlCenter && managedConsoleSummaries),
    recentlyAdmitted: () => gatewayProcessHealthySinceMs !== null && Date.now() - gatewayProcessHealthySinceMs < 90_000,
    markGatewayHealthy,
    pauseAutoRestart,
    pauseAutoRestartForInvalidConfig,
    pauseAutoRestartForRuntimeUnavailable,
    restartDiagnostics,
    restartLifecycleTimelineWithMemory,
    resumeAutoRestartAfterConfigRepair,
    startGatewayHealthMonitor,
    stopGateway,
    stopGatewayHealthMonitor,
    stopGatewayRuntime,
    tryRestartGatewayService,
    holdGatewayAdmission: (reason: string, quiet = false) => pauseGatewayRestartAdmission(reason, quiet),
    waitForGatewayAdmission,
    isGatewayRestartAdmissionPaused: () => gatewayRestartAdmissionPauses.size > 0,
    withGatewayStoppedForPluginMutation,
    waitForGatewayStartupHealthIfStarting,
    ensureGatewayRunning,
    ensureGatewayReady,
  }
}

export type GatewayLifecycleService = ReturnType<typeof createGatewayLifecycleService>
