const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { pathToFileURL } = require('node:url')
const { installGatewayChunkLoader } = require('../scripts/lib/automnia-gateway-node-preload.cjs')

const { buildGatewayChunks } = require('../scripts/lib/build-gateway-chunks.cjs')
const { applyManagedCodexCapture } = require('../scripts/lib/managed-codex-capture.cjs')

test('managed Codex captures keep runtime files, with identical host and worker filters', t => {
  const { dir } = setup(t)
  const worker = path.join(dir, 'plugins/plugin-generation-preparation.worker.js')
  const host = path.join(dir, 'plugin-generation-artifact-test.mjs')
  fs.mkdirSync(path.dirname(worker))
  fs.writeFileSync(host, 'function readPluginSourceDirectory(e) {\n return fs.readdirSync(e).filter(isPluginSourceEntry).toSorted();\n}')
  fs.writeFileSync(worker, 'function readPluginSourceDirectory(e){return A.readdirSync(e).filter(isPluginSourceEntry).toSorted()}')
  applyManagedCodexCapture(dir)
  applyManagedCodexCapture(dir)
  const names = ['index.cjs', 'index.d.ts', 'src', 'index.js', 'data.json', 'index.d.mts', 'index.mjs', 'native.node']
  const root = 'C:/state/npm/projects/openclaw-codex-aa12/node_modules/'
  for (const file of [worker, host]) {
    const source = fs.readFileSync(file, 'utf8')
    const fake = { readdirSync: () => names }
    const env = {}
    const read = new Function('fs', 'A', 'isPluginSourceEntry', 'process', source + '\nreturn readPluginSourceDirectory')(fake, fake, () => true, { platform: 'win32', env })
    assert.deepEqual(read(root + 'zod'), ['data.json', 'index.cjs', 'index.js', 'index.mjs', 'native.node'])
    assert.deepEqual(read(root + 'other'), names.toSorted())
    assert.deepEqual(read('/state/extensions/zod'), names.toSorted())
    assert.deepEqual(read(root + 'typebox/node_modules/unrelated'), names.toSorted())
    env.AUTOMNIA_CODEX_FULL_CAPTURE = '1'
    assert.deepEqual(read(root + 'zod'), names.toSorted())
  }
})

test('packed chunks validate bytes and defer to edited or missing files', t => {
  const { dir, url } = setup(t)
  buildGatewayChunks(dir)
  const pack = path.join(dir, 'automnia-gateway.chunks')
  const hooks = installGatewayChunkLoader(dir, { registerHooks: options => options })
  const hit = hooks.resolve('./part.mjs', { parentURL: url })
  const load = () => hooks.load(hit.url, hit, () => 'standard')
  // Simulate an interrupted write with a valid index but damaged source.
  const data = fs.readFileSync(pack)
  data[data.indexOf('value = 42')] = 0
  fs.writeFileSync(pack, data)
  assert.equal(load().source.toString(), 'export const value = 42')
  fs.writeFileSync(path.join(dir, 'part.mjs'), 'export const value = 123')
  assert.equal(load().source.toString(), 'export const value = 123')
  fs.unlinkSync(path.join(dir, 'part.mjs'))
  assert.equal(load(), 'standard')
})

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'automnia chunks-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(path.join(dir, 'entry.mjs'), "export { value } from './part.mjs'")
  fs.writeFileSync(path.join(dir, 'part.mjs'), 'export const value = 42')
  return { dir, url: pathToFileURL(path.join(fs.realpathSync(dir), 'entry.mjs')).href }
}

test('Gateway chunk loader keeps module identity and accepts normal flat ESM imports', async t => {
  const { dir, url } = setup(t)
  const registration = installGatewayChunkLoader(dir)
  if (!registration) return t.skip('Older Node without synchronous hooks')
  t.after(() => registration.deregister())
  assert.equal((await import(url)).value, 42)
  assert.equal((await import(new URL('./part.mjs', url))).value, 42)
})

test('packages, plugin code, query strings and non-ESM imports retain normal resolution', t => {
  const { dir, url } = setup(t)
  const hooks = installGatewayChunkLoader(dir, { registerHooks: options => options })
  const fallback = () => 'standard'
  const ctx = { parentURL: url }
  const hit = hooks.resolve('./part.mjs', ctx, fallback)
  assert.equal(hit.url, new URL('./part.mjs', url).href)
  assert.equal(hooks.load(hit.url, hit, fallback).source.toString(), 'export const value = 42')
  for (const specifier of ['node:fs', 'croner', './part.mjs?new', '../part.mjs', './new.mjs', './index.js']) {
    assert.equal(hooks.resolve(specifier, ctx, fallback), 'standard')
  }
  for (const overrides of [{ parentURL: new URL('./plugin/index.mjs', url).href }, { parentURL: undefined },
    { conditions: ['require'] }, { importAttributes: { type: 'json' } }]) {
    assert.equal(hooks.resolve('./part.mjs', { ...ctx, ...overrides }, fallback), 'standard')
  }
  fs.unlinkSync(path.join(dir, 'part.mjs'))
  assert.equal(hooks.load(hit.url, hit, fallback), 'standard')
  assert.equal(installGatewayChunkLoader(dir, {}), undefined)
})

test('bundled Codex setup can import the host SDK across its nested package boundary', async t => {
  const { dir, url } = setup(t)
  const setupDir = path.join(dir, 'extensions/codex/dist/.setup')
  fs.mkdirSync(setupDir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'openclaw', exports: { './plugin-sdk/sample': './part.mjs' } }))
  fs.writeFileSync(path.join(dir, 'extensions/codex/package.json'), '{"name":"bundled-codex","type":"module"}')
  fs.writeFileSync(path.join(setupDir, 'cleanup.mjs'), 'export { value } from "openclaw/plugin-sdk/sample"')
  const registration = installGatewayChunkLoader(dir)
  if (!registration) return t.skip('Older Node without synchronous hooks')
  t.after(() => registration.deregister())
  assert.equal((await import(new URL('./extensions/codex/dist/.setup/cleanup.mjs', url))).value, 42)
  for (const entry of ['tool-profile-api.js', 'doctor-contract-api.js']) {
    fs.writeFileSync(path.join(setupDir, '..', entry), 'export { value } from "openclaw/plugin-sdk/sample"')
    assert.equal((await import(new URL('./extensions/codex/dist/' + entry, url))).value, 42)
  }
})

test('Linux chunk indexing runs only for the managed main thread and honors opt-out', t => {
  const { dir } = setup(t)
  const source = fs.readFileSync(require.resolve('../scripts/lib/automnia-gateway-node-preload.cjs'), 'utf8')
  for (const [mode, main, optOut, expected] of [
    ['defer', true, undefined, 1], ['defer', false, undefined, 0],
    ['defer', true, '0', 0], [undefined, true, undefined, 0],
  ]) {
    let calls = 0
    const localRequire = name => {
      if (name === 'node:module') return { registerHooks() { calls++ } }
      if (name === 'node:worker_threads') return { isMainThread: main }
      return require(name)
    }
    const env = { AUTOMNIA_MANAGED_GATEWAY_STARTUP: mode, AUTOMNIA_GATEWAY_CHUNK_LOADER: optOut }
    new Function('module', 'process', '__dirname', 'require', source)({}, { platform: 'linux', env }, dir, localRequire)
    assert.equal(calls, expected)
  }
})
