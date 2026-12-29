import assert from 'node:assert/strict'
import test from 'node:test'
import { applyToolSurfaceDefaults, BASIC_RESTRICTED_TOOLS, DYNAMIC_TOOL_SEARCH, fullAccessToolPolicy, namedAgentToolPolicyForAccess, resolveAutomniaToolSearch, restrictedToolDefaults, sharedFullAccessConflict } from '../server/services/agents/dynamicToolPolicy'

test('Full Access reports deployment conflicts without deleting shared policy', () => {
  const policy = { gatewayPolicy: { automations: { scope: 'caller', allowCommandJobs: false } } }
  const original = structuredClone(policy)
  assert.match(sharedFullAccessConflict(policy), /own jobs/)
  assert.deepEqual(policy, original)
  assert.match(sharedFullAccessConflict({ deny: ['automations'] }), /Shared/)
  assert.equal(sharedFullAccessConflict({ allow: ['*'] }), '')
})

test('full operator permission authorizes tools without eagerly exposing schemas', () => {
  const original = { profile: 'minimal', exec: { security: 'full', ask: 'off' }, allow: ['read'], deny: ['exec'], alsoAllow: ['write'], byProvider: { google: { allow: ['read'] } }, sandbox: { tools: { deny: ['exec'] } } }
  assert.deepEqual(fullAccessToolPolicy(original), { profile: 'full', exec: original.exec, alsoAllow: ['write'] })
  assert.deepEqual(original.deny, ['exec'], 'do not mutate input')
  assert.deepEqual(DYNAMIC_TOOL_SEARCH.exclude, ['web_search', 'web_fetch', 'automations', 'browser', 'computer', 'noca_computer', 'noca_browser', 'noca_terminal'].map(name => ({ source: 'openclaw', name })))
})

test('tool-search defaults migrate without overwriting explicit operator choices', () => {
  const legacy = { enabled: true, mode: 'tools' as const, searchDefaultLimit: 3, maxSearchLimit: 8 }
  assert.deepEqual(resolveAutomniaToolSearch(undefined), DYNAMIC_TOOL_SEARCH)
  assert.deepEqual(resolveAutomniaToolSearch(legacy), DYNAMIC_TOOL_SEARCH)
  assert.deepEqual(resolveAutomniaToolSearch({ ...legacy, exclude: DYNAMIC_TOOL_SEARCH.exclude?.slice(0, 2) }), DYNAMIC_TOOL_SEARCH)
  assert.deepEqual(resolveAutomniaToolSearch({ ...legacy, exclude: DYNAMIC_TOOL_SEARCH.exclude?.slice(0, 3) }), DYNAMIC_TOOL_SEARCH)
  for (const custom of [false, { enabled: false }, { ...legacy, exclude: [{ name: 'other' }] }, { ...legacy, maxSearchLimit: 12 }]) {
    assert.equal(resolveAutomniaToolSearch(custom), custom)
  }
  const implicit: { tools?: { codeMode?: unknown; toolSearch?: typeof legacy } } = { tools: { toolSearch: legacy } }
  applyToolSurfaceDefaults(implicit)
  assert.equal(implicit.tools?.codeMode, false)
  assert.deepEqual(implicit.tools?.toolSearch, DYNAMIC_TOOL_SEARCH)
  const explicit = { tools: { codeMode: { enabled: true }, toolSearch: false } }
  applyToolSurfaceDefaults(explicit)
  assert.deepEqual(explicit, { tools: { codeMode: { enabled: true }, toolSearch: false } })
})

test('changing command permissions preserves previously granted tools', () => {
  const access = { host: 'gateway', security: 'allowlist', ask: 'on-miss' } as const
  const previous = { profile: 'full', exec: { security: 'full', ask: 'off' } }
  const updated = namedAgentToolPolicyForAccess(previous, access)
  assert.deepEqual(updated.allow, ['*'])
  assert.deepEqual(restrictedToolDefaults(updated).allow, ['*'])
  assert.equal(previous.exec.security, 'full')
  const restricted = { exec: { security: 'allowlist', ask: 'on-miss' }, allow: ['read'], deny: ['web_search'] }
  assert.deepEqual(namedAgentToolPolicyForAccess(restricted, access).allow, ['read'])
  assert.deepEqual(namedAgentToolPolicyForAccess(restricted, access).deny, ['web_search'])
})
test('restricted and future unconfigured agents retain operator restrictions', () => {
  for (const exec of [undefined, { security: 'allowlist', ask: 'on-miss' }, { security: 'full', ask: 'always' }]) {
    const policy = { exec, allow: ['read'], deny: ['exec'], byProvider: { google: { deny: ['write'] } } }
    assert.equal(fullAccessToolPolicy(policy), policy)
  }
})
test('new restricted agents receive only the basic tool surface', () => {
  assert.deepEqual(restrictedToolDefaults({ profile: 'full' }).allow, [...BASIC_RESTRICTED_TOOLS])
  assert.deepEqual(restrictedToolDefaults({ profile: 'full', allow: ['web_search'] }).allow, ['web_search'])
  assert.deepEqual(restrictedToolDefaults({ profile: 'full', deny: ['browser'] }).deny, ['browser'])
})

test('restricted defaults consolidate legacy device grants without losing denials', () => {
  const grants = ['browser', 'computer']
  assert.deepEqual(restrictedToolDefaults({ alsoAllow: grants }), {
    profile: 'full', allow: [...BASIC_RESTRICTED_TOOLS, ...grants],
  })
  const policy = { allow: ['read', 'browser'], alsoAllow: grants, deny: ['exec'] }
  assert.deepEqual(restrictedToolDefaults(policy), { allow: ['read', ...grants], deny: ['exec'] })
  assert.deepEqual(policy.alsoAllow, grants)
})
