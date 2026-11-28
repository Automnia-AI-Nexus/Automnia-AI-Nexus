import assert from 'node:assert/strict'
import test from 'node:test'
import { createGatewayAgentTurnService, type GatewayAgentTurnServiceOptions } from '../server/services/agents/gatewayAgentTurnService'

test('independent agent speed and timeout settings resolve concurrently before dispatch', async () => {
  let releaseFastMode!: () => void
  const fastModeGate = new Promise<void>((resolve) => { releaseFastMode = resolve })
  let timeoutStarted = false
  const ensuredAgentIds: string[] = []
  let captured: { fastMode?: string; timeoutMs: number } | undefined
  const options: GatewayAgentTurnServiceOptions = {
    gatewayHttpPort: 18789, openClawAgentTurnTimeoutFloorSeconds: 60,
    isValidAgentId: () => true, isRetiredAgentId: () => false, streamObserver: () => null,
    ensureOpenclawAgentRunConfigDefaults: async (agentId) => { if (agentId) ensuredAgentIds.push(agentId) }, readOpenclawConfig: async () => ({}),
    ensureAgentRuntimeHealthPreflight: async () => undefined, ensureAgentSandboxCompatibleWithHost: async () => undefined,
    startGatewayHealthMonitor: () => undefined, ensureGatewayRunning: async () => undefined, isGatewayHealthy: async () => true,
    isClawTalkSetupIntentMessage: () => false, isClawTalkIntentMessage: () => false,
    buildClawTalkRuntimeInstruction: (message) => message, readAgentPrimaryModelIdSync: () => 'provider/model',
    isGoogleGeminiModelId: () => false, thinkingForOpenClawRuntimeModel: (_model, thinking) => thinking,
    resolveEffectiveAgentFastMode: async () => { await fastModeGate; return 'on' },
    resolveEffectiveAgentWorkTimeoutSeconds: async () => { timeoutStarted = true; return 90 },
    resolveAgentRunContext: async () => ({ executionWorkspace: 'C:/workspace', doctrineWorkspace: 'C:/workspace' }),
    agentTurnSessionScope: (agent, key) => `${agent}:${key}`, agentTurnSessions: new Map(),
    deleteProviderConversationHistory: () => undefined, resolveFilenameHintsForMessage: async (message) => ({ message }),
    getPartyMembers: async () => [{ id: 'agent', name: 'Agent' }], composeAgentDoctrinePrompt: (_agent, message) => message,
    runCwdForContext: (context) => context.executionWorkspace, agentWorkTimeoutWrapperMs: (seconds) => seconds * 1000,
    appendAgentPromptDump: async () => undefined,
    runGatewayChatTurn: async (params) => { captured = params; return { stdout: 'done', stderr: '', code: 0 } },
    extractAgentReply: (stdout) => stdout,
  }
  const turn = createGatewayAgentTurnService(options).runGatewayAgentTurnForStream({
    agent: 'agent', message: 'Do the work',
  }, 'observer', new AbortController().signal, { route: 'test', note: 'test' })
  await new Promise((resolve) => setImmediate(resolve))
  try { assert.equal(timeoutStarted, true, 'timeout lookup should start while fast-mode lookup is pending') }
  finally { releaseFastMode() }
  assert.equal((await turn).ok, true)
  assert.deepEqual(ensuredAgentIds, ['agent'], 'the agent-turn layer repairs defaults for the selected agent before Gateway dispatch')
  assert.equal(captured?.fastMode, 'on')
  assert.equal(captured?.timeoutMs, 90_000)
})
