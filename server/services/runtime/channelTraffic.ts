import type { GatewayLogEntry } from '../gateway/gatewayLogService'

export const INTERNAL_CHANNEL_NAMES = ['agent', 'chat', 'control-ui', 'cron', 'gateway', 'internal', 'tui', 'webchat'] as const

const knownChannels = new Set([
  'clawtalk', 'telegram', 'sms', 'imessage', 'whatsapp', 'signal', 'discord', 'slack', 'matrix',
  'mattermost', 'msteams', 'googlechat', 'feishu', 'line', 'irc', 'twitch', 'wechat', 'zalo',
  'zalouser', 'qqbot', 'nextcloud-talk', 'synology-chat', 'nostr', 'tlon', 'yuanbao',
])

export function isKnownTrafficChannel(channel: string) {
  return knownChannels.has(channel)
}

// These are transport diagnostics that older versions already wrote to the ledger.
export function isChannelDiagnostic(message: string) {
  const text = message.trim().replace(/^(?:\[[^\]]+\]\s*)+/u, '')
  return /^(?:(?:gateway\/)?channels?\/\S+\s+|[a-z0-9_-]+\s+)?(?:polling\b|getUpdates\b|webhook\s+(?:registration|listener|server|setup|configured|listening|route)\b|(?:agent\s+)?rout(?:e\s+selected|ed\s+to)\b|(?:starting|stopping|restarting|loading|registering|registered|listening|connected|disconnected)\b|(?:runtime|gateway|plugin)\b)/iu.test(text)
}

export function isChannelTraffic(entry: GatewayLogEntry) {
  const channel = entry.channel?.trim().toLowerCase()
  if (!channel || (INTERNAL_CHANNEL_NAMES as readonly string[]).includes(channel)) return false
  if (entry.direction !== 'inbound' && entry.direction !== 'outbound') return false
  if (entry.channelEvidence === 'structured') return true
  return isKnownTrafficChannel(channel) && !isChannelDiagnostic(entry.message)
}
