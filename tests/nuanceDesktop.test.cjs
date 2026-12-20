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
      getSelectedStorageBackend: () => 'gnome_libsecret',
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
  const requests = []
  let calls = 0
  vm.runInNewContext(fs.readFileSync('electron/nuance-live.cjs', 'utf8'), {
    exports: api, process, AbortSignal, URL,
    require(name) {
      if (name === 'electron') return electron
      if (name === 'node:fs/promises') return storage
      return require(name)
    },
    fetch: async (_url, options) => {
      requests.push(JSON.parse(options.body))
      if (++calls === 1) { minting.resolve(); await first.promise }
      return Response.json({ token: 'st_demo' })
    },
  })
  const grants = api.registerNuanceLive(event => event.sender === sender)
  const invoke = (name, ...args) => handlers.get('nuance:' + name)({ sender }, ...args)
  return { invoke, grants, sender, requests, minting: minting.promise, resume: first.resolve }
}

test('session prompts describe real tools for team, regular and conversation calls', async () => {
  const { invoke, requests, resume } = desktop()
  resume()
  for (const scope of [true, 'solo', false]) await invoke('start', 'emma', 'Emma', scope)
  const [team, solo, chat] = requests
  const tools = request => request.interface_setup.delegation.responses.tools
  for (const request of requests) {
    assert.equal(request.interface_setup.delegation.responses.model, 'default')
    assert.equal(request.interface_setup.runtime_tools.stay_quiet, true)
    assert.match(request.personality.system_prompt, /Emma.*\nHelp\n/)
    assert.doesNotMatch(request.personality.system_prompt, /continue talking/i)
  }
  assert.equal(tools(team).length, 7)
  assert.ok(tools(team).find(tool => tool.name === 'delegate_task').annotations.destructiveHint)
  assert.ok(tools(team).find(tool => tool.name === 'list_workers').annotations.readOnlyHint)
  assert.match(team.personality.system_prompt, /discover, assign and schedule/)
  assert.match(team.personality.system_prompt, /skip recaps and unsolicited goodbyes/)
  assert.match(team.interface_setup.delegation.responses.instructions, /Never poll/)
  assert.deepEqual(tools(solo).map(tool => tool.name).sort(), ['ask_model', 'get_task_status', 'open_target', 'workspace_status'])
  assert.equal(tools(chat).length, 0)
  assert.match(chat.personality.system_prompt, /Conversation only/)
})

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
