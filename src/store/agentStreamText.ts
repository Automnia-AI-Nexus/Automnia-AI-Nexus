import type { AgentTurnPayload } from '../api/agentTurns'

export function isValidStreamFinal(value: unknown): value is AgentTurnPayload {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) && typeof (value as { ok?: unknown }).ok === 'boolean')
}

export function invalidStreamFinal(): AgentTurnPayload {
  return {
    ok: false,
    reply: 'The final agent response was invalid. Check the conversation and activity before retrying.',
    code: 1,
    failureKind: 'interrupted',
    streaming: { transport: 'control-center-sse', liveTokens: true },
  }
}

/** Keep interrupted output visible while putting the actionable failure first. */
export function streamFailureText(partial: string, detail: string): string {
  const text = partial.trim()
  const message = detail.trim() || 'The agent stream ended before completion.'
  if (!text || text === message || message.endsWith(`Partial response:\n${text}`)) return message
  if (text.includes(message)) return text
  return `${message}\n\nPartial response:\n${text}`
}

/** Prefer the final answer unless the server explicitly compacted it. */
export function completedStreamText(partial: string, finalText: string, replyCompacted: boolean): string {
  if (replyCompacted && partial) return partial
  return finalText && finalText !== 'No response.' && finalText !== 'No response returned.' ? finalText : partial || finalText
}
