import assert from 'node:assert/strict'
import test from 'node:test'
import type { GatewayChannelActivity } from '../src/hooks/useRuntimeStatus'
import { channelEventDisplay } from '../src/components/monitor/channelHistoryPresentation'

const event: GatewayChannelActivity = { id: 1, timestamp: '2026-12-09T12:00:00Z', channel: 'telegram', direction: 'outbound', message: 'telegram sendRichMessage ok chat=[redacted] message=456' }
test('Telegram send acknowledgements are not presented as confirmed delivery or invented message text', () => {
  const display = channelEventDisplay(event)
  assert.equal(display.label, 'Sent')
  assert.equal(display.detail, '')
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
test('receipt-like incoming text is preserved and negative delivery is not success', () => {
  assert.equal(channelEventDisplay({ ...event, direction: 'inbound', message: 'sendMessage ok' }).label, 'Received')
  assert.equal(channelEventDisplay({ ...event, message: 'Message not delivered' }).tone, 'danger')
  assert.equal(channelEventDisplay({ ...event, message: 'Was the report delivered?' }).label, 'Sent')
})
test('pending outbound attempts are distinct from successful sends', () => {
  assert.equal(channelEventDisplay({ ...event, message: 'Sending Telegram message' }).label, 'Sending')
  assert.equal(channelEventDisplay({ ...event, message: 'Telegram reply queued' }).label, 'Queued')
  assert.equal(channelEventDisplay({ ...event, message: 'Telegram delivery failed' }).label, 'Failed')
})

test('a queued message with a negative receipt takes precedence over pending delivery', () => {
  for (const message of ['Queued reply not delivered', 'Sending message · delivery timed out', 'Send cancelled']) {
    assert.equal(channelEventDisplay({ ...event, message }).label, 'Failed')
  }
})
