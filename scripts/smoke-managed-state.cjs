const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { configureManagedState, managedState } = require('../electron/managed-state.cjs')

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'automnia-isolation-'))
const native = path.join(home, '.openclaw')
const managed = path.join(home, '.automnia-control-center', 'runtime-state')
const config = path.join(native, 'openclaw.json')
const original = JSON.stringify({ gateway: { port: 18789 }, agents: { list: [{ id: 'existing' }] } })
const env = {
  HOME: home,
  USERPROFILE: home,
  OPENCLAW_HOME: home,
  OPENCLAW_STATE_DIR: native,
  OPENCLAW_GATEWAY_TOKEN: 'independent-token',
  OPENCLAW_GATEWAY_PORT: '18789',
  OPENCLAW_CONFIG_PATH: config,
  OPENCLAW_PROFILE: 'personal',
  OPENCLAW_BIN: path.join(native, 'openclaw'),
  OPENCLAW_STATE_ROOT: native,
  OPENCLAW_WORKSPACE_ROOT: path.join(native, 'workspace'),
}
function runSetup(args) {
  return spawnSync(process.execPath, [path.join(__dirname, 'setup-openclaw-gateway-auth.mjs'), ...args], {
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...env },
    windowsHide: true, encoding: 'utf8', timeout: 10000,
  })
}

try {
  fs.mkdirSync(native)
  fs.writeFileSync(config, original)
  fs.writeFileSync(path.join(native, '.env'), 'personal=true')
  const scoped = { ...env }
  const runtime = configureManagedState(scoped)
  assert.equal(runtime.state, managed)
  assert.equal(runtime.port, 19789)
  assert.equal(runtime.relay, 19792)
  assert.equal(runtime.workspace, path.join(managed, 'workspace'))
  assert.equal(scoped.OPENCLAW_CONFIG_PATH, path.join(managed, 'openclaw.json'))
  for (const key of ['OPENCLAW_BIN', 'OPENCLAW_GATEWAY_TOKEN', 'OPENCLAW_PROFILE']) assert.equal(scoped[key], undefined)
  assert.deepEqual(configureManagedState(scoped), runtime, 'Electron and the control plane must agree')

  for (const key of ['AUTOMNIA_STATE_DIR', 'AUTOMNIA_USER_DATA_DIR', 'CONTROL_CENTER_WORKSPACE_ROOT', 'CONTROL_CENTER_SESSION_STORE_PATH']) {
    assert.throws(() => managedState({ ...env, [key]: path.join(native, 'child') }), /independent OpenClaw/)
  }
  assert.throws(() => managedState({ ...env, AUTOMNIA_GATEWAY_PORT: '18789' }), /separate/)
  const first = runSetup([])
  assert.equal(first.status, 0, first.stderr)
  const token = JSON.parse(fs.readFileSync(runtime.config, 'utf8')).gateway.auth.token
  assert.ok(token && token !== env.OPENCLAW_GATEWAY_TOKEN)
  assert.equal(runSetup([]).status, 0)
  assert.equal(JSON.parse(fs.readFileSync(runtime.config, 'utf8')).gateway.auth.token, token)
  assert.notEqual(runSetup(['--config', config]).status, 0)
  assert.notEqual(runSetup(['--home', native]).status, 0)
  const alias = path.join(managed, 'agents')
  fs.symlinkSync(native, alias, process.platform === 'win32' ? 'junction' : 'dir')
  assert.throws(() => managedState(env), /independent OpenClaw/)
  assert.notEqual(runSetup([]).status, 0)
  assert.deepEqual(fs.readdirSync(native).sort(), ['.env', 'openclaw.json'])
  assert.equal(fs.readFileSync(config, 'utf8'), original)
  assert.equal(fs.readFileSync(path.join(native, '.env'), 'utf8'), 'personal=true')
  console.log('Managed state isolation and gateway auth checks passed')
} finally {
  fs.rmSync(home, { recursive: true, force: true })
}
