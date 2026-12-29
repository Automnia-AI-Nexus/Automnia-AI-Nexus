import test from 'node:test'
import assert from 'node:assert/strict'
import { conversationParts, recordDirection, steerPoint } from '../src/store/chatDirections'
import { savedReply } from '../src/store/chatThreads'
import type { AgentResponse, AgentActivityEvent } from '../src/types/nexus'

const at = (seconds: number) => new Date(seconds * 1000).toISOString()
const base: AgentResponse = { id: 'agent-run', agentId: 'mira', timestamp: at(1), prompt: 'Start',
  durationMs: 0, response: 'Before.', ok: true, streaming: true }
const event = (time: number, id: string) => ({ timestamp: at(time), type: 'tool.start', payload: { toolCallId: id }, id: String(time) } as AgentActivityEvent)
test('confirmed directions separate earlier work from the ongoing reply and survive archive reload', () => {
  const first = recordDirection([base], base.id, 'Use euros', steerPoint(base, 'a', at(3)))[0]
  const middle = { ...first, response: first.response + ' Middle.' }
  const next = recordDirection([middle], base.id, 'Add tax', steerPoint(middle, 'b', at(5)))[0]
  const live = { ...next, response: next.response + ' Final.', activity: [event(2, 'a'), event(4, 'b'), event(6, 'c')] }
  for (const entry of [live, savedReply(live)]) {
    const parts = conversationParts([{ entry, index: 0 }])
    assert.deepEqual(parts.map(p => p.kind === 'user' ? p.text : p.row.entry.response), ['Before.', 'Use euros', ' Middle.', 'Add tax', ' Final.'])
    assert.deepEqual(parts.flatMap(p => p.kind === 'agent' ? p.row.entry.activity?.length : []), [1, 1, 1])
    const last = parts.at(-1)
    assert.ok(last?.kind === 'agent' && last.row.entry.id === base.id && !last.past)
  }
})
test('a replaced final response stays intact and one team direction produces one user message', () => {
  const rows = [base, { ...base, id: 'other', agentId: 'ben' }].map((row, index) => {
    const point = steerPoint(row, 'a', at(3))
    const [updated] = recordDirection([row], row.id, 'Use euros', point)
    const [replayed] = recordDirection([updated], row.id, 'Use euros', point)
    return { entry: { ...replayed, response: 'Replaced final response' }, index }
  })
  const parts = conversationParts(rows)
  assert.deepEqual(parts.map(p => p.kind === 'user' ? p.targets : p.row.entry.response), [['mira', 'ben'], 'Replaced final response', 'Replaced final response'])
})
