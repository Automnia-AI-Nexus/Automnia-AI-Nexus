import type { AgentSkillEntry, AgentTurnAttachment, FastModeDefault, ThinkingLevel } from '../types/nexus'
import { apiUrl } from '../utils/apiUrl'
import { createSseFrameParser, type SseFrame } from '../utils/sseStream'
import { apiRequest, type ApiRequestOptions, type ApiResult } from './client'
import { fetchControlCenterWithAuth } from './authenticatedFetch'
import {
  LICENSE_STATUS_UPDATED_EVENT,
  type HostedCreditBalanceUpdate,
} from '../utils/licenseEntitlement'

export type AgentRuntimePreflightPayload = {
  agent?: string
  message?: string
  checks?: Array<{ ok?: boolean; message?: string; severity?: string }>
  sandbox?: {
    mode?: string
    autoDisabled?: boolean
  }
}

export type AgentTurnSessionClearPayload = {
  cleared?: number
  scope?: 'agent' | 'all'
  sessionLockCleanup?: {
    scanned?: number
    removed?: number
    errors?: number
  }
}

export type AgentTurnPayload = {
  pluginOffers?: import('../shared/pluginOffers').PluginOffer[]
  ok: boolean
  reply?: unknown
  stdout?: string
  stderr?: string
  code?: number
  error?: unknown
  detail?: unknown
  model?: string
  modelId?: string
  provider?: string
  failureKind?: string
  remainingCredits?: number | null
  creditBalanceSynchronized?: boolean
  usagePriority?: 'automnia_only' | 'provider_first' | 'automnia_first_with_provider_fallback' | 'automnia_first' | 'byok_only'
  billingRoute?: string
  nativeToolLoop?: boolean
  fallbackUsed?: boolean
  runtimeTransport?: 'gateway-chat' | 'gateway' | 'local'
  gatewayFallbackDetail?: string
  runtimeFallback?: {
    source: 'gateway-chat' | 'gateway'
    destination: 'gateway' | 'local'
    trigger: 'gateway-chat-client-failed' | 'gateway-run-failed' | 'gateway-unavailable' | 'gateway-readiness-failed'
    detail: string
    modelId?: string
  }
  streaming?: {
    model?: string
    modelId?: string
    provider?: string
    transport?: string
    liveTokens?: boolean
    buffered?: boolean
    billingMode?: 'hosted_credits'
  }
  learnedSkills?: AgentSkillEntry[]
  incompleteRun?: boolean
  sseCompactedFields?: string[]
  runtimeLogsFilteredFields?: string[]
  runtimeBlockerPath?: string | null
  teamSyncEvidence?: string[]
}

export type AgentTurnRequest = {
  responseId?: string
  displayPrompt?: string
  agent: string
  message: string
  intentMessage?: string
  priorWork?: string
  thinking: ThinkingLevel
  fastMode: FastModeDefault
  timeoutSeconds: number
  promptProfile: 'fast'
  attachments?: AgentTurnAttachment[]
  sessionKey?: string
  forceOpenClawRuntime?: true
}

export type AgentTurnStreamResult = {
  payload: AgentTurnPayload
  responseOk: boolean
  streamed: boolean
}

export type AgentTurnStreamOptions = {
  signal: AbortSignal
  onFrame: (frame: SseFrame) => void
  onStreamComplete: (response: Response) => AgentTurnStreamResult
  fallbackPayload: (response: Response, text: string) => AgentTurnPayload
}

async function readAgentTurnResponsePayload<T>(response: Response): Promise<{ payload?: T; text: string }> {
  const text = await response.text().catch(() => '')
  if (!text.trim()) return { text }
  try {
    return { text, payload: JSON.parse(text) as T }
  } catch {
    return { text }
  }
}

