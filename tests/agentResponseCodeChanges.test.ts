import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import * as React from 'react'
import type { AgentActivityEvent } from '../src/types/nexus'

const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node, getComputedStyle: dom.window.getComputedStyle, requestAnimationFrame: dom.window.requestAnimationFrame, cancelAnimationFrame: dom.window.cancelAnimationFrame, React })
const { render, fireEvent, cleanup, within } = await import('@testing-library/react')
const { AgentResponseCodeChanges } = await import('../src/components/monitor/AgentResponseCodeChanges')

function edits(count: number): AgentActivityEvent[] {
  return Array.from({ length: count }, (_, index) => ({ id: String(index), type: 'file.writing', label: `Writing src/file${index}.ts`, rawSource: '', timestamp: '', severity: 'info', surface: 'agent', collapsed: false, dedupeKey: String(index), payload: { toolInput: { path: `src/file${index}.ts` } } })) as AgentActivityEvent[]
}

test('short edited-file lists remain visible without a disclosure', () => {
  const view = render(React.createElement(AgentResponseCodeChanges, { events: edits(3) }))
  assert.equal(view.getAllByRole('listitem').length, 3)
  assert.equal(view.queryByRole('button'), null)
  cleanup()
})

test('long edited-file lists expand and collapse without losing any files', () => {
  const view = render(React.createElement(AgentResponseCodeChanges, { events: edits(8) }))
  const group = view.getByRole('group', { name: 'Workspace changes: Edited 8 files' })
  assert.equal(within(group).getAllByRole('listitem').length, 3)
  const toggle = within(group).getByRole('button', { name: 'Show 5 more files' })
  assert.equal(toggle.getAttribute('aria-expanded'), 'false')
  fireEvent.click(toggle)
  assert.equal(toggle.getAttribute('aria-expanded'), 'true')
  assert.equal(within(group).getAllByRole('listitem').length, 8)
  assert.ok(within(group).getByText('src/file7.ts'))
  fireEvent.click(toggle)
  assert.equal(toggle.getAttribute('aria-expanded'), 'false')
  assert.equal(within(group).getAllByRole('listitem').length, 3)
  cleanup()
})
