const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { restore } = require('../scripts/restore-managed-telegram.cjs')

function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'telegram-import-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const source = path.join(home, '.openclaw')
  const state = path.join(home, '.automnia-control-center', 'runtime-state')
  const config = path.join(state, 'openclaw.json')
  fs.mkdirSync(path.join(source, 'state'), { recursive: true })
  fs.mkdirSync(state, { recursive: true })
  const db = new DatabaseSync(path.join(source, 'state', 'openclaw.sqlite'))
  db.exec(`CREATE TABLE channel_pairing_allow_entries (channel_key, account_id, entry);
    INSERT INTO channel_pairing_allow_entries VALUES ('telegram','default','42'),('discord','default','87');`)
  db.close()
  const old = {
    agents: { entries: { analyst: { name: 'Analyst', workspace: source, tools: { profile: 'full' } } } },
    channels: { telegram: { enabled: true, botToken: '1:example', accounts: {
      analyst: { tokenFile: path.join(source, 'other.token'), dmPolicy: 'allowlist', allowFrom: ['51'] },
    } } },
    bindings: [
      { match: { channel: 'telegram', accountId: 'analyst' }, agentId: 'analyst' },
      { match: { channel: 'telegram', accountId: '*' }, agentId: 'lead' },
    ],
  }
  fs.writeFileSync(path.join(source, 'other.token'), '2:other')
  fs.writeFileSync(path.join(source, 'openclaw.json'), JSON.stringify(old))
  fs.writeFileSync(config, JSON.stringify({
    agents: { entries: { lead: { name: 'Managed' } }, defaults: { model: { primary: 'local/test' } } },
    plugins: { allow: ['browser'] }, channels: { discord: {} },
  }))
  return { source, state, config, old, run: validate => restore(source, { USERPROFILE: home, HOME: home }, validate) }
}

test('restores isolated credentials, scoped senders and missing identities without importing agent grants', t => {
  const { source, state, config, old, run } = fixture(t)
  assert.equal(run(env => assert.notEqual(env.OPENCLAW_CONFIG_PATH, config)), 2)
  const restored = JSON.parse(fs.readFileSync(config, 'utf8'))
  assert.deepEqual(restored.plugins.allow, ['browser', 'telegram'])
  assert.equal(restored.plugins.entries.telegram.enabled, true)
  assert.deepEqual(restored.bindings, old.bindings)
  assert.deepEqual(restored.channels.discord, {})
  const accounts = restored.channels.telegram.accounts
  assert.deepEqual(accounts.default.allowFrom, ['42'])
  assert.deepEqual(accounts.analyst.allowFrom, ['51'])
  assert.equal(fs.readFileSync(accounts.analyst.tokenFile, 'utf8').trim(), '2:other')
  assert.equal(fs.readFileSync(accounts.default.tokenFile, 'utf8').trim(), '1:example')
  assert.equal(restored.channels.telegram.botToken, undefined)
  assert.equal(restored.agents.entries.lead.name, 'Managed')
  assert.equal(restored.agents.entries.analyst.workspace, path.join(state, 'workspace'))
  assert.equal(restored.agents.entries.analyst.tools, undefined)
  assert.equal(fs.readFileSync(path.join(source, 'openclaw.json'), 'utf8'), JSON.stringify(old))
  assert.throws(() => run(() => {}), /already configured/)
})

test('failed validation and concurrent changes leave no imported tokens', t => {
  const { state, config, run } = fixture(t)
  const original = fs.readFileSync(config, 'utf8')
  assert.throws(() => run(() => { throw new Error('invalid') }), /invalid/)
  assert.equal(fs.readFileSync(config, 'utf8'), original)
  assert.throws(() => run(() => fs.appendFileSync(config, ' ')), /changed during restore/)
  assert.equal(fs.readFileSync(config, 'utf8'), original + ' ')
  assert.deepEqual(fs.readdirSync(path.join(state, 'credentials')), [])
})

test('existing credentials are never replaced and outside token files are rejected', t => {
  const { state, source, old, run } = fixture(t)
  const directory = path.join(state, 'credentials')
  fs.mkdirSync(directory)
  const existing = path.join(directory, 'telegram-default.token')
  fs.writeFileSync(existing, 'keep')
  assert.throws(() => run(() => {}), /EEXIST/)
  assert.deepEqual(fs.readdirSync(directory), ['telegram-default.token'])
  assert.equal(fs.readFileSync(existing, 'utf8'), 'keep')
  old.channels.telegram.accounts.analyst.tokenFile = existing
  fs.writeFileSync(path.join(source, 'openclaw.json'), JSON.stringify(old))
  assert.throws(() => run(() => {}), /outside the source/)
})
