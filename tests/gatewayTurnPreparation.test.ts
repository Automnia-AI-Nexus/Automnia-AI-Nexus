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

function createTurnOptions(overrides: Partial<GatewayAgentTurnServiceOptions> = {}): GatewayAgentTurnServiceOptions {
  return {
    gatewayHttpPort: 18789,
    openClawAgentTurnTimeoutFloorSeconds: 60,
    isValidAgentId: () => true,
    isRetiredAgentId: () => false,
    streamObserver: () => null,
    ensureOpenclawAgentRunConfigDefaults: async () => undefined,
    readOpenclawConfig: async () => ({}),
    ensureAgentRuntimeHealthPreflight: async () => undefined,
    ensureAgentSandboxCompatibleWithHost: async () => undefined,
    startGatewayHealthMonitor: () => undefined,
    ensureGatewayRunning: async () => undefined,
    isGatewayHealthy: async () => true,
    isClawTalkSetupIntentMessage: () => false,
    isClawTalkIntentMessage: () => false,
    buildClawTalkRuntimeInstruction: (message) => message,
    readAgentPrimaryModelIdSync: () => 'provider/model',
    isGoogleGeminiModelId: () => false,
    thinkingForOpenClawRuntimeModel: (_model, thinking) => thinking,
    resolveEffectiveAgentFastMode: async () => 'auto',
    resolveEffectiveAgentWorkTimeoutSeconds: async () => 60,
    resolveAgentRunContext: async () => ({
      executionWorkspace: 'C:/workspace',
      doctrineWorkspace: 'C:/workspace/.openclaw/agents/agent',
      agentName: 'Ada',
    }),
    agentTurnSessionScope: (agent, key) => `${agent}:${key || 'default'}`,
    agentTurnSessions: new Map(),
    deleteProviderConversationHistory: () => undefined,
    getPartyMembers: async () => [{ id: 'agent', name: 'Ada' }],
    resolveFilenameHintsForMessage: async (message) => ({ message }),
    composeAgentDoctrinePrompt: (_agent, message) => message,
    runCwdForContext: (context) => context.executionWorkspace,
    agentWorkTimeoutWrapperMs: (seconds) => seconds * 1_000,
    appendAgentPromptDump: async () => undefined,
    runGatewayChatTurn: async () => ({ stdout: 'done', stderr: '', code: 0 }),
    extractAgentReply: (stdout) => stdout,
    ...overrides,
  }
}

function runTurn(
  service: ReturnType<typeof createGatewayAgentTurnService>,
  sessionKey: string,
  signal = new AbortController().signal,
) {
  return service.runGatewayAgentTurnForStream({
    agent: 'agent',
    message: 'Do the work',
    sessionKey,
  }, 'observer', signal, { route: 'test', note: 'test' })
}

test('run context name avoids a party-roster read and passes the prepared-defaults receipt to Gateway', async () => {
  let partyReads = 0
  let gatewayParams: Record<string, unknown> | undefined
  const service = createGatewayAgentTurnService(createTurnOptions({
    getPartyMembers: async () => {
      partyReads += 1
      return [{ id: 'agent', name: 'Ada' }]
    },
    runGatewayChatTurn: async (params) => {
      gatewayParams = params
      return { stdout: 'done', stderr: '', code: 0 }
    },
  }))

  await runTurn(service, 'prepared-name')

  assert.equal(partyReads, 0)
  assert.equal(gatewayParams?.agentName, 'Ada')
  assert.equal(gatewayParams?.agentRunDefaultsReady, true)
})

test('turn preparation publishes bounded monotonic phase timing without prompt content', async () => {
  const progress: Array<Record<string, unknown>> = []
  let clock = 100
  const service = createGatewayAgentTurnService(createTurnOptions({
    now: () => {
      clock += 17
      return clock
    },
    streamObserver: () => ({
      emit: (event, data) => {
        if (event === 'progress') progress.push(data)
      },
    }),
  }))

  await runTurn(service, 'timings')

  assert.deepEqual(progress.map((entry) => entry.phase), [
    'runtime-config', 'turn-context', 'workspace', 'message', 'dispatch',
  ])
  const elapsed = progress.map((entry) => entry.elapsedMs)
  assert.equal(elapsed.every((value) => typeof value === 'number' && value >= 0), true)
  assert.deepEqual([...elapsed].sort((left, right) => Number(left) - Number(right)), elapsed)
  assert.equal(progress.some((entry) => JSON.stringify(entry).includes('Do the work')), false)
})

test('slow diagnostic prompt dumps neither serialize dispatch nor retain an unbounded burst', async () => {
  let releaseFirstDump!: () => void
  const firstDumpGate = new Promise<void>((resolve) => { releaseFirstDump = resolve })
  let dumpStarts = 0
  let gatewayCalls = 0
  const service = createGatewayAgentTurnService(createTurnOptions({
    appendAgentPromptDump: async () => {
      dumpStarts += 1
      if (dumpStarts === 1) await firstDumpGate
    },
    runGatewayChatTurn: async () => {
      gatewayCalls += 1
      return { stdout: 'done', stderr: '', code: 0 }
    },
  }))

  const turns = Array.from({ length: 26 }, (_, index) => runTurn(service, `burst-${index}`))
  const results = await Promise.all(turns)

  assert.equal(gatewayCalls, 26, 'diagnostic disk I/O must not delay any real Gateway dispatch')
  assert.equal(dumpStarts, 1, 'only the first held write should have started before it is released')
  assert.equal(results.every((result) => result.ok === true), true)

  releaseFirstDump()
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(dumpStarts, 25, 'the bounded queue retains 24 later captures and drops the overflow')
})

test('an aborted queued prompt capture is skipped and never blocks a later dispatch', async () => {
  let releaseFirstDump!: () => void
  const firstDumpGate = new Promise<void>((resolve) => { releaseFirstDump = resolve })
  let dumpStarts = 0
  let gatewayCalls = 0
  const service = createGatewayAgentTurnService(createTurnOptions({
    appendAgentPromptDump: async () => {
      dumpStarts += 1
      if (dumpStarts === 1) await firstDumpGate
    },
    runGatewayChatTurn: async () => {
      gatewayCalls += 1
      return { stdout: 'done', stderr: '', code: 0 }
    },
  }))
  const cancelled = new AbortController()

  const first = runTurn(service, 'held')
  const aborted = runTurn(service, 'cancelled', cancelled.signal)
  cancelled.abort()
  const later = runTurn(service, 'later')

  await first
  await assert.rejects(aborted, { name: 'AbortError' })
  await later
  assert.equal(gatewayCalls, 2)

  releaseFirstDump()
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(dumpStarts, 2, 'the canceled capture is removed before the writer reaches it')
})
