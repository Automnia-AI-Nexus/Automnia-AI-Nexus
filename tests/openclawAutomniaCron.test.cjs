const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { applyAutomniaCronManagement, bindAutomniaCronManagement, waitForAutomniaDirectTurn } = require('../scripts/lib/openclaw-automnia-cron.cjs')

test('busy desktop sends wait for a fresh turn without changing steering, channel or participant authority', () => {
  const { client } = fixture()
  const request = { turnKind: 'main', p: {} }
  const session = { storePath: 'store', sessionKey: 'chat', backingSessionId: 'id', activeRunScopeKey: 'scope', agentId: 'alpha' }
  const send = { client, request, session }
  const busy = () => true
  const idle = () => false
  assert.equal(waitForAutomniaDirectTurn(send, busy, busy), false)
  client.connect.caps.push('automnia-direct-turn')
  assert.equal(waitForAutomniaDirectTurn(send, idle, idle), false)
  assert.equal(waitForAutomniaDirectTurn(send, (store, keys, agent) => {
    assert.deepEqual([store, keys, agent], ['store', ['chat', 'id'], 'alpha'])
    return true
  }, idle), true)
  assert.equal(waitForAutomniaDirectTurn(send, idle, (keys, owner) => {
    assert.deepEqual(keys, ['chat', 'id', 'scope'])
    assert.deepEqual(owner, { storeScope: 'store', agentId: 'alpha' })
    return true
  }), true)
  for (const override of [{ activeSteer: true }, { p: { queueMode: 'steer' } }, { p: { queueMode: 'interrupt' } },
    { systemInputProvenance: {} }, { participating: true }, { humanAddressed: true }, { turnKind: 'subagent' }]) {
    assert.equal(waitForAutomniaDirectTurn({ ...send, request: { ...request, ...override } }, busy, busy), false)
  }
  client.internal.isLocalClient = false
  assert.equal(waitForAutomniaDirectTurn(send, busy, busy), false)
})

test('vendor preparation binds only the external chat hook, is repeatable and detects bundle changes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'automnia-cron-hook-'))
  const handler = path.join(dir, 'chat-send-handler-fixture.mjs')
  const defaults = path.join(dir, 'exec-defaults.preparation-fixture.mjs')
  try {
    fs.writeFileSync(defaults, [
      'import { r as captureOpenClawStateWorkerContext } from "./worker-fixture.mjs";',
      'import { o as prepareExecApprovalsCurrentRead } from "./approvals-fixture.mjs";',
      'prepareExecApprovalsCurrentRead(captureOpenClawStateWorkerContext());',
    ].join('\n'))
    fs.writeFileSync(handler, 'const { client: f, context: d } = e; const { selectedAgent: j } = b; A(d.getRuntimeConfig()); const U = n?.resolve(H);')
    applyAutomniaCronManagement(dir)
    const prepared = fs.readFileSync(handler, 'utf8')
    assert.ok(prepared.includes('bindAutomniaCronManagement(U, f, b.agentId'))
    assert.ok(prepared.includes('(await import("./approvals-fixture.mjs")).o'))
    applyAutomniaCronManagement(dir)
    assert.equal(fs.readFileSync(handler, 'utf8'), prepared)
    fs.writeFileSync(handler, 'const U = n?.resolve(H);')
    assert.throws(() => applyAutomniaCronManagement(dir), /hook changed/)
  } finally {
    fs.unlinkSync(handler)
    fs.unlinkSync(defaults)
    fs.rmdirSync(dir)
  }
})

function fixture() {
  const scope = { active: true, callerOrigin: { kind: 'local' }, isCurrent: () => true }
  const client = {
    internal: { authenticatedOperator: true, isLocalClient: true },
    connect: {
      client: { id: 'gateway-client', mode: 'backend' },
      role: 'operator', scopes: ['operator.admin'], caps: ['automnia-operator-chat'],
    },
  }
  const tools = { profile: 'full', exec: { host: 'gateway', security: 'full', ask: 'off' } }
  const config = { tools: { profile: 'coding' }, agents: { entries: { alpha: { tools } } } }
  const approval = { security: 'full', ask: 'off' }
  const prepare = async () => () => ({ agents: { alpha: approval } })
  const bind = (read = prepare) => bindAutomniaCronManagement(scope, client, 'alpha', () => config, read)
  return { scope, client, config, tools, approval, bind }
}

test('local Full Access operator receives a run-scoped automation grant that follows live revocation', async () => {
  for (const revoke of [
    f => { f.tools.exec.ask = 'on-miss' },
    f => { f.approval.security = 'allowlist' },
    f => { f.config.tools.gatewayPolicy = { automations: { scope: 'caller' } } },
    f => { f.config.agents.entries.alpha.sandbox = { mode: 'all' } },
    f => { delete f.config.agents.entries.alpha },
  ]) {
    const f = fixture()
    await f.bind()
    assert.equal(f.scope.managementEntitlement.source, 'automnia-local-admin')
    assert.equal(f.client.internal.controlUiAdmin, undefined)
    assert.equal(f.scope.isCurrent(), true)
    revoke(f)
    assert.equal(f.scope.isCurrent(), false)
  }
})

test('only previously admitted direct local admin turns with both sides of Full Access qualify', async () => {
  for (const restrict of [
    f => { f.scope.active = false },
    f => { f.scope.isCurrent = () => false },
    f => { f.scope.callerOrigin.kind = 'external' },
    f => { f.client.internal.authenticatedOperator = false },
    f => { f.client.internal.isLocalClient = false },
    f => { f.client.connect.role = 'node' },
    f => { f.client.connect.scopes = ['operator.write'] },
    f => { f.client.connect.caps = [] },
    f => { f.tools.exec.security = 'allowlist' },
    f => { f.tools.allow = ['read'] },
    f => { f.approval.ask = 'always' },
    f => { f.config.tools.deny = ['cron'] },
  ]) {
    const f = fixture()
    restrict(f)
    await f.bind()
    assert.equal(f.scope.managementEntitlement, undefined)
  }
  const f = fixture()
  await f.bind(async () => { throw new Error('unavailable') })
  assert.equal(f.scope.managementEntitlement, undefined)
  await f.bind(async () => {
    f.scope.active = false
    return () => ({ agents: { alpha: f.approval } })
  })
  assert.equal(f.scope.managementEntitlement, undefined)
})

test('preserves original connection guard and existing owner authority', async () => {
  const f = fixture()
  let live = true
  f.scope.isCurrent = () => live
  await f.bind()
  live = false
  assert.equal(f.scope.isCurrent(), false)
  const owner = fixture()
  const entitlement = { source: 'control-ui-admin' }
  owner.scope.managementEntitlement = entitlement
  await owner.bind()
  assert.equal(owner.scope.managementEntitlement, entitlement)
})
