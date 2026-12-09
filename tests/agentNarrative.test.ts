import assert from 'node:assert/strict'
import test from 'node:test'
import { GatewayNarrativeStream, GATEWAY_NARRATIVE_MAX_CHARS } from '../server/services/gateway/gatewayNarrativeStream'
import { upsertAgentNarrative } from '../src/store/agentNarrative'
import { buildWorkParts } from '../src/components/monitor/agentWorkTimeline'
import { readChatActivity, saveChatActivity } from '../src/store/chatActivityHistory'
import type { AgentActivityEvent } from '../src/types/nexus'

const now = '2026-12-08T17:00:00Z'
let nextId = 0
const id = () => `event-${++nextId}`
const apply = (events: AgentActivityEvent[], event: string, data: Record<string, unknown>) => upsertAgentNarrative(events, event, { runId: 'run-1', ...data }, id, now)

test('commentary snapshots retain paragraphs, stable position and identity across tool work and replay', () => {
  let events = apply([], 'commentary', { itemId: 'intro', text: 'I will check.', sequence: 1 })
  const firstId = events[0].id
  events.push({ id: id(), timestamp: now, type: 'tool.started', label: 'Read file', rawSource: 'test', severity: 'info', surface: 'chat', collapsed: true, dedupeKey: 'tool', payload: { toolId: 'read-1', toolName: 'read' } })
  events = apply(events, 'commentary', { itemId: 'intro', text: 'I will check the configuration.\n\nThen inspect the logs.', sequence: 2 })
  const unchanged = apply(events, 'commentary', { itemId: 'intro', text: 'Old snapshot', sequence: 1 })
  assert.equal(unchanged, events)
  assert.equal(events[0].id, firstId)
  assert.match(events[0].label, /\.\n\nThen/)
  events = apply(events, 'commentary', { itemId: 'next', text: 'The configuration is valid.', sequence: 1 })
  assert.deepEqual(buildWorkParts(events).map(part => part.kind), ['commentary', 'group', 'commentary'])
  events = apply(events, 'commentary', { runId: 'run-2', itemId: 'intro', text: 'A different run.', sequence: 1 })
  assert.equal(events.length, 4, 'run-scoped identities must not overwrite one another')
})

test('native provider thinking uses a separate disclosure and survives history without entering answer text', () => {
  const stream = new GatewayNarrativeStream(text => text.replace(/secret-[\w-]+/g, '[redacted]'))
  const first = stream.consume('thinking', { itemId: 'reason-1', text: 'Compare the logs.\n\n- Check secret-key' })!
  assert.equal(first.event, 'reasoning_summary')
  let events = apply([], first.event, first.data)
  const end = stream.consume('thinking', { itemId: 'reason-1', phase: 'persisted' })!
  events = apply(events, end.event, end.data)
  assert.equal(events[0].type, 'message.reasoning')
  assert.equal(events[0].collapsed, true)
  assert.equal(events[0].payload?.phase, 'complete')
  assert.doesNotMatch(events[0].label, /secret-key/)
  assert.equal(stream.consume('item', { kind: 'reasoning', progressText: 'private internals' }), null)
  assert.equal(stream.consume('lifecycle', { text: 'private logs' }), null)
  assert.equal(stream.consume('thinking', { itemId: 'empty', phase: 'persisted' }), null)
  let saved: string | null = null
  const storage = { getItem: () => saved, setItem: (_: string, value: string) => { saved = value }, removeItem: () => { saved = null } }
  saveChatActivity('response', 'agent', events, storage)
  const restored = buildWorkParts(readChatActivity('response', 'agent', storage))
  assert.equal(restored[0].kind, 'reasoning')
  assert.ok(restored[0].kind === 'reasoning' && restored[0].complete)
  assert.deepEqual(readChatActivity('response', 'another-agent', storage), [])
})

test('snapshot projection deduplicates updates, bounds text and separates missing IDs at tool boundaries', () => {
  const stream = new GatewayNarrativeStream(text => text)
  const first = stream.consume('item', { kind: 'preamble', progressText: 'Checking files.' })!
  assert.equal(stream.consume('item', { kind: 'preamble', progressText: 'Checking files.' }), null)
  stream.boundary()
  const next = stream.consume('item', { kind: 'preamble', progressText: 'Checking results.' })!
  assert.notEqual(first.data.itemId, next.data.itemId)
  const internal = stream.consume('thinking', { itemId: 'envelope', text: '<system-reminder>Internal runtime context</system-reminder>Compare the two results.' })!
  assert.equal(internal.data.text, 'Compare the two results.')
  stream.consume('thinking', { itemId: 'envelope', phase: 'persisted' })
  assert.equal(stream.consume('thinking', { itemId: 'envelope', text: 'Late replay must not reopen a completed summary.' }), null)
  const long = stream.consume('thinking', { itemId: 'long', text: 'a'.repeat(GATEWAY_NARRATIVE_MAX_CHARS + 100) })!
  assert.equal((long.data.text as string).length, GATEWAY_NARRATIVE_MAX_CHARS)
  assert.equal(long.data.truncated, true)
  const delta = stream.consume('thinking', { itemId: 'delta', delta: 'Start' })!
  const more = stream.consume('thinking', { itemId: 'delta', delta: ' next' })!
  assert.equal(delta.data.text, 'Start')
  assert.equal(more.data.text, 'Start next')
  let events: AgentActivityEvent[] = []
  for (let i = 0; i < 150; i++) events = apply(events, 'commentary', { itemId: String(i), text: 'Update', sequence: 1 })
  assert.equal(events.length, 80)
})

test('authored Gateway startup commentary remains visible after history restoration', () => {
  const text = 'I’ll inspect the Gateway configuration first, then check the startup logs.'
  let value: string | null = null
  const storage = { getItem: () => value, setItem: (_: string, next: string) => { value = next }, removeItem: () => { value = null } }
  const events = apply([], 'commentary', { itemId: 'intro', text, sequence: 1 })
  assert.equal(buildWorkParts(events).length, 1)
  saveChatActivity('response', 'agent', events, storage)
  const restored = buildWorkParts(readChatActivity('response', 'agent', storage))
  assert.equal(restored[0].kind === 'commentary' && restored[0].text, text)
})
