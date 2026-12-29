import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import express from 'express'
import { registerAgentConfigRoutes } from '../server/routes/agentConfigRoutes'
import { agentAutomation, agentBrowserProfile, automationBlocker, ensureAutomationRuntime, setAgentAutomation } from '../server/services/agents/agentAutomation'
import { fullAccessToolPolicy, namedAgentToolPolicyForAccess } from '../server/services/agents/dynamicToolPolicy'

type Runtime = Parameters<typeof ensureAutomationRuntime>[0]
const both = { browser: true, computer: true }
const neither = { browser: false, computer: false }

test('automation grants survive command changes without granting desktop to wildcard agents', () => {
  const policy = { allow: ['read'], deny: ['exec'], byProvider: { restricted: { deny: ['computer'] } } }
  const granted = setAgentAutomation(policy, both)
  assert.deepEqual(agentAutomation(granted), both)
  assert.deepEqual(granted.allow, ['read', 'browser', 'computer'])
  assert.deepEqual(granted.byProvider, policy.byProvider)
  assert.deepEqual(granted.deny, ['exec'])
  const full = fullAccessToolPolicy({ ...granted, exec: { security: 'full', ask: 'off' } })
  assert.deepEqual(agentAutomation(full), both)
  const ask = namedAgentToolPolicyForAccess(full, { host: 'gateway', security: 'allowlist', ask: 'on-miss' })
  assert.deepEqual(agentAutomation(ask), both)
  assert.deepEqual(agentAutomation(fullAccessToolPolicy(setAgentAutomation(full, neither))), neither)
  assert.equal(agentAutomation({ allow: ['*'] }).computer, false)
  assert.equal(agentAutomation({ profile: 'full' }).computer, false)
  assert.deepEqual(setAgentAutomation({ allow: ['computer'] }, neither), { deny: ['*'] })
  assert.deepEqual(setAgentAutomation({ deny: ['*'] }, both), { allow: ['browser', 'computer'] })
})

test('browser port allocation preserves existing profiles and isolates unlocked computer provider', () => {
  const config: Runtime = {
    gateway: { port: 18789 },
    tools: { profile: 'coding', alsoAllow: ['browser'] },
    agents: { list: [
      { id: 'alpha', tools: { allow: ['computer', 'browser'] } },
      { id: 'beta', tools: { allow: ['*'] } },
      { id: 'gamma', tools: { allow: ['read'] } },
    ] },
    browser: { profiles: { work: { cdpPort: 18801 }, remote: { cdpUrl: 'http://localhost:18802' } } },
  }
  ensureAutomationRuntime(config)
  const a = agentBrowserProfile('alpha')
  const b = agentBrowserProfile('beta')
  assert.notEqual(a, b)
  assert.equal(config.browser?.profiles?.[a].cdpPort, 18803)
  assert.equal(config.browser?.profiles?.[b].cdpPort, 18804)
  assert.equal(config.browser?.profiles?.[agentBrowserProfile('gamma')], undefined)
  assert.ok(config.agents?.list?.[1].tools?.deny?.includes('computer'))
  if (process.platform === 'win32' || process.platform === 'linux') {
    assert.equal(config.plugins?.entries?.['cua-computer'].enabled, true)
    assert.ok(config.tools?.alsoAllow?.includes('computer'))
  }
  const saved = structuredClone(config)
  ensureAutomationRuntime(config)
  assert.deepEqual(config, saved)
  assert.match(automationBlocker({ plugins: { deny: ['cua-computer'] } }, 'computer'), /shared/)
  assert.match(automationBlocker({ tools: { allow: ['read'] } }, 'browser'), /blocks/)
})

