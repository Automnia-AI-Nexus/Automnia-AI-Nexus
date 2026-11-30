import { readUpstreamSse } from './upstreamSseService'

type ResponsesStreamOptions = {
  emitText: (text: string) => void
  extractResponseText: (response: unknown) => string
  errorMessage: (payload: Record<string, unknown>, fallback: string) => string
}

/** Read a Responses stream without treating a disconnected partial reply as complete. */
export async function readResponsesSseCompletion(response: Response, options: ResponsesStreamOptions) {
  let reply = ''
  let finalText = ''
  let reasoningContent = ''
  let completedResponse: unknown
  let completed = false
  const terminal = await readUpstreamSse(response, (frame) => {
    let payload: unknown
    try { payload = JSON.parse(frame.data) as unknown } catch { return }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return
    const data = payload as Record<string, unknown>
    const type = typeof data.type === 'string' ? data.type : frame.event || ''
    if (type === 'response.output_text.delta' || type === 'response.refusal.delta') {
      const text = typeof data.delta === 'string' ? data.delta : ''
      if (text) { reply += text; options.emitText(text) }
    } else if (type === 'response.output_text.done' || type === 'response.refusal.done') {
      const text = type === 'response.refusal.done' ? data.refusal : data.text
      if (typeof text === 'string' && text) finalText = text
    } else if (type === 'response.reasoning_text.delta' || type === 'response.reasoning_summary_text.delta') {
      if (typeof data.delta === 'string') reasoningContent += data.delta
    } else if (type === 'response.completed') {
      completed = true
      completedResponse = data.response
      // A terminal event is authoritative; do not wait on a provider that
      // leaves the HTTP connection open after delivering it.
      return false
    } else if (type === 'response.incomplete') {
      throw new Error(options.errorMessage(data, 'The provider stopped before completing the response. Review the partial response before continuing.'))
    } else if (type === 'response.failed' || type === 'error') {
      throw new Error(options.errorMessage(data, 'OpenAI Responses streaming failed.'))
    }
  })
  if (!completed && terminal !== 'done') throw new Error('Provider stream ended before confirming completion. Review the partial response before retrying.')
  const content = reply || finalText || options.extractResponseText(completedResponse)
  if (!content.trim()) throw new Error('Provider completed without an answer. Retry the request.')
  return { content, reasoningContent: reasoningContent || undefined }
}
