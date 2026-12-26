import assert from 'node:assert/strict'
import test from 'node:test'
import {
  AUTOMNIA_CONTINUATION_PROMPT_PREFIX,
  AUTOMNIA_PRODUCT_IDENTITY,
  AUTOMNIA_TASK_EXECUTION_POLICY,
  composeAutomniaContinuationPrompt,
  composeAutomniaRuntimePrompt,
  composeAutomniaTextPrompt,
  composeAgentRequest,
} from '../server/services/agents/promptEfficiencyPolicy'

test('behavior and skill selections inform the next request and retain the assigned role', () => {
  const responses = new Set(['executor', 'auditor', 'architect', 'researcher', 'hybrid'].map(behaviorProfile => {
    const prompt = composeAgentRequest('a', {
      agentRole: 'Editor', behaviorProfile: behaviorProfile as 'executor' | 'auditor' | 'architect' | 'researcher' | 'hybrid',
      enabledSkills: ['reporting'],
    }, 'Review this')
    assert.match(prompt, /Assigned role: Editor/)
    assert.match(prompt, /reporting/)
    assert.ok(prompt.endsWith('Review this'))
    return prompt
  }))
  assert.equal(responses.size, 5)
})

test('continuation prompts preserve the runtime contract with a small stable prefix', () => {
  const message = 'Run the read-only verification tool and report the observed timestamp.'
  const prompt = composeAutomniaContinuationPrompt(message)

  assert.equal(prompt, `${AUTOMNIA_CONTINUATION_PROMPT_PREFIX}${message}`)
  assert.ok(prompt.startsWith(AUTOMNIA_PRODUCT_IDENTITY))
  assert.match(prompt, /modified OpenClaw backend/)
  assert.match(prompt, /Check current access/)
  assert.match(prompt, /ISO-8601 timestamps/)
  assert.ok(AUTOMNIA_CONTINUATION_PROMPT_PREFIX.length < 600)
  assert.ok(!prompt.includes(AUTOMNIA_TASK_EXECUTION_POLICY))
})

test('runtime variants retain identity and the entire request exactly once', () => {
  const message = 'Review game.html without writing.\n' + 'Preserve animation details. '.repeat(800) + 'Report 2026-12-10T16:30:00Z.  '
  const request = composeAgentRequest('hn-design', { agentName: 'Sky', agentRole: 'UI designer' }, message, true)
  for (const hosted of [false, true]) for (const continuation of [false, true]) {
    const prompt = composeAutomniaRuntimePrompt(request, {
      agentId: 'hn-design', hosted, continuation, compactArtifact: true, skillsRoot: 'skills', teamPort: 4050, workspace: 'C:/demo',
    })
    assert.ok(prompt.endsWith(message))
    assert.equal(prompt.indexOf(message), prompt.lastIndexOf(message))
    assert.match(prompt, /Sky \(hn-design\)/)
    assert.match(prompt, /Assigned role: UI designer/)
    assert.ok(prompt.includes('C:/demo'))
    if (!continuation) {
      assert.match(prompt, /retest the original case/)
      assert.match(prompt, /Before retrying a write/)
      assert.match(prompt, /paused ones/)
    }
  }
  const text = composeAutomniaTextPrompt(request)
  assert.ok(text.endsWith(message))
  assert.match(text, /No tools are attached/)
  assert.doesNotMatch(text, /dispatch_action/)
})
