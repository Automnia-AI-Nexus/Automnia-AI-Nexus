import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { host, platformInfo } from '../plugins/automnia-noca/platform.mjs'
import { compactOpenAiTools } from '../infra/gcloud/service/tokenOptimization.js'
import { definitions } from '../plugins/automnia-noca/services.mjs'
import plugin, { createDesktop, granted } from '../plugins/automnia-noca/index.mjs'
import { discover, drawPaths, observation, parameters, planRequest, toolResult } from '../plugins/automnia-noca/actions.mjs'
import { installNocaArchive, nocaPluginPath, removeNocaInstallation } from '../server/services/agents/nocaSetup.ts'
import { agentAutomation, automationBlocker, ensureAutomationRuntime, setAgentAutomation } from '../server/services/agents/agentAutomation.ts'
import { fullAccessToolPolicy } from '../server/services/agents/dynamicToolPolicy.ts'

const name = 'noca_computer'
const id = 'automnia-noca'
const onlyNoca = { browser: false, computer: false, noca_computer: true }
const ctx = { agentId: 'alpha', sessionKey: 'agent:alpha:main' }

test('NOCA needs an explicit grant, switches controllers and respects deployment policy', () => {
  const initial = { allow: ['read', 'computer'], deny: ['exec'] }
  const enabled = setAgentAutomation(initial, onlyNoca)
  assert.deepEqual(enabled.allow, ['read', name])
  assert.ok(enabled.deny.includes('computer'))
  assert.deepEqual(agentAutomation(enabled), onlyNoca)
  assert.deepEqual(agentAutomation(fullAccessToolPolicy({ ...enabled, exec: { security: 'full', ask: 'off' } })), onlyNoca)
  const disabled = setAgentAutomation(enabled, { ...onlyNoca, noca_computer: false, computer: true })
  assert.deepEqual(disabled.allow, ['read', 'computer'])
  assert.ok(disabled.deny.includes(name))
  const config = { agents: { list: [{ id: 'alpha', tools: enabled }] }, tools: { profile: 'coding' } }
  ensureAutomationRuntime(config)
  if (host.supported) {
    assert.deepEqual(config.plugins.load.paths, [nocaPluginPath()])
    assert.ok(config.tools.alsoAllow.includes(name))
    const copy = structuredClone(config)
    ensureAutomationRuntime(config)
    assert.deepEqual(config, copy)
  }
  for (const blocked of [{ plugins: { deny: [id] } }, { tools: { allow: ['read'] } }, { tools: { deny: ['computer'] } }]) {
    assert.ok(automationBlocker(blocked, name))
  }
})

test('OpenClaw tool factory filters other agents and wildcard or sandbox access', () => {
  const config = { plugins: { entries: { [id]: { enabled: true } } }, agents: { entries: {
    alpha: { tools: { alsoAllow: [name] } }, beta: { tools: { profile: 'full', allow: ['*'] } },
  } } }
  plugin.register({ config, registerTool(factory, options) {
    assert.ok(options.optional)
    if (options.name !== name) {
      assert.ok(['noca_browser', 'noca_terminal'].includes(options.name))
      assert.equal(factory(ctx), null)
      return
    }
    assert.equal(factory(ctx).name, name)
    assert.equal(factory({ ...ctx, agentId: 'beta' }), null)
    assert.equal(factory({ ...ctx, sandboxed: true }), null)
    assert.equal(factory({ ...ctx, readOnly: true }), null)
    assert.equal(factory({ ...ctx, browser: { allowHostControl: false } }), null)
    assert.equal(factory({}), null)
  } })
  for (const deny of ['*', name, 'computer', 'group:nodes']) assert.equal(granted({ ...config, tools: { deny: [deny] } }, 'alpha'), false)
})

test('NOCA schema survives hosted relay budgets with every input intact', () => {
  const tools = ['read', name].map(name => ({ type: 'function', function: { name, parameters } }))
  const result = compactOpenAiTools(tools, { maxTools: 1, maxToolTokens: 1024 })
  const schema = result.tools.find(tool => tool.function.name === name).function.parameters
  assert.deepEqual(Object.keys(schema.properties), Object.keys(parameters.properties))
  assert.deepEqual(schema.properties.action.enum, parameters.properties.action.enum)
})

test('NOCA uses fixed routes, native coordinates and state-bound transactions', () => {
  const act = params => planRequest({ action: 'act', state_id: 'obs', ...params }, 'call')
  assert.throws(() => planRequest({ action: 'act', op: 'click' }), /Observe/)
  assert.throws(() => act({ op: 'drag', x: 1, y: 2 }), /Supply/)
  assert.throws(() => act({ options: '{"actions":[{"action":"browser_javascript"}]}' }), /supported/)
  const [route, request] = act({ op: 'click', x: 23, y: 4, count: 2 })
  assert.equal(route, '/actions')
  assert.deepEqual(request.actions[0].target.point, { space: 'capture_px', x: 23, y: 4 })
  assert.equal(request.state_id, 'obs')
  assert.equal(request.idempotency_key, act({ op: 'click', x: 23, y: 4, count: 2 })[1].idempotency_key)
  assert.deepEqual(act({ op: 'hotkey', key: 'ctrl+c' })[1].actions[0].keys, ['ctrl', 'c'])
  assert.deepEqual(act({ op: 'set_text', ref: 'r', text: 'value' })[1].actions[0].target, { ref: 'r' })
  assert.match(planRequest({ action: 'windows', query: 'a&pid=10' })[0], /query=a%26pid%3D10/)
})