test('Permissions API persists independent switches, reloads the editor, and resets the next turn', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'automation-settings-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  let local = { agent: {}, identity: {}, routing: { workspace: dir }, memory: { journalDir: dir }, sandbox: { mode: 'off' }, tools: { allow: ['read'] } }
  let runtime: Runtime = { agents: { list: [{ id: 'alpha', tools: local.tools }] } }
  let resets = 0
  const app = express()
  app.use(express.json())
  registerAgentConfigRoutes(app, {
    readOpenclawConfig: async () => structuredClone(runtime),
    getAgentById: async () => {
      const config = structuredClone(runtime)
      return { config, target: config.agents?.list?.[0] }
    },
    ensureAgentLocalConfig: async () => structuredClone(local),
    agentLocalConfigPath: () => path.join(dir, 'settings.json'),
    normalizeAgentToolsConfig: (value: unknown) => value,
    normalizeSandboxConfig: (value: unknown) => value,
    applyExecutionWorkspaceToLocalConfig: () => {},
    writeTextFileWithLockRetry: async (_file: string, data: string) => { local = JSON.parse(data) },
    rememberAgentLocalConfigCache: async () => {},
    applyLocalConfigToGlobal: (_id:string, saved:typeof local, config:Runtime) => {
      const entry = config.agents?.list?.[0]
      if (entry) entry.tools = saved.tools
    },
    writeOpenclawConfig: async (config: Runtime) => { runtime = config },
    resetAgentTurnSessionsForAgentContextChange: () => { resets++ },
  } as unknown as Parameters<typeof registerAgentConfigRoutes>[1])
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.close() })
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/party/agent/alpha/config'
  const save = (automation: unknown) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ automation }) })
  assert.equal((await save({ computer: true })).status, 400)
  runtime.plugins = { deny: ['cua-computer'] }
  assert.equal((await save(both)).status, 409)
  assert.equal(resets, 0)
  runtime.plugins = {}
  for (const settings of [{ ...both, showBrowser: true }, { browser: true, computer: false, showBrowser: false }, { ...neither, showBrowser: false }]) {
    assert.equal((await save(settings)).status, 200)
    const read = await fetch(url).then(response => response.json())
    assert.deepEqual(read.data.config.automation, settings)
    assert.deepEqual(runtime.agents?.list?.[0].tools, local.tools)
    assert.ok(local.tools.allow.includes('read'))
  }
  assert.equal(resets, 3)
  const setup = url.replace(/config$/, 'noca')
  const status = await fetch(setup).then(response => response.json())
  const settings = new URL('/api/settings/noca', url)
  const shared = await fetch(settings).then(response => response.json())
  assert.equal(shared.data.grants, 0)
  assert.equal(shared.data.installed, status.data.installed)
  const postSettings = (action: string) => fetch(settings, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) })
  assert.equal((await postSettings('execute')).status, 400)
  assert.equal(typeof status.data.installed, 'boolean')
  assert.equal(typeof status.data.supported, 'boolean')
  assert.equal(status.data.version, '0.0.2')
  assert.equal((await fetch(setup, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"action":"start"}' })).status, 400)
  assert.equal((await save({ ...both, noca_computer: true })).status, 400)
  assert.equal((await save({ ...both, noca_browser: true })).status, 400)
  assert.equal((await save({ ...neither, noca_terminal: true })).status, 409)
  const noca = { ...neither, noca_computer: true }
  runtime.plugins = { deny: ['automnia-noca'] }
  assert.equal((await save(noca)).status, 409)
  runtime.plugins = {}
  if (!status.data.installed || status.data.issue) {
    assert.equal((await save(noca)).status, 409)
    assert.equal(resets, 3)
  } else {
    assert.equal((await save(noca)).status, 200)
    assert.equal((await fetch(url).then(response => response.json())).data.config.automation.noca_computer, true)
    assert.equal((await save(neither)).status, 200)
    assert.ok(local.tools.allow.includes('noca_computer'), 'legacy editors must preserve an existing grant')
    assert.equal((await save({ ...neither, noca_computer: false })).status, 200)
    assert.ok(!local.tools.allow.includes('noca_computer'))
  }
  if (status.data.browserInstalled) {
    assert.equal((await save({ ...neither, noca_browser: true })).status, 200)
    assert.deepEqual((await fetch(settings).then(response => response.json())).data.agentIds, ['alpha'])
    assert.ok(local.tools.allow.includes('noca_browser'))
    assert.equal((await save(neither)).status, 200)
    assert.ok(local.tools.allow.includes('noca_browser'))
    assert.equal((await save({ ...neither, noca_browser: false })).status, 200)
    assert.ok(!local.tools.allow.includes('noca_browser'))
  }
})

test('switching command access cannot reactivate group-blocked device grants', () => {
  const policy = { allow: ['browser', 'computer', 'noca_browser', 'noca_computer', 'noca_terminal'], deny: ['group:nodes', 'group:ui', 'group:runtime'] }
  const full = namedAgentToolPolicyForAccess(policy, { host: 'gateway', security: 'full', ask: 'off' })
  assert.deepEqual(agentAutomation(fullAccessToolPolicy(full)), neither)
  assert.deepEqual(agentAutomation(setAgentAutomation({ allow: [' Computer ', 'read'] }, neither)), neither)
  assert.deepEqual(agentAutomation(setAgentAutomation({ deny: [' * '] }, both)), both)
})
