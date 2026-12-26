const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const { registerAgentTerminal, terminalEnv } = require('../electron/agent-terminal.cjs')

test('desktop shell validates the owner, starts at the workspace, accepts cd and reports exit', { timeout: 60000 }, async t => {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'automnia-pty-'))
  t.after(() => fs.rmSync(state, { recursive: true, force: true }))
  fs.mkdirSync(path.join(state, 'child'))
  fs.writeFileSync(path.join(state, 'openclaw.json'), JSON.stringify({ agents: { entries: { demo: { workspace: state } } } }))
  const ipc = new EventEmitter()
  let open
  ipc.handle = (name, fn) => { assert.equal(name, 'automnia:terminal-open'); open = fn }
  const sender = new EventEmitter()
  const event = { sender }
  sender.isDestroyed = () => false
  const packets = []
  const exit = new Promise(resolve => {
    sender.send = (name, packet) => {
      assert.equal(name, 'automnia:terminal-output')
      packets.push(packet)
      if (packet.exitCode !== undefined) resolve(packet.exitCode)
    }
  })
  const close = registerAgentTerminal(ipc, e => e === event, () => state)
  t.after(close)
  assert.throws(() => open({}, 'demo', 100, 24), /Invalid terminal/)
  assert.throws(() => open(event, 'demo', -1, 24), /Invalid terminal/)
  assert.throws(() => open(event, '../other', 100, 24), /Invalid agent/)
  assert.throws(() => open(event, 'missing', 100, 24), /no longer configured/)
  assert.equal(terminalEnv().OPENCLAW_GATEWAY_TOKEN, undefined)
  const { id, cwd } = open(event, 'demo', 100, 24)
  assert.equal(cwd, state)
  const control = (...args) => ipc.emit('automnia:terminal-control', ...args)
  const second = open(event, 'demo', 80, 15)
  assert.notEqual(second.id, id)
  control(event, second.id, 'close')
  control({}, id, 'close')
  control(event, 'wrong', 'close')
  control(event, id, 'resize', 92, 30)
  control(event, id, 'input', process.platform === 'win32'
    ? "cd child; Write-Output ('PTY_OK_' + (Get-Location | Split-Path -Leaf)); exit 0\r"
    : "cd child && printf 'PTY_OK_%s\\n' \"$(basename \"$PWD\")\"; exit 0\r")
  assert.equal(await exit, 0)
  assert.ok(packets.every(p => p.id === id))
  assert.ok(packets.map(p => p.data).join('').includes('PTY_OK_child'))
  assert.equal(sender.listenerCount('destroyed'), 0)
})
