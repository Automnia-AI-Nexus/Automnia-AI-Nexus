const assert = require('node:assert/strict')
const test = require('node:test')
const { automniaFullAccessInstruction, patchOpenClawFullAccessPrompt } = require('../scripts/lib/openclaw-full-access-prompt.cjs')

const full = {
  profile: 'full',
  exec: { host: 'gateway', security: 'full', ask: 'off' },
}

test('Automnia explains Full Access for the selected agent and respects narrower policies', () => {
  const config = {
    tools: { profile: 'coding' },
    agents: {
      entries: {
        'tax-strategist': { tools: full, sandbox: { mode: 'off' } },
        'ask-first': { tools: { ...full, exec: { host: 'gateway', security: 'allowlist', ask: 'on-miss' } } },
        restricted: { tools: { ...full, allow: ['read', 'write'] } },
        sandboxed: { tools: full, sandbox: { mode: 'all' } },
      },
    },
  }
  const instruction = automniaFullAccessInstruction({ config, agentId: 'tax-strategist' })
  assert.match(instruction, /Full Access is enabled/)
  assert.match(instruction, /Carry out authorized work directly/)
  for (const agentId of ['ask-first', 'restricted', 'sandboxed', 'missing']) {
    assert.equal(automniaFullAccessInstruction({ config, agentId }), '')
  }
  assert.equal(automniaFullAccessInstruction({ config, agentId: 'tax-strategist', toolsAllow: ['read'] }), '')
  assert.equal(automniaFullAccessInstruction({
    config: { ...config, tools: { ...config.tools, deny: ['exec'] } },
    agentId: 'tax-strategist',
  }), '')
  assert.match(automniaFullAccessInstruction({
    config: { agents: { list: [{ id: 'legacy', tools: full }] } },
    agentId: 'legacy',
  }), /Full Access is enabled/)
})

test('system prompt preparation adds the Full Access instruction once and preserves existing instructions', async () => {
  const fixture = 'async function prepareAttemptSystemPromptAdditions(e) {\n\tlet t = e.extraSystemPrompt;\n\treturn { extraSystemPrompt: t };\n}'
  const patched = patchOpenClawFullAccessPrompt(fixture)
  assert.equal(patchOpenClawFullAccessPrompt(patched), patched)
  const prepare = new Function(patched + '\nreturn prepareAttemptSystemPromptAdditions;')()
  const result = await prepare({ config: { tools: full }, agentId: 'main', extraSystemPrompt: 'Existing instructions.' })
  assert.match(result.extraSystemPrompt, /^Existing instructions\.\n\nAutomnia Full Access is enabled/)
  assert.equal((await prepare({ config: {}, agentId: 'main', extraSystemPrompt: 'Existing instructions.' })).extraSystemPrompt, 'Existing instructions.')
})
