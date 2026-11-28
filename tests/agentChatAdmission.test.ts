import test from 'node:test'
import assert from 'node:assert/strict'
import { useNexusStore } from '../src/store/nexusStore'

test('quick handoff does not report admission for a missing agent', async () => {
  let admitted = false
  await assert.rejects(
    useNexusStore.getState().sendPromptToAgent('missing-quick-agent-test', 'Hello', undefined, undefined, undefined, () => { admitted = true }),
    /no longer available/,
  )
  assert.equal(admitted, false)
})

test('cancelled handoffs stop before dispatch and never report admission', async () => {
  const controller = new AbortController()
  controller.abort()
  let admitted = false
  await assert.rejects(
    useNexusStore.getState().sendPromptToAgent('missing-quick-agent-test', 'Hello', undefined, undefined, undefined, () => { admitted = true }, controller.signal),
    { name: 'AbortError' },
  )
  assert.equal(admitted, false)
})
