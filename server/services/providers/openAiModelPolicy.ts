/**
 * Shared request compatibility rules for OpenAI models. Keep the model-specific
 * conversions here so Chat Completions and Responses cannot send a selector
 * value that the current model API rejects.
 */

export type OpenAiThinkingLevel = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

function normalizedOpenAiModel(model: string) {
  return model
    .trim()
    .toLowerCase()
    .replace(/^(?:openai|openai-codex|codex)\//, '')
}

export function isOpenAiAstraModel(model: string) {
  return /^gpt-6(?:\.\d+)?-astra(?:$|[-@])/.test(normalizedOpenAiModel(model))
}

export function isOpenAiLowMinimumReasoningModel(model: string) {
  const normalized = normalizedOpenAiModel(model)
  return isOpenAiAstraModel(normalized) || /^gpt-6\.(?:1|2)-sol(?:$|[-@])/.test(normalized)
}

/**
 * GPT-5.6 Luna is exposed by the current Gateway runtime as an off-only
 * reasoning model. Keep that compatibility fact in the shared policy so the
 * Gateway, direct provider calls, and UI-triggered agent turns cannot send a
 * product-wide `low`/`minimal` value that the runtime rejects.
 */
export function isOpenAiLunaModel(model: string) {
  return /^gpt-5\.6-luna(?:$|[-@])/.test(normalizedOpenAiModel(model))
}

export function isOpenAiReasoningModel(model: string) {
  const normalized = normalizedOpenAiModel(model)
  return isOpenAiAstraModel(normalized) || /^gpt-6(?:\.|-)/.test(normalized) || /^(gpt-5|o[1-9]|gpt-oss)/.test(normalized)
}

function parsedOpenAiGpt5Minor(model: string): number | null {
  const match = normalizedOpenAiModel(model).match(/^gpt-5(?:\.(\d+))?/)
  if (!match) return null
  return match[1] ? Number(match[1]) : 0
}

function isOpenAiGpt6Model(model: string) {
  return /^gpt-6(?:\.\d+)?(?:$|[-@])/.test(normalizedOpenAiModel(model))
}

function openAiSupportsReasoningNone(model: string) {
  if (isOpenAiLowMinimumReasoningModel(model)) return false
  if (isOpenAiGpt6Model(model)) return true
  const minor = parsedOpenAiGpt5Minor(model)
  return minor !== null && minor >= 1
}

function openAiSupportsMinimalReasoning(model: string) {
  if (isOpenAiLowMinimumReasoningModel(model) || isOpenAiGpt6Model(model)) return false
  const minor = parsedOpenAiGpt5Minor(model)
  return minor !== null && minor >= 2 && minor <= 5
}

/**
 * GPT-6 Astra, GPT-6.2 Astra, GPT-6.2 Sol, and GPT-6.1 Sol accept low through
 * max reasoning effort, but not none or minimal. The product-wide selector
 * intentionally retains those choices for other providers, so map them to the
 * lowest valid effort for these models.
 */
export function openAiReasoningEffortForModel(model: string, thinking: OpenAiThinkingLevel) {
  if (!isOpenAiReasoningModel(model)) return undefined
  if (isOpenAiLunaModel(model)) return openAiSupportsReasoningNone(model) ? 'none' : undefined
  if (isOpenAiLowMinimumReasoningModel(model)) return openAiThinkingForRuntime(model, thinking)
  if (thinking === 'off') return openAiSupportsReasoningNone(model) ? 'none' : undefined
  if (thinking === 'minimal') return openAiSupportsMinimalReasoning(model) ? 'minimal' : 'low'
  return thinking
}

/**
 * Gateway/OpenClaw model configuration uses the shared product thinking level
 * rather than an OpenAI request body. Keep Astra and 6.1/6.2 Sol on the same
 * valid lower bound as the direct Responses and Chat Completions paths.
 */
export function openAiThinkingForRuntime(model: string, thinking: OpenAiThinkingLevel): OpenAiThinkingLevel {
  if (isOpenAiLunaModel(model)) return 'off'
  if (isOpenAiLowMinimumReasoningModel(model) && (thinking === 'off' || thinking === 'minimal')) return 'low'
  return thinking
}

export function openAiChatCompletionsReasoningPatch(model: string, thinking: OpenAiThinkingLevel) {
  const effort = openAiReasoningEffortForModel(model, thinking)
  return effort ? { reasoning_effort: effort } : {}
}

export function openAiResponsesReasoningPatch(model: string, thinking: OpenAiThinkingLevel) {
  const effort = openAiReasoningEffortForModel(model, thinking)
  return effort ? { reasoning: { effort } } : {}
}
