import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import * as React from 'react'

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://127.0.0.1:4050/', pretendToBeVisual: true })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node, MutationObserver: dom.window.MutationObserver, CustomEvent: dom.window.CustomEvent, getComputedStyle: dom.window.getComputedStyle, requestAnimationFrame: dom.window.requestAnimationFrame, cancelAnimationFrame: dom.window.cancelAnimationFrame, React })
Object.assign(globalThis, { Event: dom.window.Event, localStorage: window.localStorage })
const { act, render, cleanup, fireEvent } = await import('@testing-library/react')
const { useNexusStore } = await import('../src/store/nexusStore')
const { AgentCommandBar } = await import('../src/components/settings/ComputerUseSettings')
const { CommandBarRuntime } = await import('../src/components/settings/CommandBarRuntime')
const { readBar, barKey } = await import('../src/components/settings/commandBar')

test('Permissions selects an agent, the visible bar replies in that run, and X persists off', async t => {
  t.after(cleanup)
  const updates: Array<Record<string, unknown> | null> = []
  let dispatch!: (input: Record<string, unknown>) => Promise<void>
  window.automniaDesktop = { commandBar: {
    update: (next: Record<string, unknown> | null) => updates.push(next),
    listen: (callback: typeof dispatch) => { dispatch = callback; return () => {} },
  } } as never
  const { getSeedAgents } = await import('../src/store/agentConfigState')
  useNexusStore.setState({ agents: [{ ...getSeedAgents()[0], id: 'mira', name: 'Mira' }], busyAgentIds: ['mira'],
    agentResponses: [{ id: 'turn', agentId: 'mira', response: 'Prior work', streaming: true, gatewayRunId: 'run',
      timestamp: new Date().toISOString(), prompt: 'Begin', ok: true, durationMs: 1000 }],
  })
  const calls: unknown[] = []
  const question = { id: 'ask_1', expiresAtMs: Date.now() + 60000, items: [{ text: 'Which month?' }] }
  window.fetch = async (input, init) => {
    assert.ok(String(input).endsWith('/agent-turn/turn/question'))
    const body = JSON.parse(String(init?.body))
    calls.push(body)
    return Response.json({ ok: true, data: { question: calls.length === 1 ? question : null, accepted: !!body.answer } })
  }
  const ui = render(React.createElement(React.Fragment, null,
    React.createElement(AgentCommandBar, { agentId: 'mira' }), React.createElement(CommandBarRuntime)))
  const toggle = ui.getByRole('switch') as HTMLInputElement
  fireEvent.click(toggle)
  assert.equal(readBar().agentId, 'mira')
  assert.equal(readBar().enabled, true)
  const input = { agentId: 'mira', target: 'turn' }
  await act(async () => { await dispatch({ ...input, kind: 'show' }) })
  assert.deepEqual(updates.at(-1)?.question, question)
  const answer = { id: 'ask_1', values: [['May']] }
  await act(async () => { await dispatch({ ...input, kind: 'send', serial: 1, text: 'May', answer }) })
  assert.deepEqual(calls[1], { answer })
  assert.equal(updates.at(-1)?.accepted, true)
  assert.deepEqual(useNexusStore.getState().agentResponses[0].steers, ['May'])
  await act(async () => { await dispatch({ ...input, kind: 'disable' }) })
  assert.equal(JSON.parse(window.localStorage.getItem(barKey)!).enabled, false)
  assert.equal(toggle.checked, false)
  assert.equal(updates.at(-1), null)
  fireEvent.click(toggle)
  assert.equal(readBar().enabled, true)
})
