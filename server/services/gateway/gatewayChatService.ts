import { readPluginOffers, type PluginOffer } from '../../../src/shared/pluginOffers'
import { turnQuestion, questionResolution, type BarAnswer } from './turnQuestion'
import { SessionCache } from '../agents/sessionCache'
import { nearestThinkingLevel } from '../../../src/utils/modelThinking'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { GatewayNarrativeStream } from './gatewayNarrativeStream'
import { GatewayPublicProgress } from './gatewayPublicProgress'

export type GatewayChatFailureKind =
  | 'timeout'
  | 'rate_limit'
  | 'gateway_disconnect'
  | 'runtime_unavailable'
  | 'auth_expired'
  | 'auth_missing'
  | 'plugin_loader_error'
  | 'stale_lock'
  | 'disk_low'
  | 'provider_unsupported'
  | 'provider_forbidden'
  | 'provider_error'
  | 'insufficient_credits'
  | 'sandbox_unavailable'
  | 'network_error'
  | 'process_error'
  | 'aborted'
  | 'interrupted'
  | 'unknown'

export type GatewayChatRunStatus = 'running' | 'completed' | 'failed' | 'timeout' | 'aborted' | 'interrupted'
export type GatewayChatThinkingLevel = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export type GatewayChatFastModePreference = 'auto' | 'on' | 'off'
export type GatewayChatOpenClawFastMode = 'auto' | true

export type GatewayChatTurnResult = {
  pluginOffers?: PluginOffer[]
  stdout: string
  stderr: string
  code: number
  runtimeTransport: 'gateway-chat'
}

export type GatewayClientLike = {
  start: () => void
  stop: () => void
  reconnectImmediately?: () => void
  request: (method: string, params?: unknown, options?: { timeoutMs?: number | null; signal?: AbortSignal }) => Promise<unknown>
}

export type LightweightGatewayClientOptions = {
  url: string
  token?: string
  password?: string
  clientName: string
  clientDisplayName: string
  clientVersion: string
  platform: string
  mode: string
  role: string
  scopes: string[]
  caps: string[]
  deviceIdentity?: null | Record<string, unknown>
  instanceId: string
  minProtocol: number
  maxProtocol: number
  requestTimeoutMs: number
  preauthHandshakeTimeoutMs?: number
  onHelloOk?: (hello: unknown) => void
  onEvent?: (evt: { event?: unknown; payload?: unknown; seq?: unknown; stateVersion?: unknown }) => void
  onConnectError?: (error: Error & { gatewayCode?: string; details?: unknown; retryable?: boolean; retryAfterMs?: number }) => void
  onClose?: (code: number, reason: string) => void
  onReconnectPaused?: (info: unknown) => void
  onGap?: (info: { expected: number; received: number }) => void
}

type LightweightGatewayPendingRequest = {
  method: string
  resolve: (payload: unknown) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
  signal?: AbortSignal
  onAbort?: () => void
}

// A busy Gateway can emit many tool/progress events before its terminal chat
// event. Keep the live waiter bounded; the durable runtime ledger is the place
// for archival diagnostics, not this short-lived request object.
// Only the presence/count of tool activity affects completion and replay
// decisions. Retaining each raw Gateway payload would keep large command/file
// bodies in a live waiter for no behavioral benefit.
const MAX_GATEWAY_CHAT_TOOL_EVENT_COUNT = 256
const MAX_GATEWAY_CHAT_STREAMED_TEXT_CHARS = 256_000
const GATEWAY_STARTUP_ADMISSION_TIMEOUT_MS = 5 * 60_000
const GATEWAY_CHAT_RECOVERY_RETRY_BASE_MS = 1_000
const GATEWAY_CHAT_RECOVERY_RETRY_MAX_MS = 15_000

// These are requested by the authenticated desktop operator. The Gateway
// still intersects them with its grant and each turn's agent/tool policy.
export const AUTOMNIA_OPERATOR_SCOPES = [
  'operator.admin', 'operator.read', 'operator.write', 'operator.sessions.read', 'operator.sessions.write',
  'operator.approvals', 'operator.questions', 'operator.pairing', 'operator.talk', 'operator.talk.secrets',
] as const

// Older peers omit the manifest. Keep trying optional methods on those peers.
function supportsOptionalMethod(hello: unknown, method: string) {
  if (!isLooseRecord(hello) || !isLooseRecord(hello.features)) return true
  const methods = hello.features.methods
  return !Array.isArray(methods) || methods.includes(method)
}

export function gatewayHasAdminGrant(hello: unknown) {
  if (!isLooseRecord(hello) || !isLooseRecord(hello.auth)) return false
  return Array.isArray(hello.auth.scopes) && hello.auth.scopes.includes('operator.admin')
}

export type GatewayClientState = {
  client: GatewayClientLike
  ready: boolean
  connectedOnce?: boolean
  startupSidecarsPending?: boolean
  startupAdmissionWaiters?: Set<() => void>
  readyPromise: Promise<void>
  resolveReady?: () => void
  rejectReady?: (error: Error) => void
  lastHello?: unknown
  generation: number
}

type GatewayClientConnectAttempt = {
  allowGatewayStart: boolean
  promise: Promise<GatewayClientState>
}

export type GatewayChatStreamEmitter = (event: string, data: Record<string, unknown>) => void

export type GatewayChatStreamObserver = {
  id: string
  emit: GatewayChatStreamEmitter
  createdAt: number
  textStreamed: boolean
  closed: boolean
}

export type GatewayChatRecoveryEvent = {
  id: string
  timestamp: string
  reason: string
  minAgeMs: number
  abortedCount: number
  skippedCount: number
  aborted: Array<{ runId: string; ageMs: number; hadStreamObserver: boolean }>
}

