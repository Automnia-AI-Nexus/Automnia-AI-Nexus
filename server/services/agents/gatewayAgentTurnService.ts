import { randomUUID } from 'node:crypto'
import { buildContextOverflowContinuationPrompt, isContextOverflowResult } from './contextOverflowRecovery'
import { gatewayChatAbortError } from '../gateway/gatewayChatService'
import { isDirectActionProgress } from '../../../src/utils/publicAgentProgress'

export type AgentTurnThinkingLevel = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export type AgentTurnFastModePreference = 'auto' | 'on' | 'off'
export type AgentTurnStreamEmitter = (event: string, data: Record<string, unknown>) => void

export type GatewayAgentTurnContext = {
  executionWorkspace: string
  doctrineWorkspace: string
  agentName?: string
}

export type GatewayAgentTurnResult = {
  stdout: string
  stderr: string
  code: number
}

export type GatewayAgentTurnServiceOptions = {
  gatewayHttpPort: number
  openClawAgentTurnTimeoutFloorSeconds: number
  trafficGate?: () => {
    messageTrafficAllowed: boolean
    blockMessage: string | null
  }
  /** Refresh the account entitlement and live hosted route after a relay billing/auth failure. */
  reconcileBillingAccess?: () => Promise<boolean>
  isValidAgentId: (agentId: string) => boolean
  isRetiredAgentId: (agentId: string) => boolean
  streamObserver: (id?: string) => { emit: AgentTurnStreamEmitter } | null | undefined
  ensureOpenclawAgentRunConfigDefaults: (agentId?: string) => Promise<unknown>
  readOpenclawConfig: () => Promise<unknown>
  ensureAgentRuntimeHealthPreflight: (agentId: string, runtimeConfig: unknown) => Promise<unknown>
  ensureAgentSandboxCompatibleWithHost: (agentId: string, preparedConfig?: unknown) => Promise<unknown>
  startGatewayHealthMonitor: () => void
  ensureGatewayReady: () => Promise<boolean>
  isClawTalkSetupIntentMessage: (message: string) => boolean
  isClawTalkIntentMessage: (message: string) => boolean
  buildClawTalkRuntimeInstruction: (message: string, setupIntent: boolean) => string
  readAgentPrimaryModelIdSync: (agentId: string) => string
  isGoogleGeminiModelId: (modelId: string) => boolean
  thinkingForOpenClawRuntimeModel: (modelId: string, thinking: AgentTurnThinkingLevel) => AgentTurnThinkingLevel
  resolveEffectiveAgentFastMode: (
    agentId: string,
    requestedFastMode: unknown,
  ) => Promise<AgentTurnFastModePreference | undefined>
  resolveEffectiveAgentWorkTimeoutSeconds: (
    agentId: string,
    requestedTimeoutSeconds: number | undefined,
  ) => Promise<number>
  resolveAgentRunContext: (agentId: string) => Promise<GatewayAgentTurnContext>
  agentTurnSessionScope: (agentId: string, requestedSessionKey?: string) => string
  agentTurnSessions: Map<string, string>
  deleteProviderConversationHistory: (sessionId: string) => void
  /** Compatibility fallback for callers whose run context has no local display name. */
  getPartyMembers?: () => Promise<Array<{ id: string; name: string }>>
  resolveFilenameHintsForMessage: (
    message: string,
    executionWorkspace: string,
  ) => Promise<{ message: string }>
  composeAgentDoctrinePrompt: (
    agentId: string,
    message: string,
    executionWorkspace: string,
    doctrineWorkspace: string,
    continuation?: boolean,
  ) => string
  runCwdForContext: (context: GatewayAgentTurnContext) => string
  agentWorkTimeoutWrapperMs: (timeoutSeconds: number) => number
  /** Injectable monotonic clock for bounded turn-preparation telemetry. */
  now?: () => number
  appendAgentPromptDump: (payload: {
    route: string
    agent: string
    sessionId: string
    thinking: AgentTurnThinkingLevel
    fastMode: AgentTurnFastModePreference | undefined
    timeoutSeconds: number
    cwd: string
    requestMessage: string
    intentMessage: string
    finalMessage: string
    note: string
  }) => Promise<void>
  runGatewayChatTurn: (params: {
    agentId: string
    agentName?: string
    message: string
    attachments?: unknown[]
    sessionId: string
    requestedSessionKey?: string
    freshSession: boolean
    thinking: AgentTurnThinkingLevel
    fastMode?: AgentTurnFastModePreference
    timeoutMs: number
    cwd: string
    /** The calling service has already reconciled the agent's runtime config. */
    agentRunDefaultsReady?: boolean
    streamObserverId: string
    signal: AbortSignal
    /** Monotonic elapsed time for progress emitted by the underlying chat service. */
    turnElapsedMs: () => number
  }) => Promise<GatewayAgentTurnResult>
  compactGatewayChatSession?: (params: {
    agentId: string
    sessionId: string
    requestedSessionKey?: string
    signal: AbortSignal
  }) => Promise<{ ok: boolean; compacted: boolean; reason?: string }>
  extractAgentReply: (stdout: string, stderr: string) => string
}

