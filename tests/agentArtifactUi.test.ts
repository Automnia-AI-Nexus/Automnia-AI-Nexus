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
  if (body.path === 'report.html') return calls.filter(c => c.body.path === body.path).length === 1
    ? new Response('', { status: 503 }) : new Response('<h1>Demo</h1>', { headers: { 'content-type': 'text/html' } })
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

test('a saved redacted file opens the same local path in preview and on the computer', async () => {
  calls.length = 0; opened.length = 0
  const view = render(React.createElement(ResponseMarkdown, { agentId: 'agent', text: '- `/Users/[redacted]/Desktop/Resumes/Resume - Benjamin Blue.pdf`' }))
  try {
    const path = '~/Desktop/Resumes/Resume - Benjamin Blue.pdf'
    assert.equal(calls.length, 0)
    fireEvent.click(view.getByRole('button', { name: path }))
    assert.ok(await view.findByRole('dialog', { name: 'Resume - Benjamin Blue.pdf' }))
    await view.findByRole('alert')
    assert.deepEqual(calls[0].body, { agentId: 'agent', path })
    fireEvent.click(view.getByRole('button', { name: 'Open on computer' }))
    await waitFor(() => assert.equal(opened.length, 1))
    assert.deepEqual(calls[1].body, calls[0].body)
    assert.equal(opened[0].mode, 'default')
    assert.ok(view.getByRole('alert'), 'a failed preview must not go back to loading when opened externally')
    view.rerender(React.createElement(ResponseMarkdown, { agentId: 'other', text: '[Next](next.pdf)' }))
    assert.equal(view.queryByRole('dialog'), null)
  } finally { cleanup() }
})

test('an expanded local image reuses its blob and a failed image recovers on agent change', async () => {
  calls.length = 0
  const markup = (agentId: string) => React.createElement(ResponseMarkdown, { agentId, text: '![Chart](chart.png)' })
  const view = render(markup('agent'))
  try {
    const preview = await view.findByRole('button', { name: 'Preview image Chart' })
    fireEvent.click(preview)
    assert.ok(view.getByRole('dialog'))
    assert.equal(calls.length, 1)
    fireEvent.click(view.getByRole('button', { name: 'Close dialog' }))
    fireEvent.error(preview.querySelector('img')!)
    assert.ok(view.getByText(/Image unavailable/))
    view.rerender(markup('next'))
    assert.ok(await view.findByRole('button', { name: 'Preview image Chart' }))
    assert.equal(calls.at(-1)?.body.agentId, 'next')
  } finally { cleanup() }
})

test('bare document names and HTML section links open a sandboxed preview and a desktop action', async t => {
  t.after(cleanup)
  opened.length = 0
  calls.length = 0
  const view = render(React.createElement(ResponseMarkdown, { agentId: 'mira', text: 'Created report.html and notes.pdf. [Section](report.html#results)' }))
  assert.ok(view.getByRole('button', { name: 'notes.pdf' }))
  assert.ok(view.getByRole('button', { name: 'report.html' }))
  fireEvent.click(view.getByRole('button', { name: 'Section' }))
  fireEvent.click(await view.findByRole('button', { name: 'Retry preview' }))
  const frame = await waitFor(() => {
    const element = document.querySelector('iframe[title="report.html"]')
    assert.ok(element)
    return element
  })
  assert.equal(frame.getAttribute('sandbox'), '')
  assert.match(frame.getAttribute('srcdoc') || '', /default-src 'none'/)
  fireEvent.click(view.getByRole('button', { name: 'Open on computer' }))
  await waitFor(() => assert.equal(opened[0]?.path, '/workspace/report.html'))
})

test('response headings, CR line endings and trailing escaped table pipes render cleanly', () => {
  const ui = render(React.createElement(ResponseMarkdown, { text: '## Update ##\rA | B\r--- | ---\r1 | escaped \\|' }))
  assert.equal(ui.getByRole('heading').textContent, 'Update')
  assert.equal(ui.getAllByRole('cell')[1].textContent, 'escaped |')
  cleanup()
})
