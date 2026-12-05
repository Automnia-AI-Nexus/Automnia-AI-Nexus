import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import test from 'node:test'

test('bundled runtime defers schemas, discovers and executes an authorized tool, rejects missing tools', async () => {
  const root = new URL('../vendor/openclaw/dist/', import.meta.url)
  const name = readdirSync(root).find((entry) => /^tool-search-(?!index-).*\.mjs$/.test(entry))
  assert.ok(name)
  const module = await import(new URL(name, root).href)
  const findFunctionExport = (functionName) => Object.values(module)
    .find((value) => typeof value === 'function' && value.name === functionName)
  const compact = findFunctionExport('applyToolSearchCatalog')
  const controls = findFunctionExport('createToolSearchTools')
  const catalogRef = findFunctionExport('createToolSearchCatalogRef')
  assert.equal(typeof compact, 'function')
  assert.equal(typeof controls, 'function')
  assert.equal(typeof catalogRef, 'function')
  const config = { tools: { toolSearch: { enabled: true, mode: 'tools', searchDefaultLimit: 3, maxSearchLimit: 8 } } }
  const ref = catalogRef()
  const bridge = controls({ config, catalogRef: ref })
  let calls = 0
  const tool = { name: 'automnia_test_lookup', label: 'Test lookup', description: 'Look up a harmless test value', parameters: { type: 'object', properties: { key: { type: 'string' } }, required: ['key'] }, execute: async (_id, args) => { calls++; return { content: [{ type: 'text', text: args.key }] } } }
  const result = compact({ config, catalogRef: ref, tools: [...bridge, tool] })
  assert.equal(result.compacted, true)
  assert.equal(result.tools.some(t => t.name === tool.name), false)
  assert.deepEqual(result.tools.map(t => t.name), ['tool_search', 'tool_describe', 'dispatch_action'])
  const search = await bridge.find(t => t.name === 'tool_search').execute('search', { query: tool.name })
  assert.match(JSON.stringify(search), /automnia_test_lookup/)
  const schema = await bridge.find(t => t.name === 'tool_describe').execute('describe', { id: tool.name })
  assert.match(JSON.stringify(schema), /required/)
  const call = bridge.find(t => t.name === 'dispatch_action')
  await call.execute('call', { id: tool.name, args: { key: 'verified' } })
  assert.equal(calls, 1)
  await assert.rejects(() => call.execute('denied', { id: 'not_authorized', args: {} }))
  assert.equal(calls, 1)
})

test('web tools stay directly callable while other authorized tools remain discoverable', async () => {
  const root = new URL('../vendor/openclaw/dist/', import.meta.url)
  const name = readdirSync(root).find((entry) => /^tool-search-(?!index-).*\.mjs$/.test(entry))
  assert.ok(name)
  const runtime = await import(new URL(name, root).href)
  const find = (functionName) => Object.values(runtime).find((value) => typeof value === 'function' && value.name === functionName)
  const config = { tools: { toolSearch: { enabled: true, mode: 'tools', exclude: [
    { source: 'openclaw', name: 'web_search' }, { source: 'openclaw', name: 'web_fetch' },
  ] } } }
  const ref = find('createToolSearchCatalogRef')()
  const controls = find('createToolSearchTools')({ config, catalogRef: ref })
  const tool = (name) => ({ name, label: name, description: name, parameters: { type: 'object', properties: {} }, execute: async () => ({ content: [] }) })
  const result = find('applyToolSearchCatalog')({ config, catalogRef: ref, tools: [...controls, tool('web_search'), tool('web_fetch'), tool('other_tool')] })
  assert.ok(result.tools.some((entry) => entry.name === 'web_search'))
  assert.ok(result.tools.some((entry) => entry.name === 'web_fetch'))
  assert.ok(!result.tools.some((entry) => entry.name === 'other_tool'))
  const found = await controls.find((entry) => entry.name === 'tool_search').execute('search', { query: 'other_tool' })
  assert.match(JSON.stringify(found), /other_tool/)
  // Selection never invents a tool that provider setup or policy omitted.
  const deniedRef = find('createToolSearchCatalogRef')()
  const deniedControls = find('createToolSearchTools')({ config, catalogRef: deniedRef })
  const denied = find('applyToolSearchCatalog')({ config, catalogRef: deniedRef, tools: [...deniedControls, tool('web_fetch')] })
  assert.ok(!denied.tools.some((entry) => entry.name === 'web_search'))
})
