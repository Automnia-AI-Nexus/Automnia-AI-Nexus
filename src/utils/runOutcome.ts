// Keep useful partial output from stopped runs, including older saved turns.
export function stoppedReplyText(value: string): string {
  const partial = value.indexOf('\n\nPartial response:\n')
  const text = (partial < 0 ? value : value.slice(partial + '\n\nPartial response:\n'.length)).trim()
  if (/^(?:(?:aborterror|error):\s*)?(?:(?:this |the )?(?:operation|request|signal|run|agent turn|gateway chat run) (?:was |is )?)?(?:aborted|cancelled|canceled|stopped)(?: by (?:the )?(?:user|operator)| from Command Console\. OpenClaw was asked to abort the active run)?[.!]?$/i.test(text)) return ''
  return text
}

export function runOutcomeLabel(entry: { streaming?: boolean; ok: boolean; failureKind?: string }): string {
  if (entry.streaming) return 'Working'
  if (entry.ok) return 'Complete'
  const kind = (entry.failureKind || '').toLowerCase()
  if (/abort|cancel/.test(kind)) return 'Cancelled'
  if (/timeout|timed_out/.test(kind)) return 'Timed out'
  if (/auth|forbidden|blocked|denied|credit|quota|rate_limit/.test(kind)) return 'Blocked'
  return 'Failed'
}
