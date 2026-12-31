import { thinkingForAutomniaGeminiRuntimeModel } from '../../server/services/providers/automniaGeminiThinking'
import { googleGeminiThinkingForModel } from '../../server/services/providers/googleGeminiModelPolicy'
import { openAiThinkingForRuntime, type OpenAiThinkingLevel } from '../../server/services/providers/openAiModelPolicy'

export const thinkingLevels = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const

export function nearestThinkingLevel(requested: OpenAiThinkingLevel, allowed: readonly string[]) {
  const index = thinkingLevels.indexOf(requested)
  for (let distance = 0; distance < thinkingLevels.length; distance++) {
    for (const level of [thinkingLevels[index - distance], thinkingLevels[index + distance]]) {
      if (level && allowed.includes(level)) return level
    }
  }
  return undefined
}

export function thinkingForOpenClawRuntimeModel(modelId: string, thinking: OpenAiThinkingLevel): OpenAiThinkingLevel {
  const grok = modelId.trim().match(/^(?:xai\/)?grok-4\.([567])(?:$|[-@])/i)
  if (grok) {
    const supported = grok[1] === '5' ? ['low', 'medium', 'high'] : ['low', 'medium', 'high', 'xhigh']
    return nearestThinkingLevel(thinking, supported) ?? thinking
  }
  return thinkingForAutomniaGeminiRuntimeModel(
    modelId,
    googleGeminiThinkingForModel(modelId, openAiThinkingForRuntime(modelId, thinking)),
  )
}
