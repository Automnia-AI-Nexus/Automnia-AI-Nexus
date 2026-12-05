import { readUpstreamSse } from './upstreamSseService'

type AnthropicStreamPayload = {
  type?: unknown
  delta?: { type?: unknown; text?: unknown; stop_reason?: unknown }
  error?: { type?: unknown } | null
}

function streamErrorMessage(error: AnthropicStreamPayload['error']) {
  if (error?.type === 'overloaded_error') return 'Anthropic is overloaded. Review any partial response before retrying.'
  if (error?.type === 'rate_limit_error') return 'Anthropic reported a rate limit. Review any partial response before retrying.'
  if (error?.type === 'authentication_error' || error?.type === 'permission_error') return 'Anthropic could not authorize this request. Check provider access before retrying.'
  return 'Anthropic reported a streaming error. Review any partial response before retrying.'
}

/** Read a direct Anthropic text stream without treating an interruption as completion. */
export async function readAnthropicSseCompletion(response: Response, emitText: (text: string) => void) {
  let reply = ''
  let completed = false
  let stopReason = ''
  await readUpstreamSse(response, (frame) => {
    let parsed: unknown
    try {
      parsed = JSON.parse(frame.data) as unknown
    } catch {
      if (frame.event === 'error') throw new Error(streamErrorMessage(null))
      return
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      if (frame.event === 'error') throw new Error(streamErrorMessage(null))
      return
    }
    const payload = parsed as AnthropicStreamPayload
    const type = typeof payload.type === 'string' ? payload.type : frame.event
    if (type === 'error' || frame.event === 'error' || payload.error) throw new Error(streamErrorMessage(payload.error))
    if (type === 'content_block_delta' && payload.delta?.type === 'text_delta') {
      const text = typeof payload.delta.text === 'string' ? payload.delta.text : ''
      if (text) {
        reply += text
        emitText(text)
      }
    } else if (type === 'message_delta' && typeof payload.delta?.stop_reason === 'string') {
      stopReason = payload.delta.stop_reason
    } else if (type === 'message_stop') {
      if (!stopReason) throw new Error('Anthropic ended the stream without a completion reason. Review any partial response before retrying.')
      if (stopReason === 'max_tokens' || stopReason === 'model_context_window_exceeded') {
        throw new Error('Anthropic reached its response limit before completing the answer. Review the partial response before continuing.')
      }
      if (stopReason === 'pause_turn') throw new Error('Anthropic paused before completing the answer. Review the partial response before continuing.')
      if (stopReason === 'tool_use') throw new Error('Anthropic stopped to request a tool that this text-only response cannot execute. Review the partial response before continuing.')
      if (!['end_turn', 'stop_sequence', 'refusal'].includes(stopReason)) {
        throw new Error('Anthropic stopped before completing the answer. Review any partial response before continuing.')
      }
      completed = true
      return false
    }
  })
  if (!completed) throw new Error('Anthropic stream ended before confirming completion. Review any partial response before retrying.')
  if (!reply.trim()) throw new Error('Anthropic completed without a text answer. Retry the request.')
  return { content: reply }
}
