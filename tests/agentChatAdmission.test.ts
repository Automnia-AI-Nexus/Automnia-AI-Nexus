import test from 'node:test'
import assert from 'node:assert/strict'
import { selectAgentForPrompt } from '../src/store/agentChatAdmission'

const available = { id: 'agent-a', name: 'Agent A' }
const base = { agentId: 'agent-a', agents: [available], message: 'Hello', retired: false, requireAdmission: true }

test('prompt admission rejects missing, retired, and empty targets before accepting work', () => {
  assert.equal(selectAgentForPrompt(base), available)
  assert.throws(() => selectAgentForPrompt({ ...base, agentId: 'missing' }), /no longer available/)
  assert.throws(() => selectAgentForPrompt({ ...base, retired: true }), /no longer available/)
  assert.throws(() => selectAgentForPrompt({ ...base, message: '' }), /no longer available/)
  for (const change of [{ agentId: 'missing' }, { retired: true }, { message: '' }]) {
    assert.equal(selectAgentForPrompt({ ...base, ...change, requireAdmission: false }), null)
  }
})

test('cancelled admission takes precedence over a valid or missing target', () => {
  const controller = new AbortController()
  controller.abort()
  for (const agentId of ['agent-a', 'missing']) {
    assert.throws(() => selectAgentForPrompt({ ...base, agentId, signal: controller.signal }), { name: 'AbortError' })
  }
})