type GatewayChatRunWaiter = {
  signal?: AbortSignal
  admitted?: boolean
  runId: string
  agentId: string
  agentName: string
  sessionId: string
  sessionKey: string
  startedAt: number
  toolEventCount: number
  possibleActionEventCount: number
  narrative: GatewayNarrativeStream
  publicProgress: GatewayPublicProgress
  execStartupTimers: Map<string, NodeJS.Timeout>
  streamObserverId?: string
  streamedText: string
  message: string
  recoveryPending: boolean
  recoveredFromTranscript: boolean
  eventStreamMayBeIncomplete: boolean
  recoveryVersion: number
  recoveryInFlight: boolean
  recoveryAttempts: number
  recoveryRetryTimer: NodeJS.Timeout | null
  aliases: Set<string>
  resolve: (payload: Record<string, unknown>) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

type GatewayHistoryReply = {
  text: string
  messageId: string
  placeholder: boolean
}

export type GatewayChatServiceOptions<RunRecord> = {
  gatewayHttpPort: number
  clientVersion: string
  gatewayAgentSessionsEnabled: boolean
  gatewayChatClientEnabled: boolean
  forceLocalAgentRuntime: boolean
  toolsEffectiveDiagnostic: boolean
  fastAutoOnSeconds: number
  getGatewayAuthEnv: () => Record<string, string>
  isShuttingDown: () => boolean
  ensureGatewayReady: (initialHealthCheckResult?: boolean) => Promise<boolean>
  beforeProviderTurn?: (client: GatewayClientLike, agentId: string, signal?: AbortSignal) => Promise<void>
  waitForGatewayAdmission?: (signal?: AbortSignal) => Promise<void>
  startGatewayHealthMonitor: () => void
  isGatewayHealthy: () => Promise<boolean>
  getOpenClawAgentRunDefaultsReady: () => boolean
  beginAgentTurnExecution?: () => () => void
  ensureOpenclawAgentRunConfigDefaults: (agentId?: string) => Promise<void>
  gatewayChatAttachmentsFromTurnAttachments: (attachments: unknown[] | undefined, signal?: AbortSignal) => Promise<Record<string, unknown>[]>
  hasConsoleSummaries?: () => boolean
  normalizeFastMode: (value: GatewayChatFastModePreference | undefined) => GatewayChatOpenClawFastMode | null
  beginGatewayChatRun: (params: {
    runId: string
    agentId: string
    sessionId: string
    sessionKey: string
    cwd: string
    timeoutMs: number
  }) => RunRecord
  finishGatewayChatRun: (
    record: RunRecord,
    status: GatewayChatRunStatus,
    output: { stdout?: string; stderr?: string; code?: number; failureKind?: GatewayChatFailureKind },
  ) => void
  classifyFailureKind: (text: string, status?: GatewayChatRunStatus | null) => GatewayChatFailureKind | undefined
  sanitizeUserVisibleRuntimeText: (text: string) => string
  redactHiddenReasoningAndSecrets: (text: string) => string
  redactSensitiveText: (text: string) => string
  channelWork?: Pick<ReturnType<typeof import('./channelWork').createChannelWork>, 'observe' | 'clear'>
  observeJob?: (event: string, payload: Record<string, unknown>) => void
  pushGatewayLog: (stream: 'stdout' | 'stderr' | 'lifecycle' | 'gateway' | 'channel', message: string, level?: string) => void
  log?: Pick<typeof console, 'log' | 'warn'>
  clientFactory?: (options: LightweightGatewayClientOptions) => GatewayClientLike
  now?: () => number
  connectTimeoutMs?: number
  readyTimeoutMs?: number
  requestTimeoutMs?: number
  finalExtraTimeoutMs?: number
  execStartupTimeoutMs?: number
  historyLimit?: number
  historyMaxChars?: number
  messageGetMaxChars?: number
}

function isLooseRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function trimText(value: string, max: number) {
  const clean = value.replace(/\s+/g, ' ').trim()
  return clean.length > max ? `${clean.slice(0, max - 1).trim()}...` : clean
}

function gatewayFrameText(data: unknown): string {
  if (typeof data === 'string') return data
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf-8')
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('utf-8')
  if (Buffer.isBuffer(data)) return data.toString('utf-8')
  return String(data || '')
}

function gatewayRequestError(error: unknown): Error & {
  gatewayCode?: string
  details?: unknown
  retryable?: boolean
  retryAfterMs?: number
  gatewayResponseRejected: true
} {
  const record = isLooseRecord(error) ? error : {}
  const message = typeof record.message === 'string' && record.message.trim()
    ? record.message.trim()
    : typeof error === 'string'
      ? error
      : 'Gateway request failed'
  const next = new Error(message) as Error & {
    gatewayCode?: string
    details?: unknown
    retryable?: boolean
    retryAfterMs?: number
    gatewayResponseRejected: true
  }
  next.gatewayResponseRejected = true
  if (typeof record.code === 'string') next.gatewayCode = record.code
  if (record.details !== undefined) next.details = record.details
  if (typeof record.retryable === 'boolean') next.retryable = record.retryable
  if (typeof record.retryAfterMs === 'number') next.retryAfterMs = record.retryAfterMs
  return next
}

type LightweightWebSocket = {
  readyState: number
  addEventListener(type: 'open', listener: () => void): void
  addEventListener(type: 'message', listener: (event: { data?: unknown }) => void): void
  addEventListener(type: 'error', listener: (event: unknown) => void): void
  addEventListener(type: 'close', listener: (event: { code?: number; reason?: string }) => void): void
  send(data: string): void
  close(): void
}

type LightweightWebSocketConstructor = new (url: string) => LightweightWebSocket

export function gatewayChatAbortError(message = 'gateway chat run aborted') {
  return Object.assign(new Error(message), { name: 'AbortError' })
}

function waitForGatewayChatPreparation<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(gatewayChatAbortError('gateway chat run aborted during preparation'))
  return new Promise<T>((resolve, reject) => {
    const cleanup = () => signal.removeEventListener('abort', onAbort)
    const onAbort = () => {
      cleanup()
      reject(gatewayChatAbortError('gateway chat run aborted during preparation'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        cleanup()
        resolve(value)
      },
      (error) => {
        cleanup()
        reject(error)
      },
    )
  })
}

export class LightweightGatewayClient implements GatewayClientLike {
  private ws: LightweightWebSocket | null = null
  private closed = false
  private pending = new Map<string, LightweightGatewayPendingRequest>()
  private lastSeq: number | null = null
  private connectRetryTimer: NodeJS.Timeout | null = null
  private reconnectAttempt = 0
  private socketGeneration = 0
  private handshakeTimer: NodeJS.Timeout | null = null
  private heartbeatTimer: NodeJS.Timeout | null = null
  private lastFrameAt = 0
  private lastReconnectWakeAt: number | null = null
  private retryAfterOnCloseMs = 0
  private readonly options: LightweightGatewayClientOptions

  constructor(options: LightweightGatewayClientOptions) {
    this.options = options
  }

  start(): void {
    if (this.ws || this.connectRetryTimer) return
    this.closed = false
    this.connect()
  }

  private connect() {
    if (this.closed) return
    const WebSocketCtor = (globalThis as unknown as { WebSocket?: LightweightWebSocketConstructor }).WebSocket
    if (!WebSocketCtor) {
      this.options.onConnectError?.(new Error('global WebSocket is not available in this Node runtime'))
      this.scheduleReconnect()
      return
    }
    let ws: LightweightWebSocket
    try {
      ws = new WebSocketCtor(this.options.url)
    } catch (error) {
      this.options.onConnectError?.(error instanceof Error ? error : new Error(String(error)))
      this.scheduleReconnect()
      return
    }
    const generation = ++this.socketGeneration
    this.ws = ws
    this.lastSeq = null
    this.clearSocketTimers()
    this.armHandshakeTimeout(ws)
    ws.addEventListener('open', () => {
      if (generation !== this.socketGeneration || this.ws !== ws) return
      this.sendConnect()
    })
    ws.addEventListener('message', (event: { data?: unknown }) => {
      if (generation !== this.socketGeneration || this.ws !== ws) return
      this.handleFrameData(event.data, ws)
    })
    ws.addEventListener('error', (event: unknown) => {
      if (generation !== this.socketGeneration || this.ws !== ws) return
      const detail = event instanceof Error
        ? event.message
        : isLooseRecord(event) && typeof event.message === 'string'
          ? event.message.trim()
          : ''
      this.options.onConnectError?.(new Error(`gateway websocket error${detail ? `: ${detail}` : ''}`))
      // Some runtimes report a transport error without ever delivering close.
      // Retire this socket now so reconnection does not wait for the silence
      // watchdog (which can be minutes for an otherwise quiet Gateway).
      this.reconnectSocket(ws)
    })
    ws.addEventListener('close', (event: { code?: number; reason?: string }) => {
      if (generation !== this.socketGeneration || this.ws !== ws) return
      this.ws = null
      this.clearSocketTimers()
      // A retryable connect response may have scheduled a delayed handshake
      // retry on this socket. It cannot reconnect after the socket closes, and
      // it would block scheduleReconnect() from opening a fresh transport.
      // Carry its server-provided delay over to the replacement socket.
      const retryAfterMs = this.retryAfterOnCloseMs
      this.retryAfterOnCloseMs = 0
      this.clearConnectRetryTimer()
      const code = typeof event.code === 'number' ? event.code : 0
      const reason = typeof event.reason === 'string' ? event.reason : ''
      this.rejectAll(new Error(`gateway client disconnected: ${reason || `code ${code}`}`))
      if (!this.closed) {
        this.options.onClose?.(code, reason)
        this.scheduleReconnect(retryAfterMs)
      }
    })
  }

  private armHandshakeTimeout(ws: LightweightWebSocket) {
    if (this.handshakeTimer) clearTimeout(this.handshakeTimer)
    const generation = this.socketGeneration
    this.handshakeTimer = setTimeout(() => {
      if (generation !== this.socketGeneration || this.ws !== ws) return
      this.options.onConnectError?.(new Error('gateway websocket handshake timed out'))
      this.reconnectSocket(ws)
    }, this.options.preauthHandshakeTimeoutMs || this.options.requestTimeoutMs)
    this.handshakeTimer.unref?.()
  }

  private clearSocketTimers() {
    if (this.handshakeTimer) clearTimeout(this.handshakeTimer)
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer)
    this.handshakeTimer = null
    this.heartbeatTimer = null
  }

  private clearConnectRetryTimer() {
    if (this.connectRetryTimer) clearTimeout(this.connectRetryTimer)
    this.connectRetryTimer = null
  }

  private reconnectSocket(ws: LightweightWebSocket) {
    if (this.closed || this.ws !== ws) return
    // Retire this socket immediately: a dead transport may never emit close.
    this.ws = null
    this.socketGeneration += 1
    this.clearSocketTimers()
    this.clearConnectRetryTimer()
    this.retryAfterOnCloseMs = 0
    this.rejectAll(new Error('gateway client disconnected: transport recovery'))
    try { ws.close?.() } catch { /* Reconnection does not depend on close. */ }
    this.options.onClose?.(0, 'transport recovery')
    this.scheduleReconnect()
  }

  private monitorHeartbeat(hello: unknown) {
    if (this.handshakeTimer) clearTimeout(this.handshakeTimer)
    this.handshakeTimer = null
    const policy = isLooseRecord(hello) && isLooseRecord(hello.policy) ? hello.policy : null
    const tickIntervalMs = policy?.tickIntervalMs
    // Only expect ticks when the server advertises them. An idle connection
    // remains open indefinitely while its normal Gateway ticks keep arriving.
    if (typeof tickIntervalMs !== 'number' || !Number.isFinite(tickIntervalMs) || tickIntervalMs <= 0) return
    const silenceMs = Math.max(120_000, tickIntervalMs * 4)
    this.lastFrameAt = Date.now()
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer)
    this.heartbeatTimer = setInterval(() => {
      if (this.ws && Date.now() - this.lastFrameAt > silenceMs) this.reconnectSocket(this.ws)
    }, Math.max(1000, Math.min(tickIntervalMs, 30_000)))
    this.heartbeatTimer.unref?.()
  }

  private scheduleReconnect(minimumDelayMs = 0) {
    if (this.closed || this.connectRetryTimer) return
    const exponentialDelayMs = Math.min(500 * 2 ** Math.min(this.reconnectAttempt, 6), 30_000)
    const delayMs = Math.max(exponentialDelayMs, Math.max(0, minimumDelayMs))
    this.reconnectAttempt += 1
    this.connectRetryTimer = setTimeout(() => {
      this.connectRetryTimer = null
      this.connect()
    }, delayMs)
    this.connectRetryTimer.unref?.()
  }

  stop(): void {
    this.closed = true
    this.retryAfterOnCloseMs = 0
    this.reconnectAttempt = 0
    this.lastReconnectWakeAt = null
    this.clearSocketTimers()
    this.socketGeneration += 1
    this.clearConnectRetryTimer()
    this.rejectAll(gatewayChatAbortError('gateway client stopped'))
    try {
      this.ws?.close?.()
    } catch {
      // Best-effort shutdown.
    }
    this.ws = null
  }

  reconnectImmediately(): void {
    if (this.closed || this.ws) return
    const now = Date.now()
    if (this.lastReconnectWakeAt !== null && now - this.lastReconnectWakeAt < 250) return
    this.lastReconnectWakeAt = now
    this.clearConnectRetryTimer()
    this.connect()
  }

  request(method: string, params?: unknown, options: { timeoutMs?: number | null; signal?: AbortSignal } = {}): Promise<unknown> {
    if (options.signal?.aborted) return Promise.reject(gatewayChatAbortError('gateway request aborted'))
    const id = randomUUID()
    const requestSocket = this.ws
    const timeoutMs = options.timeoutMs === null ? this.options.requestTimeoutMs : options.timeoutMs || this.options.requestTimeoutMs
    const requestPromise = new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        this.clearPendingRequest(pending)
        reject(Object.assign(new Error(`gateway request timed out: ${method}`), { name: 'TimeoutError' }))
        if ((method === 'chat.send' || method === 'chat.startup') && requestSocket && this.ws === requestSocket) {
          // A chat.send acknowledgement can be lost on a half-open socket,
          // and a timed-out chat.startup recovery snapshot cannot reconcile
          // an accepted run on that same transport. Retire it so the normal
          // reconnect path can safely retry with the original run identity.
          this.reconnectSocket(requestSocket)
        }
      }, timeoutMs)
      timer.unref?.()
      const pending: LightweightGatewayPendingRequest = { method, resolve, reject, timer, signal: options.signal }
      if (options.signal) {
        pending.onAbort = () => {
          this.pending.delete(id)
          clearTimeout(timer)
          reject(gatewayChatAbortError(`gateway request aborted: ${method}`))
        }
        options.signal.addEventListener('abort', pending.onAbort, { once: true })
      }
      this.pending.set(id, pending)
      try {
        this.sendFrame({ type: 'req', id, method, ...(params === undefined ? {} : { params }) })
      } catch (error) {
        this.pending.delete(id)
        this.clearPendingRequest(pending)
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
    // The Gateway can close while a caller has intentionally abandoned a
    // fire-and-forget request. Preserve rejection for awaiters while preventing
    // a transient service restart from becoming a process-level unhandled error.
    void requestPromise.catch(() => undefined)
    return requestPromise
  }

  private sendConnect() {
    if (this.closed || !this.ws) return
    const ws = this.ws
    this.request('connect', {
      minProtocol: this.options.minProtocol,
      maxProtocol: this.options.maxProtocol,
      client: {
        id: this.options.clientName,
        displayName: this.options.clientDisplayName,
        version: this.options.clientVersion,
        platform: this.options.platform,
        mode: this.options.mode,
        instanceId: this.options.instanceId,
      },
      role: this.options.role,
      scopes: this.options.scopes,
      caps: this.options.caps,
      commands: [],
      permissions: {},
      auth: {
        ...(this.options.token ? { token: this.options.token } : {}),
        ...(this.options.password ? { password: this.options.password } : {}),
      },
      locale: 'en-US',
      userAgent: `automnia-ai-nexus/${this.options.clientVersion}`,
    }, { timeoutMs: this.options.requestTimeoutMs }).catch((error) => {
      const retryAfterMs = typeof (error as Error & { retryAfterMs?: unknown }).retryAfterMs === 'number'
        ? Math.max(250, Math.min(10_000, Number((error as Error & { retryAfterMs?: number }).retryAfterMs)))
        : 0
      if (this.closed || this.ws !== ws) return
      if ((error as Error & { retryable?: boolean }).retryable && retryAfterMs > 0) {
        if (isRetryableGatewayStartupUnavailableError(error)) this.options.onConnectError?.(error as Error)
        if (this.connectRetryTimer) clearTimeout(this.connectRetryTimer)
        // We already received a valid reply. The first handshake deadline
        // must not expire during an explicit Gateway startup backoff.
        if (this.handshakeTimer) clearTimeout(this.handshakeTimer)
        this.handshakeTimer = null
        this.retryAfterOnCloseMs = retryAfterMs
        this.connectRetryTimer = setTimeout(() => {
          if (this.closed || this.ws !== ws) return
          this.armHandshakeTimeout(ws)
          this.connectRetryTimer = null
          this.retryAfterOnCloseMs = 0
          this.sendConnect()
        }, retryAfterMs)
        this.connectRetryTimer.unref?.()
        return
      }
      this.options.onConnectError?.(error as Error)
      if (ws) this.reconnectSocket(ws)
    })
  }

  private handleFrameData(data: unknown, ws: LightweightWebSocket) {
    const text = gatewayFrameText(data)
    if (!text.trim()) return
    let frame: unknown
    try {
      frame = JSON.parse(text)
    } catch {
      this.retireMalformedFrame(ws, 'Gateway sent a non-JSON frame')
      return
    }
    if (!isLooseRecord(frame)) {
      this.retireMalformedFrame(ws, 'Gateway sent an invalid protocol frame')
      return
    }
    // Empty frames must not keep a half-open stream alive.
    this.lastFrameAt = Date.now()
    if (frame.type === 'event') {
      this.handleEventFrame(frame)
      return
    }
    if (frame.type !== 'res') {
      this.retireMalformedFrame(ws, 'Gateway sent an unsupported protocol frame')
      return
    }
    this.handleResponseFrame(frame)
  }

  private retireMalformedFrame(ws: LightweightWebSocket, message: string) {
    this.options.onConnectError?.(new Error(message))
    // A corrupt frame makes the stream position unknowable. Retire the socket
    // so accepted chat runs enter the normal reconnect and history-recovery path
    // instead of leaving readiness false on a transport that will never retry.
    this.reconnectSocket(ws)
  }

  private handleEventFrame(frame: Record<string, unknown>) {
    const seq = typeof frame.seq === 'number' ? frame.seq : null
    if (seq !== null) {
      if (this.lastSeq !== null && seq !== this.lastSeq + 1) this.options.onGap?.({ expected: this.lastSeq + 1, received: seq })
      this.lastSeq = seq
    }
    this.options.onEvent?.({
      event: frame.event,
      payload: frame.payload,
      seq: frame.seq,
      stateVersion: frame.stateVersion,
    })
  }

  private handleResponseFrame(frame: Record<string, unknown>) {
    const id = typeof frame.id === 'string' ? frame.id : ''
    const pending = id ? this.pending.get(id) : null
    if (!pending) return
    this.pending.delete(id)
    this.clearPendingRequest(pending)
    if (frame.ok === true) {
      if (pending.method === 'connect') {
        this.reconnectAttempt = 0
        this.monitorHeartbeat(frame.payload)
        this.options.onHelloOk?.(frame.payload)
      }
      pending.resolve(frame.payload)
      return
    }
    const error = gatewayRequestError(frame.error)
    pending.reject(error)
  }

  private sendFrame(frame: Record<string, unknown>) {
    if (this.closed) throw gatewayChatAbortError('gateway client is closed')
    if (!this.ws || this.ws.readyState !== 1) throw new Error('gateway websocket is not open')
    this.ws.send(JSON.stringify(frame))
  }

  private clearPendingRequest(pending: LightweightGatewayPendingRequest) {
    clearTimeout(pending.timer)
    if (pending.signal && pending.onAbort) pending.signal.removeEventListener('abort', pending.onAbort)
  }

  private rejectAll(error: Error) {
    for (const pending of this.pending.values()) {
      this.clearPendingRequest(pending)
      pending.reject(error)
    }
    this.pending.clear()
  }
}

function isRetryableGatewayStartupUnavailableError(error: unknown) {
  if (!isLooseRecord(error)) return false
  const code = typeof error.gatewayCode === 'string' ? error.gatewayCode : error.code
  const details = isLooseRecord(error.details) ? error.details : null
  return code === 'UNAVAILABLE' && error.retryable === true && details?.reason === 'startup-sidecars'
}

function isRetryableGatewayAdmissionError(error: unknown) {
  if (!isLooseRecord(error)) return false
  const code = typeof error.gatewayCode === 'string' ? error.gatewayCode : error.code
  return code === 'UNAVAILABLE' && error.retryable === true
}

function isRetryableGatewayAdmissionRejection(error: unknown) {
  if (!isLooseRecord(error)) return false
  const code = typeof error.gatewayCode === 'string' ? error.gatewayCode : error.code
  const message = typeof error.message === 'string' ? error.message.trim() : ''
  return code === 'UNAVAILABLE'
    && error.gatewayResponseRejected === true
    && (/^Chat input is being admitted; retry the same request\.?$/iu.test(message)
      || /^AbortError:\s*This operation was aborted\b/iu.test(message)
      // Startup config publication can invalidate a prepared send before admission.
      || /^(?:Error:\s*)?Session preparation changed; retry\.$/iu.test(message)
      // A cold sessions.patch may settle while chat.send is acquiring
      // session access. Only retry an explicit pre-dispatch rejection.
      || /^(?:SessionMutationFactsUnavailableError:\s*)?Session access facts are unavailable; retry after session storage is ready\./iu.test(message))
}

function isSessionChangedBeforeChatSend(error: unknown) {
  if (!isLooseRecord(error) || error.gatewayResponseRejected !== true) return false
  const code = typeof error.gatewayCode === 'string' ? error.gatewayCode : error.code
  return code === 'INVALID_REQUEST'
    && typeof error.message === 'string'
    && /^(?:SessionMutationAuthorizationChangedError:\s*)?session changed before chat\.send; retry the request\s*$/iu.test(error.message.trim())
}

function isGatewayResponseRejection(error: unknown): boolean {
  return isLooseRecord(error) && error.gatewayResponseRejected === true
}

function gatewayAdmissionRetryDelayMs(error: unknown, fallbackMs: number) {
  if (!isLooseRecord(error) || typeof error.retryAfterMs !== 'number' || !Number.isFinite(error.retryAfterMs)) {
    return fallbackMs
  }
  return Math.max(250, Math.min(10_000, Math.round(error.retryAfterMs)))
}

export function gatewayPayloadChatState(payload: Record<string, unknown>): 'delta' | 'final' | 'error' | 'aborted' | '' {
  const candidates = [
    payload.state,
    payload.status,
    payload.type,
    payload.phase,
    payload.event,
  ]
    .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
    .map((value) => value.trim().toLowerCase())
  for (const value of candidates) {
    if (value === 'delta' || value.endsWith('.delta')) return 'delta'
    if (value === 'final' || value === 'done' || value === 'complete' || value === 'completed' || value === 'finished' || value === 'success' || value === 'ok' || value.endsWith('.final')) return 'final'
    if (value === 'error' || value === 'failed' || value === 'failure' || value.endsWith('.error') || value.endsWith('.failed')) return 'error'
    if (value === 'aborted' || value === 'abort' || value === 'cancelled' || value === 'canceled' || value.endsWith('.aborted')) return 'aborted'
  }
  if (payload.done === true || payload.completed === true) return 'final'
  if (payload.aborted === true || payload.cancelled === true || payload.canceled === true) return 'aborted'
  if (payload.error || payload.errorMessage) return 'error'
  return ''
}

function gatewayPayloadRunId(payload: unknown): string {
  if (!isLooseRecord(payload)) return ''
  const runId = payload.runId
  if (typeof runId === 'string' && runId.trim()) return runId.trim()
  const clientRunId = payload.clientRunId
  return typeof clientRunId === 'string' && clientRunId.trim() ? clientRunId.trim() : ''
}

// Delivery mirrors can follow the actual assistant response on fallback and
// recovery. Older chat events carry just the generated line, without metadata.
function isGatewayModelNotice(message: unknown) {
  if (isLooseRecord(message)) {
    if (isLooseRecord(message.openclawDeliveryMirror) && message.openclawDeliveryMirror.kind === 'model-fallback') return true
    if (message.model && message.model !== 'delivery-mirror') return false
  }
  const text = gatewayChatMessageText(message)
  return /^(?:Model switched from \S+\/\S+ to \S+\/\S+(?: \([\w-]+\))?|Selected model \S+\/\S+ restored \(was \S+\/\S+\))\.$/u.test(text)
}

