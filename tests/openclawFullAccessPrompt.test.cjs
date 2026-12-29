const assert = require('node:assert/strict')
const test = require('node:test')
const { automniaFullAccessInstruction, automniaTurnPermissions, patchOpenClawFullAccessPrompt } = require('../scripts/lib/openclaw-full-access-prompt.cjs')

const full = {
  profile: 'full',
  exec: { host: 'gateway', security: 'full', ask: 'off' },
}

test('the live permission summary follows the current agent, effective tools and turn grant', () => {
  const config = { agents: { entries: {
    editor: { tools: full },
    viewer: { tools: { profile: 'full', allow: ['read'] } },
    modern: { tools: { profile: 'full', exec: { host: 'gateway', mode: 'full' }, deny: ['computer'] } },
  } } }
  const surface = { setup: { sessionAgentId: 'editor' }, capabilityToolNames: new Set(['read', 'exec', 'browser', 'automations']) }
  for (const sessionAgentId of ['editor', 'modern']) {
    const summary = automniaTurnPermissions({ config }, { ...surface, setup: { sessionAgentId } })
    assert.match(summary, /Full Access is configured for host commands/)
    assert.match(summary, /Available common tools include read, exec, browser, automations/)
    assert.match(summary, /Unavailable common tools include .*computer/)
    assert.match(summary, /plan all names first/)
  }
  const limited = automniaTurnPermissions({ config }, { setup: { sessionAgentId: 'viewer' }, capabilityToolNames: new Set(['read']) })
  assert.match(limited, /Available common tools include read\./)
  assert.match(limited, /Unavailable common tools include .*exec.*automations/)
  assert.doesNotMatch(limited, /Full Access|plan all names/)
  const personal = automniaTurnPermissions({ config, cronCreatorAuthorityCapability: { personalEditsOnly: true } }, surface)
  assert.match(personal, /personal schedule edits only/)
  assert.doesNotMatch(personal, /plan all names/)
  assert.doesNotMatch(automniaTurnPermissions({ config, permissionMode: 'guarded' }, surface), /Full Access/)
  assert.doesNotMatch(automniaTurnPermissions({ config }, { ...surface, modelToolsEnabled: false }), /Full Access|plan all names/)
  assert.equal(automniaTurnPermissions({ config }, { ...surface, isRawModelRun: true }), undefined)
})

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

test('NOCA examples follow the actual tool grant and use distinct targeting modes', () => {
  const summary = (...capabilityToolNames) => automniaTurnPermissions({ config: {} }, {
    setup: { sessionAgentId: 'swift' }, capabilityToolNames,
  })
  const desktop = summary('noca_computer')
  assert.match(desktop, /"op":"hotkey"/)
  assert.match(desktop, /set_text with a snapshot ref/)
  assert.doesNotMatch(desktop, /"action":"type"/)
  const web = summary('noca_browser')
  assert.match(web, /"action":"type".*"index":7/)
  assert.match(web, /options then select.*option_index/)
  assert.doesNotMatch(web, /"op":"hotkey"/)
  assert.doesNotMatch(summary('read'), /"action":"type"|"op":"hotkey"/)
})
