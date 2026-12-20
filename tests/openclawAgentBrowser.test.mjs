import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { compactOpenAiTools } from '../infra/gcloud/service/tokenOptimization.js'
import { prioritizeAutomationSchema, patchAgentBrowser } from '../scripts/lib/openclaw-agent-browser.cjs'

test('Swift receives usable browser and computer calls within the hosted relay limits', () => {
  const filler = Array.from({ length: 18 }, (_, index) => 'extra' + index)
  const properties = Object.fromEntries(filler.map(key => [key, { type: 'string' }]))
  const raw = { type: 'object', required: ['action'], properties: {
    ...properties,
    action: { type: 'string', enum: [...filler, 'open', 'snapshot', 'act', 'get_cursor_position', 'left_click'] },
    targetUrl: { type: 'string' }, frameId: { type: 'string' }, coordinate: { type: 'array' },
    request: { type: 'object', properties: { ...properties, kind: { type: 'string' }, ref: { type: 'string' }, text: { type: 'string' } } },
  } }
  const tools = ['browser', 'computer'].map(name => ({
    type: 'function', function: { name, parameters: prioritizeAutomationSchema(raw, name === 'computer') },
  }))
  const [browser, computer] = compactOpenAiTools(tools).tools.map(tool => tool.function.parameters.properties)
  assert.ok(browser.action.enum.includes('act'))
  assert.ok(browser.targetUrl && browser.request.properties.ref && browser.request.properties.kind && browser.request.properties.text)
  assert.ok(computer.action.enum.includes('get_cursor_position') && computer.action.enum.includes('left_click'))
  assert.ok(computer.frameId && computer.coordinate)
  assert.equal(computer.action.enum.includes('key'), false, 'never advertise actions the driver did not provide')
  assert.equal(raw.properties.action.enum[0], 'extra0')
})

test('the patched OpenClaw browser factory pins normal and scheduled calls before execution', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'automnia-browser-factory-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const plugin = path.join(dir, 'plugin-registration-fixture.mjs')
  await writeFile(plugin, [
    'import { parse as parseAgentSessionKey } from "./session.mjs";',
    '//#region extensions/browser/plugin-registration.ts',
    'const createLazyBrowserTool = () => ({ execute: async (id, params) => params });',
    'export function register(e) { e.registerTool((t) => {',
    'const n = t.config;',
    'return createLazyBrowserTool({}, n);',
    '\t}, {',
    '\t\tname: "browser",',
    '}); }',
  ].join('\n'))
  await writeFile(path.join(dir, 'session.mjs'), 'export const parse = key => ({agentId:key.split(":")[1]})')
  await writeFile(path.join(dir, 'chrome-test.mjs'), [
    'function launchOpenClawChromeLocked(e, t, n) {',
    'const u = resolveBrowserExecutable(e, t);',
    'if (o.headless) {',
    '\t\t\tc.push("--headless=new");',
    '}}',
  ].join('\n'))
  patchAgentBrowser(dir)
  const first = await readFile(plugin, 'utf8')
  patchAgentBrowser(dir)
  assert.equal(await readFile(plugin, 'utf8'), first)
  let factory
  const { register } = await import(pathToFileURL(plugin).href)
  register({ registerTool: fn => { factory = fn } })
  const profile = 'automnia-8ed3f6ad685b959ead70'
  const config = { browser: { profiles: { [profile]: {
    cdpPort: 18802, cdpUrl: 'http://127.0.0.1:18802', attachOnly: false,
  } } } }
  assert.equal(factory({ config }), null)
  const chat = factory({ config, agentId: 'alpha' })
  const cron = factory({ config, sessionKey: 'agent:alpha:cron:fixture' })
  const expected = { action: 'snapshot', profile, target: 'host' }
  assert.deepEqual(await chat.execute('one', { action: 'snapshot' }), expected)
  assert.deepEqual(await cron.execute('two', { action: 'snapshot' }), expected)
  for (const args of [{ profile: 'user' }, { profile: 'openclaw' }, { node: 'other' }, { action: 'importprofile' }, { dashboard: 'other' }]) {
    await assert.rejects(chat.execute('three', args), /Only this agent/)
  }
  await assert.rejects(factory({ config, agentId: 'beta' }).execute('four', {}), /profile unavailable/)
  config.browser.profiles[profile].cdpUrl = 'http://remote:18802'
  await assert.rejects(chat.execute('five', {}), /profile unavailable/)
})
