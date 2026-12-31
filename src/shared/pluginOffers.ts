// Store only display metadata. Install targets must come from the live registry.
export type PluginOffer = {
  id: string
  name: string
  pluginId?: string
  description?: string
  official: boolean
}

const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value))
export const registrySpec = /^clawhub:(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*(?:@\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?)?$/i

export function readPluginOffers(...messages: unknown[]): PluginOffer[] {
  const offers = new Map<string, PluginOffer>()
  for (const message of messages) {
    if (!record(message) || (message.role && message.role !== 'assistant')) continue
    const meta = record(message.__openclaw) ? message.__openclaw : {}
    const channel = record(message.channelData) ? message.channelData : {}
    for (const content of [message.content, message.displayContent, meta.displayContent, channel.openclawClawHubRecommendations]) {
      if (!Array.isArray(content)) continue
      for (const card of content) {
        if (!record(card) || card.type !== 'clawhub' || card.kind !== 'plugin' || typeof card.id !== 'string'
          || !/^ch_[\w-]{1,509}$/.test(card.id) || typeof card.name !== 'string' || !card.name.trim()
          || card.name.length > 120 || /[\p{Cc}\p{Cf}]/u.test(card.name) || typeof card.official !== 'boolean') continue
        if (card.pluginId != null && (typeof card.pluginId !== 'string' || !/^[\w.-]{1,128}$/.test(card.pluginId))) continue
        offers.set(card.id, { id: card.id, name: card.name.trim(), official: card.official,
          ...(typeof card.pluginId === 'string' ? { pluginId: card.pluginId } : {}),
          ...(typeof card.description === 'string' ? { description: card.description.slice(0, 240) } : {}) })
        if (offers.size === 3) return [...offers.values()]
      }
    }
  }
  return [...offers.values()]
}

// Older Automnia builds kept only the visible reply. A name is a search hint,
// never consent, an executable spec or authority to install in the background.
export function legacyOffer(text: string): PluginOffer | undefined {
  if (!/install(?:ation)? card/i.test(text) || !/\bplugin\b/i.test(text)) return
  const name = /(?:\*\*|“|")([\p{L}\d][\p{L}\d ._&+-]{1,78})(?:\*\*|”|")\s+plugin\b/iu.exec(text)?.[1]
  if (!name) return
  return { id: 'legacy', name, official: false }
}

export function requiresCapabilityConsent(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  return /requires capability consent|--accept-capabilities\b/i.test(message)
}

type Candidate = { name: string; id: string; packageName?: string; installSpec: string }

export function resolvePluginOffer<T extends Candidate>(offer: PluginOffer, results: T[]): T | undefined {
  const matches = results.filter(row => row.name.trim().toLowerCase() === offer.name.toLowerCase()
    && (!offer.pluginId || row.id === offer.pluginId))
  if (matches.length !== 1) return
  const row = matches[0]
  if (registrySpec.test(row.installSpec) && row.installSpec === 'clawhub:' + row.packageName) return row
}

export function explicitlyRequested(prompt: string, row: Candidate) {
  const request = prompt.trim().toLowerCase().match(/^(?:please )?install (?:the )?(.+?)(?: plugin)?[.!]?$/)?.[1]
  return Boolean(request && [row.name, row.packageName, row.id, row.installSpec].some(value => value?.toLowerCase() === request))
}

// Object identity cannot survive history serialization or a page reload.
export const liveInstallOffers = new WeakMap<PluginOffer, number>()