test('NOCA session refuses interleaving, stops on revocation and never retries an uncertain action', async () => {
  let allowed = true, calls = 0, stops = 0
  const execute = createDesktop(async () => ({
    stop: async () => { stops++ },
    call: async route => { calls++; if (route === '/actions') throw new Error('timeout'); return { data: { state: { header: { state_id: 'obs' }, outline: [] } } } },
  }), async () => allowed)
  await execute(ctx, 'a', { action: 'snapshot' })
  await assert.rejects(execute({ ...ctx, sessionKey: 'other' }, 'b', { action: 'status' }), /owns/)
  await assert.rejects(execute(ctx, 'c', { action: 'act', state_id: 'obs', op: 'invoke', ref: 'field' }), /Observe again/)
  await assert.rejects(execute(ctx, 'retry', { action: 'act', state_id: 'obs', op: 'invoke', ref: 'field' }), /unknown or expired/)
  allowed = false
  await assert.rejects(execute(ctx, 'd', { action: 'status' }), /unavailable/)
  assert.equal(calls, 2)
  assert.equal(stops, 1)
})

test('NOCA checks archive and image integrity, returns actual images and marks partial dispatch', async () => {
  await assert.rejects(installNocaArchive(Buffer.from('invalid'), ''), /integrity/)
  const bytes = Buffer.from('image')
  const image = { disposition: 'artifact', artifact_id: 'foo', media_type: 'image/png', decoded_bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex') }
  const result = () => toolResult(async route => { assert.equal(route, '/artifacts/foo'); return bytes }, 'screenshot', { data: { state: { image } } })
  assert.equal((await result()).content[1].data, bytes.toString('base64'))
  image.sha256 = 'damaged'
  await assert.rejects(result(), /integrity/)
  const action = { dispatched: true, execution: { status: 'dispatched' }, cleanup: { status: 'completed' } }
  const failure = await toolResult(null, 'act', { data: { results: [action, { ...action, dispatched: false }] } })
  assert.ok(failure.isError)
})


test('NOCA chooses a pinned native build and rejects unavailable desktops', () => {
  const win = platformInfo('win32', 'x64', { LOCALAPPDATA: 'C:\\Local' })
  assert.equal(win.installDir, 'C:\\Local\\Automnia\\NOCA\\0.0.2')
  assert.match(win.release, /windows-v0\.0\.2\.zip$/)
  const mac = platformInfo('darwin', 'arm64', {}, '/Users/a')
  assert.equal(mac.installDir, '/Users/a/Library/Application Support/Automnia/NOCA/0.0.2')
  assert.match(mac.hint, /Screen Recording and Accessibility/)
  assert.match(platformInfo('darwin', 'arm64', {}, '/Users/a', '22.6.0').issue, /macOS 14/)
  assert.equal(platformInfo('darwin', 'arm64', {}, '/Users/a', '23.0.0').issue, undefined)
  const linux = platformInfo('linux', 'x64', { DISPLAY: ':1', XDG_DATA_HOME: '/data' }, '/home/a')
  assert.equal(linux.installDir, '/data/automnia/noca/0.0.2')
  assert.equal(linux.issue, undefined)
  const arm = platformInfo('linux', 'arm64', { DISPLAY: ':1', XDG_DATA_HOME: 'relative' }, '/home/a')
  assert.equal(arm.installDir, '/home/a/.local/share/automnia/noca/0.0.2')
  assert.match(arm.release, /linux-arm64/)
  for (const build of [win, mac, linux, arm]) {
    assert.ok(build.supported)
    assert.match(build.archiveHash, /^[0-9a-f]{64}$/)
    assert.match(build.executableHash, /^[0-9a-f]{64}$/)
    assert.equal(new URL(build.release).origin, 'https://github.com')
  }
  assert.match(platformInfo('linux', 'x64', { DISPLAY: ':0', XDG_SESSION_TYPE: 'wayland' }).issue, /Xorg/)
  assert.match(platformInfo('linux', 'arm64', {}).issue, /X11 display/)
  assert.equal(platformInfo('darwin', 'x64').supported, false)
  assert.equal(platformInfo('linux', 'ia32').supported, false)
})

test('NOCA requires explicit agent grants in each supported policy shape and respects revocation', () => {
  for (const policy of [{ allow: ['read'] }, { profile: 'minimal' }, { profile: 'coding' }, { profile: 'full' },
    { allow: ['*'] }, { deny: ['*'] }, { alsoAllow: ['browser', 'computer'] }]) {
    const tools = setAgentAutomation(policy, onlyNoca)
    const a = { id: 'alpha', tools }
    for (const agents of [{ list: [a] }, { entries: { alpha: a } }]) {
      const config = { agents, plugins: { allow: [id], entries: { [id]: { enabled: true } } } }
      assert.ok(granted(config, 'alpha'))
      assert.equal(granted(config, 'beta'), false)
      for (const deny of [id, 'group:plugins', 'group:nodes', name]) {
        a.tools = { ...tools, deny: [deny] }
        assert.equal(granted(config, 'alpha'), false)
        assert.equal(Boolean(agentAutomation(a.tools).noca_computer), false)
      }
      a.tools = setAgentAutomation(tools, { ...onlyNoca, noca_computer: false })
      assert.equal(granted(config, 'alpha'), false)
      a.tools = tools
    }
  }
})

test('NOCA releases only the owning agent at turn end and recovers from a crashed controller', async () => {
  let starts = 0, stops = 0, current
  const other = { agentId: 'beta', sessionId: 'beta-session' }
  const execute = createDesktop(async () => {
    starts++
    current = { call: async () => ({ data: { ready: true } }), stop: async () => { stops++ } }
    return current
  }, async () => true)
  await execute(ctx, 'a', { action: 'status' })
  await execute.release(other)
  await assert.rejects(execute(other, 'b', { action: 'stop' }), /owns/)
  await execute.release(ctx)
  await execute(other, 'c', { action: 'status' })
  current.closed = true
  await execute(ctx, 'd', { action: 'status' })
  await execute.release(ctx)
  assert.equal(starts, 3)
  assert.equal(stops, 3)
})

test('NOCA revocation cancels in-flight reads without returning desktop content', async () => {
  let allowed = true, stopped = false
  const execute = createDesktop(async () => ({
    stop: async () => { stopped = true },
    call: async (_route, _body, signal) => {
      allowed = false
      await delay(1000, undefined, { signal })
      return { data: { private: true } }
    },
  }), async () => allowed, 10)
  await assert.rejects(execute(ctx, 'a', { action: 'windows' }), { name: 'AbortError' })
  assert.equal(stopped, true)
})

test('NOCA oversized observations preserve valid JSON, whole elements and usable state IDs', async () => {
  const outline = Array.from({ length: 200 }, (_, i) => ({ ref: 'ref-' + i, name: { value: 'x'.repeat(500) } }))
  outline[0].name.value = 'x'.repeat(30_000)
  const reply = await toolResult(null, 'snapshot', { data: { state: { header: { state_id: 'retain-me' }, outline } } })
  assert.ok(reply.content[0].text.length <= 24_000)
  const { data, truncated } = JSON.parse(reply.content[0].text)
  assert.equal(truncated, true)
  assert.equal(data.state_id, 'retain-me')
  assert.ok(data.nodes.length && data.nodes.length < outline.length)
  assert.equal(data.nodes[0].name.length, 500)
  assert.equal((await toolResult(null, 'act', { data: {} })).isError, true)
})


test('NOCA prevents keyboard dispatch from a semantic state and accepts a fresh screenshot for the shortcut', async () => {
  let inputs = 0
  const bytes = Buffer.from('test capture')
  const image = { disposition: 'inline', base64: bytes.toString('base64'), media_type: 'image/png', decoded_bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex') }
  const execute = createDesktop(async () => ({
    stop: async () => {},
    call: async (route, body) => {
      if (route.startsWith('/accessibility/roots')) return { data: { roots: [{ focused: true, kind: 'dialog', title: 'Run' }] } }
      if (route === '/accessibility/snapshot') return { data: { state: { header: { state_id: 'semantic' }, outline: [] } } }
      if (route.startsWith('/screenshot/')) return { data: { state: { header: { state_id: 'visual' }, image } } }
      inputs++
      assert.equal(body.state_id, 'visual')
      assert.equal(body.actions[0].key, 'Win')
      return { data: { results: [{ dispatched: true, execution: { status: 'dispatched' }, cleanup: { status: 'completed' } }] } }
    },
  }), async () => true)
  try {
    await execute(ctx, 'observe', { action: 'snapshot' })
    for (const [op, key] of [['key_press', 'Win'], ['hotkey', 'win+r']]) {
      await assert.rejects(execute(ctx, op, { action: 'act', state_id: 'semantic', op, key }), /No input sent.*screenshot WITHOUT root_id/)
    }
    assert.equal(inputs, 0)
    await execute(ctx, 'capture', { action: 'screenshot' })
    const result = await execute(ctx, 'launch', { action: 'act', state_id: 'visual', op: 'key_press', key: 'Win' })
    assert.equal(result.details.failed, false)
    assert.equal(JSON.parse(result.content[0].text).data.focused_after_input[0].title, 'Run')
    assert.equal(inputs, 1)
  } finally { await execute.release(ctx) }
})

test('NOCA paths generate only bounded, state-scoped native drags', () => {
  const draw = paths => planRequest({ action: 'act', op: 'drag', state_id: 'fresh', options: JSON.stringify({paths}) }, 'drawing')[1]
  const request = draw([[[2, 5], [6, 9], [12, 4]], [[20, 9], [30, 2]]])
  assert.equal(request.state_id, 'fresh')
  assert.equal(request.actions.length, 3)
  assert.deepEqual(request.actions[1].from, request.actions[0].to)
  assert.deepEqual(request.actions[2].from.point, { space: 'capture_px', x: 20, y: 9 })
  assert.throws(() => draw([Array(102).fill([1, 2])]), /100 line segments/)
  assert.throws(() => draw([[[1, 2], ['x', 3]]]), /Supply/)
})

test('NOCA uninstall removes only known files in the selected version directory', async t => {
  const installDir = await mkdtemp(path.join(tmpdir(), 'automnia-noca-test-'))
  t.after(() => rm(installDir, { recursive: true, force: true }))
  const build = { ...platformInfo('linux', 'x64'), installDir }
  for (const name of [build.executable, 'browser_controller', 'terminal_controller', 'NOTICE', 'LICENSE', 'THIRD-PARTY.txt', 'THIRD_PARTY_NOTICES.md', 'user-data.txt']) {
    await writeFile(path.join(installDir, name), 'keep')
  }
  await removeNocaInstallation(build)
  assert.deepEqual(await readdir(installDir), ['user-data.txt'])
  assert.equal(await readFile(path.join(installDir, 'user-data.txt'), 'utf8'), 'keep')
})


test('NOCA exposes native dialogs for application launch without requiring special filters', async () => {
  const [route] = planRequest({ action: 'windows', query: 'Run' })
  assert.match(route, /^\/accessibility\/roots\?/)
  assert.match(route, /include_transient=true/)
  const reply = await toolResult(null, 'windows', { data: { roots: [
    { kind: 'desktop' }, { kind: 'window', title: 'Other' }, { kind: 'dialog', title: 'Run', focused: true },
  ] } })
  assert.deepEqual(JSON.parse(reply.content[0].text).data.roots.map(r => r.title), ['Run', 'Other'])
})

test('NOCA splits long drawings at native limits and stops on lost focus, moved targets or partial dispatch', async () => {
  const path = Array.from({length: 68}, (_, i) => [i, 200 - i])
  const [, request, mode] = planRequest({ action: 'act', op: 'drag', state_id: 'original', options: JSON.stringify({paths:[path]}) }, 'draw')
  assert.equal(mode, 'drawing')
  const state = { header: { root_id: 'canvas', root_generation: 3, lane: 'visual' }, geometry: { image_width_px: 500, image_height_px: 400 } }
  const target = observation(state)
  let calls = []
  let fault
  const call = async (route, body) => {
    if (route.startsWith('/accessibility/roots')) {
      return { data: { roots: [{ root_id: 'canvas', root_generation: 3, kind: 'window', active: true,
        focused: !(fault === 'focus' && calls.length), capabilities: ['visual_action'] }] } }
    }
    if (route.startsWith('/screenshot/')) {
      const next = structuredClone(state)
      next.header.state_id = 'fresh-' + calls.length
      if (fault === 'move') next.geometry.image_width_px++
      return { data: { state: next } }
    }
    assert.equal(route, '/actions')
    calls.push(body)
    return { data: { results: body.actions.map(() => ({ dispatched: fault !== 'refuse', execution: { status: 'dispatched' }, cleanup: { status: 'completed' } })) } }
  }
  const draw = () => drawPaths(call, request, target, async () => {})
  const result = await draw()
  assert.equal(result.data.results.length, 67)
  assert.deepEqual(calls.map(b => b.actions.length), [20, 20, 20, 7])
  assert.deepEqual(calls.map(b => b.state_id), ['original', 'fresh-1', 'fresh-2', 'fresh-3'])
  assert.equal(new Set(calls.map(b => b.idempotency_key)).size, 4)
  assert.deepEqual(calls.flatMap(b => b.actions), request.actions)
  for (fault of ['focus', 'move', 'refuse']) {
    calls = []
    if (fault === 'refuse') assert.ok((await toolResult(null, 'act', await draw(), undefined, request)).isError)
    else await assert.rejects(draw(), /Drawing stopped after 20/)
    assert.equal(calls.length, 1)
  }
  calls = []
  await assert.rejects(drawPaths(call, request, { ...target, width: 5 }, async () => {}), /No input sent/)
  assert.equal(calls.length, 0)
})

test('NOCA rejects ambiguous or invalid input before native dispatch', () => {
  const act = p => planRequest({ action: 'act', state_id: 'id', ...p }, 'call')
  for (const p of [{ op: 'mouse_down', x: 0, y: 1 }, { op: 'mouse_up' }, { op: 'hotkey', key: 'ctrl+' },
    { op: 'key_press', ref: 'r', key: 'a' }, { op: 'click', x: -1, y: 0 }, { op: 'type_text' },
    { options: 'bad' }, { options: '{"actions":null}' }]) assert.throws(() => act(p))
  assert.throws(() => planRequest({ action: 'screenshot', display_id: 'a', root_id: 'b' }))
  assert.deepEqual(act({ op: 'hotkey', key: 'ctrl + c' })[1].actions[0].keys, ['ctrl', 'c'])
  const untouched = { agents: { list: [] }, plugins: { allow: ['browser'] } }
  ensureAutomationRuntime(untouched)
  assert.deepEqual(untouched.plugins, { allow: ['browser'] })
  untouched.agents.list.push({ id: 'alpha', tools: { allow: [name] } })
  ensureAutomationRuntime(untouched)
  if (host.supported) assert.ok(granted(untouched, 'alpha'))
})

test('NOCA waits only for matching focused surfaces and strips local options', async () => {
  const [route,, filter] = planRequest({ action: 'windows', query: 'fixture', options: '{"focused":true,"wait_ms":1000}' })
  assert.doesNotMatch(route, /wait_ms|focused/)
  let calls = 0
  const result = await discover(async () => ({ data: { roots: [{ kind: 'dialog', focused: ++calls > 1 }] } }), route, 'windows', filter, new AbortController().signal)
  assert.equal(result.data.roots[0].focused, true)
  assert.equal(calls, 2)
  const snapshot = await toolResult(null, 'snapshot', { data: { state: { header: {}, outline: [{ ref: 'a' }, { ref: 'b', actions: ['press'] }] } } }, undefined, { interactiveOnly: true })
  assert.deepEqual(JSON.parse(snapshot.content[0].text).data.nodes.map(n => n.ref), ['b'])
})

test('NOCA stop cancels a running call only for the owner and releases the desktop', async () => {
  const entered = Promise.withResolvers()
  const run = createDesktop(async () => ({
    stop: async () => {},
    call: async (_, __, signal) => { entered.resolve(); await delay(2000, undefined, { signal }) },
  }), async () => true)
  const work = assert.rejects(run(ctx, 'call', { action: 'status' }), { name: 'AbortError' })
  await entered.promise
  await assert.rejects(run({ ...ctx, sessionKey: 'other' }, 'stop', { action: 'stop' }), /owns/)
  await run(ctx, 'stop', { action: 'stop' })
  await work
})

const [browser, terminal] = definitions
const access = { browser: false, computer: false, noca_browser: true, noca_terminal: true }
const full = { host: 'gateway', security: 'full', ask: 'off' }
const serviceConfig = tools => ({ agents: { entries: { alpha: { tools } } }, plugins: { entries: { [id]: { enabled: true } } } })

test('dedicated controllers survive full access normalization and can load without desktop', () => {
  const policy = setAgentAutomation({ allow: ['exec'], exec: full }, access)
  const normalized = fullAccessToolPolicy(policy)
  assert.deepEqual(agentAutomation(normalized), access)
  const config = serviceConfig(normalized)
  config.tools = { profile: 'coding' }
  ensureAutomationRuntime(config)
  assert.deepEqual(config.tools.alsoAllow, ['noca_browser', 'noca_terminal'])
  assert.equal(granted(config, 'alpha'), false)
  assert.equal(granted(config, 'alpha', terminal.name), true)
  assert.equal(granted(config, 'alpha', browser.name), true)
  assert.equal(granted({ ...config, browser: { enabled: false } }, 'alpha', browser.name), false)
  assert.equal(granted({ ...config, browser: { ssrfPolicy: {} } }, 'alpha', browser.name), false)
  for (const deny of ['browser', 'group:ui', 'group:plugins', browser.name]) {
    assert.equal(granted({ ...config, tools: { deny: [deny] } }, 'alpha', browser.name), false)
  }
})

test('NVIDIA Terminal cannot bypass approval mode, runtime denial, or a restricted allowlist', () => {
  const allowed = { exec: full, alsoAllow: [terminal.name] }
  for (const restricted of [{ exec: { ...full, ask: 'on-miss' } }, { exec: { ...full, host: 'sandbox' } },
    { exec: { ...full, security: 'allowlist' } }, { allow: [terminal.name] }, { deny: ['exec'] },
    { deny: ['group:runtime'] }, { byProvider: { test: { deny: ['exec'] } } }]) {
    assert.equal(granted(serviceConfig({ ...allowed, ...restricted }), 'alpha', terminal.name), false)
    assert.equal(granted({ ...serviceConfig(allowed), tools: restricted }, 'alpha', terminal.name), false)
  }
})

test('browser validates URLs and fresh single-use indices and returns optional images', async () => {
  const calls = []
  const run = createDesktop(async () => ({ call: async (route, data) => {
    calls.push([route, data])
    if (route === '/session/initiate') return { session_id: 'test' }
    if (route === '/state/get_current_state') return { result: { interactive_elements: '[23]<button />' }, screenshot: '/9j/abc' }
    return { result: 'OK' }
  }, stop() {} }), async () => true, 3000, browser)
  for (const url of ['file:///etc/hosts', 'javascript:alert(1)', 'https://user:pass@test.invalid']) {
    await assert.rejects(run(ctx, 'id', { action: 'open', url }), /HTTP/)
  }
  assert.equal(calls.length, 0)
  const first = await run(ctx, 'id', { action: 'open', url: 'https://example.org/' })
  assert.equal(first.content.length, 1)
  const click = { action: 'click', state_id: first.details.state_id, index: 23, screenshot: true }
  await assert.rejects(run(ctx, 'id', { ...click, index: 0 }), /Stale/)
  const second = await run(ctx, 'id', click)
  assert.equal(second.content[1].mimeType, 'image/jpeg')
  await assert.rejects(run(ctx, 'id', click), /Stale/)
  await assert.rejects(run({ ...ctx, sessionKey: 'beta' }, 'id', { action: 'state' }), /owns/)
  assert.equal(calls.filter(([route]) => route === '/interaction/click_element').length, 1)
  await run.release(ctx)
})

test('overlapping browser observations wait for the owner without exposing its session to another chat', async () => {
  const gate = Promise.withResolvers()
  let reads = 0, launches = 0
  const run = createDesktop(async () => {
    launches++
    return { call: async route => {
      if (route === '/session/initiate') return { session_id: 'one' }
      if (++reads === 1) await gate.promise
      return { result: { interactive_elements: '' } }
    }, stop() {} }
  }, async () => true, 3000, browser)
  const state = { action: 'state' }
  const first = run(ctx, 'first', state)
  const second = run(ctx, 'second', state)
  await assert.rejects(run({ ...ctx, sessionKey: 'different' }, 'third', state), /Another conversation owns/)
  gate.resolve()
  await Promise.all([first, second])
  assert.equal(launches, 1)
  assert.equal(reads, 2)
  await run.release(ctx)
})

test('local console can resume its agent’s idle profile across chats and fresh generations', async () => {
  const base = 'agent:alpha:control-center:console:12345678-1234-4321-abcd-123456789012'
  const a = { ...ctx, sessionKey: base + ':fresh:11111111-1111-4111-8111-111111111111' }
  const b = { ...ctx, sessionKey: base.replace('12345678-', '87654321-') + ':fresh:22222222-2222-4222-8222-222222222222' }
  let launches = 0, stops = 0
  const gate = Promise.withResolvers()
  const run = createDesktop(async () => {
    launches++
    return { call: async route => {
      if (route === '/session/initiate') return { session_id: 'one' }
      await gate.promise
      return { result: { interactive_elements: '[23]<button />' } }
    }, stop() { stops++ } }
  }, async () => true, 3000, browser)
  const state = { action: 'state' }
  const first = run(a, 'first', state)
  await assert.rejects(run(b, 'busy', { action: 'stop' }), /owns/)
  gate.resolve()
  const old = await first
  for (const other of [ctx, { ...b, agentId: 'beta', sessionKey: b.sessionKey.replace('alpha', 'beta') },
    { ...b, sessionKey: b.sessionKey + ':subagent' }, { agentId: 'alpha', sessionId: b.sessionKey }]) {
    await assert.rejects(run(other, 'blocked', state), /owns/)
    await assert.rejects(run(other, 'blocked', { action: 'stop' }), /owns/)
  }
  const click = { action: 'click', state_id: old.details.state_id, index: 23 }
  await assert.rejects(run(b, 'old', click), /resume/i)
  await assert.rejects(run({ ...b, assertInvocationCurrent() { throw new Error('expired') } }, 'invalid', state), /expired/)
  await run(b, 'resume', state)
  await run.release(a)
  await assert.rejects(run(b, 'stale', click), /Stale/)
  assert.equal(launches, 1)
  assert.equal(stops, 0)
  await run({ ...ctx, sessionKey: base }, 'stop', { action: 'stop' })
  assert.equal(stops, 1)
})

test('browser stop cancels queued work without a new launch', async () => {
  const started = Promise.withResolvers()
  let launches = 0
  const run = createDesktop(async () => {
    launches++
    return { call: async (route, body, signal) => {
      started.resolve()
      await delay(5000, undefined, { signal })
    }, stop() {} }
  }, async () => true, 3000, browser)
  const first = assert.rejects(run(ctx, 'first', { action: 'state' }), /abort/i)
  await started.promise
  const queued = assert.rejects(run(ctx, 'second', { action: 'state' }), /abort/i)
  await run(ctx, 'cancel', { action: 'stop' })
  await Promise.all([first, queued])
  assert.equal(launches, 1)
})

test('browser releases an abandoned controller only after repeated missing-window observations', async () => {
  let probes = 0
  const stopped = Promise.withResolvers()
  const run = createDesktop(async () => ({
    call: async route => route === '/session/initiate' ? { session_id: 's' } : { result: { interactive_elements: '' } },
    browserGone: async () => ++probes !== 3,
    stop() { stopped.resolve(probes) },
  }), async () => true, 5, browser)
  await run(ctx, 'state', { action: 'state' })
  const keepAlive = new AbortController()
  try {
    assert.equal(await Promise.race([stopped.promise, delay(2000, 0, { signal: keepAlive.signal })]), 6)
    await run({ ...ctx, sessionKey: 'next' }, 'resume', { action: 'state' })
  } finally {
    keepAlive.abort()
    await run.release({ ...ctx, sessionKey: 'next' })
  }
})

test('browser survives a handoff longer than 90 seconds and resets idle time on resume', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let stops = 0
  const run = createDesktop(async () => ({ call: async route => route === '/session/initiate'
    ? { session_id: 'active' } : { result: { url: 'https://example.org/', interactive_elements: '' } },
  stop() { stops++ } }), async () => true, 3000, browser)
  await run(ctx, 'open', { action: 'open', browser: 'edge', url: 'https://example.org/' })
  t.mock.timers.tick(120_000)
  await run(ctx, 'resume', { action: 'state' })
  t.mock.timers.tick(29 * 60_000)
  await Promise.resolve()
  assert.equal(stops, 0)
  t.mock.timers.tick(60_000)
  await Promise.resolve()
  assert.equal(stops, 1)
})

test('browser keeps the session through a failed observation and requires fresh state before more input', async () => {
  let clicks = 0, stops = 0, fail = false
  const run = createDesktop(async () => ({ call: async route => {
    if (route === '/session/initiate') return { session_id: 'store' }
    if (route === '/interaction/click_element') { clicks++; fail = true; return { result: 'OK' } }
    if (fail) { fail = false; throw new Error('State timeout') }
    return { result: { url: 'https://example.org/', interactive_elements: '[1]<button>Add' } }
  }, stop() { stops++ } }), async () => true, 3000, browser)
  const first = await run(ctx, 'open', { action: 'open', browser: 'edge', url: 'https://example.org/' })
  const click = { action: 'click', state_id: first.details.state_id, index: 1 }
  await assert.rejects(run(ctx, 'add', click), /may have run/)
  await assert.rejects(run(ctx, 'retry', click), /Get state/)
  await run(ctx, 'inspect', { action: 'state' })
  assert.equal(clicks, 1)
  assert.equal(stops, 0)
  await run.release(ctx)
  assert.equal(stops, 1)
})

test('browser does not send input when the selected target changes to an ad frame', async () => {
  let reads = 0
  const run = createDesktop(async () => ({ call: async route => {
    if (route === '/session/initiate') return { session_id: 'store' }
    if (route === '/navigation/go_to_url') return { result: 'OK' }
    assert.equal(route, '/state/get_current_state')
    return { result: { url: 'https://example.org/', tabs: [{ target_id: 'ABCD' }],
      current_target_id: reads++ ? 'frame' : 'pageABCD', interactive_elements: '[2]<input>' } }
  }, stop() {} }), async () => true, 3000, browser)
  const first = await run(ctx, 'open', { action: 'open', browser: 'chrome', url: 'https://example.org/' })
  await assert.rejects(run(ctx, 'type', { action: 'type', state_id: first.details.state_id, index: 2, text: 'rice' }), /No input sent/)
  await run.release(ctx)
})

test('terminal reports failed commands over HTTP 200, limits output and never retries unknown outcomes', async () => {
  let calls = 0, stops = 0
  const run = createDesktop(async () => ({ call: async () => {
    if (++calls > 1) throw new Error('Connection lost.')
    return { success: true, output: 'a'.repeat(100000), return_code: 1 }
  }, stop() { stops++ } }), async () => true, 3000, terminal)
  const exec = params => run({ ...ctx, workspaceDir: tmpdir() }, 'id', { action: 'run', command: 'echo test', ...params })
  await assert.rejects(exec({ timeout: 500 }), /timeout/)
  const failure = await exec()
  assert.equal(failure.isError, true)
  assert.equal(failure.details.success, false)
  assert.ok(failure.details.output.length < 17000)
  await assert.rejects(exec(), /Verify before retrying/)
  assert.equal(calls, 2)
  assert.equal(stops, 2)
})

test('all four verified release targets have distinct SHA-256 pins per service', () => {
  for (const [os, arch] of [['win32', 'x64'], ['darwin', 'arm64'], ['linux', 'arm64'], ['linux', 'x64']]) {
    const build = platformInfo(os, arch)
    assert.equal(new Set(Object.values(build.hashes)).size, 3)
    for (const hash of Object.values(build.hashes)) assert.match(hash, /^[0-9a-f]{64}$/)
  }
})

test('hosted relay preserves all browser and terminal actions including stop', () => {
  const tools = definitions.map(({ name, parameters }) => ({ type: 'function', function: { name, parameters } }))
  const result = compactOpenAiTools(tools, { maxTools: 1, maxToolTokens: 1024 })
  for (const { name, parameters } of definitions) {
    const schema = result.tools.find(t => t.function.name === name).function.parameters
    assert.deepEqual(schema.properties.action.enum, parameters.properties.action.enum)
    assert.deepEqual(Object.keys(schema.properties), Object.keys(parameters.properties))
  }
})

test('Swift keeps actionable field help even under the short trial tool budget', () => {
  const browser = definitions.find(tool => tool.name === 'noca_browser')
  const tools = [browser, { name: 'noca_computer', parameters }].map(({ name, description, parameters }) =>
    ({ type: 'function', function: { name, description, parameters } }))
  const { tools: compact } = compactOpenAiTools(tools, { maxToolTokens: 1600, maxToolDescriptionChars: 80 })
  const [web, desktop] = compact.map(t => t.function.parameters.properties)
  assert.match(compact[0].function.description, /state_id and index/)
  assert.match(web.option_index.description, /options first/)
  assert.match(web.target_id.description, /tabs/)
  assert.match(desktop.op.description, /hotkey.*set_text.*invoke/)
  assert.match(desktop.options.description, /interactive_only/)
  assert.match(desktop.state_id.description, /screenshot.*snapshot/)
})

test('recovered browser rejects a reused button when its label changes', async () => {
  const { observePage, pageAction } = await import('../plugins/automnia-noca/top-page.mjs')
  let clicks = 0
  const button = { localName: 'button', isConnected: true, innerText: 'Preview', getAttribute: () => '',
    getClientRects: () => [1], click: () => { clicks++ } }
  const page = {
    url: () => 'https://example.org', title: () => 'Test', $$: () => [button],
    evaluate: (fn, handles) => fn(handles),
    context: () => ({ newCDPSession: () => ({ send: async () => ({ targetInfos: [] }), detach() {} }) }),
  }
  const target = { page, handles: [] }
  await observePage(target, false)
  await pageAction(target, 'click', { index: 0 })
  button.innerText = 'Publish'
  await assert.rejects(pageAction(target, 'click', { index: 0 }), /Control changed/)
  assert.equal(clicks, 1)
})

test('NOCA speed survives controller upgrades and invalid preferences fall back to Standard', async t => {
  const { saveNocaSpeed, readNocaSpeed } = await import('../server/services/agents/nocaSetup.ts')
  const dir = await mkdtemp(path.join(tmpdir(), 'noca-speed-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const build = { supported: true, installDir: path.join(dir, 'v1') }
  assert.equal(await readNocaSpeed(build), 'standard')
  await saveNocaSpeed('fast', build)
  assert.equal(await readNocaSpeed({ ...build, installDir: path.join(dir, 'v2') }), 'fast')
  await saveNocaSpeed('standard', build)
  assert.equal(await readNocaSpeed(build), 'standard')
  await writeFile(path.join(dir, 'speed'), 'invalid')
  assert.equal(await readNocaSpeed(build), 'standard')
})

test('Fast mode only repeats read-only window probes and respects cancellation', async () => {
  const controller = new AbortController()
  let calls = 0
  const reply = await discover(async (route, body) => {
    assert.equal(body, undefined)
    return { data: { roots: ++calls === 1 ? [] : [{ kind: 'window', focused: true }] } }
  }, '/accessibility/roots', 'windows', { wait_ms: 2000 }, controller.signal, true)
  assert.equal(calls, 2)
  assert.equal(reply.data.roots.length, 1)
  controller.abort()
  await assert.rejects(discover(() => assert.fail(), '/', 'windows', { wait_ms: 1000 }, controller.signal, true), /abort/i)
})

test('NOCA fragment links skip full navigation waits only for the same document', async () => {
  const { pageAction } = await import('../plugins/automnia-noca/top-page.mjs')
  for (const [href, expected] of [['https://example.org/start#a', true], ['https://example.org/other#a', undefined]]) {
    const control = { href }
    const page = { url: () => 'https://example.org/start', evaluate: async () => [control] }
    let dispatched = 0
    const target = { url: page.url(), page, controls: [control], handles: [{ click: opts => {
      dispatched++
      assert.equal(opts.noWaitAfter, expected)
    } }] }
    await pageAction(target, 'click', { index: 0 })
    assert.equal(dispatched, 1)
  }
})

test('NOCA never replaces an explicitly selected closed tab or guesses between ambiguous IDs', async () => {
  const { selectRecoveredTab, frameDrift } = await import('../plugins/automnia-noca/top-page.mjs')
  const tab = { id: 'a1234', page: { url: () => 'same' } }
  assert.equal(selectRecoveredTab([tab], '9999', 'same'), undefined)
  assert.equal(selectRecoveredTab([tab, { ...tab, id: 'b1234' }], '1234', 'same'), undefined)
  assert.equal(selectRecoveredTab([tab], '1234', 'other'), tab)
  assert.equal(frameDrift({ current_target_id: 42, tabs: [null] }), false)
})

test('NOCA locates hidden middle matches without making clipped or duplicate labels actionable', async () => {
  const { browserControls } = await import('../plugins/automnia-noca/services.mjs')
  const page = ['[1]<button>First', 'x'.repeat(20000), '[10]<button>Confirm order', '[21]<input>City', '[21]<input>Other'].join('\r\n')
  const controls = browserControls(page, 'order CONFIRM')
  assert.deepEqual([...controls.lines.keys()], [10])
  assert.equal(controls.elements, '[10]<button>Confirm order')
  assert.equal(browserControls(page).lines.has(21), false)
  assert.equal(browserControls('[8]<input>' + 'x'.repeat(18000)).lines.size, 0)
  assert.equal(browserControls(page, 'missing').lines.size, 0)
})

test('NOCA filters a long state before acting and reports unchanged controls without repeating the click', async () => {
  let clicks = 0
  const run = createDesktop(async () => ({ call: async route => {
    if (route === '/session/initiate') return { session_id: 'one' }
    if (route === '/interaction/click_element') { clicks++; return { result: 'ok' } }
    return { result: { interactive_elements: '[0]<input>Find\n[2]<button>Search' } }
  }, stop() {} }), async () => true, 3000, browser)
  try {
    const found = await run(ctx, 'query', { action: 'state', text: 'Search' })
    assert.equal(found.details.controls_shown, 1)
    const click = { action: 'click', index: 2, state_id: found.details.state_id }
    await assert.rejects(run(ctx, 'bad', { ...click, index: 0 }), /Stale/)
    const result = await run(ctx, 'valid', click)
    assert.match(result.details.verification, /unchanged/)
    assert.equal(clicks, 1)
  } finally { await run.release(ctx) }
})

test('NOCA verifies tab identity and handles malformed tab entries without closing a changed target', async () => {
  let url = 'https://example.org/a'
  let closes = 0
  const run = createDesktop(async () => ({ call: async route => {
    if (route === '/session/initiate') return { session_id: 'one' }
    if (route === '/navigation/close_tab') closes++
    return { result: { tabs: [null, { target_id: 'ABCD', url }], current_target_id: 42, interactive_elements: '' } }
  }, stop() {} }), async () => true, 3000, browser)
  try {
    await run(ctx, 'observe', { action: 'state' })
    url = 'https://example.org/b'
    await assert.rejects(run(ctx, 'close', { action: 'close', target_id: 'ABCD' }), /Tab changed/)
    assert.equal(closes, 0)
  } finally { await run.release(ctx) }
})

test('NOCA desktop finds semantic controls by label and rejects incomplete keyboard chords', async () => {
  const state = { header: { state_id: 'semantic' }, outline: [
    { ref: 'a', role: 'button', name: { value: 'Save File' }, actions: ['press'] },
    { ref: 'b', role: 'button', name: { value: 'Close' }, actions: ['press'] },
  ] }
  const result = await toolResult(null, 'snapshot', { data: { state } }, undefined, { query: 'button SAVE' })
  assert.deepEqual(JSON.parse(result.content[0].text).data.nodes.map(n => n.ref), ['a'])
  assert.throws(() => planRequest({ action: 'act', state_id: 'visual', op: 'hotkey', key: 'ctrl+' }, 'id'), /hotkey/)
})

test('NOCA checks the target again after input approval and rejects disabled or stale options', async () => {
  const { pageAction } = await import('../plugins/automnia-noca/top-page.mjs')
  const button = { localName: 'button', isConnected: true, innerText: 'Review', getAttribute: () => '',
    getClientRects: () => [1], click: () => assert.fail('Unexpected click') }
  const page = { url: () => 'same', evaluate: (fn, handles) => fn(handles) }
  const target = { page, handles: [button], url: 'same', controls: [{ tag: 'button', label: 'Review', disabled: false, pressed: '' }] }
  await assert.rejects(pageAction(target, 'click', { index: 0 }, async () => { button.innerText = 'Submit' }), /Control changed/)
  button.innerText = 'Review'
  await assert.rejects(pageAction(target, 'select', { index: 0, option_index: 2 }), /Option unavailable/)
  button.form = { action: 'https://example.org/review' }
  button.formAction = 'https://example.org/'
  button.getAttribute = key => key === 'formaction' ? null : ''
  target.controls[0].destination = button.form.action
  await assert.rejects(pageAction(target, 'click', { index: 0 }, async () => { button.form.action = 'https://example.org/submit' }), /Control changed/)
  target.controls[0].destination = button.form.action
  button.disabled = target.controls[0].disabled = true
  await assert.rejects(pageAction(target, 'click', { index: 0 }), /disabled/)
})