function isStaleCodexSessionGenerationFailure(result: GatewayAgentTurnResult) {
  if (result.code === 0) return false
  return /codex session generation is no longer current/iu.test(`${result.stdout}\n${result.stderr}`)
}

function isHostedBillingOrAuthFailure(result: GatewayAgentTurnResult, modelId: string) {
  if (result.code === 0) return false
  const detail = `${result.stdout}\n${result.stderr}`.toLowerCase()
  const hostedModel = /^automnia-cloud\//i.test(modelId.trim()) || /automnia[- ]cloud/.test(detail)
  if (!hostedModel) return false
  // Older relay 424 responses included Google's billing eligibility wording.
  // Matching the bare word "billing" treated that upstream model denial as an
  // Automnia account failure and replayed the whole turn. Retry only when the
  // response identifies Automnia account/auth state.
  return result.code === 401
    || result.code === 402
    || /insufficient (?:balance|credits|quota)|credit balance|payment required|authentication_error|unauthorized|no active license|license key|invalid (?:api |license |refresh )?token|token expired|billing (?:access|authentication) (?:failed|denied|expired)/.test(detail)
}

function canSafelyReplayGatewayTurn(result: GatewayAgentTurnResult) {
  // Every terminal chat receipt carries these fields. Missing or malformed
  // metadata is uncertain: a zero local count cannot rule out tool effects if
  // the event stream was incomplete or the terminal receipt was lost.
  try {
    const payload = JSON.parse(result.stdout) as Record<string, unknown>
    return payload.toolEventCount === 0 && payload.eventStreamMayBeIncomplete === false
  } catch {
    return false
  }
}

function canSafelyContinueWithoutRepeatingAction(result: GatewayAgentTurnResult) {
  if (result.code !== 0) return false
  try {
    const payload = JSON.parse(result.stdout) as Record<string, unknown>
    return payload.possibleActionEventCount === 0 && payload.eventStreamMayBeIncomplete === false
  } catch {
    return false
  }
}

