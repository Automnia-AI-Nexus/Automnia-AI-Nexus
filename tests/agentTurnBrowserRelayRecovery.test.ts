import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import type { Express } from 'express'
import { registerAgentTurnRoutes } from '../server/routes/agentTurnRoutes'

test('Agent Chat preserves an ambiguous browser result without probing or replaying the Gateway turn', async () => {
  const routes = new Map<string, (req: unknown, res: unknown) => unknown>()
  let runtimeCalls = 0
  let gatewayChecks = 0
  const app = {
    post: (path: string, handler: (req: unknown, res: unknown) => unknown) => routes.set(`POST ${path}`, handler),
    delete: (path: string, handler: (req: unknown, res: unknown) => unknown) => routes.set(`DELETE ${path}`, handler),
    get: () => undefined,
  }
  const options = {
    ENABLE_HOST_ACTION_SHORTCUTS: false,
    MIN_BROWSER_TIMEOUT_SECONDS: 60,
    OPENCLAW_AGENT_TURN_TIMEOUT_FLOOR_SECONDS: 30,
    OPENCLAW_TIMEOUT_RECOVERY_SECONDS: 600,
    PORT: 3811,
    agentRuntimeContextPayload: () => ({ ready: true }),
    agentTurnSessionScope: (agent: string, key?: string) => `${agent}:${key || 'default'}`,
    agentTurnSessions: new Map<string, string>(),
    agentWorkTimeoutWrapperMs: (seconds: number) => seconds * 1000,
    appendAgentDailyMemory: async () => undefined,
    appendAgentPromptDump: async () => undefined,
    buildBrowserRecoveryInstruction: (message: string) => message,
    buildClawTalkRuntimeInstruction: (message: string) => message,
    buildDoctrineSyncReport: async () => ({ attempted: false }),
    buildRuntimeTimeoutContinuationInstruction: (message: string) => message,
    checkBrowserPreflight: async () => ({ ok: true, reason: 'ready', message: 'ready' }),
    classifyFailureKind: (_message: string, fallback?: string) => fallback,
    cleanupDoctrineMirrorsAfterRun: async () => undefined,
    cleanupOpenClawSessionLocks: async () => ({ scanned: 0, removed: [], errors: [] }),
    clearAgentTurnSessions: () => ({ sessions: 0, histories: 0 }),
    compactClawTalkConsoleValue: (value: string) => value,
    compactFinalSsePayload: (payload: Record<string, unknown>) => payload,
    compactHttpJsonPayload: (payload: Record<string, unknown>) => payload,
    composeAgentDoctrinePrompt: (_agent: string, message: string) => message,
    delayMs: async () => undefined,
    detectHostActionRequest: () => null,
    emitClawTalkConsoleFrame: () => false,
    ensureAgentRuntimeHealthPreflight: async () => [],
    ensureAgentSandboxCompatibleWithHost: async () => ({ changed: false, message: '', local: { sandbox: { mode: 'off' } } }),
    ensureOpenclawAgentRunConfigDefaults: async () => undefined,
    extractAgentReply: (stdout: string) => JSON.parse(stdout).reply,
    fileExists: async () => false,
    getAgentAuthEnv: async () => undefined,
    getAgentToAgentPolicy: async () => ({ enabled: false, allow: [] }),
    getPartyMembers: async () => [{ id: 'agent-a', name: 'Agent A' }],
    hasBrowserRelayDisconnected: (value: string) => /gateway closed/i.test(value),
    hasBrowserRelayPortConflict: () => false,
    initializeSseResponse: () => undefined,
    isAgentAllowedByPolicy: () => false,
    isAgentRuntimeTimeoutResult: () => false,
    isBrowserServiceReadyOnlyReply: () => false,
    isClawTalkIntentMessage: () => false,
    isClawTalkSetupIntentMessage: () => false,
    isEmptyAgentNoResponseReply: () => false,
    isGoogleGeminiModelId: () => false,
    isHostedCreditsActive: () => false,
    isRetiredAgentId: () => false,
    isValidAgentId: () => true,
    launchChromeHost: async () => ({ ok: true, detail: '', command: '' }),
    openClawErrorResult: (error: unknown) => ({ stdout: '', stderr: String(error), code: 1 }),
    parseAgentRuntimeShortcut: () => null,
    parseDelegationIntent: () => null,
    providerConversationHistories: new Map<string, unknown>(),
    readAgentPrimaryModelIdSync: () => 'openai:gpt-test',
    readOpenclawConfig: async () => ({}),
    redactHiddenReasoningAndSecrets: (value: string) => value,
    redactSensitiveText: (value: string) => value,
    rememberClawTalkConsoleMirror: () => undefined,
    resolveAgentReference: () => null,
    resolveAgentRunContext: async () => ({ executionWorkspace: 'C:/workspace', doctrineWorkspace: 'C:/workspace/.openclaw/agents/agent-a' }),
    resolveEffectiveAgentFastMode: async () => 'auto',
    resolveEffectiveAgentWorkTimeoutSeconds: async () => 60,
    resolveFilenameHintsForMessage: async (message: string) => ({ message, notes: [] }),
    resolveGoogleGeminiArtifactTarget: () => null,
    runControlCenterAgentRuntimeTurn: async () => {
      runtimeCalls += 1
      return {
        stdout: JSON.stringify({ reply: 'The requested page change may have completed.' }),
        stderr: 'gateway closed while waiting for the browser result',
        code: 0,
      }
    },
    runCwdForContext: (context: { executionWorkspace: string }) => context.executionWorkspace,
    runtimeTimeoutResumeAdvice: () => '',
    shouldRouteBrowserIntentThroughBrowserPlugin: async () => true,
    shouldUseGoogleGeminiMinimalToolWriteRuntime: () => false,
    splitTextForSse: (value: string) => [value],
    streamProviderAgentTurn: async () => ({}),
    thinkingForOpenClawRuntimeModel: (_modelId: string, thinking: string) => thinking,
    trimTask: (value: string) => value,
    tryGoogleGeminiDirectArtifactWriteFallback: async () => null,
    tryReleaseBrowserRelayPort: async () => ({ released: false }),
    tryRestartGatewayService: async () => {
      gatewayChecks += 1
      return { restarted: true }
    },
    unwrapCanonicalApiPayload: (payload: unknown) => payload,
    withRuntimeTimeoutResumeAdvice: (reply: string) => reply,
    writeSseEvent: () => undefined,
  } as unknown as Parameters<typeof registerAgentTurnRoutes>[1]

  registerAgentTurnRoutes(app as unknown as Express, options)
  const handler = routes.get('POST /api/openclaw/agent-turn')
  assert.ok(handler)
  const response = Object.assign(new EventEmitter(), {
    writableEnded: false,
    headersSent: false,
    locals: {},
    statusCode: 0,
    status(code: number) { this.statusCode = code; return this },
    json(body: unknown) { this.writableEnded = true; this.body = body; return body },
    getHeader: () => undefined,
  })

  await handler({ body: { agent: 'agent-a', message: 'Submit the current page form.' }, get: () => '' }, response)

  const payload = response.body as { data: { ok: boolean; code: number; failureKind?: string; reply: string; stderr: string; stdout: string } }
  assert.equal(response.statusCode, 200)
  assert.equal(payload.data.ok, false)
  assert.equal(payload.data.code, 1)
  assert.equal(payload.data.failureKind, 'interrupted')
  assert.match(payload.data.stdout, /requested page change may have completed/)
  assert.match(payload.data.reply, /did not replay the request/)
  assert.match(payload.data.stderr, /gateway closed/)
  assert.equal(runtimeCalls, 1, 'Agent Chat must not resubmit an ambiguous browser action')
  assert.equal(gatewayChecks, 0, 'a Gateway health check cannot repair the browser relay')
})
