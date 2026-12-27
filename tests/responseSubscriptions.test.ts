import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgentResponse } from '../src/types/nexus'
import { createResponseLifecycleSelector, createTranscriptSelector } from '../src/store/responseSubscriptions'
import { createTranscriptMerger, combineReplies } from '../src/store/conversationDirectory'
import { prepareRecall, releaseRecall, takeRecall } from '../src/store/chatRecall'

const thread = 'a'.repeat(36)
const other = 'b'.repeat(36)
const row = (id: string): AgentResponse => ({
  agentId: 'agent', id, userTurnId: 'chat:' + id + ':turn', timestamp: '2026-12-27T12:00:00Z',
  response: '', streaming: true, prompt: 'task', durationMs: 0, ok: true,
})

test('background streaming preserves history and selected transcript snapshots across a burst', () => {
  const directory = createResponseLifecycleSelector()
  const selected = createTranscriptSelector(thread, true)
  const hidden = createTranscriptSelector(other, false)
  const a = row(thread)
  const b = row(other)
  const state = { agentResponses: [a, b] }
  const before = [directory(state), selected(state), hidden(state)]
  for (let frame = 1; frame <= 1000; frame++) {
    state.agentResponses = [a, { ...b, response: String(frame), durationMs: frame }]
    assert.equal(directory(state), before[0])
    assert.equal(selected(state), before[1])
    assert.equal(hidden(state), before[2])
  }
  assert.equal(createTranscriptSelector(other, true)(state)[0].response, '1000')
  state.agentResponses = [{ ...a, response: 'hello' }, b]
  assert.equal(selected(state)[0].response, 'hello')
  state.agentResponses = [a, { ...b, steers: ['edit'] }]
  assert.deepEqual(directory(state)[1].steers, ['edit'])
  state.agentResponses = [a, { ...b, streaming: false, response: 'finished' }]
  assert.equal(directory(state)[1].response, 'finished')
  state.agentResponses = []
  assert.deepEqual(directory(state), [])
  assert.deepEqual(selected(state), [])
})

test('team recall sends only a lookup to the worker and discards pending work on account release', async t => {
  const original = globalThis.Worker
  t.after(() => { globalThis.Worker = original })
  const sent: Array<{ id: number; query: { agent: string } }> = []
  let reply!: (id: number) => void
  let stopped = false
  let count = 0
  globalThis.Worker = class {
    onmessage?: (event: unknown) => void
    constructor() {
      count++
      reply = id => this.onmessage?.({ data: { id, text: 'archived answer' } })
    }
    postMessage(message: typeof sent[number]) { sent.push(message) }
    terminate() { stopped = true }
  } as unknown as typeof Worker
  const db = { name: 'automnia-chats:test' } as IDBDatabase
  const turn = 'chat:' + thread + ':turn'
  prepareRecall(db, turn, ['a', 'b'], [other], 'question')
  const a = takeRecall(turn, 'a')
  const b = takeRecall(turn, 'b')
  assert.equal(count, 1)
  assert.deepEqual(sent.map(item => item.query.agent), ['a', 'b'])
  assert.ok(sent.every(item => !('rows' in item.query)))
  reply(sent[1].id)
  assert.equal(await b, 'archived answer')
  releaseRecall(db)
  assert.equal(await a, undefined)
  assert.equal(stopped, true)
})

test('streaming transcript keeps stable order and falls back to normal recovery on settlement', () => {
  const merge = createTranscriptMerger()
  const saved = [{ ...row('saved'), streaming: false, response: 'past' }]
  const a = row(thread)
  const b = row(other)
  const initial = merge([a, b], saved)
  assert.equal(merge([a, b], saved), initial)
  const changed = [{ ...a, response: 'one' }, { ...b, response: 'two' }]
  assert.deepEqual(merge(changed, saved), combineReplies(changed, saved))
  assert.equal(initial.find(item => item.id === thread)?.response, '')
  const final = [{ ...changed[0], timestamp: '2026-12-31T00:00:00Z', streaming: false }, b]
  assert.deepEqual(merge(final, saved), combineReplies(final, saved))
  const settled = [...saved, final[0]]
  assert.deepEqual(merge(changed, settled), combineReplies(changed, settled))
  assert.deepEqual(merge([a, b], settled), combineReplies([a, b], settled))
})
