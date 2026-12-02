import assert from 'node:assert/strict'
import test from 'node:test'
import { createGatewayAgentTurnService, type GatewayAgentTurnServiceOptions } from '../server/services/agents/gatewayAgentTurnService'

for (const abortAt of ['initial-prompt-dump', 'first-result', 'retry-prompt-dump'] as const) {
  test(`cancelled Gateway turn is not replayed when cancellation occurs at ${abortAt}`, async () => {
    const controller = new AbortController()
    let calls = 0
    let dumps = 0
    const sessions = new Map([['agent:clawtalk:test', 'existing-session']])
    const deleted: string[] = []
    const options: GatewayAgentTurnServiceOptions = {
      gatewayHttpPort: 18789, openClawAgentTurnTimeoutFloorSeconds: 60,
      isValidAgentId: () => true, isRetiredAgentId: () => false, streamObserver: () => null,
      ensureOpenclawAgentRunConfigDefaults: async () => undefined, readOpenclawConfig: async () => ({}),
      ensureAgentRuntimeHealthPreflight: async () => undefined, ensureAgentSandboxCompatibleWithHost: async () => undefined,
      startGatewayHealthMonitor: () => undefined, ensureGatewayReady: async () => true,
      isClawTalkSetupIntentMessage: () => false, isClawTalkIntentMessage: () => false,
      buildClawTalkRuntimeInstruction: (message) => message, readAgentPrimaryModelIdSync: () => 'openai-codex/model',
      isGoogleGeminiModelId: () => false, thinkingForOpenClawRuntimeModel: (_model, thinking) => thinking,
      resolveEffectiveAgentFastMode: async () => 'auto', resolveEffectiveAgentWorkTimeoutSeconds: async () => 60,
      resolveAgentRunContext: async () => ({ executionWorkspace: 'C:/workspace', doctrineWorkspace: 'C:/workspace' }),
      agentTurnSessionScope: (agent, key) => `${agent}:${key}`, agentTurnSessions: sessions,
      deleteProviderConversationHistory: (id) => deleted.push(id), resolveFilenameHintsForMessage: async (message) => ({ message }),
      getPartyMembers: async () => [{ id: 'agent', name: 'Agent' }], composeAgentDoctrinePrompt: (_agent, message) => message,
      runCwdForContext: (context) => context.executionWorkspace, agentWorkTimeoutWrapperMs: (seconds) => seconds * 1000,
      appendAgentPromptDump: async () => {
        dumps += 1
        if ((abortAt === 'initial-prompt-dump' && dumps === 1) || (abortAt === 'retry-prompt-dump' && dumps === 2)) controller.abort()
      },
      runGatewayChatTurn: async () => {
        calls += 1
        if (abortAt === 'first-result') controller.abort()
        return {
          stdout: JSON.stringify({ text: '', toolEventCount: 0, eventStreamMayBeIncomplete: false }),
          stderr: 'Codex session generation is no longer current',
          code: 1,
        }
      },
      extractAgentReply: (stdout, stderr) => stdout || stderr,
    }
    const service = createGatewayAgentTurnService(options)
    await assert.rejects(service.runGatewayAgentTurnForStream({
      agent: 'agent', message: 'Do the work', sessionKey: 'clawtalk:test',
    }, 'observer', controller.signal, { route: 'clawtalk', note: 'test' }), { name: 'AbortError' })
    assert.equal(calls, abortAt === 'initial-prompt-dump' ? 0 : 1)
    assert.deepEqual(deleted, [])
    assert.equal(sessions.get('agent:clawtalk:test'), 'existing-session')
  })
}
