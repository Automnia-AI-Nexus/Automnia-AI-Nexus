import assert from 'node:assert/strict'
import test from 'node:test'
import type { GatewayChannelActivity } from '../src/hooks/useRuntimeStatus'
import { channelEventDisplay } from '../src/components/monitor/channelHistoryPresentation'

const event: GatewayChannelActivity = { id: 1, timestamp: '2026-12-09T12:00:00Z', channel: 'telegram', direction: 'outbound', message: 'telegram sendRichMessage ok chat=[redacted] message=456' }
test('Telegram send acknowledgements are not presented as confirmed delivery or invented message text', () => {
  const display = channelEventDisplay(event)
  assert.equal(display.label, 'Sent')
  assert.match(display.detail, /content was not included/u)
  assert.equal(channelEventDisplay({ ...event, message: 'Reply delivered' }).label, 'Delivered')
})
test('inbound processing failures never appear as successful received or sent messages', () => {
  assert.equal(channelEventDisplay({ ...event, direction: 'inbound', message: 'message processed: channel=telegram outcome=error duration=15ms' }).tone, 'danger')
  assert.equal(channelEventDisplay({ ...event, direction: 'inbound', message: 'message processed: channel=telegram outcome=ok duration=15ms' }).label, 'Processed')
})
test('message bodies remain complete in the event presentation', () => {
  const body = 'A complete message.\n'.repeat(100)
  assert.equal(channelEventDisplay({ ...event, direction: 'inbound', message: body }).detail, body.trim())
})
test('pending outbound attempts are distinct from successful sends', () => {
  assert.equal(channelEventDisplay({ ...event, message: 'Sending Telegram message' }).label, 'Sending')
  assert.equal(channelEventDisplay({ ...event, message: 'Telegram reply queued' }).label, 'Queued')
  assert.equal(channelEventDisplay({ ...event, message: 'Telegram delivery failed' }).label, 'Failed')
})