function isPromiseOnlyToolReply(intent: string, reply: string) {
  const requestedToolWork = /\b(?:tools?|tool\s*calls?|commands?|terminal|shell|workspace|files?|folders?|director(?:y|ies)|permissions?|repos?(?:itor(?:y|ies))?|code|project|browser|tests?|logs?)\b/i.test(intent)
    && /\b(?:run|use|call|check|inspect|review|read|search|find|list|open|edit|update|fix|build|create|execute|perform|work|do|make|verify|continue)\b/i.test(intent)
  if (!requestedToolWork) return false
  const text = reply.trim().replace(/\s+/g, ' ')
  if (!text || text.length > 360 || /\?|[.!]\s+\S/.test(text)) return false
  if (/\b(?:cannot|can['’]t|unable|need(?:s)? (?:your |an? )?(?:approval|permission)|requires? (?:your |an? )?(?:approval|permission)|once you|after you|if you|please (?:approve|provide|confirm))\b/i.test(text)) return false
  return /^(?:(?:sure|okay|ok|certainly)[,!:.]?\s+)?(?:i\s+(?:will|am going to)|i['’](?:ll|m going to)|let me)\s+(?:(?:first|now|quickly|start by)\s+)*(?:check|inspect|review|look|run|execute|open|read|search|find|list|test|verify|examine|investigate|work|use|call|perform|start|update|fix|edit|build|create)\b/i.test(text)
    || isDirectActionProgress(text)
}

function isGatewayNoReplyResult(result: GatewayAgentTurnResult) {
  if (result.code === 0 || !/without a visible assistant transcript/i.test(`${result.stdout}\n${result.stderr}`)) return false
  return canSafelyReplayGatewayTurn(result)
}

function boundedElapsedMs(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0
  return Math.min(3_600_000, Math.max(0, Math.round(value)))
}

function recordValue(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

export function createGatewayAgentTurnService(options: GatewayAgentTurnServiceOptions) {
  // Prompt dumps are diagnostic-only. A slow disk must never turn a burst of
  // otherwise independent agent sends into a serialized dispatch queue.
  const maxPendingPromptDumps = 24
  type PromptDumpJob = {
    payload: Parameters<GatewayAgentTurnServiceOptions['appendAgentPromptDump']>[0]
    signal?: AbortSignal
  }
  const pendingPromptDumps: PromptDumpJob[] = []
  let promptDumpWriter: Promise<void> | null = null

  function startNextPromptDump() {
    if (promptDumpWriter) return

    while (pendingPromptDumps.length > 0) {
      const next = pendingPromptDumps.shift()
      if (!next || next.signal?.aborted) continue

      try {
        promptDumpWriter = Promise.resolve(options.appendAgentPromptDump(next.payload))
          .catch(() => undefined)
          .then(() => {
            promptDumpWriter = null
            startNextPromptDump()
          })
        return
      } catch {
        // Keep a diagnostic write failure isolated from the agent turn, then
        // advance the bounded queue.
      }
    }
  }

  function queuePromptDump(
    payload: Parameters<GatewayAgentTurnServiceOptions['appendAgentPromptDump']>[0],
    signal?: AbortSignal,
  ) {
    if (signal?.aborted) return Promise.resolve()
    // Preserve arrival order for normal diagnostic writes, but cap the
    // retained work. Dropping a later debug capture is safer than retaining
    // unbounded prompt text or delaying a real Gateway request.
    if (pendingPromptDumps.length < maxPendingPromptDumps) {
      pendingPromptDumps.push({ payload, signal })
      startNextPromptDump()
    }

    // One microtask lets a newly started append expose a synchronous abort,
    // while intentionally keeping its disk completion off the turn path.
    return Promise.resolve()
  }

  async function runGatewayAgentTurnForStream(
    body: Record<string, unknown>,
    streamObserverId: string,
    signal: AbortSignal,
    routeOptions: { route: string; note: string },
  ): Promise<Record<string, unknown>> {
    const turnStartedAt = options.now?.() ?? performance.now()
    let lastElapsedMs = 0
    const elapsedMs = () => {
      const nextElapsedMs = Math.max(0, Math.round((options.now?.() ?? performance.now()) - turnStartedAt))
      lastElapsedMs = Math.max(lastElapsedMs, nextElapsedMs)
      return lastElapsedMs
    }
    const agent = typeof body.agent === 'string' ? body.agent.trim() : ''
    const rawMessage = typeof body.message === 'string' ? body.message : ''
    const intentMessage = typeof body.intentMessage === 'string' ? body.intentMessage : rawMessage
    const requestedSessionKey = typeof body.sessionKey === 'string' ? body.sessionKey.trim() : undefined
    const requestedThinking = typeof body.thinking === 'string' ? body.thinking as AgentTurnThinkingLevel : 'low'
    const requestedTimeoutSeconds = typeof body.timeoutSeconds === 'number' ? body.timeoutSeconds : undefined
    const requestedFastMode = body.fastMode
    const requestedAttachments = Array.isArray(body.attachments) ? body.attachments : undefined

    const trafficGate = options.trafficGate?.()
    if (trafficGate && !trafficGate.messageTrafficAllowed) {
      const message = trafficGate.blockMessage
        || 'Automnia credits are unavailable. Restore the credit balance before sending another message.'
      return {
        ok: false,
        reply: message,
        stdout: '',
        stderr: message,
        code: 402,
        failureKind: 'insufficient_credits',
        runtimeTransport: 'gateway-chat',
      }
    }

    if (!options.isValidAgentId(agent) || options.isRetiredAgentId(agent)) {
      throw new Error('Invalid or retired agent id.')
    }
    const streamObserver = options.streamObserver(streamObserverId)
    const emitGatewayStage = (text: string, phase = 'recovery', extra: Record<string, unknown> = {}) => {
      streamObserver?.emit('progress', {
        transport: 'gateway-chat',
        liveTokens: true,
        text,
        agent,
        phase,
        elapsedMs: elapsedMs(),
        ...(requestedSessionKey ? { sessionKey: requestedSessionKey } : {}),
        ...extra,
      })
    }

    const isClawTalkRoute = /\bclawtalk\b/i.test(routeOptions.route)
    if (isClawTalkRoute) emitGatewayStage('Checking ClawTalk runtime requirements.', 'runtime-config')
    else emitGatewayStage('Preparing Gateway runtime configuration.', 'runtime-config')
    const defaultsStartedAt = options.now?.() ?? performance.now()
    const preparedConfig = await options.ensureOpenclawAgentRunConfigDefaults(agent)
    const defaultsElapsedMs = boundedElapsedMs((options.now?.() ?? performance.now()) - defaultsStartedAt)
    // Resolve the agent's persisted sandbox policy before the first Gateway
    // dispatch on every route. Without this check, a newly created agent can
    // reach OpenClaw with its default Docker-backed sandbox, fail its first
    // message when Docker is unavailable, and only then be corrected by the
    // retry path. This projection also synchronizes the persisted model choice
    // so one config read/write pass covers both concerns.
    const sandboxPreparation = recordValue(await options.ensureAgentSandboxCompatibleWithHost(agent, preparedConfig))
    const sandboxTimings = recordValue(sandboxPreparation?.timings)
    emitGatewayStage('Gateway runtime configuration is ready.', 'runtime-config', {
      configTimingsMs: {
        defaults: defaultsElapsedMs,
        configRead: boundedElapsedMs(sandboxTimings?.configReadMs),
        projection: boundedElapsedMs(sandboxTimings?.projectionMs),
        configWrite: boundedElapsedMs(sandboxTimings?.configWriteMs),
      },
      configSnapshotReused: sandboxTimings?.configSnapshotReused === true,
    })
    if (isClawTalkRoute) {
      const runtimeConfig = await options.readOpenclawConfig()
      await options.ensureAgentRuntimeHealthPreflight(agent, runtimeConfig)
    }

    if (signal.aborted) throw gatewayChatAbortError('gateway agent run aborted before Gateway health check')
    options.startGatewayHealthMonitor()
    if (isClawTalkRoute) {
      emitGatewayStage('Checking Gateway health.', 'gateway-health')
      const gatewayReady = await options.ensureGatewayReady()
      if (signal.aborted) throw gatewayChatAbortError('gateway agent run aborted before Gateway dispatch')
      if (!gatewayReady) throw new Error(`gateway not healthy on port ${options.gatewayHttpPort}`)
    }
    if (signal.aborted) throw gatewayChatAbortError('gateway agent run aborted before Gateway dispatch')

    const intentText = intentMessage.trim() || rawMessage
    emitGatewayStage('Preparing Gateway chat context.', 'turn-context')
    const clawTalkSetupIntent = options.isClawTalkSetupIntentMessage(intentText)
    const clawTalkIntent = clawTalkSetupIntent || options.isClawTalkIntentMessage(intentText)
    let agentPrimaryModelId = options.readAgentPrimaryModelIdSync(agent)
    const effectiveThinking = options.thinkingForOpenClawRuntimeModel(
      agentPrimaryModelId,
      clawTalkIntent ? 'off' : requestedThinking,
    )
    emitGatewayStage('Resolving agent workspace.', 'workspace')
    const [effectiveFastMode, configuredTimeoutSeconds, context] = await Promise.all([
      options.resolveEffectiveAgentFastMode(agent, requestedFastMode),
      options.resolveEffectiveAgentWorkTimeoutSeconds(agent, requestedTimeoutSeconds),
      options.resolveAgentRunContext(agent),
    ])
    const policyTimeoutSeconds = Math.max(
      configuredTimeoutSeconds,
      options.openClawAgentTurnTimeoutFloorSeconds,
    )
    const effectiveTimeoutSeconds = policyTimeoutSeconds
    const sessionScope = options.agentTurnSessionScope(agent, requestedSessionKey)
    const explicitFreshSession = /^\s*\/new\b/i.test(rawMessage)
    // Compact prompts must not erase the conversation on every Gemini turn.
    // Explicit /new and the recovery paths below own session resets.
    const wantsFreshSession = explicitFreshSession
    const cleanedMessage = explicitFreshSession ? rawMessage.replace(/^\s*\/new\b\s*/i, '') : rawMessage
    const filenameResolution = await options.resolveFilenameHintsForMessage(cleanedMessage, context.executionWorkspace)
    let effectiveMessage = filenameResolution.message
    if (clawTalkIntent) effectiveMessage = options.buildClawTalkRuntimeInstruction(effectiveMessage, clawTalkSetupIntent)
    const previousSessionId = options.agentTurnSessions.get(sessionScope)
    let sessionId = wantsFreshSession ? randomUUID() : previousSessionId || randomUUID()
    const isFreshSession = wantsFreshSession || !options.agentTurnSessions.has(sessionScope)
    if (wantsFreshSession && previousSessionId) options.deleteProviderConversationHistory(previousSessionId)
    options.agentTurnSessions.set(sessionScope, sessionId)

    emitGatewayStage('Preparing Gateway chat message.', 'message')
    const configuredAgentName = context.agentName?.trim()
      || (await options.getPartyMembers?.()
        .then((party) => party.find((member) => member.id === agent)?.name?.trim())
        .catch(() => undefined))
    const agentName = configuredAgentName || agent
    const identityLine = configuredAgentName ? `You are ${configuredAgentName} (${agent}).` : `You are ${agent}.`
    const enforcedMessage = [
      identityLine,
      'Do not claim to be any other person or agent.',
      'If any prior persona conflicts with this identity, discard it now.',
      'For this chat, provide brief user-facing progress updates before substantive tool work and when your approach changes. Lead with a concrete action phrase describing the work you are starting, such as "Checking offsets 85–93 in the session", "Inspecting the test script and output", or "Running verification". Choose a specific verb that fits the actual action: checking, inspecting, reading, comparing, tracing, testing, fixing, or verifying. Avoid repetitive openings like "I will", "I’ll", "I am going to", and "Let me". Include the useful target or purpose, and briefly mention a finding when it explains a change in approach. Then perform the action, respecting permissions. Use your normal commentary/preamble channel when available. Keep updates concise, factual, and separate from the final answer. Describe planned work as planned and waiting as waiting; never imply an action has started or succeeded without evidence. Do not expose private chain-of-thought or invent progress. Simple answers do not need a progress update.',
      '',
      effectiveMessage,
    ].join('\n')
    let fullGatewayMessage: string | undefined
    const getFullGatewayMessage = () => fullGatewayMessage ||= options.composeAgentDoctrinePrompt(
      agent,
      enforcedMessage,
      context.executionWorkspace,
      context.doctrineWorkspace,
      false,
    )
    const gatewayMessage = isFreshSession
      ? getFullGatewayMessage()
      : options.composeAgentDoctrinePrompt(
          agent,
          enforcedMessage,
          context.executionWorkspace,
          context.doctrineWorkspace,
          true,
        )
    const runCwd = options.runCwdForContext(context)
    const openClawTimeoutMs = options.agentWorkTimeoutWrapperMs(effectiveTimeoutSeconds)

    await queuePromptDump({
      route: routeOptions.route,
      agent,
      sessionId,
      thinking: effectiveThinking,
      fastMode: effectiveFastMode,
      timeoutSeconds: effectiveTimeoutSeconds,
      cwd: runCwd,
      requestMessage: rawMessage,
      intentMessage,
      finalMessage: gatewayMessage,
      note: routeOptions.note,
    }, signal)

    if (signal.aborted) throw gatewayChatAbortError('gateway agent run aborted before Gateway dispatch')
    emitGatewayStage('Preparing Gateway runtime and message attachments.', 'gateway-preparation', { sessionId })
    let result = await options.runGatewayChatTurn({
      agentId: agent,
      agentName,
      message: gatewayMessage,
      attachments: requestedAttachments,
      sessionId,
      requestedSessionKey,
      freshSession: isFreshSession,
      thinking: effectiveThinking,
      fastMode: effectiveFastMode,
      timeoutMs: openClawTimeoutMs,
      cwd: runCwd,
      agentRunDefaultsReady: true,
      streamObserverId,
      signal,
      turnElapsedMs: elapsedMs,
    })
    if (signal.aborted) throw gatewayChatAbortError('gateway agent run aborted after Gateway dispatch')

    // A Gateway run can complete successfully at the transport layer while
    // returning no visible assistant message (for example after a stale or
    // partially persisted conversation transcript). Recover once with a
    // fresh session only when no tool activity occurred. Accepted/uncertain
    // dispatch errors and runs with tool activity are never replayed here.
    if (isGatewayNoReplyResult(result) && !signal.aborted) {
      const staleSessionId = sessionId
      sessionId = randomUUID()
      emitGatewayStage('Resetting the conversation and retrying for a visible reply.', 'recovery', { sessionId, retry: 'no-visible-reply' })
      await queuePromptDump({
        route: routeOptions.route,
        agent,
        sessionId,
        thinking: effectiveThinking,
        fastMode: effectiveFastMode,
        timeoutSeconds: effectiveTimeoutSeconds,
        cwd: runCwd,
        requestMessage: rawMessage,
        intentMessage,
        finalMessage: getFullGatewayMessage(),
        note: `${routeOptions.note}; no visible Gateway reply retry using a fresh session`,
      }, signal)
      if (signal.aborted) throw gatewayChatAbortError('gateway agent run aborted before no-reply recovery')
      options.deleteProviderConversationHistory(staleSessionId)
      options.agentTurnSessions.set(sessionScope, sessionId)
      result = await options.runGatewayChatTurn({
        agentId: agent,
        agentName,
        message: getFullGatewayMessage(),
        attachments: requestedAttachments,
        sessionId,
        requestedSessionKey,
        freshSession: true,
        thinking: effectiveThinking,
        fastMode: effectiveFastMode,
        timeoutMs: openClawTimeoutMs,
        cwd: runCwd,
        streamObserverId,
        signal,
        turnElapsedMs: elapsedMs,
      })
    }

    // A stale persisted Cloud Run origin, a just-switched account, or a
    // recently refreshed entitlement can leave one Gateway request using old
    // billing/auth state. Reconcile once and retry in a fresh session so a
    // transient relay 401/402 does not strand the operator. The traffic gate
    // remains authoritative: credits-only accounts still stop explicitly at
    // zero instead of bypassing the hosted route.
    const hostedBillingFailure = isHostedBillingOrAuthFailure(result, agentPrimaryModelId)
    const billingRetryIsSafe = canSafelyReplayGatewayTurn(result)
    if (hostedBillingFailure && !signal.aborted && options.reconcileBillingAccess && !billingRetryIsSafe) {
      emitGatewayStage(
        'Gateway returned a billing or authentication error after a run whose tool effects cannot be ruled out. Automatic replay was stopped.',
        'recovery',
        { retry: 'billing-access-recovery-suppressed', reason: 'tool-activity-or-incomplete-event-stream' },
      )
    }
    if (
      hostedBillingFailure
      && billingRetryIsSafe
      && !signal.aborted
      && options.reconcileBillingAccess
    ) {
      emitGatewayStage('Refreshing Automnia billing access and retrying once.', 'recovery', { retry: 'billing-access-recovery' })
      const reconciled = await options.reconcileBillingAccess().catch(() => false)
      const refreshedGate = options.trafficGate?.()
      if (refreshedGate && !refreshedGate.messageTrafficAllowed) {
        const message = refreshedGate.blockMessage
          || 'Automnia credits are unavailable. Restore the credit balance before sending another message.'
        result = { stdout: '', stderr: message, code: 402 }
      } else if (reconciled && !signal.aborted) {
        const staleSessionId = sessionId
        sessionId = randomUUID()
        agentPrimaryModelId = options.readAgentPrimaryModelIdSync(agent)
        emitGatewayStage('Retrying your message on the refreshed billing route.', 'recovery', { sessionId, retry: 'billing-access-recovery' })
        await queuePromptDump({
          route: routeOptions.route,
          agent,
          sessionId,
          thinking: effectiveThinking,
          fastMode: effectiveFastMode,
          timeoutSeconds: effectiveTimeoutSeconds,
          cwd: runCwd,
          requestMessage: rawMessage,
          intentMessage,
          finalMessage: getFullGatewayMessage(),
          note: `${routeOptions.note}; billing/auth recovery retry using a fresh Gateway session`,
        }, signal)
        if (signal.aborted) throw gatewayChatAbortError('gateway agent run aborted before billing recovery')
        options.deleteProviderConversationHistory(staleSessionId)
        options.agentTurnSessions.set(sessionScope, sessionId)
        result = await options.runGatewayChatTurn({
          agentId: agent,
          agentName,
          message: getFullGatewayMessage(),
          attachments: requestedAttachments,
          sessionId,
          requestedSessionKey,
          freshSession: true,
          thinking: effectiveThinking,
          fastMode: effectiveFastMode,
          timeoutMs: openClawTimeoutMs,
          cwd: runCwd,
          streamObserverId,
          signal,
          turnElapsedMs: elapsedMs,
        })
      }
    }
    const staleCodexSessionFailure = isClawTalkRoute && !signal.aborted && isStaleCodexSessionGenerationFailure(result)
    const staleCodexRetryIsSafe = canSafelyReplayGatewayTurn(result)
    if (staleCodexSessionFailure && !staleCodexRetryIsSafe) {
      emitGatewayStage(
        'Gateway reported a stale Codex session after a run whose tool effects cannot be ruled out. Automatic replay was stopped.',
        'recovery',
        { retry: 'stale-codex-session-suppressed', reason: 'tool-activity-or-incomplete-event-stream' },
      )
    }
    if (staleCodexSessionFailure && staleCodexRetryIsSafe) {
      const staleSessionId = sessionId
      sessionId = randomUUID()
      emitGatewayStage('Resetting a stale Codex session and retrying your message once.', 'recovery', { sessionId, retry: 'stale-codex-session' })
      await queuePromptDump({
        route: routeOptions.route,
        agent,
        sessionId,
        thinking: effectiveThinking,
        fastMode: effectiveFastMode,
        timeoutSeconds: effectiveTimeoutSeconds,
        cwd: runCwd,
        requestMessage: rawMessage,
        intentMessage,
        finalMessage: getFullGatewayMessage(),
        note: `${routeOptions.note}; stale Codex session retry using a fresh Gateway session`,
      }, signal)
      if (signal.aborted) throw gatewayChatAbortError('gateway agent run aborted before stale-session recovery')
      options.deleteProviderConversationHistory(staleSessionId)
      options.agentTurnSessions.set(sessionScope, sessionId)
      result = await options.runGatewayChatTurn({
        agentId: agent,
        agentName,
        message: getFullGatewayMessage(),
        attachments: requestedAttachments,
        sessionId,
        requestedSessionKey,
        freshSession: true,
        thinking: effectiveThinking,
        fastMode: effectiveFastMode,
        timeoutMs: openClawTimeoutMs,
        cwd: runCwd,
        streamObserverId,
        signal,
        turnElapsedMs: elapsedMs,
      })
    }
    if (signal.aborted) throw gatewayChatAbortError('gateway agent run aborted during recovery')
    let reply = options.extractAgentReply(result.stdout, result.stderr)
    if (isContextOverflowResult(result, reply) && !signal.aborted) {
      const recoveryMessage = buildContextOverflowContinuationPrompt(getFullGatewayMessage(), effectiveMessage)
      let compactedInPlace = false

      // Prefer OpenClaw's native compactor so the model keeps its durable
      // session and the failed request is summarized instead of replayed.
      if (options.compactGatewayChatSession) {
        emitGatewayStage('Compacting context and continuing your request.', 'recovery', { sessionId, retry: 'context-compaction' })
        const compaction = await options.compactGatewayChatSession({
          agentId: agent,
          sessionId,
          requestedSessionKey,
          signal,
        }).catch(() => null)
        if (compaction?.ok && compaction.compacted && !signal.aborted) {
          compactedInPlace = true
          await queuePromptDump({
            route: routeOptions.route, agent, sessionId, thinking: effectiveThinking,
            fastMode: effectiveFastMode, timeoutSeconds: effectiveTimeoutSeconds,
            cwd: runCwd, requestMessage: rawMessage, intentMessage,
            finalMessage: recoveryMessage,
            note: `${routeOptions.note}; native Gateway session compaction recovery`,
          }, signal)
          if (signal.aborted) throw gatewayChatAbortError('gateway agent run aborted before context compaction recovery')
          result = await options.runGatewayChatTurn({
            agentId: agent, agentName, message: recoveryMessage,
            attachments: requestedAttachments, sessionId, requestedSessionKey,
            freshSession: false, thinking: effectiveThinking, fastMode: effectiveFastMode,
            timeoutMs: openClawTimeoutMs, cwd: runCwd, streamObserverId, signal,
            turnElapsedMs: elapsedMs,
          })
          reply = options.extractAgentReply(result.stdout, result.stderr)
          if (reply) streamObserver?.emit('delta', { text: reply, replace: true, transport: 'gateway-chat' })
        }
      }

      // If native compaction is unavailable, reports a no-op, or the compacted
      // session still cannot accept the continuation, isolate the request in a
      // bounded fresh session as the final one-time recovery.
      const freshSessionRecoveryRequired = !compactedInPlace || isContextOverflowResult(result, reply)
      const freshSessionRecoveryIsSafe = canSafelyReplayGatewayTurn(result)
      if (freshSessionRecoveryRequired && freshSessionRecoveryIsSafe) {
        const staleSessionId = sessionId
        sessionId = randomUUID()
        emitGatewayStage('Resetting the conversation and continuing your request.', 'recovery', { sessionId, retry: 'context-overflow' })
        await queuePromptDump({
          route: routeOptions.route, agent, sessionId, thinking: effectiveThinking,
          fastMode: effectiveFastMode, timeoutSeconds: effectiveTimeoutSeconds,
          cwd: runCwd, requestMessage: rawMessage, intentMessage,
          finalMessage: recoveryMessage,
          note: `${routeOptions.note}; bounded fresh-session context overflow recovery`,
        }, signal)
        if (signal.aborted) throw gatewayChatAbortError('gateway agent run aborted before context recovery')
        options.deleteProviderConversationHistory(staleSessionId)
        options.agentTurnSessions.set(sessionScope, sessionId)
        result = await options.runGatewayChatTurn({
          agentId: agent, agentName, message: recoveryMessage,
          attachments: requestedAttachments, sessionId, requestedSessionKey,
          freshSession: true, thinking: effectiveThinking, fastMode: effectiveFastMode,
          timeoutMs: openClawTimeoutMs, cwd: runCwd, streamObserverId, signal,
          turnElapsedMs: elapsedMs,
        })
        reply = options.extractAgentReply(result.stdout, result.stderr)
        if (reply) streamObserver?.emit('delta', { text: reply, replace: true, transport: 'gateway-chat' })
      } else if (freshSessionRecoveryRequired && !signal.aborted) {
        emitGatewayStage(
          'Context recovery was stopped because the Gateway receipt cannot prove that no tool effects occurred. Review the run before retrying.',
          'recovery',
          { retry: 'context-overflow-recovery-suppressed', reason: 'tool-activity-or-incomplete-event-stream' },
        )
      }
    }
    if (signal.aborted) throw gatewayChatAbortError('gateway agent run aborted during context recovery')
    let incompleteToolAction = false
    if (
      /^automnia-cloud\//i.test(agentPrimaryModelId)
      && isPromiseOnlyToolReply(intentText, reply)
      && canSafelyContinueWithoutRepeatingAction(result)
    ) {
      const continuation = 'Continue the user’s original request now. Your last reply only described an intended next step. Perform the work already authorized by the user using available tools, while respecting all stated restrictions. If a necessary tool or permission is unavailable, explain the blocker instead of claiming the action occurred.'
      emitGatewayStage('Continuing the requested work.', 'recovery', { retry: 'promise-only-response' })
      await queuePromptDump({
        route: routeOptions.route, agent, sessionId, thinking: effectiveThinking,
        fastMode: effectiveFastMode, timeoutSeconds: effectiveTimeoutSeconds,
        cwd: runCwd, requestMessage: rawMessage, intentMessage,
        finalMessage: continuation,
        note: `${routeOptions.note}; continue a promise-only response without replaying the original request`,
      }, signal)
      if (signal.aborted) throw gatewayChatAbortError('gateway agent run aborted before continuing the request')
      result = await options.runGatewayChatTurn({
        agentId: agent, agentName, message: continuation,
        sessionId, requestedSessionKey, freshSession: false,
        thinking: effectiveThinking, fastMode: effectiveFastMode,
        timeoutMs: openClawTimeoutMs, cwd: runCwd, streamObserverId, signal,
        turnElapsedMs: elapsedMs,
      })
      if (signal.aborted) throw gatewayChatAbortError('gateway agent run aborted while continuing the request')
      reply = options.extractAgentReply(result.stdout, result.stderr)
      if (isPromiseOnlyToolReply(intentText, reply) && canSafelyContinueWithoutRepeatingAction(result)) {
        incompleteToolAction = true
        reply = `${reply}\n\nNo tool action was recorded, so the requested work has not been completed.`
      }
      if (reply) streamObserver?.emit('delta', { text: reply, replace: true, transport: 'gateway-chat' })
    }
    const contextOverflow = isContextOverflowResult(result, reply)
    const ok = result.code === 0 && !contextOverflow && !incompleteToolAction
    const missingFinalAnswer = result.code !== 0 && /without a visible assistant transcript/i.test(result.stderr)
    return {
      ok,
      reply: missingFinalAnswer
        ? 'The agent finished without returning a final answer. Review its activity before retrying.'
        : reply || (ok ? 'No response returned.' : result.stderr || 'Agent turn failed.'),
      stdout: result.stdout,
      stderr: result.stderr,
      code: contextOverflow || incompleteToolAction ? (result.code || 1) : result.code,
      ...(contextOverflow ? { failureKind: 'context_overflow' } : incompleteToolAction ? { failureKind: 'unknown' } : {}),
      modelId: agentPrimaryModelId,
      runtimeTransport: 'gateway-chat',
      sessionId,
      sessionKey: requestedSessionKey,
      streaming: { transport: 'gateway-chat', liveTokens: true, buffered: false },
    }
  }

  return { runGatewayAgentTurnForStream }
}

export type GatewayAgentTurnService = ReturnType<typeof createGatewayAgentTurnService>
