import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import * as React from 'react'
import type { AgentActivityEvent } from '../src/types/nexus'

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://127.0.0.1:4050/', pretendToBeVisual: true })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node, MutationObserver: dom.window.MutationObserver, CustomEvent: dom.window.CustomEvent, getComputedStyle: dom.window.getComputedStyle, requestAnimationFrame: dom.window.requestAnimationFrame, cancelAnimationFrame: dom.window.cancelAnimationFrame, React })
const { render, fireEvent, cleanup, waitFor } = await import('@testing-library/react')
const { ResponseMarkdown } = await import('../src/components/monitor/ResponseMarkdown')
const { AgentResponseCodeChanges } = await import('../src/components/monitor/AgentResponseCodeChanges')
const calls: Array<{ url: string; body: { path?: string; agentId?: string } }> = []
const opened: Array<{ path: string; mode: string; line?: number; column?: number }> = []
const revoked: string[] = []
URL.createObjectURL = () => 'blob:fixture-image'
URL.revokeObjectURL = url => { revoked.push(url) }
window.fetch = async (input, init) => {
  const url = String(input)
  const body = JSON.parse(String(init?.body || '{}')) as { path?: string; agentId?: string }
  calls.push({ url, body })
  if (url.includes('/resolve')) return new Response(JSON.stringify({ ok: true, data: { path: `/workspace/${body.path}` } }), { status: 200, headers: { 'content-type': 'application/json' } })
  if (body.path?.endsWith('.png')) return new Response(new Uint8Array([137, 80, 78, 71]), { status: 200, headers: { 'content-type': 'image/png' } })
  if (body.path === 'src/app.ts') return new Response('const answer = 42', { status: 200, headers: { 'content-type': 'text/plain' } })
  return new Response('Missing', { status: 404 })
}
window.automniaDesktop = { openArtifact: async input => { opened.push(input); return { ok: true } } } as never

test('agent messages render images and open a referenced file at its line in VS Code', async () => {
  calls.length = 0; opened.length = 0; revoked.length = 0
  const view = render(React.createElement(ResponseMarkdown, { agentId: 'agent', text: '![Diagram](images/chart.png)\n\n[Source](src/app.ts:12:3)' }))
  const imageButton = await view.findByRole('button', { name: 'Preview image Diagram' }, { timeout: 15_000 })
  assert.equal(imageButton.querySelector('img')?.getAttribute('src'), 'blob:fixture-image')
  assert.ok(calls.some(call => call.body.path === 'images/chart.png' && call.body.agentId === 'agent'))
  fireEvent.click(imageButton)
  assert.ok(view.getByRole('dialog', { name: 'Diagram' }))
  fireEvent.click(view.getByRole('button', { name: 'Close dialog' }))
  fireEvent.click(view.getByRole('button', { name: 'Source' }))
  assert.ok(await view.findByText('const answer = 42', {}, { timeout: 15_000 }))
  fireEvent.click(view.getByRole('button', { name: 'Open in VS Code' }))
  await waitFor(() => assert.equal(opened.length, 1), { timeout: 15_000 })
  assert.deepEqual(opened[0], { path: '/workspace/src/app.ts', mode: 'editor', line: 12, column: 3 })
  cleanup()
  assert.ok(revoked.includes('blob:fixture-image'))
})

test('changed file rows offer a direct editor action, while deleted files remain plain text', async () => {
  opened.length = 0
  const base = { id: '1', type: 'file.finished', label: 'Editing src/app.ts', rawSource: '', timestamp: '', severity: 'info', surface: 'agent', collapsed: false, dedupeKey: '1' } as AgentActivityEvent
  const events: AgentActivityEvent[] = [
    { ...base, payload: { toolAction: 'edit', toolInput: { path: 'src/app.ts' } } },
    { ...base, id: '2', payload: { toolAction: 'delete', toolInput: { path: 'gone.ts' } } },
  ]
  const view = render(React.createElement(AgentResponseCodeChanges, { events, agentId: 'agent' }))
  fireEvent.click(view.getByRole('button', { name: 'Open src/app.ts in VS Code' }))
  await waitFor(() => assert.equal(opened.length, 1), { timeout: 15_000 })
  assert.equal(opened[0].path, '/workspace/src/app.ts')
  assert.equal(view.queryByRole('button', { name: 'Open gone.ts in VS Code' }), null)
  cleanup()
})

test('an image mentioned as a file path also gains a visible preview', async () => {
  calls.length = 0
  const view = render(React.createElement(ResponseMarkdown, { agentId: 'agent', text: 'Created `images/chart.png`.' }))
  assert.ok(await view.findByRole('button', { name: 'Preview image images/chart.png' }, { timeout: 15_000 }))
  assert.ok(view.getByRole('button', { name: 'images/chart.png' }))
  cleanup()
})
