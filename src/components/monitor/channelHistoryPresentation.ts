import type { GatewayChannelActivity, GatewayLogEntry } from '../../hooks/useRuntimeStatus'

export type ChannelEventDisplay = { label: string; tone: 'neutral' | 'success' | 'danger'; title: string; detail: string }

export function channelDisplayName(channel: string): string {
  const names: Record<string, string> = { telegram: 'Telegram', discord: 'Discord', slack: 'Slack', whatsapp: 'WhatsApp', imessage: 'iMessage', clawtalk: 'ClawTalk', msteams: 'Teams', googlechat: 'Google Chat', sms: 'SMS' }
  return Object.hasOwn(names, channel.toLowerCase()) ? names[channel.toLowerCase()] : channel.replace(/[-_]+/gu, ' ').replace(/\b\w/gu, character => character.toUpperCase())
}

export function channelEventDisplay(event: GatewayChannelActivity | GatewayLogEntry): ChannelEventDisplay {
  const channel = channelDisplayName(event.channel || 'channel')
  const raw = event.message.trim()
  const outbound = event.direction === 'outbound'
  const deliveryFailure = outbound && /\b(?:undelivered|not delivered|rejected by provider|delivery timed out|send timed out|send cancelled)\b/iu.test(raw)
  if (event.level === 'error' || deliveryFailure || /\boutcome=(?:error|failed)\b|\b(?:send|delivery|reply|polling)\b.{0,50}\b(?:failed|failure|error)\b/iu.test(raw)) {
    return { label: 'Failed', tone: 'danger', title: `${channel} needs attention`, detail: raw }
  }
  if (event.direction === 'outbound' && /^(?:\[?\w+\]?\s+)?send(?:(?:Rich)?Message)?\s+ok\b/iu.test(raw)) {
    return { label: 'Sent', tone: 'success', title: `${channel} message sent`, detail: '' }
  }
  if (/^message processed:\s+channel=/iu.test(raw)) {
    const duration = raw.match(/\bduration=(\S+)/iu)?.[1]
    return { label: 'Processed', tone: 'neutral', title: `${channel} message processed`, detail: duration ? `Completed in ${duration}` : '' }
  }
  if (event.direction === 'outbound' && /\b(?:sending|queued|dispatching)\b/iu.test(raw) && !/\b(?:sent|delivered|send ok)\b/iu.test(raw)) {
    return { label: /\bqueued\b/iu.test(raw) ? 'Queued' : 'Sending', tone: 'neutral', title: `${channel} outgoing message`, detail: raw }
  }
  const delivered = outbound && /^(?:reply|message|delivery|\w+ message) delivered\b/iu.test(raw)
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
