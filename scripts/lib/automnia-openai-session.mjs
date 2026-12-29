let loginGeneration = 0

// A rate-limit preference is normally keyed only by session. Scope it to
// the connected OpenAI login as well. An in-flight turn keeps its original
// key, so its late completion cannot poison the replacement login.
export function automniaFallbackSession(turn) {
  if (!turn.sessionId || !['openai', 'openai-codex'].includes(turn.provider)
    || (turn.userLockedAuthProfileId && turn.userLockedAuthProfileId !== 'openai:chatgpt-default')) return turn.sessionId
  return turn.sessionId + '#automnia-openai-' + loginGeneration
}

export function automniaAccountRefreshed(client, operation) {
  if (client?.internal?.isLocalClient && client.connect?.client?.mode === 'backend'
    && client.connect.caps?.includes('automnia-operator-chat') && ['login', 'logout'].includes(operation)) {
    loginGeneration++
    return true
  }
  return false
}
