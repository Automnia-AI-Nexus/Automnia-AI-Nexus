import type { RuntimeStatus } from '../hooks/useRuntimeStatus'

export type GatewayStartupNotice = {
  phase: string
  state: 'working' | 'ready' | 'attention'
  message: string
  elapsedMs: number
}

const GATEWAY_STARTUP_READY_DISPLAY_MS = 15_000

function timestampMs(value?: string | null) {
  if (!value) return 0
  const parsed = new Date(value).getTime()
  return Number.isFinite(parsed) ? parsed : 0
}

export function buildGatewayStartupNotice(
  status?: RuntimeStatus | null,
  nowMs = Date.now(),
): GatewayStartupNotice | null {
  const gateway = status?.gateway
  if (!gateway) return null

  const timeline = gateway.startup?.timeline || []
  const latest = timeline.at(-1)
  const latestAt = timestampMs(latest?.timestamp)
  const startupStartedAt = timestampMs(gateway.startup?.startedAt || gateway.lastStartedAt || undefined)
  const elapsedMs = Math.max(
    latest?.elapsedMs || 0,
    startupStartedAt ? nowMs - startupStartedAt : 0,
  )
  const startupInProgress = gateway.state === 'starting' ||
    gateway.state === 'restarting' ||
    gateway.ensureInFlight ||
    gateway.restartScheduled ||
    (gateway.startupGraceRemainingMs || 0) > 0
  const recentlyHealthy = gateway.healthy &&
    latest?.phase === 'healthy' &&
    latest.status === 'completed' &&
    latestAt > 0 &&
    nowMs - latestAt <= GATEWAY_STARTUP_READY_DISPLAY_MS
  const readiness = gateway.readiness
  const readinessUnconfirmed = gateway.healthy &&
    readiness !== undefined &&
    (!readiness.reachable || !readiness.ready || readiness.coreReady === false || gateway.chat?.connection === 'reconnecting')

  if (!startupInProgress && !recentlyHealthy && !readinessUnconfirmed) return null

  if (gateway.healthy && readiness?.reachable && readiness.coreReady === false) {
    return { phase: 'readiness', state: readiness.failing.length ? 'attention' : 'working',
      message: 'The Gateway is listening. Waiting for agent readiness checks to finish.', elapsedMs }
  }

  if (gateway.healthy && readiness?.ready && gateway.chat?.connection === 'reconnecting') {
    return { phase: 'readiness', state: 'working', message: 'Reconnecting to agent chat…', elapsedMs }
  }

  if (gateway.healthy && readiness?.reachable && readiness.coreReady && !readiness.ready && gateway.chat?.connection === 'connected') {
    return { phase: 'readiness', state: readiness.failing.length ? 'attention' : 'working',
      message: 'Agent chat is available. Some channel checks are still pending.', elapsedMs }
  }

  if (gateway.healthy && readiness?.reachable && readiness.ready &&
    (recentlyHealthy || latest?.phase === 'healthy')) {
    return {
      phase: 'healthy',
      state: 'ready',
      message: 'The Gateway is online and healthy. Its readiness checks confirm your agents and channel routes are ready.',
      elapsedMs,
    }
  }

  if (gateway.healthy && readiness && !readiness.reachable) {
    return {
      phase: 'readiness',
      state: 'attention',
      message: 'The Gateway is responding, but its readiness check is unavailable. I can’t confirm agent or channel routes yet.',
      elapsedMs,
    }
  }

  if (gateway.healthy && readiness && !readiness.ready) {
    const checksNeedAttention = readiness.degraded || readiness.failing.length > 0
    return {
      phase: 'readiness',
      state: checksNeedAttention ? 'attention' : 'working',
      message: checksNeedAttention
        ? 'The Gateway is online, but readiness checks need attention. Agent and channel routes may not be ready yet.'
        : 'The Gateway is online. Agent and channel readiness checks are still settling.',
      elapsedMs,
    }
  }

  if (gateway.healthy && !readiness && (startupInProgress || recentlyHealthy)) {
    return {
      phase: 'readiness',
      state: 'working',
      message: 'The Gateway is online. I’m waiting for its agent and channel readiness check.',
      elapsedMs,
    }
  }

  if (latest?.status === 'failed') {
    return {
      phase: latest.phase || 'startup',
      state: 'attention',
      message: 'The Gateway needs another moment to start. I’m checking the next recovery step now.',
      elapsedMs,
    }
  }

  if (latest?.status === 'warning') {
    return {
      phase: latest.phase || 'startup',
      state: 'attention',
      message: 'One startup check needs attention, but I’m continuing to verify that the Gateway can serve your agents.',
      elapsedMs,
    }
  }

  const phase = latest?.phase || 'requested'
  const messageByPhase: Record<string, string> = {
    requested: 'I’m bringing the Gateway online and will keep checking it until it is ready for work.',
    config: 'I’m checking the Gateway configuration before bringing your agents online.',
    registry: 'I’m refreshing Gateway plugins and channel support, then I’ll verify the Gateway health.',
    spawned: 'The Gateway process is starting. I’m waiting for it to report that it can accept work.',
    http: 'The Gateway is listening. I’m confirming that it is ready for agent work.',
    ready: 'The Gateway reported ready. I’m running one final health check before handing it over.',
    prewarm: 'The Gateway is online. I’m warming the agent runtime so your first message starts smoothly.',
  }
  return {
    phase,
    state: 'working',
    message: messageByPhase[phase] || 'I’m bringing the Gateway online and checking its health for you.',
    elapsedMs,
  }
}
