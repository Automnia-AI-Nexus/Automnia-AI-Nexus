import type { GatewayChannelActivity, GatewayLogEntry } from '../../hooks/useRuntimeStatus'

export type ChannelEventDisplay = { label: string; tone: 'neutral' | 'success' | 'danger'; title: string; detail: string }

export function channelDisplayName(channel: string): string {
  const names: Record<string, string> = { telegram: 'Telegram', discord: 'Discord', slack: 'Slack', whatsapp: 'WhatsApp', imessage: 'iMessage', clawtalk: 'ClawTalk', msteams: 'Teams', googlechat: 'Google Chat', sms: 'SMS' }
  return names[channel.toLowerCase()] || channel.replace(/[-_]+/gu, ' ').replace(/\b\w/gu, character => character.toUpperCase())
}

export function channelEventDisplay(event: GatewayChannelActivity | GatewayLogEntry): ChannelEventDisplay {
  const channel = channelDisplayName(event.channel || 'channel')
  const raw = event.message.trim()
  if (event.level === 'error' || /\boutcome=(?:error|failed)\b|\b(?:send|delivery|reply|polling)\b.{0,50}\b(?:failed|failure|error)\b/iu.test(raw)) {
    return { label: 'Failed', tone: 'danger', title: `${channel} needs attention`, detail: raw }
  }
  if (/\bsend(?:Rich)?Message\s+ok\b|\bsend ok\b/iu.test(raw)) {
    return { label: 'Sent', tone: 'success', title: `${channel} message sent`, detail: 'Accepted by the channel. Message content was not included in this event.' }
  }
  if (/^message processed:\s+channel=/iu.test(raw)) {
    const duration = raw.match(/\bduration=(\S+)/iu)?.[1]
    return { label: 'Processed', tone: 'neutral', title: `${channel} message processed`, detail: duration ? `Completed in ${duration}.` : 'The gateway finished processing this incoming message.' }
  }
  if (event.direction === 'outbound' && /\b(?:sending|queued|dispatching)\b/iu.test(raw) && !/\b(?:sent|delivered|send ok)\b/iu.test(raw)) {
    return { label: /\bqueued\b/iu.test(raw) ? 'Queued' : 'Sending', tone: 'neutral', title: `${channel} outgoing message`, detail: raw }
  }
  const outbound = event.direction === 'outbound'
  const delivered = outbound && /\bdelivered\b/iu.test(raw)
  return {
    label: delivered ? 'Delivered' : outbound ? 'Sent' : event.direction === 'system' ? 'Update' : 'Received',
    tone: outbound ? 'success' : 'neutral',
    title: `${channel} ${outbound ? 'outgoing' : event.direction === 'system' ? 'status' : 'incoming'} message`,
    detail: raw,
  }
}

export function channelEventKey(event: GatewayChannelActivity | GatewayLogEntry): string {
  return [event.id, event.timestamp, event.channel, event.direction, event.message].join('|')
}