function gatewayChatMessageText(message: unknown): string {
  if (typeof message === 'string') return message.trim()
  if (!isLooseRecord(message)) return ''
  const hidden = (part: Record<string, unknown>) => part.thought === true || part.display === false || part.visibility === 'hidden'
    || /^(?:thinking|reasoning|analysis|redacted_thinking|reasoning_summary|reasoning_content|commentary)$/.test(String(part.type || '').toLowerCase())
    || /^(?:analysis|thinking|reasoning|commentary)$/.test(String(part.channel || '').toLowerCase())
  if (hidden(message)) return ''
  if (typeof message.role === 'string' && !/^(?:assistant|model)$/i.test(message.role)) return ''
  const content = message.content
  // Structured content is authoritative. A convenience `text` field can be
  // a flattened copy containing provider reasoning alongside the real answer.
  if (!Array.isArray(content) || !content.length) {
    const directText = typeof message.text === 'string' ? message.text.trim() : ''
    if (directText) return directText
  }
  if (typeof content === 'string') return content.trim()
  if (!Array.isArray(content)) return ''
  return content
    .map((block) => {
      if (typeof block === 'string') return block
      if (!isLooseRecord(block)) return ''
      if (hidden(block)) return ''
      if (typeof block.text === 'string') return block.text
      return ''
    })
    .map((part) => part.trim())
    .filter(Boolean)
    .join('\n\n')
    .trim()
}

function gatewayChatMessageId(message: unknown): string {
  if (!isLooseRecord(message)) return ''
  const metadata = isLooseRecord(message.__openclaw) ? message.__openclaw : null
  const id = metadata?.id
  return typeof id === 'string' && id.trim() ? id.trim() : ''
}

function isGatewayHistoryPlaceholder(text: string) {
  return /\[(?:chat\.history|sessions_history) omitted: message too large\]/i.test(text.trim())
}

function isVisibleGatewayAssistantText(text: string) {
  const clean = text.trim()
  return Boolean(clean) && !/^(?:NO_REPLY|no_reply|HEARTBEAT_OK|The agent run failed before producing a reply\.)$/u.test(clean)
}

function isGatewayProtocolStatusText(text: string) {
  return /^(?:ok|started|in_flight|done|complete|completed|success|finished)$/iu.test(text.trim())
}

function isSensitiveGatewayDiagnosticKey(key: string) {
  return /(?:token|authorization|api[-_]?key|secret|cookie|code|verifier|password|credential)/iu.test(key)
}

