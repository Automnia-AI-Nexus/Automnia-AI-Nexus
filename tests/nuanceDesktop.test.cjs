const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const { randomUUID } = require('node:crypto')

function desktop() {
  const handlers = new Map()
  const sender = {}
  const electron = {
    app: { getPath: () => '/mock' },
    ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
    safeStorage: {
      isEncryptionAvailable: () => true,
      decryptString: () => JSON.stringify({ apiKey: 'nk_demo', prompt: 'Help', camera: true }),
    },
    systemPreferences: { askForMediaAccess: async () => true },
    shell: { openExternal: async () => {} },
  }
  const storage = {
    readFile: async () => randomUUID(),
    writeFile: async () => {},
    rm: async () => {},
  }
  const api = {}
  const minting = Promise.withResolvers()
  const first = Promise.withResolvers()
  let calls = 0
  vm.runInNewContext(fs.readFileSync('electron/nuance-live.cjs', 'utf8'), {
    exports: api, process, AbortSignal, URL,
    require(name) {
      if (name === 'electron') return electron
      if (name === 'node:fs/promises') return storage
      return require(name)
    },
    fetch: async () => {
      if (++calls === 1) { minting.resolve(); await first.promise }
      return Response.json({ token: 'st_demo' })
    },
  })
  const grants = api.registerNuanceLive(event => event.sender === sender)
  const invoke = (name, ...args) => handlers.get('nuance:' + name)({ sender }, ...args)
  return { invoke, grants, sender, minting: minting.promise, resume: first.resolve }
}

test('a late token from an older call cannot replace the current desktop grant', async () => {
  const { invoke, grants, sender, minting, resume } = desktop()
  const stale = invoke('start', 'first', 'First', false)
  await minting
  const current = await invoke('start', 'second', 'Second', true)
  resume()
  await assert.rejects(stale, /superseded/)
  assert.equal(await invoke('camera', current.ticket), true)
  assert.equal(grants.consumeCamera(sender), true)
  assert.equal(grants.consumeCamera(sender), false)
  await invoke('end', current.ticket)
  assert.equal(await invoke('camera', current.ticket), false)
})

test('forgetting a Nuance profile also cancels a pending desktop grant', async () => {
  const { invoke, minting, resume } = desktop()
  const stale = invoke('start', 'first', 'First', false)
  await minting
  await invoke('forget', 'first')
  resume()
  await assert.rejects(stale, /superseded/)
})
