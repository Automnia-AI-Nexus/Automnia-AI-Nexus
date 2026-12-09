import { withoutPublicProgress } from '../../../src/utils/publicAgentProgress'

/** Public assistant text becomes progress only when a subsequent tool actually starts. */
export class GatewayPublicProgress {
  private candidate = ''
  private candidateId = ''
  private consumed = new Set<string>()
  private explicit = false
  private updates = new Map<string, string>()
  private sequence = 0
  private readonly normalize: (text: string) => string

  constructor(normalize: (text: string) => string = text => text) { this.normalize = normalize }

  hasUpdates(): boolean { return this.updates.size > 0 }

  assistant(data: Record<string, unknown>) {
    if (data.display === false || data.visibility === 'hidden') return
    const itemId = typeof data.itemId === 'string' ? data.itemId : ''
    const occurrenceId = typeof data.occurrenceId === 'string' ? data.occurrenceId : ''
    const id = occurrenceId ? JSON.stringify([itemId, occurrenceId]) : itemId
    if (id && this.consumed.has(id)) return
    if (typeof data.text === 'string') this.candidate = data.text.slice(0, 12_001)
    else if (typeof data.delta === 'string') this.candidate = ((id && id !== this.candidateId ? '' : this.candidate) + data.delta).slice(0, 12_001)
    this.candidateId = id
  }

  preamble(id: string, text: string) {
    this.explicit = true
    this.remember(id, text)
  }

  private remember(id: string, text: string) {
    const normalized = this.normalize(text).trim()
    if (normalized) this.updates.set(id, normalized)
    if (this.updates.size > 80) this.updates.delete(this.updates.keys().next().value!)
  }

  finalText(text: string): string { return withoutPublicProgress(this.normalize(text), [...this.updates.values()], { recoverMissingPrefix: this.updates.size >= 80 }) }

  boundary(chatSnapshot: string): string {
    const text = this.explicit ? '' : this.finalText(this.candidate || chatSnapshot).trim()
    if (this.candidateId) this.consumed.add(this.candidateId)
    if (this.consumed.size > 160) this.consumed.delete(this.consumed.values().next().value!)
    this.candidate = ''
    this.candidateId = ''
    this.explicit = false
    this.remember(`tool-${++this.sequence}`, text)
    return text
  }
}