export function createGatewayChatService<RunRecord>(options: GatewayChatServiceOptions<RunRecord>) {
  const reasoningSessions = new WeakMap<GatewayClientLike, Set<string>>()
  const log = options.log || console
  const nowMs = options.now || (() => Date.now())
  const connectTimeoutMs = options.connectTimeoutMs ?? 20_000
  const readyTimeoutMs = options.readyTimeoutMs ?? Math.max(
    connectTimeoutMs,
    Math.min(
      120_000,
      Number.isFinite(Number(process.env.CONTROL_CENTER_GATEWAY_CLIENT_READY_TIMEOUT_MS))
        ? Number(process.env.CONTROL_CENTER_GATEWAY_CLIENT_READY_TIMEOUT_MS)
        : 45_000,
    ),
  )
  const requestTimeoutMs = options.requestTimeoutMs ?? 30_000
  const finalExtraTimeoutMs = options.finalExtraTimeoutMs ?? 20_000
  // A terminal chat event normally already carries the visible reply. When it
  // does not, leave room for trailing delivery mirrors and the user boundary.
  const historyLimit = options.historyLimit ?? 6
  const historyMaxChars = options.historyMaxChars ?? 12_000
  const messageGetMaxChars = options.messageGetMaxChars ?? 1_000_000

  let gatewayClientState: GatewayClientState | null = null
  let gatewayClientConnectAttempt: GatewayClientConnectAttempt | null = null
  let gatewayClientEpoch = 0
  let gatewayClientGeneration = 0
  let prewarmPromise: Promise<void> | null = null
  let prewarmTimer: NodeJS.Timeout | null = null
  let prewarmedAt = ''

  const gatewayChatRunWaiters = new Map<string, GatewayChatRunWaiter>()
  const gatewayChatRunAliases = new Map<string, string>()
  const gatewayChatStreamObservers = new Map<string, GatewayChatStreamObserver>()
  const gatewayChatRecoveryEvents: GatewayChatRecoveryEvent[] = []

  function redactedGatewayErrorText(error: unknown, fallback = 'gateway chat failed') {
    const raw = error instanceof Error && error.message.trim()
      ? error.message
      : typeof error === 'string'
        ? error
        : String(error || '')
    return options.redactSensitiveText(raw.trim() || fallback)
  }

  function redactedGatewayError(error: unknown, fallback = 'gateway chat failed') {
    const message = redactedGatewayErrorText(error, fallback)
    const next = new Error(message)
    if (error instanceof Error && error.name) next.name = error.name
    return next
  }

  function redactedGatewayDiagnosticValue(value: unknown, depth = 0): unknown {
    if (typeof value === 'string') return options.redactSensitiveText(value)
    if (!value || typeof value !== 'object' || depth > 8) return value
    if (Array.isArray(value)) return value.map((entry) => redactedGatewayDiagnosticValue(entry, depth + 1))
    if (!isLooseRecord(value)) return value
    const next: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value)) {
      next[key] = isSensitiveGatewayDiagnosticKey(key)
        ? '[redacted]'
        : redactedGatewayDiagnosticValue(entry, depth + 1)
    }
    return next
  }

  function controlCenterGatewayUrl() {
    return `ws://127.0.0.1:${options.gatewayHttpPort}`
  }

  function recordGatewayChatRecoveryEvent(event: Omit<GatewayChatRecoveryEvent, 'id' | 'timestamp'>) {
    gatewayChatRecoveryEvents.unshift({
      id: randomUUID(),
      timestamp: new Date().toISOString(),
      ...event,
    })
    gatewayChatRecoveryEvents.splice(8)
  }

  function runtimeSnapshot(now = nowMs()) {
    let oldestRunAgeMs = 0
    for (const waiter of gatewayChatRunWaiters.values()) {
      oldestRunAgeMs = Math.max(oldestRunAgeMs, Math.max(0, now - waiter.startedAt))
    }

    let activeObservers = 0
    let oldestObserverAgeMs = 0
    for (const observer of gatewayChatStreamObservers.values()) {
      if (observer.closed) continue
      activeObservers += 1
      oldestObserverAgeMs = Math.max(oldestObserverAgeMs, Math.max(0, now - observer.createdAt))
    }

    return {
      connection: gatewayClientState?.ready ? 'connected' as const : gatewayClientState ? 'reconnecting' as const : 'idle' as const,
      activeRuns: gatewayChatRunWaiters.size,
      activeObservers,
      oldestRunAgeMs,
      oldestObserverAgeMs,
      recentRecoveries: gatewayChatRecoveryEvents.slice(0, 5),
    }
  }

  function streamObserver(id?: string) {
    if (!id) return null
    const observer = gatewayChatStreamObservers.get(id)
    return observer && !observer.closed ? observer : null
  }

  function requestGatewayChatAbort(
    client: GatewayClientLike,
    sessionKey: string,
    runId: string,
    reason: string,
  ) {
    const cleanReason = reason.trim() || 'unknown'
    options.pushGatewayLog('lifecycle', `Gateway chat abort requested for run ${runId} (${cleanReason}).`)
    void client
      .request('chat.abort', { sessionKey, runId }, { timeoutMs: 2_000 })
      .catch((error) =>
        options.pushGatewayLog(
          'stderr',
          `Gateway chat abort failed for run ${runId}: ${options.redactSensitiveText(error instanceof Error ? error.message : String(error))}`,
        ),
      )
  }

  function requestAbortIfClient(sessionKey: string, runId: string, reason: string) {
    const client = gatewayClientState?.client
    if (!client) return false
    requestGatewayChatAbort(client, sessionKey, runId, reason)
    return true
  }

  function removeGatewayChatRunWaiter(runId: string) {
    const waiter = gatewayChatRunWaiters.get(runId)
    if (!waiter) return null
    gatewayChatRunWaiters.delete(runId)
    if (waiter.recoveryRetryTimer) clearTimeout(waiter.recoveryRetryTimer)
    waiter.recoveryRetryTimer = null
    for (const alias of waiter.aliases) gatewayChatRunAliases.delete(alias)
    waiter.aliases.clear()
    return waiter
  }

  function addGatewayChatRunAlias(waiter: GatewayChatRunWaiter, alias: string) {
    const cleanAlias = alias.trim()
    if (!cleanAlias || cleanAlias === waiter.runId) return
    gatewayChatRunAliases.set(cleanAlias, waiter.runId)
    waiter.aliases.add(cleanAlias)
  }

  function abortRun(runId: string, reason = 'operator stop requested') {
    const cleanRunId = runId.trim()
    if (!cleanRunId) return false
    const canonicalRunId = gatewayChatRunAliases.get(cleanRunId) || cleanRunId
    const waiter = gatewayChatRunWaiters.get(canonicalRunId)
    if (!waiter) return false

    removeGatewayChatRunWaiter(canonicalRunId)
    clearTimeout(waiter.timer)
    const client = gatewayClientState?.ready ? gatewayClientState.client : null
    if (client) {
      requestGatewayChatAbort(client, waiter.sessionKey, cleanRunId, reason)
    } else {
      options.pushGatewayLog(
        'stderr',
        `Gateway chat stop recorded for run ${cleanRunId}, but the Gateway client is unavailable; the run waiter was still closed.`,
      )
    }
    const observer = streamObserver(waiter.streamObserverId)
    try {
      observer?.emit('status', {
        type: 'aborted',
        runId: cleanRunId,
        sessionKey: waiter.sessionKey,
        agent: waiter.agentId,
        message: 'Gateway chat run stopped by the operator.',
      })
    } catch {
      // The renderer may already have disconnected; the server run record is
      // still finalized by runTurn's rejection path.
    }
    waiter.reject(gatewayChatAbortError('gateway chat run stopped by operator'))
    return true
  }

  function abortStaleWaiters(minAgeMs: number, reason: string) {
    const now = nowMs()
    const minAge = Math.max(30_000, Math.min(24 * 60 * 60_000, Math.round(minAgeMs)))
    const client = gatewayClientState?.client
    const aborted: Array<{ runId: string; ageMs: number; hadStreamObserver: boolean }> = []

    for (const waiter of Array.from(gatewayChatRunWaiters.values())) {
      const ageMs = Math.max(0, now - waiter.startedAt)
      if (ageMs < minAge) continue

      removeGatewayChatRunWaiter(waiter.runId)
      clearTimeout(waiter.timer)
      if (client) {
        requestGatewayChatAbort(client, waiter.sessionKey, waiter.runId, reason)
      } else {
        options.pushGatewayLog('stderr', `Gateway chat abort requested for run ${waiter.runId}, but the gateway client is unavailable.`)
      }
      const observer = streamObserver(waiter.streamObserverId)
      observer?.emit('status', {
        type: 'aborted',
        runId: waiter.runId,
        message: `Gateway chat run aborted after ${Math.round(ageMs / 1000)}s.`,
      })
      waiter.reject(Object.assign(new Error(`gateway chat run aborted by operator after ${ageMs}ms`), { name: 'AbortError' }))
      aborted.push({
        runId: waiter.runId,
        ageMs,
        hadStreamObserver: Boolean(waiter.streamObserverId),
      })
    }

    if (aborted.length) {
      options.pushGatewayLog('lifecycle', `aborted ${aborted.length} stale gateway chat run(s) older than ${minAge}ms`)
    }
    recordGatewayChatRecoveryEvent({
      reason,
      minAgeMs: minAge,
      abortedCount: aborted.length,
      skippedCount: gatewayChatRunWaiters.size,
      aborted,
    })

    return {
      minAgeMs: minAge,
      aborted,
      skipped: gatewayChatRunWaiters.size,
      chat: runtimeSnapshot(),
    }
  }

  function registerStreamObserver(emit: GatewayChatStreamEmitter, signal?: AbortSignal) {
    const observer: GatewayChatStreamObserver = {
      id: randomUUID(),
      emit,
      createdAt: nowMs(),
      textStreamed: false,
      closed: false,
    }
    gatewayChatStreamObservers.set(observer.id, observer)
    const dispose = () => {
      observer.closed = true
      gatewayChatStreamObservers.delete(observer.id)
      signal?.removeEventListener('abort', dispose)
    }
    signal?.addEventListener('abort', dispose, { once: true })
    return { observer, dispose }
  }

  function gatewayStreamPayload(waiter: GatewayChatRunWaiter, eventName: string, payload: Record<string, unknown>) {
    const state = typeof payload.state === 'string' ? payload.state.trim() : ''
    const phase = typeof payload.phase === 'string' ? payload.phase.trim() : ''
    const status = typeof payload.status === 'string' ? payload.status.trim() : ''
    const stream = typeof payload.stream === 'string' ? payload.stream.trim() : ''
    const rawToolName = typeof payload.toolName === 'string'
      ? payload.toolName.trim()
      : typeof payload.tool === 'string'
        ? payload.tool.trim()
        : typeof payload.name === 'string'
          ? payload.name.trim()
          : ''
    const pick = (...keys: string[]) => {
      for (const key of keys) {
        const value = payload[key]
        if (typeof value === 'string' && value.trim()) return value.trim()
      }
      return ''
    }
    const boundedPayloadValue = (value: unknown, max: number) => {
      const redacted = redactedGatewayDiagnosticValue(value)
      const text = typeof redacted === 'string' ? redacted : JSON.stringify(redacted)
      const clean = text || ''
      return {
        text: clean.slice(0, max),
        truncated: clean.length > max,
      }
    }
    const boundedText = (value: string, max: number) => {
      const redacted = redactedGatewayDiagnosticValue(value)
      return typeof redacted === 'string' ? trimText(redacted, max) : ''
    }
    const toolName = boundedText(rawToolName, 160)
    const toolAction = boundedText(pick('action', 'operation', 'verb'), 120)
    const args = payload.args ?? payload.arguments ?? payload.input ?? payload.params
    const argsRecord = isLooseRecord(args) ? args : {}
    const command = pick('command', 'cmd', 'commandLine', 'shellCommand') ||
      [argsRecord.command, argsRecord.cmd, argsRecord.commandLine, argsRecord.shellCommand]
        .find((value): value is string => typeof value === 'string' && Boolean(value.trim())) || ''
    const commandValue = boundedPayloadValue(command, 2_000)
    const toolInputValue = boundedPayloadValue(args, 4_000)
    const toolOutput = [payload.output, payload.result, payload.commandOutput, payload.stdout, payload.stderr]
      .find((value) => value !== undefined && value !== null && value !== '')
    const toolOutputValue = boundedPayloadValue(toolOutput, 8_000)
    const toolId = pick('toolId', 'toolCallId')
    const activityType = gatewayActivityType(eventName, payload)
    return {
      transport: 'gateway-chat',
      liveTokens: true,
      runId: waiter.runId,
      sessionKey: waiter.sessionKey,
      agentName: waiter.agentName,
      gatewayEvent: eventName,
      ...(state ? { state } : {}),
      ...(phase ? { phase } : {}),
      ...(status ? { status } : {}),
      ...(payload.isError === true || (isLooseRecord(toolOutput) && toolOutput.isError === true) ? { ok: false, isError: true } : {}),
      ...(stream ? { stream } : {}),
      ...(toolName ? { toolName } : {}),
      ...(toolId ? { toolId: trimText(toolId, 200) } : {}),
      ...(activityType ? { activityType } : {}),
      ...(toolAction ? { toolAction: trimText(toolAction, 120) } : {}),
      ...(commandValue.text ? { command: commandValue.text } : {}),
      ...(commandValue.truncated ? { commandTruncated: true } : {}),
      ...(toolInputValue.text ? { toolInput: toolInputValue.text } : {}),
      ...(toolInputValue.truncated ? { toolInputTruncated: true } : {}),
      ...(toolOutputValue.text ? { toolOutput: toolOutputValue.text } : {}),
      ...(toolOutputValue.truncated ? { toolOutputTruncated: true } : {}),
    }
  }

  function gatewayActivityType(eventName: string, payload: Record<string, unknown>) {
    const result = isLooseRecord(payload.result) ? payload.result : null
    const details = result && isLooseRecord(result.details) ? result.details : null
    const exitCode = payload.exitCode ?? payload.exit_code ?? details?.exitCode
    if ((eventName === 'session.tool' || payload.stream === 'tool') && (payload.isError === true || result?.isError === true || payload.ok === false || (typeof exitCode === 'number' && exitCode !== 0))) return 'tool.error'
    const state = [payload.state, payload.status, payload.phase, payload.type]
      .find((value): value is string => typeof value === 'string' && value.trim().length > 0)
      ?.trim()
      .toLowerCase() || ''
    const stream = [payload.stream, payload.type]
      .find((value): value is string => typeof value === 'string' && value.trim().length > 0)
      ?.trim()
      .toLowerCase() || ''
    if (eventName === 'session.tool') {
      if (/\b(start|started|begin|running|pending|call)\b/.test(state)) return 'tool.started'
      if (/\b(error|failed|failure|blocked|denied)\b/.test(state)) return 'tool.error'
      if (/\b(done|complete|completed|finished|success|successful|succeeded|ok|result|end|allowed)\b/.test(state)) return 'tool.finished'
      return 'tool.progress'
    }
    if (eventName === 'agent') {
      // Usage and lifecycle streams are protocol telemetry. Keep metering and
      // recovery accounting without projecting them as agent progress.
      if (['usage', 'run_status', 'assistant', 'item', 'lifecycle', 'heartbeat'].includes(stream)) return ''
      if (/command|exec|shell/.test(stream)) {
        if (/\b(error|failed|failure)\b/.test(state)) return 'command.failed'
        if (/\b(done|complete|completed|finished|success|successful|succeeded|ok|result|end)\b/.test(state)) return 'command.finished'
        return 'command.output'
      }
      if (/tool/.test(stream)) {
        if (/\b(error|failed|failure|blocked|denied)\b/.test(state)) return 'tool.error'
        if (/\b(done|complete|completed|finished|success|successful|succeeded|ok|result|end)\b/.test(state)) return 'tool.finished'
        if (/\b(start|started|begin|running|pending|call)\b/.test(state)) return 'tool.started'
        return 'tool.progress'
      }
      return 'agent.working'
    }
    return ''
  }

  function gatewayEventProgressText(eventName: string, payload: Record<string, unknown>, agentName: string) {
    const pick = (...keys: string[]) => {
      for (const key of keys) {
        const value = payload[key]
        if (typeof value === 'string' && value.trim()) return value.trim()
      }
      return ''
    }
    const boundedText = (value: string, max: number) => {
      const redacted = redactedGatewayDiagnosticValue(value)
      return typeof redacted === 'string' ? trimText(redacted, max) : ''
    }
    const displayName = boundedText(agentName.trim(), 100) || 'Agent'
    const state = pick('state', 'phase', 'status')
    const normalizedState = state.toLowerCase()
    const toolAction = boundedText(pick('action', 'operation', 'verb'), 120)
    const normalizedToolAction = toolAction.toLowerCase()
    const isStarting = /\b(start|started|begin|running|pending|call)\b/.test(normalizedState)
    const isFinished = /\b(done|complete|completed|finished|success|successful|succeeded|ok|result|end)\b/.test(normalizedState)
    const isFailed = /\b(error|failed|failure|blocked|denied)\b/.test(normalizedState) || gatewayActivityType(eventName, payload) === 'tool.error'
    const hasStateLikeToolAction = /\b(start|started|begin|running|pending|call|done|complete|completed|finished|success|successful|succeeded|ok|result|end|error|failed|failure|blocked|denied)\b/.test(normalizedToolAction)
    const actionSuffix = toolAction && !hasStateLikeToolAction ? ` to ${toolAction}` : ''
    if (eventName === 'session.tool') {
      const toolName = boundedText(pick('toolName', 'tool', 'name', 'displayName'), 160)
      const isCommandTool = /(?:^|[._-])(?:exec|shell|command)(?:$|[._-])/i.test(toolName)
      const subject = toolName ? (isCommandTool ? 'a command' : toolName) : 'a tool'
      if (isFailed) return `${displayName} could not complete ${subject}.`
      if (isFinished) return `${displayName} just finished ${isCommandTool ? 'executing the command' : `using ${subject}`}.`
      if (isStarting) return `${displayName} is ${isCommandTool ? 'executing a command' : `using ${subject}`}${actionSuffix}.`
      return `${displayName} is working with ${subject}${actionSuffix}.`
    }
    if (eventName === 'agent') {
      const stream = pick('stream', 'phase', 'type')
      const normalizedStream = stream.toLowerCase()
      if (['usage', 'run_status', 'assistant', 'item', 'lifecycle', 'heartbeat'].includes(normalizedStream)) return ''
      // Gateway event text can contain tool output and provider diagnostics.
      // The structured activity payload is redacted below; use the same path
      // for the short live label so the UI never reintroduces a secret through
      // an otherwise harmless command/tool status.
      const rawMessage = pick('message', 'summary', 'title', 'text', 'output', 'command')
      const redactedMessage = redactedGatewayDiagnosticValue(rawMessage)
      const message = typeof redactedMessage === 'string' ? redactedMessage.trim() : ''
      const toolName = boundedText(pick('toolName', 'tool', 'name', 'displayName'), 160)
      const isCommandStream = /command|exec|shell/.test(normalizedStream)
      const isToolStream = /tool/.test(normalizedStream) || Boolean(toolName)
      if (isCommandStream) {
        if (normalizedStream === 'command_output') return `${displayName} just received command output.`
        if (isFailed) return `${displayName} could not complete the command${message ? `: ${trimText(message, 120)}` : ''}.`
        if (isFinished) return `${displayName} just finished executing the command${message ? `: ${trimText(message, 120)}` : ''}.`
        return message
          ? `${displayName} is executing: ${trimText(message, 160)}.`
          : `${displayName} is executing a command.`
      }
      if (isToolStream) {
        const subject = toolName || 'a tool'
        if (isFailed) return `${displayName} could not complete ${subject}.`
        if (isFinished) return `${displayName} just finished using ${subject}.`
        return message
          ? `${displayName} is using ${subject}: ${trimText(message, 140)}.`
          : `${displayName} is using ${subject}.`
      }
      if (message) return `${displayName}: ${trimText(message, 180)}`
      return `${displayName} is working.`
    }
    return ''
  }

  function emitGatewayProgress(waiter: GatewayChatRunWaiter, eventName: string, payload: Record<string, unknown>) {
    const observer = streamObserver(waiter.streamObserverId)
    if (!observer) return
    // OpenClaw can put agent stream metadata under `data`; flatten that payload
    // for classification while retaining outer run/session identifiers.
    const eventPayload = isLooseRecord(payload.data) ? { ...payload.data, ...payload } : payload
    const text = gatewayEventProgressText(eventName, eventPayload, waiter.agentName)
    if (!text) return
    const streamPayload = gatewayStreamPayload(waiter, eventName, eventPayload)
    observer.emit('progress', {
      ...streamPayload,
      text,
    })
  }

  function gatewayChatDeltaFromPayload(waiter: GatewayChatRunWaiter, payload: Record<string, unknown>) {
    const replace = payload.replace === true
    const deltaText = typeof payload.deltaText === 'string' ? payload.deltaText : ''
    if (deltaText) {
      const text = options.redactHiddenReasoningAndSecrets(deltaText)
      if (replace) {
        waiter.streamedText = text.slice(0, MAX_GATEWAY_CHAT_STREAMED_TEXT_CHARS)
        return { text: waiter.streamedText, replace }
      }
      if (waiter.streamedText.length >= MAX_GATEWAY_CHAT_STREAMED_TEXT_CHARS) return { text: '', replace: false }
      const remaining = MAX_GATEWAY_CHAT_STREAMED_TEXT_CHARS - waiter.streamedText.length
      const boundedText = text.slice(0, remaining)
      waiter.streamedText += boundedText
      return { text: boundedText, replace: false }
    }

    const snapshot = options.redactHiddenReasoningAndSecrets(gatewayChatMessageText(payload.message))
    if (!snapshot) return { text: '', replace: false }
    const previous = waiter.streamedText
    if (snapshot.startsWith(previous)) {
      const text = snapshot.slice(previous.length, previous.length + MAX_GATEWAY_CHAT_STREAMED_TEXT_CHARS - previous.length)
      waiter.streamedText = `${previous}${text}`
      return { text, replace: false }
    }
    if (snapshot !== previous) {
      const boundedSnapshot = snapshot.slice(0, MAX_GATEWAY_CHAT_STREAMED_TEXT_CHARS)
      waiter.streamedText = boundedSnapshot
      return { text: boundedSnapshot, replace: true }
    }
    return { text: '', replace: false }
  }

  function captureGatewayChatSnapshot(waiter: GatewayChatRunWaiter, payload: Record<string, unknown>) {
    if (isGatewayModelNotice(payload.message) || isGatewayModelNotice(payload.deltaText)) return
    // Gateway chat snapshots combine intermediate assistant messages across
    // tool calls. Keep them for progress projection/recovery, but never send
    // that cumulative transcript to the answer body. The settled run below
    // publishes the verified final answer once; commentary streams separately.
    gatewayChatDeltaFromPayload(waiter, payload)
  }

  function emitGatewayChatStart(waiter: GatewayChatRunWaiter) {
    const observer = streamObserver(waiter.streamObserverId)
    if (!observer) return
    observer.emit('start', {
      transport: 'gateway-chat',
      liveTokens: true,
      runId: waiter.runId,
      sessionKey: waiter.sessionKey,
      label: 'Gateway chat',
    })
    observer.emit('status', {
      transport: 'gateway-chat',
      liveTokens: true,
      runId: waiter.runId,
      sessionKey: waiter.sessionKey,
      label: 'Gateway chat',
      mode: 'progress',
      message: 'Gateway accepted the live chat run. OpenClaw is preparing the session.',
    })
  }

  function resetGatewayReadyPromise(state: GatewayClientState) {
    state.ready = false
    state.readyPromise = new Promise((resolve, reject) => {
      state.resolveReady = resolve
      state.rejectReady = reject
    })
    // Reconnect can fail while no turn is waiting (for example overnight).
    // Observe every readiness generation without swallowing awaiters' errors.
    void state.readyPromise.catch(() => undefined)
  }

  function resetGatewayReadyPromiseAfterFailure(state: GatewayClientState, error: Error) {
    const rejectReady = state.rejectReady
    resetGatewayReadyPromise(state)
    rejectReady?.(error)
  }

  function markGatewayStartupSidecarsPending(state: GatewayClientState) {
    state.startupSidecarsPending = true
    for (const notifyWaiter of state.startupAdmissionWaiters ?? []) notifyWaiter()
  }

  function markGatewayChatWaitersForRecovery(notify = true) {
    for (const waiter of gatewayChatRunWaiters.values()) {
      waiter.recoveryPending = true
      // A disconnect or sequence gap can hide tool events even when the final
      // event is later recovered from history. Callers must not infer that a
      // zero observed-event count proves the accepted run had no side effects.
      waiter.eventStreamMayBeIncomplete = true
      waiter.recoveryVersion += 1
      if (!notify) continue
      const observer = streamObserver(waiter.streamObserverId)
      try {
        observer?.emit('status', {
          type: 'reconnecting',
          runId: waiter.runId,
          sessionKey: waiter.sessionKey,
          agent: waiter.agentId,
          message: 'Gateway disconnected. Reconnecting and reconciling the accepted run before reporting its result.',
        })
      } catch {
        // The renderer may already have disconnected.
      }
    }
  }

  function rejectGatewayChatWaiter(runId: string, error: Error) {
    const waiter = gatewayChatRunWaiters.get(runId)
    if (!waiter) return
    removeGatewayChatRunWaiter(runId)
    clearTimeout(waiter.timer)
    waiter.reject(error)
  }

  function abortAndRejectGatewayChatWaiters(reason: string) {
    const error = gatewayChatAbortError(reason)
    const client = gatewayClientState?.client
    for (const waiter of Array.from(gatewayChatRunWaiters.values())) {
      removeGatewayChatRunWaiter(waiter.runId)
      clearTimeout(waiter.timer)
      if (client) requestGatewayChatAbort(client, waiter.sessionKey, waiter.runId, reason)
      const observer = streamObserver(waiter.streamObserverId)
      try {
        observer?.emit('status', {
          type: 'aborted',
          runId: waiter.runId,
          message: 'Gateway chat run stopped during runtime shutdown.',
        })
      } catch {
        // The renderer may already have disconnected during shutdown.
      }
      waiter.reject(error)
    }
  }

  function closeGatewayChatStreamObservers(reason: string) {
    for (const observer of Array.from(gatewayChatStreamObservers.values())) {
      if (!observer.closed) {
        try {
          observer.emit('status', {
            type: 'aborted',
            message: reason,
          })
        } catch {
          // The response stream may already be closed.
        }
      }
      observer.closed = true
      gatewayChatStreamObservers.delete(observer.id)
    }
  }

  function handleGatewayClientEvent(evt: { event?: unknown; payload?: unknown }) {
    const eventName = typeof evt.event === 'string' ? evt.event : ''
    const payload = isLooseRecord(evt.payload) ? evt.payload : null
    if (!eventName || !payload) return
    // Cron starts have a job ID and execution time, but no chat run ID.
    if (eventName === 'cron') {
      options.observeJob?.(eventName, payload)
      return
    }
    const eventRunId = gatewayPayloadRunId(payload)
    if (!eventRunId) return
    const runId = gatewayChatRunAliases.get(eventRunId) || eventRunId
    const waiter = gatewayChatRunWaiters.get(runId)
    if (!waiter) {
      options.channelWork?.observe(eventName, payload)
      options.observeJob?.(eventName, payload)
      return
    }
    if (eventName === 'session.tool' || eventName === 'agent') {
      const data = isLooseRecord(payload.data) ? payload.data : payload
      // Keep provider-visible thinking separate from final answer tokens and
      // operational logs. Generic/private item payloads are not narration.
      if (eventName === 'agent' && (payload.stream === 'thinking' || (payload.stream === 'item' && data.kind === 'preamble'))) {
        const observer = streamObserver(waiter.streamObserverId)
        const narrative = waiter.narrative.consume(payload.stream, data)
        if (narrative?.event === 'commentary') waiter.publicProgress.preamble(String(narrative.data.itemId), String(narrative.data.text))
        if (narrative) observer?.emit(narrative.event, {
          ...narrative.data, runId, agent: waiter.agentId, sessionKey: waiter.sessionKey,
        })
        return
      }
      const toolId = typeof data.toolCallId === 'string' ? data.toolCallId : ''
      const toolName = data.name ?? data.toolName
      if (eventName === 'agent' && payload.stream === 'assistant') waiter.publicProgress.assistant(data)
      if ((eventName === 'session.tool' || payload.stream === 'tool') && /^(?:start|started|begin)$/.test(String(data.phase || data.state || ''))) {
        const text = waiter.publicProgress.boundary(waiter.streamedText)
        if (text) {
          const narrative = waiter.narrative.consume('item', { kind: 'preamble', itemId: `public-tool-${toolId || randomUUID()}`, phase: 'complete', progressText: text })
          if (narrative) streamObserver(waiter.streamObserverId)?.emit(narrative.event, { ...narrative.data, runId, agent: waiter.agentId, sessionKey: waiter.sessionKey })
        }
        waiter.narrative.boundary()
      }
      if (toolId && toolName === 'exec') {
        const prior = waiter.execStartupTimers.get(toolId)
        if (prior) clearTimeout(prior)
        waiter.execStartupTimers.delete(toolId)
        if (data.phase === 'start' || data.state === 'started') {
          const check = async () => {
            if (gatewayChatRunWaiters.get(runId) !== waiter || !waiter.execStartupTimers.has(toolId)) return
            try {
              const client = gatewayClientState?.ready ? gatewayClientState.client : null
              if (!client) throw new Error('Gateway unavailable')
              const pending = await client.request('exec.approval.list', {}, { timeoutMs: 5_000 })
              if (!Array.isArray(pending)) throw new Error('Approval state unavailable')
              if (gatewayChatRunWaiters.get(runId) !== waiter || !waiter.execStartupTimers.has(toolId)) return
              const waitingForApproval = pending.some((item) => isLooseRecord(item) && isLooseRecord(item.request)
                && (item.request.sessionKey === waiter.sessionKey || item.request.agentId === waiter.agentId))
              if (!waitingForApproval) {
                const reason = 'Command startup timed out without process progress or a pending approval. The run was stopped; review its last action before retrying. No command was automatically replayed.'
                requestGatewayChatAbort(client, waiter.sessionKey, runId, reason)
                options.pushGatewayLog('stderr', reason)
                rejectGatewayChatWaiter(runId, new Error(reason))
                return
              }
            } catch {
              // An unavailable approval service is not evidence of a stuck
              // command. Retry the check without granting or replaying it.
            }
            if (gatewayChatRunWaiters.get(runId) === waiter && waiter.execStartupTimers.has(toolId)) {
              waiter.execStartupTimers.set(toolId, setTimeout(() => void check(), 30_000))
            }
          }
          waiter.execStartupTimers.set(toolId, setTimeout(() => void check(), options.execStartupTimeoutMs ?? 180_000))
        }
      }
      waiter.toolEventCount = Math.min(MAX_GATEWAY_CHAT_TOOL_EVENT_COUNT, waiter.toolEventCount + 1)
      // Keep the existing conservative event count for replay decisions. A
      // separate count lets a promise-only reply continue when the stream
      // contained only known metadata, never when an action may have occurred.
      const stream = typeof payload.stream === 'string' ? payload.stream.toLowerCase() : ''
      const actionKind = [data.kind, data.type, data.event].some((value) =>
        typeof value === 'string' && /tool|function|exec|command|action/i.test(value))
      const metadataOnly = eventName === 'agent'
        && ['usage', 'run_status', 'lifecycle', 'assistant', 'heartbeat'].includes(stream)
        && !actionKind
        && !['toolCallId', 'toolId', 'toolName', 'tool', 'name', 'command', 'functionCall', 'toolCall', 'tool_calls', 'actions'].some((key) => data[key] != null)
        && !['item', 'message', 'content', 'payload'].some((key) => data[key] != null && typeof data[key] === 'object')
      if (!metadataOnly) {
        waiter.possibleActionEventCount = Math.min(MAX_GATEWAY_CHAT_TOOL_EVENT_COUNT, waiter.possibleActionEventCount + 1)
      }
      emitGatewayProgress(waiter, eventName, payload)
      return
    }
    if (eventName !== 'chat') return
    const state = gatewayPayloadChatState(payload)
    if (state === 'delta') {
      captureGatewayChatSnapshot(waiter, payload)
      return
    }
    if (!state) return
    if (state === 'final' && isVisibleGatewayAssistantText(gatewayChatMessageText(payload.message)) && !isGatewayProtocolStatusText(gatewayChatMessageText(payload.message))) captureGatewayChatSnapshot(waiter, payload)
    removeGatewayChatRunWaiter(runId)
    clearTimeout(waiter.timer)
    waiter.resolve(payload)
  }

  function gatewayHistoryRunId(message: Record<string, unknown>) {
    const metadata = isLooseRecord(message.__openclaw) ? message.__openclaw : null
    const values = [metadata?.runId, message.runId, message.clientRunId]
    return values.find((value): value is string => typeof value === 'string' && value.trim().length > 0)?.trim() || ''
  }

  function gatewayHistoryInputRunId(message: Record<string, unknown>) {
    const metadata = isLooseRecord(message.__openclaw) ? message.__openclaw : null
    const values = [message.idempotencyKey, message.clientRunId, metadata?.idempotencyKey, metadata?.clientRunId]
    return values.find((value): value is string => typeof value === 'string' && value.trim().length > 0)?.trim() || ''
  }

  function gatewayHistoryTerminalPayload(messages: unknown[], runId: string): Record<string, unknown> | null {
    for (const message of [...messages].reverse()) {
      if (!isLooseRecord(message) || String(message.role || '').toLowerCase() !== 'assistant') continue
      if (gatewayHistoryRunId(message) !== runId) continue
      if (isGatewayModelNotice(message)) continue
      const metadata = isLooseRecord(message.__openclaw) ? message.__openclaw : {}
      const stopReason = String(message.stopReason || message.stop_reason || metadata.stopReason || metadata.phase || '').toLowerCase()
      if (/^tool[_-]?(?:use|calls?)$/.test(stopReason)) continue
      const state = /abort|cancel/.test(stopReason) ? 'aborted' : /error|fail/.test(stopReason) ? 'error' : 'final'
      return {
        runId,
        state,
        message,
        ...(typeof message.errorMessage === 'string' ? { errorMessage: message.errorMessage } : {}),
      }
    }
    return null
  }

  async function reconcileGatewayChatWaiterAfterReconnect(state: GatewayClientState, waiter: GatewayChatRunWaiter) {
    if (!waiter.recoveryPending || waiter.recoveryInFlight || gatewayChatRunWaiters.get(waiter.runId) !== waiter || !state.ready) return
    if (waiter.recoveryRetryTimer) clearTimeout(waiter.recoveryRetryTimer)
    waiter.recoveryRetryTimer = null
    const recoveryVersion = waiter.recoveryVersion
    waiter.recoveryInFlight = true
    const scheduleRetry = (retryError?: unknown) => {
      if (!waiter.recoveryPending || waiter.recoveryRetryTimer || gatewayChatRunWaiters.get(waiter.runId) !== waiter) return
      const backoffMs = Math.min(
        GATEWAY_CHAT_RECOVERY_RETRY_BASE_MS * (2 ** Math.min(waiter.recoveryAttempts, 4)),
        GATEWAY_CHAT_RECOVERY_RETRY_MAX_MS,
      )
      const delayMs = isRetryableGatewayAdmissionError(retryError)
        ? Math.max(backoffMs, gatewayAdmissionRetryDelayMs(retryError, backoffMs))
        : backoffMs
      waiter.recoveryAttempts += 1
      waiter.recoveryRetryTimer = setTimeout(() => {
        waiter.recoveryRetryTimer = null
        const currentState = gatewayClientState
        if (waiter.recoveryPending && currentState?.ready && gatewayChatRunWaiters.get(waiter.runId) === waiter) {
          void reconcileGatewayChatWaiterAfterReconnect(currentState, waiter)
        }
      }, delayMs)
      waiter.recoveryRetryTimer.unref?.()
    }
    try {
      const snapshot = await state.client.request('chat.startup', {
        sessionKey: waiter.sessionKey,
        agentId: waiter.agentId,
        limit: 20,
        maxChars: 60_000,
      }, { timeoutMs: 15_000 })
      if (gatewayChatRunWaiters.get(waiter.runId) !== waiter) return
      if (!isLooseRecord(snapshot)) {
        scheduleRetry()
        return
      }
      const messages = Array.isArray(snapshot.messages) ? snapshot.messages : []
      const activeRun = isLooseRecord(snapshot.inFlightRun) ? snapshot.inFlightRun : null
      const activeRunId = typeof activeRun?.runId === 'string' ? activeRun.runId.trim() : ''
      if (activeRunId === waiter.runId) {
        if (waiter.recoveryVersion === recoveryVersion) {
          waiter.recoveryPending = false
          waiter.recoveryAttempts = 0
        }
        return
      }

      const activeRunInputId = activeRun ? gatewayHistoryInputRunId(activeRun) : ''
      const acceptedInputMatchesActiveRun = activeRunInputId === waiter.runId || messages.some((message) => isLooseRecord(message)
        && String(message.role || '').toLowerCase() === 'user'
        && gatewayHistoryInputRunId(message) === waiter.runId
        && gatewayHistoryRunId(message) === activeRunId)
      if (activeRunId && acceptedInputMatchesActiveRun) {
        addGatewayChatRunAlias(waiter, activeRunId)
        if (waiter.recoveryVersion === recoveryVersion) {
          waiter.recoveryPending = false
          waiter.recoveryAttempts = 0
        }
        return
      }

      const terminal = gatewayHistoryTerminalPayload(messages, waiter.runId)
      if (terminal) {
        waiter.recoveredFromTranscript = true
        if (waiter.recoveryVersion === recoveryVersion) {
          waiter.recoveryPending = false
          waiter.recoveryAttempts = 0
        }
        handleGatewayClientEvent({ event: 'chat', payload: terminal })
        return
      }
      scheduleRetry()
    } catch (error) {
      options.pushGatewayLog('gateway', `could not reconcile accepted run ${waiter.runId} after reconnect: ${options.redactSensitiveText(String(error))}`, 'warning')
      scheduleRetry(error)
    } finally {
      waiter.recoveryInFlight = false
      if (waiter.recoveryPending && waiter.recoveryVersion !== recoveryVersion
        && gatewayChatRunWaiters.get(waiter.runId) === waiter && state.ready) {
        if (waiter.recoveryRetryTimer) clearTimeout(waiter.recoveryRetryTimer)
        waiter.recoveryRetryTimer = null
        queueMicrotask(() => void reconcileGatewayChatWaiterAfterReconnect(state, waiter))
      }
    }
  }

  function reconcileGatewayChatWaitersAfterReconnect(state: GatewayClientState) {
    for (const waiter of Array.from(gatewayChatRunWaiters.values())) {
      void reconcileGatewayChatWaiterAfterReconnect(state, waiter)
    }
  }

  function waitForGatewayReady(
    state: GatewayClientState,
    timeoutMs: number,
    signal?: AbortSignal,
    readinessPromise: Promise<void> = state.readyPromise,
  ) {
    if (signal?.aborted) return Promise.reject(Object.assign(new Error('gateway client connection aborted'), { name: 'AbortError' }))
    if (state.ready) return Promise.resolve()
    return new Promise<void>((resolve, reject) => {
      const startedAt = Date.now()
      let effectiveTimeoutMs = timeoutMs
      let timer: NodeJS.Timeout
      const armTimeout = () => {
        clearTimeout(timer)
        const remainingMs = Math.max(1, startedAt + effectiveTimeoutMs - Date.now())
        timer = setTimeout(() => {
          const remainingAfterWakeMs = startedAt + effectiveTimeoutMs - Date.now()
          if (remainingAfterWakeMs > 0) {
            armTimeout()
            return
          }
          cleanup()
          reject(new Error(`gateway client connection timed out after ${effectiveTimeoutMs}ms`))
        }, remainingMs)
        timer.unref?.()
      }
      const extendForStartupSidecars = () => {
        if (!state.startupSidecarsPending) return
        effectiveTimeoutMs = Math.max(effectiveTimeoutMs, GATEWAY_STARTUP_ADMISSION_TIMEOUT_MS)
        armTimeout()
      }
      const onAbort = () => {
        cleanup()
        reject(Object.assign(new Error('gateway client connection aborted'), { name: 'AbortError' }))
      }
      const cleanup = () => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        state.startupAdmissionWaiters?.delete(extendForStartupSidecars)
      }
      state.startupAdmissionWaiters ??= new Set()
      state.startupAdmissionWaiters.add(extendForStartupSidecars)
      if (state.startupSidecarsPending) extendForStartupSidecars()
      else armTimeout()
      signal?.addEventListener('abort', onAbort, { once: true })
      readinessPromise.then(
        () => {
          cleanup()
          resolve()
        },
        (error) => {
          cleanup()
          reject(error)
        },
      )
    })
  }

  function stopStaleClient() {
    if (!gatewayClientState || gatewayClientState.ready) return
    try {
      gatewayClientState.client.stop()
    } catch {
      // Best-effort cleanup before replacing a poisoned startup client.
    }
    gatewayClientState = null
  }

  function stopClient(reason = 'control center shutdown') {
    gatewayClientEpoch += 1
    options.channelWork?.clear(true)
    const error = gatewayChatAbortError(reason)
    abortAndRejectGatewayChatWaiters(reason)
    closeGatewayChatStreamObservers(reason)
    const state = gatewayClientState
    gatewayClientState = null
    gatewayClientConnectAttempt = null
    prewarmPromise = null
    if (prewarmTimer) {
      clearTimeout(prewarmTimer)
      prewarmTimer = null
    }
    if (!state) return
    try {
      state.rejectReady?.(error)
    } catch {
      // Ready waiters may already have settled.
    }
    try {
      state.client.stop()
    } catch {
      // Best-effort shutdown.
    }
  }

  function waitForGatewayClientConnect(promise: Promise<GatewayClientState>, signal?: AbortSignal) {
    if (!signal) return promise
    if (signal.aborted) {
      return Promise.reject(Object.assign(new Error('gateway client connection aborted'), { name: 'AbortError' }))
    }
    return new Promise<GatewayClientState>((resolve, reject) => {
      const onAbort = () => {
        cleanup()
        options.pushGatewayLog('lifecycle', 'Gateway client wait cancelled; the shared connection attempt continues for other callers.')
        reject(Object.assign(new Error('gateway client connection aborted'), { name: 'AbortError' }))
      }
      const cleanup = () => signal.removeEventListener('abort', onAbort)
      signal.addEventListener('abort', onAbort, { once: true })
      promise.then(
        (state) => {
          cleanup()
          resolve(state)
        },
        (error) => {
          cleanup()
          reject(error)
        },
      )
    })
  }

  async function startClient(attempt: GatewayClientConnectAttempt, initialHealthCheckResult?: boolean): Promise<GatewayClientState> {
    const epoch = gatewayClientEpoch
    const ensureCurrent = () => {
      if (epoch !== gatewayClientEpoch || options.isShuttingDown()) throw gatewayChatAbortError('gateway client startup was interrupted')
    }
    ensureCurrent()
    if (attempt.allowGatewayStart) options.startGatewayHealthMonitor()
    const healthy = initialHealthCheckResult ?? await options.isGatewayHealthy()
    ensureCurrent()
    if (!healthy && !attempt.allowGatewayStart) {
      throw new Error(`gateway not healthy on port ${options.gatewayHttpPort}`)
    }
    const ready = attempt.allowGatewayStart ? await options.ensureGatewayReady(healthy) : healthy
    ensureCurrent()
    if (!ready) {
      throw new Error(`gateway not healthy on port ${options.gatewayHttpPort}`)
    }

    stopStaleClient()
    ensureCurrent()

    const gatewayAuth = options.getGatewayAuthEnv()
    const state = {} as GatewayClientState
    state.generation = ++gatewayClientGeneration
    resetGatewayReadyPromise(state)
    const client = (options.clientFactory || ((clientOptions) => new LightweightGatewayClient(clientOptions)))({
      url: controlCenterGatewayUrl(),
      token: gatewayAuth.OPENCLAW_GATEWAY_TOKEN,
      password: gatewayAuth.OPENCLAW_GATEWAY_PASSWORD,
      clientName: 'gateway-client',
      clientDisplayName: 'Automnia Control Center',
      clientVersion: options.clientVersion,
      platform: process.platform,
      mode: 'backend',
      role: 'operator',
      scopes: [...AUTOMNIA_OPERATOR_SCOPES],
      caps: ['tool-events', 'exec-approvals', 'automnia-operator-chat', 'automnia-direct-turn'],
      deviceIdentity: null,
      instanceId: randomUUID(),
      minProtocol: 4,
      maxProtocol: 4,
      requestTimeoutMs,
      preauthHandshakeTimeoutMs: connectTimeoutMs,
      onHelloOk: (hello: unknown) => {
        if (gatewayClientState?.generation !== state.generation) return
        state.lastHello = hello
        state.startupSidecarsPending = false
        state.connectedOnce = true
        state.ready = true
        state.resolveReady?.()
        // OpenClaw sends session.tool for external turns to session subscribers.
        // Re-subscribe on each connection without delaying local chat admission.
        if (options.channelWork && supportsOptionalMethod(hello, 'sessions.subscribe')) {
          void state.client.request('sessions.subscribe', {}, { timeoutMs: 5000 }).catch(() => {
            if (gatewayClientState?.generation === state.generation && state.ready) {
              options.pushGatewayLog('gateway', 'External session tool updates unavailable on this connection.', 'warning')
            }
          })
        }
        reconcileGatewayChatWaitersAfterReconnect(state)
      },
      onEvent: event => {
        if (gatewayClientState?.generation === state.generation) handleGatewayClientEvent(event)
      },
      onConnectError: (error: Error) => {
        if (gatewayClientState?.generation !== state.generation) return
        if (isRetryableGatewayStartupUnavailableError(error)) {
          markGatewayStartupSidecarsPending(state)
          const retryAfterMs = typeof (error as Error & { retryAfterMs?: unknown }).retryAfterMs === 'number'
            ? (error as Error & { retryAfterMs?: number }).retryAfterMs
            : 0
          options.pushGatewayLog(
            'gateway',
            `control center gateway client waiting for startup sidecars${retryAfterMs ? `; retrying in ${retryAfterMs}ms` : ''}`,
            'warning',
          )
          return
        }
        // A failed reconnect attempt must leave the current readiness wait
        // pending. Rejecting it makes ensureClient replace the client before
        // its bounded reconnect wait can give the existing retry loop time.
        // During initial startup, retain fail-fast behavior for non-transport
        // protocol errors while transient WebSocket errors keep the original wait.
        if (!state.ready && !state.connectedOnce && !/^gateway websocket\b/i.test(error.message)) {
          resetGatewayReadyPromiseAfterFailure(state, error)
        }
        options.pushGatewayLog('gateway', `control center gateway client connect error: ${options.redactSensitiveText(String(error))}`, 'warning')
      },
      onClose: () => {
        if (gatewayClientState?.generation !== state.generation) return
        options.channelWork?.clear(true)
        // Start one pending readiness generation on the transition to
        // reconnecting. Later failed reconnect sockets must not reject it.
        if (state.connectedOnce && state.ready) resetGatewayReadyPromise(state)
        markGatewayChatWaitersForRecovery()
      },
      onReconnectPaused: (info: unknown) => {
        if (gatewayClientState?.generation !== state.generation) return
        options.pushGatewayLog('gateway', `control center gateway client reconnect paused: ${options.redactSensitiveText(JSON.stringify(info))}`, 'warning')
      },
      onGap: (info: unknown) => {
        if (gatewayClientState?.generation !== state.generation) return
        options.pushGatewayLog('gateway', `control center gateway event gap: ${options.redactSensitiveText(JSON.stringify(info))}`, 'warning')
        markGatewayChatWaitersForRecovery(false)
        if (state.ready) queueMicrotask(() => reconcileGatewayChatWaitersAfterReconnect(state))
      },
    })
    state.client = client
    gatewayClientState = state

    const initialReadyPromise = state.readyPromise
    void initialReadyPromise.catch(() => undefined)
    try {
      client.start()
      ensureCurrent()
    } catch (error) {
      try { state.client.stop() } catch { /* Preserve the startup error. */ }
      if (gatewayClientState?.generation === state.generation) gatewayClientState = null
      throw error
    }

    try {
      // A client can synchronously report a non-retryable connection error
      // from start() (for example, an unavailable WebSocket implementation).
      // Keep waiting on the readiness generation created above so replacing
      // its promise cannot hide that immediate failure until the full timeout.
      await waitForGatewayReady(state, readyTimeoutMs, undefined, initialReadyPromise)
      ensureCurrent()
      return state
    } catch (error) {
      if (gatewayClientState?.generation === state.generation && !state.ready) {
        try {
          state.client.stop()
        } catch {
          // Best-effort cleanup after a failed startup attempt.
        }
        gatewayClientState = null
      }
      throw error
    }
  }

  function beginGatewayClientConnect(allowGatewayStart: boolean, initialHealthCheckResult?: boolean) {
    const attempt = { allowGatewayStart } as GatewayClientConnectAttempt
    gatewayClientConnectAttempt = attempt
    attempt.promise = startClient(attempt, initialHealthCheckResult).finally(() => {
      if (gatewayClientConnectAttempt === attempt) gatewayClientConnectAttempt = null
    })
    return attempt
  }

  async function ensureClient(signal?: AbortSignal): Promise<GatewayClientState> {
    if (signal?.aborted) throw gatewayChatAbortError('gateway client connection aborted')
    if (gatewayClientState?.ready) return gatewayClientState
    if (gatewayClientState?.connectedOnce) {
      const reconnectingState = gatewayClientState
      // A real user request should wake the shared client from its capped
      // exponential reconnect delay. This keeps one transport attempt in
      // flight while avoiding a wait of up to 30 seconds for the next retry.
      try {
        reconnectingState.client.reconnectImmediately?.()
      } catch (error) {
        options.pushGatewayLog('gateway', `could not expedite the active Gateway reconnect: ${options.redactSensitiveText(String(error))}`, 'warning')
      }
      try {
        await waitForGatewayReady(reconnectingState, readyTimeoutMs, signal)
      } catch (error) {
        if (signal?.aborted) throw error
        if (gatewayClientState?.generation === reconnectingState.generation && !reconnectingState.ready) {
          // The existing client's reconnect loop may remain in a long backoff
          // after an outage. Replace it after the bounded wait so new turns
          // can start a fresh connection attempt and pending runs can reconcile
          // on the replacement client's hello.
          stopStaleClient()
        }
        return ensureClient(signal)
      }
      if (gatewayClientState?.generation === reconnectingState.generation) return reconnectingState
      return ensureClient(signal)
    }
    let attempt = gatewayClientConnectAttempt
    let promotedPassiveAttempt = false
    if (attempt) {
      promotedPassiveAttempt = !attempt.allowGatewayStart
      if (promotedPassiveAttempt) {
        attempt.allowGatewayStart = true
        options.startGatewayHealthMonitor()
      }
    } else {
      attempt = beginGatewayClientConnect(true)
    }
    try {
      return await waitForGatewayClientConnect(attempt.promise, signal)
    } catch (error) {
      if (signal?.aborted) throw error
      // A passive approval poll may have started this connection just before
      // an explicit agent turn joined it. If that connection failed before it
      // could be promoted, the explicit turn gets its own normal startup path.
      if (promotedPassiveAttempt) return ensureClient(signal)
      throw error
    }
  }

  async function ensureClientIfGatewayHealthy(signal?: AbortSignal): Promise<GatewayClientState | null> {
    if (signal?.aborted) throw gatewayChatAbortError('gateway client connection aborted')
    if (gatewayClientState?.ready) return gatewayClientState

    if (gatewayClientState?.connectedOnce) {
      const reconnectingState = gatewayClientState
      try {
        await waitForGatewayReady(reconnectingState, readyTimeoutMs, signal)
      } catch (error) {
        if (signal?.aborted) throw error
        return null
      }
      return gatewayClientState?.generation === reconnectingState.generation && reconnectingState.ready
        ? reconnectingState
        : null
    }

    if (gatewayClientConnectAttempt) {
      try {
        return await waitForGatewayClientConnect(gatewayClientConnectAttempt.promise, signal)
      } catch (error) {
        if (signal?.aborted) throw error
        return null
      }
    }

    const healthy = await options.isGatewayHealthy()
    if (signal?.aborted) throw gatewayChatAbortError('gateway client connection aborted')
    if (!healthy) return null
    if (gatewayClientState?.ready) return gatewayClientState
    const attemptAfterHealthProbe = gatewayClientConnectAttempt as GatewayClientConnectAttempt | null
    if (attemptAfterHealthProbe) {
      try {
        return await waitForGatewayClientConnect(attemptAfterHealthProbe.promise, signal)
      } catch (error) {
        if (signal?.aborted) throw error
        return null
      }
    }

    const attempt = beginGatewayClientConnect(false, true)
    try {
      return await waitForGatewayClientConnect(attempt.promise, signal)
    } catch (error) {
      if (signal?.aborted) throw error
      return null
    }
  }

  function prewarm(reason = 'startup', runtimeDefaultsReady = false) {
    if (options.isShuttingDown()) return Promise.resolve()
    if (!options.gatewayAgentSessionsEnabled || options.forceLocalAgentRuntime || !options.gatewayChatClientEnabled) {
      return Promise.resolve()
    }
    if (gatewayClientState?.ready && options.getOpenClawAgentRunDefaultsReady()) return Promise.resolve()
    // Startup only opens the transport. Agent defaults are prepared for the
    // first turn, which can share the transport connection independently.
    if (reason === 'startup') {
      return ensureClient().then(() => undefined).catch((error) => {
        log.warn(`[gateway] control center chat standby failed: ${options.redactSensitiveText(String(error))}`)
      })
    }
    if (prewarmPromise) return prewarmPromise

    const epoch = gatewayClientEpoch
    const warming = (async () => {
      const startedAt = nowMs()
      if (!runtimeDefaultsReady) await options.ensureOpenclawAgentRunConfigDefaults()
      if (epoch !== gatewayClientEpoch || options.isShuttingDown()) return
      // Client startup owns the bounded health probe and starts/rechecks the
      // Gateway only when needed. Probing here too made a healthy prewarm pay
      // for the same readiness check twice before connecting.
      await ensureClient()
      if (epoch !== gatewayClientEpoch || options.isShuttingDown()) return
      prewarmedAt = new Date().toISOString()
      const elapsedMs = nowMs() - startedAt
      log.log(`[gateway] control center chat prewarmed (${reason}) in ${elapsedMs}ms`)
      options.pushGatewayLog('gateway', `control center chat prewarmed (${reason}) in ${elapsedMs}ms`)
    })().catch((error) => {
      log.warn(`[gateway] control center chat prewarm skipped (${reason}): ${options.redactSensitiveText(String(error))}`)
    }).finally(() => {
      if (prewarmPromise === warming) prewarmPromise = null
    })
    prewarmPromise = warming
    return warming
  }

  function schedulePrewarm(reason = 'startup', delayMs = 1500) {
    if (prewarmTimer) clearTimeout(prewarmTimer)
    prewarmTimer = setTimeout(() => {
      prewarmTimer = null
      if (options.isShuttingDown()) return
      void prewarm(reason)
    }, Math.max(0, delayMs))
    prewarmTimer.unref?.()
  }

  function ownedHistory(history: unknown, currentRunIds: string[]): unknown[] {
    if (!isLooseRecord(history) || !Array.isArray(history.messages)) return []
    let messages = history.messages
    if (currentRunIds.length) {
      // Prefer explicit run ownership. Older Gateway histories identify only
      // the user input; then the following messages belong to that input up
      // until the next user. Never borrow a previous or queued turn's answer.
      let start = -1
      for (let index = messages.length - 1; index >= 0; index--) {
        const message = messages[index]
        if (isLooseRecord(message) && String(message.role).toLowerCase() === 'user' && currentRunIds.includes(gatewayHistoryInputRunId(message))) { start = index; break }
      }
      if (start >= 0) {
        messages = messages.slice(start + 1)
        const end = messages.findIndex(message => isLooseRecord(message) && String(message.role).toLowerCase() === 'user')
        if (end >= 0) messages = messages.slice(0, end)
        messages = messages.filter(message => !isLooseRecord(message) || !gatewayHistoryRunId(message) || currentRunIds.includes(gatewayHistoryRunId(message)))
      } else messages = messages.filter(message => isLooseRecord(message) && String(message.role).toLowerCase() === 'assistant' && currentRunIds.includes(gatewayHistoryRunId(message)))
    }
    return messages
  }

  function gatewayChatHistoryReply(messages: unknown[]): GatewayHistoryReply {
    for (const message of [...messages].reverse()) {
      if (!isLooseRecord(message)) continue
      const role = typeof message.role === 'string' ? message.role.trim().toLowerCase() : ''
      if (role === 'user') break
      if (role !== 'assistant') continue
      if (isGatewayModelNotice(message)) continue
      if (/^tool[_-]?(?:use|calls?)$/i.test(String(message.stopReason || message.stop_reason || ''))) continue
      const text = gatewayChatMessageText(message)
      if (isVisibleGatewayAssistantText(text)) {
        const sanitized = options.sanitizeUserVisibleRuntimeText(text)
        return {
          text: sanitized,
          messageId: gatewayChatMessageId(message),
          placeholder: isGatewayHistoryPlaceholder(sanitized),
        }
      }
    }
    return { text: '', messageId: '', placeholder: false }
  }

  const requestedSessionGenerations = new SessionCache<{ sessionId: string; key: string }>(entry =>
    [...gatewayChatRunWaiters.values()].some(run => run.sessionId === entry.sessionId), 2048)

  function gatewayChatSessionKey(agentId: string, sessionId: string, requestedSessionKey?: string | null, freshSession = false) {
    const requested = requestedSessionKey?.trim()
    if (requested) {
      // Gateway routes by the agent prefix in the key, not by the separate
      // agentId argument. Never let a stale key select another agent's folder.
      const scoped = requested.replace(/^agent:[^:]+:/i, '')
      const base = `agent:${agentId}:${scoped}`
      const current = requestedSessionGenerations.get(base)
      if (current?.sessionId === sessionId) {
        requestedSessionGenerations.set(base, current)
        return current.key
      }
      // A reset changes the generation, not just the first message's route.
      // Keep follow-ups on that generation so stale tool/persona history
      // cannot return after a permission change or /new.
      const key = freshSession || current ? `${base}:fresh:${sessionId}` : base
      requestedSessionGenerations.set(base, { sessionId, key })
      return key
    }
    return `agent:${agentId}:control-center:${sessionId}`
  }

  async function readGatewayChatMessageText(params: {
    client: GatewayClientLike
    sessionKey: string
    agentId: string
    messageId: string
  }) {
    if (!params.messageId) return ''
    const response = await params.client.request('chat.message.get', {
      sessionKey: params.sessionKey,
      agentId: params.agentId,
      messageId: params.messageId,
      maxChars: messageGetMaxChars,
    }, { timeoutMs: 10_000 }).catch(() => null)
    if (!isLooseRecord(response) || response.ok !== true) return ''
    const text = options.sanitizeUserVisibleRuntimeText(gatewayChatMessageText(response.message))
    return isVisibleGatewayAssistantText(text) && !isGatewayHistoryPlaceholder(text) ? text : ''
  }

  async function compactSession(params: {
    agentId: string
    sessionId: string
    requestedSessionKey?: string
    signal?: AbortSignal
  }) {
    const state = await ensureClient(params.signal)
    params.signal?.throwIfAborted()
    const sessionKey = gatewayChatSessionKey(params.agentId, params.sessionId, params.requestedSessionKey)
    const response = await state.client.request('sessions.compact', {
      key: sessionKey,
      agentId: params.agentId,
    }, { timeoutMs: 30_000, signal: params.signal })
    return {
      ok: isLooseRecord(response) && response.ok === true,
      compacted: isLooseRecord(response) && response.compacted === true,
      reason: isLooseRecord(response) && typeof response.reason === 'string' ? response.reason : '',
      sessionKey,
    }
  }

  function waitForGatewayChatRun(params: {
    client: GatewayClientLike
    runId: string
    agentId: string
    agentName: string
    sessionId: string
    sessionKey: string
    timeoutMs: number
    streamObserverId?: string
    message: string
    signal?: AbortSignal
  }): Promise<{ payload: Record<string, unknown>; toolEventCount: number; possibleActionEventCount: number; streamedText: string; publicProgress: GatewayPublicProgress; recoveredFromTranscript: boolean; eventStreamMayBeIncomplete: boolean }> {
    if (params.signal?.aborted) {
      return Promise.reject(Object.assign(new Error('gateway chat run aborted'), { name: 'AbortError' }))
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        removeGatewayChatRunWaiter(params.runId)
        requestGatewayChatAbort(params.client, params.sessionKey, params.runId, 'waiter timeout')
        waiter.reject(new Error(`gateway chat run timed out after ${params.timeoutMs}ms`))
      }, params.timeoutMs)
      timer.unref?.()
      const waiter: GatewayChatRunWaiter = {
        signal: params.signal,
        runId: params.runId,
        agentId: params.agentId,
        agentName: params.agentName,
        sessionId: params.sessionId,
        sessionKey: params.sessionKey,
        startedAt: nowMs(),
        toolEventCount: 0,
        possibleActionEventCount: 0,
        narrative: new GatewayNarrativeStream((text) => options.redactSensitiveText(options.redactHiddenReasoningAndSecrets(text))),
        publicProgress: new GatewayPublicProgress((text) => options.redactSensitiveText(options.sanitizeUserVisibleRuntimeText(options.redactHiddenReasoningAndSecrets(text)))),
        execStartupTimers: new Map(),
        streamObserverId: params.streamObserverId,
        streamedText: '',
        message: params.message,
        recoveryPending: false,
        recoveredFromTranscript: false,
        eventStreamMayBeIncomplete: false,
        recoveryVersion: 0,
        recoveryInFlight: false,
        recoveryAttempts: 0,
        recoveryRetryTimer: null,
        aliases: new Set<string>(),
        timer,
        resolve: (payload) => {
          cleanup()
          resolve({
            payload,
            toolEventCount: waiter.toolEventCount,
            possibleActionEventCount: waiter.possibleActionEventCount,
            streamedText: waiter.streamedText,
            publicProgress: waiter.publicProgress,
            recoveredFromTranscript: waiter.recoveredFromTranscript,
            eventStreamMayBeIncomplete: waiter.eventStreamMayBeIncomplete,
          })
        },
        reject: (error) => {
          cleanup()
          reject(error)
        },
      }
      const onAbort = () => {
        removeGatewayChatRunWaiter(params.runId)
        requestGatewayChatAbort(params.client, params.sessionKey, params.runId, 'request cancellation')
        waiter.reject(Object.assign(new Error('gateway chat run aborted'), { name: 'AbortError' }))
      }
      const cleanup = () => {
        clearTimeout(timer)
        if (waiter.recoveryRetryTimer) clearTimeout(waiter.recoveryRetryTimer)
        waiter.recoveryRetryTimer = null
        for (const startupTimer of waiter.execStartupTimers.values()) clearTimeout(startupTimer)
        waiter.execStartupTimers.clear()
        params.signal?.removeEventListener('abort', onAbort)
      }
      params.signal?.addEventListener('abort', onAbort, { once: true })
      gatewayChatRunWaiters.set(params.runId, waiter)
    })
  }

  async function runTurn(params: {
    agentId: string
    agentName?: string
    message: string
    attachments?: unknown[]
    sessionId: string
    requestedSessionKey?: string
    freshSession?: boolean
    thinking: GatewayChatThinkingLevel
    fastMode?: GatewayChatFastModePreference
    timeoutMs: number
    cwd: string
    agentRunDefaultsReady?: boolean
    streamObserverId?: string
    signal?: AbortSignal
    turnElapsedMs?: () => number
  }): Promise<GatewayChatTurnResult> {
    const localTurnStartedAt = performance.now()
    let lastTurnElapsedMs = 0
    const turnElapsedMs = () => {
      const observed = params.turnElapsedMs?.() ?? (performance.now() - localTurnStartedAt)
      lastTurnElapsedMs = Math.max(lastTurnElapsedMs, Number.isFinite(observed) ? Math.min(3_600_000, Math.max(0, Math.round(observed))) : 0)
      return lastTurnElapsedMs
    }
    params.signal?.throwIfAborted()
    await options.waitForGatewayAdmission?.(params.signal)
    params.signal?.throwIfAborted()
    // Keep agent defaults and the shared Gateway connection ready before
    // sending. The desktop can already be connecting the transport.
    const runId = randomUUID()
    const agentName = params.agentName?.trim() || params.agentId
    const sessionKey = gatewayChatSessionKey(params.agentId, params.sessionId, params.requestedSessionKey, params.freshSession)
    const emitTurnPhase = (phase: string, text: string, details: Record<string, unknown> = {}) => {
      streamObserver(params.streamObserverId)?.emit('progress', {
        transport: 'gateway-chat',
        liveTokens: true,
        text,
        agentName,
        agent: params.agentId,
        sessionKey,
        runId,
        phase,
        elapsedMs: turnElapsedMs(),
        ...details,
      })
    }
    let prewarmMs = 0
    let attachmentsMs = 0
    const prewarmPromise = (async () => {
      const startedAt = performance.now()
      try {
        return await prewarm('first-message', params.agentRunDefaultsReady === true)
      } finally {
        prewarmMs = Math.min(3_600_000, Math.max(0, Math.round(performance.now() - startedAt)))
      }
    })()
    const attachmentsPromise = (async () => {
      const startedAt = performance.now()
      try {
        return await options.gatewayChatAttachmentsFromTurnAttachments(params.attachments, params.signal)
      } finally {
        attachmentsMs = Math.min(3_600_000, Math.max(0, Math.round(performance.now() - startedAt)))
      }
    })()
    const [, attachments] = await waitForGatewayChatPreparation(Promise.all([prewarmPromise, attachmentsPromise]), params.signal)
    params.signal?.throwIfAborted()
    const preparationTimingsMs = { prewarm: prewarmMs, attachments: attachmentsMs }
    emitTurnPhase('gateway-admission', 'Waiting for Gateway turn admission before connecting.', {
      preparationTimingsMs,
    })
    // A restart may have begun while defaults, attachments, or the Gateway
    // client were being prepared. Recheck before connecting and after the
    // connection is ready. A queued turn must not count as active work while
    // it is waiting for an unhealthy Gateway, or health recovery can wait on
    // the very turn that needs the recovery.
    await options.waitForGatewayAdmission?.(params.signal)
    params.signal?.throwIfAborted()
    emitTurnPhase('gateway-connection', 'Connecting Gateway chat client.', {
      preparationTimingsMs,
    })
    let state: GatewayClientState
    try {
      do {
        state = await ensureClient(params.signal)
        params.signal?.throwIfAborted()
        await options.waitForGatewayAdmission?.(params.signal)
        params.signal?.throwIfAborted()
        await options.beforeProviderTurn?.(state.client, params.agentId, params.signal)
        params.signal?.throwIfAborted()
        // A restart during connection can replace the client. Reconnect and
        // pass admission again before recording or dispatching the turn.
      } while (state !== gatewayClientState || !state.ready)
    } catch (error) {
      const aborted = params.signal?.aborted === true
      const shapedError = aborted
        ? gatewayChatAbortError(redactedGatewayErrorText(error, 'gateway chat run aborted'))
        : redactedGatewayError(error, 'gateway chat connection failed')
      const failedRunRecord = options.beginGatewayChatRun({
        runId,
        agentId: params.agentId,
        sessionId: params.sessionId,
        sessionKey,
        cwd: params.cwd,
        timeoutMs: params.timeoutMs,
      })
      options.finishGatewayChatRun(failedRunRecord, aborted ? 'aborted' : 'failed', {
        stderr: shapedError.message,
        code: 1,
        failureKind: aborted ? 'aborted' : options.classifyFailureKind(shapedError.message, 'failed'),
      })
      throw Object.assign(shapedError, {
        gatewayDispatchState: 'not-dispatched',
        gatewayRunId: runId,
        gatewaySessionKey: sessionKey,
      })
    }
    const nativeSummaries = options.hasConsoleSummaries?.() && /^agent:[^:]+:control-center:console(?::|$)/i.test(sessionKey)
    if (!nativeSummaries && streamObserver(params.streamObserverId) && !reasoningSessions.get(state.client)?.has(sessionKey)
      && supportsOptionalMethod(state.lastHello, 'sessions.patch')) {
      try {
        // Some native providers request a reasoning summary only when session
        // reasoning visibility is enabled. Scope this to the selected chat;
        // keep model effort and every agent/global default untouched.
        await state.client.request('sessions.patch', { key: sessionKey, agentId: params.agentId, reasoningLevel: 'on' }, {
          // Optional presentation settings must not consume the chat send timeout.
          timeoutMs: Math.min(requestTimeoutMs, 1_500), signal: params.signal,
        })
        const prepared = reasoningSessions.get(state.client) || new Set<string>()
        if (prepared.size >= 200) {
          const oldest = prepared.values().next().value
          if (oldest) prepared.delete(oldest)
        }
        prepared.add(sessionKey)
        reasoningSessions.set(state.client, prepared)
      } catch {
        params.signal?.throwIfAborted()
        // Older Gateways may not support this preference. A missing summary
        // must never block an otherwise usable conversation or trigger replay.
        options.pushGatewayLog('gateway', 'Provider reasoning summaries are unavailable for this chat; agent commentary remains available.', 'warning')
      }
    }
    params.signal?.throwIfAborted()
    const runRecord = options.beginGatewayChatRun({
      runId,
      agentId: params.agentId,
      sessionId: params.sessionId,
      sessionKey,
      cwd: params.cwd,
      timeoutMs: params.timeoutMs,
    })
    const finalPromise = waitForGatewayChatRun({
      client: state.client,
      runId,
      agentId: params.agentId,
      agentName,
      sessionId: params.sessionId,
      sessionKey,
      // The Gateway can take longer than the agent turn timeout to finish
      // startup. Reserve a separate admission window so startup does not eat
      // the time the agent needs to complete its turn.
      timeoutMs: params.timeoutMs + GATEWAY_STARTUP_ADMISSION_TIMEOUT_MS + finalExtraTimeoutMs,
      streamObserverId: params.streamObserverId,
      message: params.message,
      signal: params.signal,
    })
    // chat.send can fail before this function reaches the normal final await.
    // Observe early rejection so request aborts do not become unhandled rejections.
    void finalPromise.catch(() => undefined)
    let ack: unknown
    const fastMode = options.normalizeFastMode(params.fastMode)
    let chatSendParams = {
      sessionKey,
      // The Gateway owns the physical session id for this key. `params.sessionId`
      // is Automnia's local generation id, so sending it as an OpenClaw
      // session precondition can reject a newly-created session before work
      // starts with SESSION_WORK_START_CHANGED.
      agentId: params.agentId,
      message: params.message,
      ...(attachments.length ? { attachments } : {}),
      thinking: params.thinking,
      ...(fastMode ? {
        fastMode,
        ...(fastMode === 'auto' ? { fastAutoOnSeconds: options.fastAutoOnSeconds } : {}),
      } : {}),
      timeoutMs: params.timeoutMs,
      idempotencyKey: runId,
    }
    // Start the config-write and maintenance guards after Gateway startup/client
    // admission, then hold them through terminal settlement.
    const finishAgentTurnExecution = options.beginAgentTurnExecution?.()
    if (finishAgentTurnExecution) void finalPromise.then(finishAgentTurnExecution, finishAgentTurnExecution)
    emitTurnPhase(
      'dispatch',
      attachments.length
        ? `${agentName} is sending a message and image attachment through Gateway chat.`
        : `${agentName} is sending a message through Gateway chat.`,
      { preparationTimingsMs },
    )
    let startupDeadline = nowMs() + GATEWAY_STARTUP_ADMISSION_TIMEOUT_MS
    const turnDeadline = nowMs() + params.timeoutMs
    let correctedThinking = false
    async function sendWhenReady(client: GatewayClientLike) {
      let retryDelayMs = 250
      while (true) {
        params.signal?.throwIfAborted()
        if (nowMs() >= startupDeadline) {
          throw Object.assign(new Error('Gateway startup admission window expired.'), { name: 'TimeoutError' })
        }
        try {
          return await client.request('chat.send', chatSendParams, {
            timeoutMs: requestTimeoutMs,
            signal: params.signal,
          })
        } catch (error) {
          // A session override may select a different model at admission.
          // Only retry a rejected RPC, never a run that already started.
          if (!correctedThinking && error instanceof Error && 'gatewayResponseRejected' in error
            && error.gatewayResponseRejected === true && gatewayChatRunWaiters.has(runId)) {
            const rejection = /^Thinking level "([^"]+)" is not supported for .+?\. Use one of: ([a-z, ]+)\.?$/i.exec(error.message)
            if (rejection && rejection[1] === chatSendParams.thinking) {
              const level = nearestThinkingLevel(chatSendParams.thinking, rejection[2].split(',').map(value => value.trim()))
              if (level && level !== chatSendParams.thinking) {
                correctedThinking = true
                chatSendParams = { ...chatSendParams, thinking: level }
                continue
              }
            }
          }
          const startupRejected = error instanceof Error
            && /^chat\.send unavailable during gateway startup\b/iu.test(error.message)
          const retryableAdmission = isRetryableGatewayAdmissionError(error)
          const sessionBusy = retryableAdmission && isLooseRecord(error) && isLooseRecord(error.details)
            && error.details.reason === 'automnia-session-busy'
          const retryableRejection = isRetryableGatewayAdmissionRejection(error)
          const sessionChanged = isSessionChangedBeforeChatSend(error)
          const nextRetryDelayMs = sessionBusy ? Math.max(retryDelayMs, gatewayAdmissionRetryDelayMs(error, retryDelayMs))
            : retryableAdmission || retryableRejection || sessionChanged
            ? gatewayAdmissionRetryDelayMs(error, retryDelayMs)
            : retryDelayMs
          if (sessionBusy) startupDeadline = Math.min(turnDeadline, startupDeadline + nextRetryDelayMs)
          if ((!startupRejected && !retryableAdmission && !retryableRejection && !sessionChanged)
            || nowMs() + nextRetryDelayMs >= startupDeadline
            || !gatewayChatRunWaiters.has(runId)) throw error
          if (retryDelayMs === 250) {
            emitTurnPhase('gateway-startup-admission', sessionBusy ? 'Waiting for the current task in this chat to finish.'
              : sessionChanged ? 'Session changed while preparing the request. Retrying.' : 'Gateway is starting. Waiting to submit this turn.', {
              preparationTimingsMs,
            })
          }
          await delay(nextRetryDelayMs, undefined, { signal: params.signal })
          retryDelayMs = Math.min(retryDelayMs * 2, 5_000)
          if (!gatewayChatRunWaiters.has(runId)) throw error
        }
      }
    }
    let chatSendMayHaveBeenAccepted = false
    try {
      try {
        ack = await sendWhenReady(state.client)
      } catch (sendError) {
        const sendErrorMessage = sendError instanceof Error ? sendError.message : String(sendError)
        const retryableUncertainSend = !params.signal?.aborted && (
          sendError instanceof Error && sendError.name === 'TimeoutError'
          || /gateway client disconnected|gateway websocket|websocket is not open/iu.test(sendErrorMessage)
        )
        if (!retryableUncertainSend) throw sendError

        chatSendMayHaveBeenAccepted = true
        // chat.send is safe to reconcile with the same idempotency key: the
        // Gateway returns the existing admission instead of starting a second
        // run. This closes the lost-ack gap after a socket drop or slow queue.
        options.pushGatewayLog('gateway', `chat.send acknowledgement was uncertain for run ${runId}; reconnecting and retrying with its original idempotency key.`, 'warning')
        try {
          const retryState = await ensureClient(params.signal)
          ack = await sendWhenReady(retryState.client)
        } catch (retryError) {
          const retryErrorMessage = retryError instanceof Error ? retryError.message : String(retryError)
          const retryStillUncertain = !params.signal?.aborted && (
            retryError instanceof Error && retryError.name === 'TimeoutError'
            || /gateway client disconnected|gateway websocket|websocket is not open|gateway client connection timed out/iu.test(retryErrorMessage)
            || retryError instanceof Error && /^chat\.send unavailable during gateway startup\b/iu.test(retryError.message)
            || isRetryableGatewayAdmissionError(retryError)
            || isRetryableGatewayAdmissionRejection(retryError)
          )
          if (retryStillUncertain) {
            options.pushGatewayLog('gateway', `chat.send remains unacknowledged for run ${runId}; keeping its waiter active for a terminal event or saved-history recovery.`, 'warning')
          } else {
            // The first send may have been accepted before its acknowledgement
            // was lost. A rejection of the idempotent resend cannot prove that
            // the original run stopped, so keep its waiter alive to recover the
            // original terminal event or transcript instead of marking it failed.
            options.pushGatewayLog('gateway', `chat.send resend failed for run ${runId}; the original dispatch remains uncertain, so its waiter stays active for recovery.`, 'warning')
          }
          ack = { accepted: 'uncertain', idempotencyKey: runId }
        }
      }
      const waiter = gatewayChatRunWaiters.get(runId)
      if (waiter) {
        waiter.admitted = !(isLooseRecord(ack) && ack.accepted === 'uncertain')
        emitGatewayChatStart(waiter)
      }
    } catch (error) {
      const shapedError = params.signal?.aborted
        ? gatewayChatAbortError(redactedGatewayErrorText(error, 'gateway chat run aborted'))
        : redactedGatewayError(error, 'gateway chat send failed')
      const stderr = shapedError.message
      rejectGatewayChatWaiter(runId, shapedError)
      options.finishGatewayChatRun(runRecord, params.signal?.aborted ? 'aborted' : 'failed', {
        stderr,
        code: 1,
        failureKind: params.signal?.aborted ? 'aborted' : options.classifyFailureKind(stderr, 'failed'),
      })
      // A structured Gateway error response proves that chat.send rejected
      // this request. Transport failures and timeouts remain uncertain because
      // the Gateway may have accepted the run before its acknowledgement was
      // lost. Preserve that distinction so callers can safely recover a
      // rejected turn without replaying a run that may already be executing.
      const gatewayDispatchState = !chatSendMayHaveBeenAccepted && isGatewayResponseRejection(error)
        ? 'not-dispatched'
        : 'uncertain'
      throw Object.assign(shapedError, { gatewayDispatchState, gatewayRunId: runId, gatewaySessionKey: sessionKey })
    }

    if (options.toolsEffectiveDiagnostic) {
      void state.client.request('tools.effective', {
        sessionKey,
        agentId: params.agentId,
      }, { timeoutMs: 5_000 }).catch((error) => ({ error: String(error) }))
    }

    try {
      const final = await finalPromise
      const finalPayload = final.payload
      const finalState = gatewayPayloadChatState(finalPayload) || 'final'
      if (final.recoveredFromTranscript) {
        options.pushGatewayLog(
          'lifecycle',
          `Gateway reconnect recovered the terminal result for chat run ${runId} from saved history.`,
        )
      }
      // The Gateway terminal event settles the run independently of whether
      // the HTTP/SSE requester is still connected. Keep its bounded history
      // expansion alive so a lost terminal payload can still be persisted in
      // the Runtime Monitor receipt after a client disconnect.
      if (params.signal?.aborted) {
        options.pushGatewayLog(
          'gateway',
          `Requester disconnected after Gateway run ${runId} settled; its terminal receipt is in Runtime Monitor.`,
          'warning',
        )
      }
      const modelNotice = isGatewayModelNotice(finalPayload.message)
      const finalText = modelNotice ? '' : options.sanitizeUserVisibleRuntimeText(gatewayChatMessageText(finalPayload.message))
      const finalTextIsVisible = isVisibleGatewayAssistantText(finalText) && !isGatewayProtocolStatusText(finalText)
      // The Gateway's terminal event is the fastest authoritative reply when
      // present. Keep chat.history as a bounded recovery path for older or
      // partial terminal payloads, where it supplies the display-normalized
      // transcript entry and a possible chat.message.get expansion.
      const verifyFinalMessage = finalState === 'final' && (final.publicProgress.hasUpdates() || final.toolEventCount > 0 || final.possibleActionEventCount > 0)
      const shouldReadHistory = !finalTextIsVisible || verifyFinalMessage || /install(?:ation)? card/i.test(finalText)
      const history = shouldReadHistory
        ? await state.client.request('chat.history', {
            sessionKey,
            agentId: params.agentId,
            limit: historyLimit,
            maxChars: historyMaxChars,
          }, { timeoutMs: finalTextIsVisible ? 2_000 : 10_000 }).catch(() => null)
        : null
      const turnIds = [runId, gatewayPayloadRunId(finalPayload)].filter(Boolean)
      const scopedMessages = ownedHistory(history, turnIds)
      const pluginOffers = readPluginOffers(finalPayload.message, finalPayload, ...scopedMessages.filter(m => isLooseRecord(m) && m.role === 'assistant'))
      const historyReply = gatewayChatHistoryReply(finalTextIsVisible || modelNotice ? scopedMessages : ownedHistory(history, []))
      const fullHistoryText = historyReply.placeholder || !historyReply.text
        ? await readGatewayChatMessageText({
            client: state.client,
            sessionKey,
            agentId: params.agentId,
            messageId: historyReply.messageId,
          })
        : ''
      const candidateHistoryText = fullHistoryText || historyReply.text
      const historyText = isVisibleGatewayAssistantText(candidateHistoryText) ? candidateHistoryText : ''
      const finalTextLooksLikeStatus = !historyText && isGatewayProtocolStatusText(finalText)
      const finalReplyText = finalTextLooksLikeStatus || !isVisibleGatewayAssistantText(finalText) ? '' : finalText
      const errorMessage = typeof finalPayload.errorMessage === 'string' ? options.redactSensitiveText(finalPayload.errorMessage) : ''
      const streamedReply = finalState === 'final' && isVisibleGatewayAssistantText(final.streamedText) && !isGatewayProtocolStatusText(final.streamedText) && !isGatewayModelNotice(final.streamedText)
        ? final.streamedText : ''
      // A stored terminal assistant message is already separate from its tool
      // preambles. Preserve it even when a finding repeats an earlier update;
      // only the Gateway's cumulative fallback needs prefix cleanup.
      const replyText = historyText
        ? options.redactSensitiveText(options.redactHiddenReasoningAndSecrets(historyText))
        : final.publicProgress.finalText(options.redactSensitiveText(options.sanitizeUserVisibleRuntimeText(finalReplyText || streamedReply || (finalState === 'error' ? errorMessage : ''))))
      const reply = replyText || (pluginOffers.length ? 'Review the plugin request below.' : '')
      const observer = streamObserver(params.streamObserverId)
      if (reply && observer && !observer.closed) {
        observer.textStreamed = true
        observer.emit('delta', { text: reply, replace: true, runId, agent: params.agentId, sessionKey })
      }
      const completedWithoutAssistant = finalState === 'final' && !reply
      const ok = finalState !== 'error' && finalState !== 'aborted' && !completedWithoutAssistant
      const stderr = ok
        ? ''
        : completedWithoutAssistant
          ? `Gateway completed run ${runId} without a visible assistant transcript.`
          : errorMessage || options.redactSensitiveText(JSON.stringify(redactedGatewayDiagnosticValue(finalPayload)))
      const runStatus: GatewayChatRunStatus = ok ? 'completed' : finalState === 'aborted' ? 'aborted' : 'failed'
      options.finishGatewayChatRun(runRecord, runStatus, {
        stdout: reply,
        stderr,
        code: ok ? 0 : 1,
        failureKind: ok ? undefined : finalState === 'aborted' ? 'aborted' : options.classifyFailureKind(stderr || reply, 'failed'),
      })

      return {
        ...(ok && pluginOffers.length ? { pluginOffers } : {}),
        stdout: JSON.stringify({
          status: ok ? 'ok' : finalState === 'aborted' ? 'aborted' : 'error',
          text: reply,
          transport: 'gateway-chat',
          runId,
          sessionKey,
          sessionId: params.sessionId,
          ack: redactedGatewayDiagnosticValue(ack),
          final: redactedGatewayDiagnosticValue(finalPayload),
          toolEventCount: final.toolEventCount,
          possibleActionEventCount: final.possibleActionEventCount,
          eventStreamMayBeIncomplete: final.eventStreamMayBeIncomplete,
          toolsEffective: { status: options.toolsEffectiveDiagnostic ? 'deferred' : 'skipped' },
        }),
        stderr,
        code: ok ? 0 : 1,
        runtimeTransport: 'gateway-chat',
      }
    } catch (error) {
      const wasAborted = params.signal?.aborted || (error instanceof Error && error.name === 'AbortError')
      const shapedError = wasAborted
        ? gatewayChatAbortError(redactedGatewayErrorText(error, 'gateway chat run aborted'))
        : redactedGatewayError(error, 'gateway chat run failed')
      const text = shapedError.message
      const status: GatewayChatRunStatus = wasAborted
        ? 'aborted'
        : /timed out|timeout/i.test(text)
          ? 'timeout'
          : 'failed'
      options.finishGatewayChatRun(runRecord, status, {
        stderr: text,
        code: 1,
        failureKind: status === 'aborted' ? 'aborted' : status === 'timeout' ? 'timeout' : options.classifyFailureKind(text, 'failed'),
      })
      throw Object.assign(shapedError, { gatewayDispatchState: 'accepted', gatewayRunId: runId, gatewaySessionKey: sessionKey })
    }
  }

  return {
    async commandQuestion(signal: AbortSignal, answer?: BarAnswer) {
      const waiter = [...gatewayChatRunWaiters.values()].find(run => run.signal === signal)
      if (!waiter?.admitted || signal.aborted || waiter.recoveryPending) throw new Error('No confirmed live turn')
      const { client } = await ensureClient(signal)
      const pending = await client.request('question.list', {}, { timeoutMs: 5000, signal })
      if (signal.aborted || gatewayChatRunWaiters.get(waiter.runId) !== waiter || waiter.recoveryPending) throw new Error('Turn changed')
      const question = turnQuestion(pending, waiter)
      if (!answer) return question
      const result = await client.request('question.resolve', questionResolution(question, answer), { timeoutMs: 10000, signal })
      if (!isLooseRecord(result) || result.status !== 'answered') throw new Error('Answer unconfirmed')
      return null
    },
    async steerTurn(signal: AbortSignal, message: string, inputId: string, files?: unknown[]) {
      // Bind to the original HTTP turn, including its exact Gateway generation.
      // A renderer cannot redirect a steer by supplying another agent or session.
      const waiter = [...gatewayChatRunWaiters.values()].find(run => run.signal === signal)
      if (!waiter?.admitted || signal.aborted) throw new Error('No confirmed live turn')
      const [state, attachments] = await Promise.all([
        ensureClient(signal),
        options.gatewayChatAttachmentsFromTurnAttachments(files, signal),
      ])
      if (signal.aborted || gatewayChatRunWaiters.get(waiter.runId) !== waiter || waiter.recoveryPending) {
        throw new Error('Turn ended before steering')
      }
      // The desktop uses a service connection. The native chat input path
      // supports steering without impersonating a personal Gateway profile.
      const ack = await state.client.request('chat.send', {
        sessionKey: waiter.sessionKey, agentId: waiter.agentId, message,
        queueMode: 'steer', idempotencyKey: inputId,
        ...(attachments.length ? { attachments } : {}),
      }, { timeoutMs: 15_000, signal })
      if (!isLooseRecord(ack) || !(ack.accepted === true || ['started', 'accepted', 'steered', 'in_flight'].includes(String(ack.status)))) {
        throw new Error('No steering acknowledgement')
      }
    },
    async waitForAgentRunsToFinish(agentId: string, timeoutMs = 2 * 60 * 60 * 1000) {
      const startedAt = Date.now()
      const deadline = startedAt + Math.max(0, timeoutMs)
      const activeCount = () => [...gatewayChatRunWaiters.values()].filter((waiter) => waiter.agentId === agentId).length
      let activeRuns = activeCount()
      while (activeRuns > 0 && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, Math.min(250, Math.max(1, deadline - Date.now()))))
        activeRuns = activeCount()
      }
      return { drained: activeRuns === 0, activeRuns, waitedMs: Date.now() - startedAt }
    },
    async interruptAgent(agentId: string) {
      const waiters = [...gatewayChatRunWaiters.values()].filter((waiter) => waiter.agentId === agentId)
      if (!waiters.length) return 0
      const state = await ensureClient()
      const abortResults = await Promise.allSettled(waiters.map(async (waiter) => {
        await state.client.request('chat.abort', { sessionKey: waiter.sessionKey, runId: waiter.runId }, { timeoutMs: 10_000 })
        return waiter.runId
      }))
      const abortReason = gatewayChatAbortError('Permissions changed. This turn was stopped before applying the new policy. Send your request again to continue; commands were not automatically replayed.')
      let failedAborts = 0
      for (const result of abortResults) {
        if (result.status === 'fulfilled') rejectGatewayChatWaiter(result.value, abortReason)
        else failedAborts += 1
      }
      if (failedAborts) throw new Error(`Could not stop ${failedAborts} active Gateway turn(s) before changing permissions.`)
      return waiters.length
    },
    abortRun,
    abortStaleWaiters,
    currentConsoleKey(agentId: string) {
      const base = `agent:${agentId}:control-center:console`
      return requestedSessionGenerations.get(base)?.key || base
    },
    ensureClient,
    ensureClientIfGatewayHealthy,
    getReadyClient: () => gatewayClientState?.ready ? gatewayClientState.client : null,
    prewarm,
    prewarmedAt: () => prewarmedAt || null,
    prewarming: () => Boolean(prewarmPromise),
    ready: () => gatewayClientState?.ready === true,
    registerStreamObserver,
    requestAbortIfClient,
    runTurn,
    runtimeSnapshot,
    schedulePrewarm,
    compactSession,
    stopClient,
    streamObserver,
  }
}

export type GatewayChatService = ReturnType<typeof createGatewayChatService>