async function readAgentTurnSseFrames(response: Response, onFrame: AgentTurnStreamOptions['onFrame'], signal: AbortSignal): Promise<void> {
  if (!response.body) return
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const sseParser = createSseFrameParser()
  // Some desktop streams keep a pending read open after fetch is aborted.
  const stop = () => { void reader.cancel(signal.reason).catch(() => undefined) }
  signal.addEventListener('abort', stop, { once: true })
  let completed = false
  const deliver = (frames: SseFrame[]) => {
    for (const frame of frames) {
      signal.throwIfAborted()
      onFrame(frame)
      // The route emits one final as its last event. Do not wait on a stalled
      // connection or let late frames change the result after that receipt.
      if (frame.event === 'final') return true
    }
    return false
  }
  try {
    signal.throwIfAborted()
    while (true) {
      const { done, value } = await reader.read()
      signal.throwIfAborted()
      if (done) {
        completed = true
        break
      }
      if (deliver(sseParser.push(decoder.decode(value, { stream: true })))) return
    }
    if (deliver(sseParser.push(decoder.decode()))) return
    deliver(sseParser.flush())
  } finally {
    signal.removeEventListener('abort', stop)
    // Abort/error paths can otherwise leave the body locked until the fetch
    // implementation decides to collect it. Release it deterministically.
    if (!completed) void reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

function notifyHostedCreditBalanceUpdated(payload: AgentTurnPayload) {
  if (
    payload.provider !== 'automnia-cloud' ||
    typeof payload.remainingCredits !== 'number' ||
    !Number.isFinite(payload.remainingCredits) ||
    typeof window === 'undefined'
  ) return
  const detail: HostedCreditBalanceUpdate = {
    creditBalance: payload.remainingCredits,
    creditBalanceUpdatedAt: new Date().toISOString(),
    synchronized: payload.creditBalanceSynchronized === true,
  }
  // Keep post-turn billing reconciliation outside the response/render batch.
  // The command console can finish painting before the account badge updates.
  window.setTimeout(() => {
    window.dispatchEvent(new CustomEvent<HostedCreditBalanceUpdate>(LICENSE_STATUS_UPDATED_EVENT, { detail }))
  }, 0)
}

export function preflightAgentRuntime(agentId: string): Promise<ApiResult<AgentRuntimePreflightPayload>> {
  return apiRequest<AgentRuntimePreflightPayload>('/api/openclaw/agent-preflight', {
    method: 'POST',
    timeoutMs: 30_000,
    body: { agent: agentId },
  })
}

export function sendBufferedAgentTurn(
  body: AgentTurnRequest,
  options: Pick<ApiRequestOptions, 'signal' | 'timeoutMs'>,
): Promise<ApiResult<AgentTurnPayload>> {
  return apiRequest<AgentTurnPayload>('/api/openclaw/agent-turn', {
    method: 'POST',
    signal: options.signal,
    timeoutMs: options.timeoutMs,
    body,
  })
}

export async function sendStreamingAgentTurn(
  body: AgentTurnRequest,
  options: AgentTurnStreamOptions,
): Promise<AgentTurnStreamResult> {
  const response = await fetchControlCenterWithAuth(apiUrl('/api/openclaw/agent-turn/stream'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: options.signal,
    body: JSON.stringify(body),
  })
  const contentType = response.headers.get('content-type') || ''
  if (response.body && contentType.split(';', 1)[0].trim().toLowerCase() === 'text/event-stream') {
    await readAgentTurnSseFrames(response, options.onFrame, options.signal)
    const completed = options.onStreamComplete(response)
    notifyHostedCreditBalanceUpdated(completed.payload)
    return completed
  }
  const read = await readAgentTurnResponsePayload<AgentTurnPayload>(response)
  options.signal.throwIfAborted()
  const completed = {
    payload: read.payload || options.fallbackPayload(response, read.text),
    responseOk: response.ok,
    streamed: false,
  }
  notifyHostedCreditBalanceUpdated(completed.payload)
  return completed
}

export function prewarmAgentTurn(agentId: string): Promise<ApiResult<AgentRuntimePreflightPayload>> {
  // Warming an agent is an infrastructure check, not a customer prompt. Keep
  // it non-generative so startup never spends hosted credits in the
  // background; actual user turns use the metered stream/buffered routes.
  return preflightAgentRuntime(agentId)
}

export function clearAgentTurnSessions(): Promise<ApiResult<AgentTurnSessionClearPayload>> {
  return apiRequest<AgentTurnSessionClearPayload>('/api/openclaw/agent-turn/sessions/clear', {
    method: 'POST',
    timeoutMs: 20_000,
    body: {},
  })
}

export function steerAgentTurn(responseId: string, message: string, attachments?: AgentTurnAttachment[]) {
  return apiRequest<{ accepted: boolean }>(`/api/openclaw/agent-turn/${encodeURIComponent(responseId)}/steer`, {
    method: 'POST', body: { message, attachments, inputId: crypto.randomUUID() }, timeoutMs: 20_000,
  })
}

export function cancelRecoverableAgentTurn(responseId: string) {
  return apiRequest<{ stopped: boolean }>(`/api/openclaw/agent-turn/${encodeURIComponent(responseId)}`, { method: 'DELETE' })
}
