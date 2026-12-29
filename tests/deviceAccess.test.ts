import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import * as React from 'react'

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://127.0.0.1:4050/', pretendToBeVisual: true })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node, MutationObserver: dom.window.MutationObserver, CustomEvent: dom.window.CustomEvent, getComputedStyle: dom.window.getComputedStyle, requestAnimationFrame: dom.window.requestAnimationFrame, cancelAnimationFrame: dom.window.cancelAnimationFrame, React })
const { render, fireEvent, cleanup, waitFor } = await import('@testing-library/react')
const { AgentToolPicker } = await import('../src/components/editor/AgentToolPicker')
const base = { supported: true, builtin: true, installed: false, browserInstalled: false, terminalInstalled: false, version: '1', downloadMB: 25 }
let status = base
let failed = false
let reads = 0
window.fetch = async (input, init) => {
  if (String(input).includes('tool-catalog')) return Response.json({ ok: true, data: { catalog: { groups: [] } } })
  if (init?.method === 'POST') status = { ...base, installed: true, browserInstalled: true, terminalInstalled: true }
  else reads++
  if (failed) return Response.json({ ok: false, error: { message: 'Offline' } }, { status: 503 })
  return Response.json({ ok: true, data: status })
}

const props = {
  agentId: 'alpha', automation: { browser: true, computer: false, showBrowser: false },
  automationBusy: false, fullAccess: true, allow: '', deny: '', onChange() {}, onAutomation() {},
}
test('search keeps setup available, blocks missing controllers and updates after install', async t => {
  t.after(cleanup)
  status = base
  const ui = render(React.createElement(AgentToolPicker, props))
  await ui.findByText('Install NOCA')
  const option = (name: string) => ui.getByRole('option', { name }) as HTMLOptionElement
  assert.ok(option('NVIDIA Browser').disabled)
  assert.ok(option('NVIDIA NOCA').disabled)
  assert.equal(option('Built-in controller').disabled, false)
  assert.ok((ui.getByLabelText(/NVIDIA Terminal/) as HTMLInputElement).disabled)
  const search = ui.getByLabelText('Search tools')
  fireEvent.change(search, { target: { value: 'browser' } })
  assert.ok(ui.getByLabelText(/Show browser/))
  assert.equal(ui.queryByLabelText('Computer use'), null)
  fireEvent.click(ui.getByText('Install NOCA'))
  await waitFor(() => assert.equal(option('NVIDIA Browser').disabled, false))
  fireEvent.change(search, { target: { value: '' } })
  assert.equal(option('NVIDIA NOCA').disabled, false)
  assert.equal((ui.getByLabelText(/NVIDIA Terminal/) as HTMLInputElement).disabled, false)
})
test('partial installations retain desktop test and refresh after returning to the app', async t => {
  t.after(cleanup)
  status = { ...base, installed: true }
  const ui = render(React.createElement(AgentToolPicker, props))
  await ui.findByText('Repair installation')
  assert.ok(ui.getByText('Test desktop'))
  const before = reads
  status = { ...status, browserInstalled: true, terminalInstalled: true }
  fireEvent(window, new dom.window.Event('focus'))
  await waitFor(() => assert.ok(!ui.queryByText('Repair installation')))
  assert.ok(reads > before)
})
test('failed status can be retried and does not trap previously enabled permissions', async t => {
  t.after(cleanup)
  status = { ...base, installed: true }
  failed = true
  const changes: unknown[] = []
  const ui = render(React.createElement(AgentToolPicker, { ...props, fullAccess: false,
    automation: { ...props.automation, browser: false, noca_browser: true, noca_terminal: true },
    onAutomation: (key, enabled) => changes.push([key, enabled]) }))
  await ui.findByText('Retry')
  fireEvent.change(ui.getByLabelText('Browser control'), { target: { value: 'off' } })
  fireEvent.click(ui.getByLabelText(/NVIDIA Terminal/))
  assert.deepEqual(changes, [['noca_browser', false], ['noca_terminal', false]])
  failed = false
  fireEvent.click(ui.getByText('Retry'))
  await ui.findByText('Test desktop')
})
