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
    startGatewayHealthMonitor: () => undefined, ensureGatewayReady: async () => true,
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

test('turn preparation reuses the defaults config snapshot and reports redacted config timings', async () => {
  const preparedConfig = { credentials: { token: 'private-config-marker' } }
  const progress: Array<Record<string, unknown>> = []
  let sandboxConfig: unknown
  let configReads = 0
  let clock = 0
  const service = createGatewayAgentTurnService(createTurnOptions({
    now: () => { clock += 5; return clock },
    streamObserver: () => ({
      emit: (event, data) => { if (event === 'progress') progress.push(data) },
    }),
    ensureOpenclawAgentRunConfigDefaults: async () => preparedConfig,
    readOpenclawConfig: async () => { configReads += 1; return {} },
    ensureAgentSandboxCompatibleWithHost: async (_agentId, config) => {
      sandboxConfig = config
      return {
        changed: false,
        timings: {
          configReadMs: 0,
          projectionMs: 7,
          configWriteMs: 0,
          configSnapshotReused: true,
        },
      }
    },
  }))

  await runTurn(service, 'config-snapshot')

  assert.strictEqual(sandboxConfig, preparedConfig)
  assert.equal(configReads, 0, 'normal turns should not read OpenClaw config again after defaults preparation')
  const completed = progress.find((entry) => entry.text === 'Gateway runtime configuration is ready.')
  assert.deepEqual(completed?.configTimingsMs, {
    defaults: 5,
    configRead: 0,
    projection: 7,
    configWrite: 0,
  })
  assert.equal(completed?.configSnapshotReused, true)
  assert.equal(JSON.stringify(progress).includes('private-config-marker'), false)
})

test('ClawTalk health preflight reads the current config after sandbox projection', async () => {
  const preparedConfig = { revision: 'turn-start' }
  const currentConfig = { revision: 'after-projection' }
  const calls: string[] = []
  let preflightConfig: unknown
  const service = createGatewayAgentTurnService(createTurnOptions({
    ensureOpenclawAgentRunConfigDefaults: async () => { calls.push('defaults'); return preparedConfig },
    ensureAgentSandboxCompatibleWithHost: async (_agentId, config) => {
      calls.push('sandbox')
      assert.strictEqual(config, preparedConfig)
      return { changed: false }
    },
    readOpenclawConfig: async () => { calls.push('read-current-config'); return currentConfig },
    ensureAgentRuntimeHealthPreflight: async (_agentId, config) => {
      calls.push('preflight')
      preflightConfig = config
    },
    startGatewayHealthMonitor: () => { calls.push('monitor') },
    ensureGatewayReady: async () => { calls.push('ready'); return true },
  }))

  await runTurn(service, 'clawtalk-current-config', undefined, 'ClawTalk')

  assert.strictEqual(preflightConfig, currentConfig)
  assert.deepEqual(calls.slice(0, 6), [
    'defaults', 'sandbox', 'read-current-config', 'preflight', 'monitor', 'ready',
  ])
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
    ensureGatewayReady: async () => true,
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
  route = 'test',
) {
  return service.runGatewayAgentTurnForStream({
    agent: 'agent',
    message: 'Do the work',
    sessionKey,
  }, 'observer', signal, { route, note: 'test' })
}

test('a completed tool run without a final answer reports the missing answer clearly', async () => {
  let calls = 0
  const service = createGatewayAgentTurnService(createTurnOptions({
    runGatewayChatTurn: async () => {
      calls++
      return {
        stdout: JSON.stringify({ status: 'error', text: '', toolEventCount: 1, eventStreamMayBeIncomplete: false }),
        stderr: 'Gateway completed run without a visible assistant transcript.',
        code: 1,
      }
    },
    // The control-plane extractor falls back to the receipt's status here.
    extractAgentReply: () => 'error',
  }))
  const result = await runTurn(service, 'missing-final-answer')
  assert.equal(calls, 1)
  assert.equal(result.ok, false)
  assert.match(result.reply, /without (?:returning )?a final (?:answer|response)/i)
})

for (const failure of [
  {
    label: 'billing recovery',
    modelId: 'automnia-cloud/model',
    route: 'test',
    text: 'Automnia Cloud returned an authentication error.',
    retry: 'billing-access-recovery-suppressed',
    reconcile: true,
  },
  {
    label: 'stale-session recovery',
    modelId: 'openai-codex/model',
    route: 'ClawTalk',
    text: 'Codex session generation is no longer current.',
    retry: 'stale-codex-session-suppressed',
    reconcile: false,
  },
  {
    label: 'context-overflow recovery',
    modelId: 'provider/model',
    route: 'test',
    text: 'context_length_exceeded',
    retry: 'context-overflow-recovery-suppressed',
    reconcile: false,
  },
]) {
  for (const delivery of [
    { label: 'tool activity', toolEventCount: 1, eventStreamMayBeIncomplete: false },
    { label: 'an incomplete event stream', toolEventCount: 0, eventStreamMayBeIncomplete: true },
    { label: 'a missing terminal receipt', toolEventCount: undefined, eventStreamMayBeIncomplete: undefined },
  ]) {
    test(`${failure.label} does not replay after ${delivery.label}`, async () => {
      const progress: Array<Record<string, unknown>> = []
      let gatewayCalls = 0
      let billingReconciliations = 0
      const service = createGatewayAgentTurnService(createTurnOptions({
        readAgentPrimaryModelIdSync: () => failure.modelId,
        ...(failure.reconcile
          ? { reconcileBillingAccess: async () => { billingReconciliations += 1; return true } }
          : {}),
        streamObserver: () => ({ emit: (_event, data) => progress.push(data) }),
        runGatewayChatTurn: async () => {
          gatewayCalls += 1
          return {
            stdout: JSON.stringify({
              text: '',
              ...(delivery.toolEventCount === undefined ? {} : { toolEventCount: delivery.toolEventCount }),
              ...(delivery.eventStreamMayBeIncomplete === undefined
                ? {}
                : { eventStreamMayBeIncomplete: delivery.eventStreamMayBeIncomplete }),
            }),
            stderr: failure.text,
            code: failure.text === 'Automnia Cloud returned an authentication error.' ? 401 : 1,
          }
        },
        extractAgentReply: (_stdout, stderr) => stderr,
      }))

      const result = await runTurn(service, `unsafe-${failure.label}-${delivery.label}`, undefined, failure.route)

      assert.equal(result.ok, false)
      assert.equal(gatewayCalls, 1, 'the accepted turn must not be dispatched again from a fresh session')
      assert.equal(billingReconciliations, 0, 'account reconciliation cannot authorize replay after an ambiguous run')
      assert.equal(progress.some((entry) => entry.retry === failure.retry), true)
    })
  }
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
    'runtime-config', 'runtime-config', 'turn-context', 'workspace', 'message', 'gateway-preparation',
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
