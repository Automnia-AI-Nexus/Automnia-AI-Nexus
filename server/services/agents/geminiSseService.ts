import { readUpstreamSse } from './upstreamSseService'

type GeminiStreamPayload = {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: unknown; thought?: unknown } | null> }
    finishReason?: unknown
  } | null>
  promptFeedback?: { blockReason?: unknown }
  error?: { status?: unknown } | null
}

function streamErrorMessage(error: GeminiStreamPayload['error']) {
  if (error?.status === 'RESOURCE_EXHAUSTED') return 'Google reported a rate limit or quota error during streaming. Review the partial response before retrying.'
  if (error?.status === 'UNAUTHENTICATED' || error?.status === 'PERMISSION_DENIED') return 'Google could not authorize this streaming request. Check provider access before retrying.'
  return 'Google reported a streaming error. Review the partial response before retrying.'
}

/** Read Gemini and Vertex text streams without presenting incomplete answers as finished. */
export async function readGeminiSseCompletion(response: Response, emitText: (text: string) => void) {
  let reply = ''
  let completed = false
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
    const payload = parsed as GeminiStreamPayload
    if (frame.event === 'error' || payload.error) throw new Error(streamErrorMessage(payload.error))
    const blockReason = payload.promptFeedback?.blockReason
    if (typeof blockReason === 'string' && blockReason && blockReason !== 'BLOCK_REASON_UNSPECIFIED') {
      throw new Error('Google blocked this prompt. Review the request before trying again.')
    }

    const candidate = Array.isArray(payload.candidates) ? payload.candidates[0] : undefined
    const parts = candidate?.content?.parts
    const text = Array.isArray(parts)
      ? parts.map((part) => part?.thought !== true && typeof part?.text === 'string' ? part.text : '').join('')
      : ''
    if (text) {
      reply += text
      emitText(text)
    }

    const rawReason = candidate?.finishReason
    const reason = typeof rawReason === 'string' ? rawReason.replace(/^FINISH_REASON_/, '') : ''
    if (!reason || reason === 'UNSPECIFIED') return
    if (reason === 'STOP') {
      completed = true
      return false
    }
    if (reason === 'MAX_TOKENS') throw new Error('Google reached its output limit before completing the answer. Review the partial response before continuing.')
    if (reason === 'CONTINUATION') throw new Error('Google requested continuation before finishing the answer. Review the partial response before continuing.')
    if (['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'MODEL_ARMOR'].includes(reason)) {
      throw new Error('Google stopped the response because of a content filter. Review any partial response before continuing.')
    }
    throw new Error('Google stopped the response before completing the answer. Review any partial response before continuing.')
  })
  if (!completed) throw new Error('Google stream ended before confirming completion. Review any partial response before retrying.')
  if (!reply.trim()) throw new Error('Google completed without a text answer. Retry the request.')
  return { content: reply }
}
