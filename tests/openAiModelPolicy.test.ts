import assert from 'node:assert/strict'
import test from 'node:test'
import { thinkingForOpenClawRuntimeModel, thinkingLevels } from '../src/utils/modelThinking'

test('Gateway preserves supported thinking levels and maps incompatible saved choices', () => {
  for (const model of ['openai/gpt-6.3-astra', 'openai-codex/gpt-6.3-astra', 'codex/gpt-6.2-astra']) {
    assert.deepEqual(thinkingLevels.map(level => thinkingForOpenClawRuntimeModel(model, level)),
      ['low', 'low', 'low', 'medium', 'high', 'xhigh', 'max'])
  }
  assert.equal(thinkingForOpenClawRuntimeModel('openai/gpt-5.6-luna', 'high'), 'off')
  assert.equal(thinkingForOpenClawRuntimeModel('google-vertex/gemini-4-carbon', 'max'), 'high')
  assert.equal(thinkingForOpenClawRuntimeModel('automnia-cloud/gemini-4-hydrogen', 'max'), 'xhigh')
  assert.equal(thinkingForOpenClawRuntimeModel('xai/grok-4.7', 'off'), 'low')
  assert.equal(thinkingForOpenClawRuntimeModel('xai/grok-4.7', 'max'), 'xhigh')
})

import {
  isOpenAiAstraModel,
  isOpenAiLunaModel,
  isOpenAiReasoningModel,
  openAiChatCompletionsReasoningPatch,
  openAiReasoningEffortForModel,
  openAiResponsesReasoningPatch,
  openAiThinkingForRuntime,
} from '../server/services/providers/openAiModelPolicy'

test('GPT-6 Astra is recognized across provider-qualified model IDs', () => {
  assert.equal(isOpenAiAstraModel('gpt-6-astra'), true)
  assert.equal(isOpenAiAstraModel('openai/gpt-6-astra'), true)
  assert.equal(isOpenAiAstraModel('openai/gpt-6.2-astra'), true)
  assert.equal(isOpenAiAstraModel('openai/gpt-6.3-astra'), true)
  assert.equal(isOpenAiAstraModel('gpt-5.6-sol'), false)
  assert.equal(isOpenAiReasoningModel('openai/gpt-6.2-astra'), true)
  assert.equal(isOpenAiReasoningModel('openai/gpt-6.2-sol'), true)
  assert.equal(isOpenAiReasoningModel('openai/gpt-6-astra'), true)
  assert.equal(isOpenAiReasoningModel('openai/gpt-6.1-sol'), true)
  assert.equal(isOpenAiReasoningModel('openai/gpt-6.1-terra'), true)
  assert.equal(isOpenAiReasoningModel('openai/gpt-6-sol'), true)
  assert.equal(isOpenAiReasoningModel('openai/gpt-6-luna'), true)
  assert.equal(isOpenAiReasoningModel('openai/gpt-5.6-sol'), true)
  assert.equal(isOpenAiReasoningModel('openai/gpt-5.6-terra'), true)
})

test('GPT-6 Astra, GPT-6.2, and GPT-6.1 Sol map broad app thinking choices to supported reasoning efforts', () => {
  for (const modelId of ['gpt-6-astra', 'openai/gpt-6.3-astra', 'openai/gpt-6.2-astra', 'openai/gpt-6.2-sol', 'openai/gpt-6.1-sol']) {
    assert.equal(openAiReasoningEffortForModel(modelId, 'off'), 'low')
    assert.equal(openAiReasoningEffortForModel(modelId, 'minimal'), 'low')
    assert.equal(openAiReasoningEffortForModel(modelId, 'medium'), 'medium')
    assert.equal(openAiReasoningEffortForModel(modelId, 'xhigh'), 'xhigh')
    assert.equal(openAiThinkingForRuntime(modelId, 'off'), 'low')
    assert.equal(openAiThinkingForRuntime(modelId, 'minimal'), 'low')
    assert.equal(openAiReasoningEffortForModel(modelId, 'max'), 'max')
  }
  assert.deepEqual(openAiResponsesReasoningPatch('openai/gpt-6-astra', 'minimal'), {
    reasoning: { effort: 'low' },
  })
  assert.deepEqual(openAiChatCompletionsReasoningPatch('openai/gpt-6-astra', 'high'), {
    reasoning_effort: 'high',
  })
  for (const modelId of ['openai/gpt-6.1-terra', 'openai/gpt-6-sol', 'openai/gpt-6-luna', 'openai/gpt-5.6-sol', 'openai/gpt-5.6-terra']) {
    assert.equal(openAiReasoningEffortForModel(modelId, 'off'), 'none')
    assert.equal(openAiReasoningEffortForModel(modelId, 'minimal'), 'low')
    assert.equal(openAiReasoningEffortForModel(modelId, 'high'), 'high')
  }
})

test('GPT-5.6 Luna is clamped to its Gateway-supported off-only reasoning mode', () => {
  assert.equal(isOpenAiLunaModel('openai/gpt-5.6-luna'), true)
  assert.equal(isOpenAiLunaModel('openai/gpt-6-luna'), false)
  assert.equal(openAiThinkingForRuntime('openai/gpt-5.6-luna', 'low'), 'off')
  assert.equal(openAiThinkingForRuntime('openai/gpt-5.6-luna', 'high'), 'off')
  assert.equal(openAiReasoningEffortForModel('openai/gpt-5.6-luna', 'low'), 'none')
})
