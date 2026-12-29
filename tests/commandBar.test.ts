import test from 'node:test'
import assert from 'node:assert/strict'
import { barTarget } from '../src/components/settings/commandBar'
import type { AgentResponse } from '../src/types/nexus'

const row = { agentId: 'mira', id: 'response', streaming: true, userTurnId: 'turn' } as AgentResponse

test('desktop commands steer only an admitted single live chat for the selected agent', () => {
  const ready = { ...row, gatewayRunId: 'active' }
  assert.equal(barTarget('mira', [], []).target, '')
  assert.equal(barTarget('mira', [row], []).blocked, true)
  assert.equal(barTarget('mira', [row], []).target, 'response')
  assert.equal(barTarget('mira', [ready], ['mira']).blocked, false)
  assert.equal(barTarget('mira', [ready, { ...ready, id: 'other' }], []).blocked, true)
  assert.equal(barTarget('elena', [ready], []).target, '')
  assert.equal(barTarget('mira', [{ ...ready, streaming: false }], ['mira']).blocked, true)
  assert.equal(barTarget('mira', [{ ...ready, transport: 'command-console-queue' }], []).target, '')
  assert.equal(barTarget('mira', [{ ...ready, missionId: 'context' }], []).target, 'response')
})
