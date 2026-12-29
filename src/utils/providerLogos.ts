const providers = new Set('automnia-cloud openai anthropic google deepseek openrouter xai mistral groq meta cohere perplexity together fireworks-ai cerebras ollama lmstudio'.split(' '))

const PROVIDER_LOGO_ALIASES: Record<string, string> = {
  automnia: 'automnia-cloud',
  'automnia-ai': 'automnia-cloud',
  'automnia-credits': 'automnia-cloud',
  codex: 'openai',
  'openai-codex': 'openai',
  'google-vertex': 'google',
  'google-ai-studio': 'google',
  'x-ai': 'xai',
  'mistral-ai': 'mistral',
  'together-ai': 'together',
  togetherai: 'together',
  fireworks: 'fireworks-ai',
  fireworksai: 'fireworks-ai',
  'fireworks-ai': 'fireworks-ai',
  'lm-studio': 'lmstudio',
  'lm-studio-local': 'lmstudio',
}

export function providerLogoKey(providerOrGroupKey: string): string {
  const rawKey = providerOrGroupKey.trim().toLowerCase()
  const providerKey = rawKey.startsWith('openrouter:')
    ? rawKey.slice('openrouter:'.length)
    : rawKey
  const normalizedKey = providerKey.replace(/[_\s]+/g, '-')
  const canonicalKey = PROVIDER_LOGO_ALIASES[normalizedKey] || normalizedKey
  return providers.has(canonicalKey) ? canonicalKey : ''
}

export function providerLogoSrc(providerOrGroupKey: string): string {
  const key = providerLogoKey(providerOrGroupKey)
  return key ? '/icons/providers.svg#' + key : ''
}
