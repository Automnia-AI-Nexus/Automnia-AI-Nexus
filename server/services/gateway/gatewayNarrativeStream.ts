type NarrativeKind = 'commentary' | 'reasoning_summary'
type NarrativeEntry = { raw: string; text: string; phase: string; sequence: number; truncated: boolean }
export const GATEWAY_NARRATIVE_MAX_CHARS = 12_000

/** Projects only explicit assistant narration/provider thinking, never arbitrary logs or item internals. */
export class GatewayNarrativeStream {
  private entries = new Map<string, NarrativeEntry>()
  private fallback = new Map<NarrativeKind, string>()
  private nextId = 0
  private readonly redact: (text: string) => string

  constructor(redact: (text: string) => string) { this.redact = redact }

  boundary() { this.fallback.clear() }

  consume(stream: unknown, data: Record<string, unknown>): { event: NarrativeKind; data: Record<string, unknown> } | null {
    const event: NarrativeKind | undefined = stream === 'item' && data.kind === 'preamble' ? 'commentary'
      : stream === 'thinking' ? 'reasoning_summary' : undefined
    if (!event) return null
    const phase = typeof data.phase === 'string' && /^(?:end|done|complete|completed|persisted)$/.test(data.phase) ? 'complete' : 'update'
    const suppliedId = typeof data.itemId === 'string' ? data.itemId.slice(0, 200) : ''
    // Older providers omit item IDs. A tool boundary starts a fresh narration
    // item instead of replacing all preambles in a turn with the latest one.
    let itemId = suppliedId || this.fallback.get(event)
    if (!itemId) { itemId = `narrative-${++this.nextId}`; this.fallback.set(event, itemId) }
    const key = `${event}:${itemId}`
    const previous = this.entries.get(key)
    const snapshot = event === 'commentary' ? data.progressText : data.text
    const delta = typeof data.delta === 'string' ? data.delta : ''
    if (typeof snapshot !== 'string' && !delta && !previous) return null
    const raw = (typeof snapshot === 'string' ? snapshot : (previous?.raw || '') + delta).slice(0, GATEWAY_NARRATIVE_MAX_CHARS + 1)
    const truncated = raw.length > GATEWAY_NARRATIVE_MAX_CHARS
    // Provider previews may echo runtime envelopes. Keep these out of the
    // user-visible summary without modifying anything used for model replay.
    const visible = raw.slice(0, GATEWAY_NARRATIVE_MAX_CHARS)
      .replace(/<(system-reminder|system_context|internal_context|runtime_context)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '')
    const text = this.redact(visible).trim()
    if (previous?.phase === 'complete' && phase !== 'complete') return null
    if (!text || (previous?.text === text && previous.phase === phase && previous.truncated === truncated)) return null
    const sequence = (previous?.sequence || 0) + 1
    this.entries.set(key, { raw, text, phase, sequence, truncated })
    if (this.entries.size > 80) this.entries.delete(this.entries.keys().next().value!)
    return { event, data: { text, itemId, phase, sequence, truncated } }
  }
}
