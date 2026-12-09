import assert from 'node:assert/strict'
import test from 'node:test'

import { createGatewayAgentTurnService, type GatewayAgentTurnServiceOptions } from '../server/services/agents/gatewayAgentTurnService'

type Receipt = { text: string; possibleActionEventCount?: number; eventStreamMayBeIncomplete?: boolean }

function createHarness(receipts: Receipt[], model = 'automnia-cloud/gemini-4-hydrogen') {
  const turns: Array<Parameters<GatewayAgentTurnServiceOptions['runGatewayChatTurn']>[0]> = []
  const events: Array<{ event: string; data: Record<string, unknown> }> = []
  const service = createGatewayAgentTurnService({
    gatewayHttpPort: 18789,
    openClawAgentTurnTimeoutFloorSeconds: 60,
    isValidAgentId: () => true,
    isRetiredAgentId: () => false,
    streamObserver: () => ({ emit: (event, data) => events.push({ event, data }) }),
    ensureOpenclawAgentRunConfigDefaults: async () => undefined,
    readOpenclawConfig: async () => ({}),
    ensureAgentRuntimeHealthPreflight: async () => undefined,
    ensureAgentSandboxCompatibleWithHost: async () => undefined,
    startGatewayHealthMonitor: () => undefined,
    ensureGatewayReady: async () => true,
    isClawTalkSetupIntentMessage: () => false,
    isClawTalkIntentMessage: () => false,
    buildClawTalkRuntimeInstruction: (message) => message,
    readAgentPrimaryModelIdSync: () => model,
    isGoogleGeminiModelId: () => true,
    thinkingForOpenClawRuntimeModel: (_modelId, thinking) => thinking,
    resolveEffectiveAgentFastMode: async () => 'auto',
    resolveEffectiveAgentWorkTimeoutSeconds: async () => 60,
    resolveAgentRunContext: async () => ({ executionWorkspace: '/tmp', doctrineWorkspace: '/tmp' }),
    agentTurnSessionScope: (agentId, key) => `${agentId}:${key}`,
    agentTurnSessions: new Map(),
    deleteProviderConversationHistory: () => undefined,
    resolveFilenameHintsForMessage: async (message) => ({ message }),
    composeAgentDoctrinePrompt: (_agentId, message) => message,
    runCwdForContext: (context) => context.executionWorkspace,
    agentWorkTimeoutWrapperMs: (seconds) => seconds * 1000,
    appendAgentPromptDump: async () => undefined,
    runGatewayChatTurn: async (turn) => {
      turns.push(turn)
      const receipt = receipts[turns.length - 1]
      if (!receipt) throw new Error('Unexpected extra Gateway turn')
      return { stdout: JSON.stringify(receipt), stderr: '', code: 0 }
    },
    extractAgentReply: (stdout) => JSON.parse(stdout).text,
  })
  const run = (message = 'Can you run some tool calls and check the workspace permissions?') => service.runGatewayAgentTurnForStream({
    agent: 'agent-alpha', message, sessionKey: 'console', attachments: [{ id: 'one' }],
  }, 'observer', new AbortController().signal, { route: 'test', note: 'test' })
  return { run, turns, events }
}

const promise = 'I will check the workspace directory contents and session status to verify tool execution and permissions.'
const safeReceipt = { text: promise, possibleActionEventCount: 0, eventStreamMayBeIncomplete: false }

test('a promise-only hosted reply continues once in the same session', async () => {
  const harness = createHarness([safeReceipt, { text: 'The workspace check completed.', possibleActionEventCount: 1, eventStreamMayBeIncomplete: false }])
  const result = await harness.run()
  assert.equal(result.ok, true)
  assert.equal(result.reply, 'The workspace check completed.')
  assert.equal(harness.turns.length, 2)
  assert.equal(harness.turns[1].sessionId, harness.turns[0].sessionId)
  assert.equal(harness.turns[1].freshSession, false)
  assert.equal(harness.turns[1].attachments, undefined)
  assert.match(harness.turns[1].message, /respecting all stated restrictions/i)
  assert.ok(harness.events.some(({ event, data }) => event === 'progress' && data.retry === 'promise-only-response'))
  assert.ok(harness.events.some(({ event, data }) => event === 'delta' && data.replace === true && data.text === result.reply))
})

test('a promise-only reply is not continued when tool effects or missing events are possible', async () => {
  for (const receipt of [
    { ...safeReceipt, possibleActionEventCount: 1 },
    { ...safeReceipt, eventStreamMayBeIncomplete: true },
    { text: promise, eventStreamMayBeIncomplete: false },
    { ...safeReceipt, text: 'I will check the files once you approve access.' },
    { ...safeReceipt, text: 'I checked the files and found the problem.' },
  ]) {
    const harness = createHarness([receipt])
    await harness.run()
    assert.equal(harness.turns.length, 1)
  }
  const textOnly = createHarness([safeReceipt])
  await textOnly.run('Explain what you can do.')
  assert.equal(textOnly.turns.length, 1)
  const otherProvider = createHarness([safeReceipt], 'openai/example')
  await otherProvider.run()
  assert.equal(otherProvider.turns.length, 1)
})

test('direct action phrases still continue only when the Gateway proves no tool action occurred', async () => {
  for (const text of ['Checking workspace permissions.', 'Inspecting the test script and output.', 'Running verification.', 'I am tracing the workspace failure.']) {
    const receipt = { ...safeReceipt, text }
    const pending = createHarness([receipt, { text: 'Verification finished.', possibleActionEventCount: 1, eventStreamMayBeIncomplete: false }])
    const result = await pending.run()
    assert.equal(pending.turns.length, 2)
    assert.equal(result.ok, true)
    for (const unsafe of [{ ...receipt, possibleActionEventCount: 1 }, { ...receipt, eventStreamMayBeIncomplete: true }]) {
      const harness = createHarness([unsafe])
      await harness.run()
      assert.equal(harness.turns.length, 1)
    }
  }
  for (const text of ['Running tests once you approve access.', 'Checking the logs after approval.', 'Inspecting files later.', 'Checking the files if needed.']) {
    const harness = createHarness([{ ...safeReceipt, text }])
    await harness.run()
    assert.equal(harness.turns.length, 1, 'Deferred work must not trigger an automatic continuation')
  }
})

test('a second promise-only reply is reported as incomplete without another retry', async () => {
  const harness = createHarness([safeReceipt, safeReceipt])
  const result = await harness.run()
  assert.equal(harness.turns.length, 2)
  assert.equal(result.ok, false)
  assert.match(String(result.reply), /No tool action was recorded/)
})
