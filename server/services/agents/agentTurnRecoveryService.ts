type InterruptedTurnResult = {
  code: number
  stderr: string
  failureKind?: string
}

const BROWSER_RELAY_INTERRUPTION_NOTE =
  'The browser relay disconnected during this turn, so Automnia did not replay the request. The action may have completed partially; check the current page before retrying.'

/** Preserve an uncertain browser turn as interrupted instead of replaying its actions. */
export function markBrowserRelayTurnInterrupted<Result extends InterruptedTurnResult>(result: Result, reply: string) {
  const interruptedResult = {
    ...result,
    code: 1,
    failureKind: 'interrupted',
    stderr: [result.stderr, BROWSER_RELAY_INTERRUPTION_NOTE].filter(Boolean).join('\n'),
  }
  const interruptedReply = [reply.trim(), BROWSER_RELAY_INTERRUPTION_NOTE].filter(Boolean).join('\n\n')
  return { result: interruptedResult, reply: interruptedReply }
}
