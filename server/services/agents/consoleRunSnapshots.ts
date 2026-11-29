type Frame = Record<string, unknown>

/** Server-owned chat projection. Active turns survive event-ring eviction and renderer loss. */
export class ConsoleRunSnapshots {
  private readonly runs = new Map<string, Frame>()

  private readonly completedLimit: number
  private readonly activeLimit: number

  constructor(completedLimit = 200, activeLimit = 64) {
    this.completedLimit = Math.max(0, Math.floor(completedLimit))
    this.activeLimit = Math.max(0, Math.floor(activeLimit))
  }

  record(frame: Frame): Frame {
    const key = String(frame.responseId || frame.clawTalkRunId || '')
    if (!key) return frame
    const previous = this.runs.get(key)
    const terminal = frame.event === 'final' || frame.event === 'error'
    const failed = frame.event === 'error' || (frame.event === 'final' && frame.ok === false)
    // Late progress cannot reactivate a completed or cancelled snapshot.
    if (previous && (previous.event === 'final' || previous.event === 'error') && !terminal) return previous
    // A stale failure arriving after confirmed success must not turn a
    // completed answer into an error when the conversation reconnects.
    if (previous?.event === 'final' && previous.ok === true && failed) return previous
    const text = typeof frame.text === 'string' ? frame.text : ''
    let reply = String(previous?.text || '')
    if (frame.event === 'delta') reply = frame.replace ? text : reply + text
    else if (terminal) {
      const finalText = typeof frame.reply === 'string' && frame.reply ? frame.reply : text
      // Compacted final payloads can omit or truncate text already delivered as tokens.
      // A failed final normally contains the error, not the answer; retain any
      // streamed answer separately so reconnect does not erase partial work.
      if (finalText && (!failed || !reply) && (!frame.sseCompacted || !reply)) reply = finalText
      if (!reply && typeof frame.message === 'string') reply = frame.message
    }
    const failureDetail = failed
      ? [frame.error, frame.message, frame.detail, frame.reply].find((value) => typeof value === 'string' && value.trim()) || previous?.failureDetail
      : terminal ? undefined : previous?.failureDetail
    const snapshot: Frame = {
      ...previous, ...frame,
      snapshot: true,
      replace: true,
      event: frame.event,
      progressText: !terminal && frame.event !== 'delta'
        ? frame.message || frame.detail || text || previous?.progressText
        : previous?.progressText,
      text: reply,
      failureDetail,
      ...(terminal && !failed ? { failureKind: undefined } : {}),
      startedAt: previous?.startedAt || frame.timestamp,
      label: typeof frame.label === 'string' ? frame.label : previous?.label || 'Working',
    }
    // Refresh the Map order so active retention is least-recently-updated.
    // A wedged run should not pin a slot while newer turns are being observed.
    this.runs.delete(key)
    this.runs.set(key, snapshot)
    this.trimRetention()
    // Recoverable UI turns use absolute text, making replay and simultaneous streams idempotent.
    return frame.responseId ? snapshot : frame
  }

  values(): Frame[] { return [...this.runs.values()] }

  private trimRetention() {
    const completed = [...this.runs.entries()].filter(([, run]) => run.event === 'final' || run.event === 'error')
    for (const [id] of completed.slice(0, Math.max(0, completed.length - this.completedLimit))) this.runs.delete(id)

    const active = [...this.runs.entries()].filter(([, run]) => run.event !== 'final' && run.event !== 'error')
    for (const [id] of active.slice(0, Math.max(0, active.length - this.activeLimit))) this.runs.delete(id)
  }

  clear(agentId?: string) {
    for (const [id, run] of this.runs) {
      if (!agentId || run.agentId === agentId) this.runs.delete(id)
    }
  }
}
