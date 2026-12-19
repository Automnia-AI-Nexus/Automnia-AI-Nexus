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

test('batched edits show each replacement and can hide unchanged lines', () => {
  const [entry] = edits(1)
  entry.payload = { toolInput: { path: 'notes.md', edits: [{ oldText: 'same\nold', newText: 'same\nnew' }, { old_string: 'two', new_string: 'three' }] } }
  const view = render(React.createElement(AgentResponseCodeChanges, { events: [entry] }))
  const summary = view.container.querySelector('summary')!
  if (!summary.parentElement?.hasAttribute('open')) fireEvent.click(summary)
  assert.ok(view.getByText('same'))
  assert.ok(view.getByText('three'))
  fireEvent.click(view.getByText('Changes only'))
  assert.equal(view.queryByText('same'), null)
  assert.ok(view.getByText('old'))
  cleanup()
})

test('short edited-file lists remain visible without a disclosure', () => {
  const view = render(React.createElement(AgentResponseCodeChanges, { events: edits(3) }))
  assert.equal(view.getAllByRole('listitem').length, 3)
  assert.equal(view.queryByRole('button'), null)
  cleanup()
})

test('long edited-file lists expand and collapse without losing any files', () => {
  const view = render(React.createElement(AgentResponseCodeChanges, { events: edits(8) }))
  const group = view.getByRole('group', { name: 'Workspace changes' })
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

test('a live patch shows its exact signed lines, then keeps the disclosure while the result confirms it', () => {
  const patch = '--- a/src/example.ts\n+++ b/src/example.ts\n@@ -4,2 +4,2 @@\n const heron = 1\n-const owl = 2\n+const owl = 3'
  const start: AgentActivityEvent = { ...edits(1)[0], type: 'tool.started', payload: { toolName: 'apply_patch', toolId: 'patch', toolInput: JSON.stringify({ input: patch }) } }
  const view = render(React.createElement(AgentResponseCodeChanges, { events: [start], streaming: true }))
  assert.ok(view.getByRole('region', { name: 'Proposed diff' }))
  assert.equal(view.container.querySelector('[data-kind="remove"] > .dy-reply-diff__sign')?.textContent, '−')
  assert.equal(view.container.querySelector('[data-kind="add"] > .dy-reply-diff__sign')?.textContent, '+')
  assert.ok(view.getByText('const owl = 3'))
  const wrap = view.getByRole('button', { name: 'Wrap proposed diff lines' })
  fireEvent.click(wrap)
  assert.equal(wrap.getAttribute('aria-pressed'), 'true')
  assert.equal(view.container.querySelector('.dy-reply-code')?.getAttribute('data-wrap'), 'true')
  const summary = view.container.querySelector('summary')
  const finish = { ...start, id: 'result', type: 'tool.finished', payload: { toolId: 'patch' } }
  view.rerender(React.createElement(AgentResponseCodeChanges, { events: [start, finish], streaming: false }))
  assert.equal(view.container.querySelector('summary'), summary)
  assert.ok(view.getByRole('region', { name: 'Diff' }))
  assert.ok(view.getByText('Modified'))
  assert.equal(view.getByRole('button', { name: 'Wrap diff lines' }).getAttribute('aria-pressed'), 'true')
  cleanup()
})

test('an errored patch stays a preview and a read command never becomes a change', () => {
  const base = edits(1)[0]
  const failed = { ...base, type: 'file.patching', severity: 'error' as const, payload: { toolInput: { path: 'src/code.ts', oldText: 'old', newText: 'new' } } }
  const read = { ...base, id: 'read', type: 'command.finished', payload: { command: 'git diff src/other.ts', toolOutput: '--- a/src/other.ts\n+++ b/src/other.ts\n@@ -1 +1 @@\n-a\n+b' } }
  const view = render(React.createElement(AgentResponseCodeChanges, { events: [failed, read] }))
  assert.ok(view.getByText('Attention'))
  assert.ok(view.getByRole('region', { name: 'Proposed diff' }))
  assert.equal(view.queryByText('src/other.ts'), null)
  cleanup()
})

test('a confirmed cleanup replaces the stale modified badge for the same file', () => {
  const base = edits(1)[0]
  const events = [
    { ...base, type: 'tool.finished', payload: { toolId: 'write', toolName: 'write', toolInput: { path: '.tool_test.txt' } } },
    { ...base, id: 'cleanup', type: 'tool.started', payload: { toolId: 'cleanup', toolName: 'exec', command: 'rm .tool_test.txt && ls -la .tool_test.txt 2>&1 || true' } },
    { ...base, id: 'cleaned', type: 'tool.finished', payload: { toolId: 'cleanup', toolName: 'exec' } },
  ]
  const view = render(React.createElement(AgentResponseCodeChanges, { events }))
  assert.ok(view.getByText('Deleted'))
  assert.equal(view.queryByText('Modified'), null)
  assert.equal(view.getAllByRole('listitem').length, 1)
  cleanup()
})

test('echoed rm commands, wildcard deletions, and shell substitutions do not invent file changes', () => {
  for (const command of ['echo "rm fake.ts"', 'rm *.ts', 'rm $(find .)', 'rm file.ts & other']) {
    const view = render(React.createElement(AgentResponseCodeChanges, { events: [{ ...edits(1)[0], type: 'command.finished', payload: { command } }] }))
    assert.equal(view.container.querySelector('.dy-code-changes'), null, command)
    cleanup()
  }
})

test('granting approval cannot confirm a pending file and a replay cannot erase an error', () => {
  const base = edits(1)[0]
  const start = { ...base, type:'tool.started', payload:{ name:'create_file', callId:'write', input:{path:'new.md'} } }
  const approval = { ...base, id:'allowed', type:'approval.allowed', payload:{toolId:'write'} }
  const events = [start,approval]
  const view = render(React.createElement(AgentResponseCodeChanges,{events,streaming:true}))
  assert.ok(view.getByText('Pending'))
  const done = { ...approval, id:'done', type:'tool.finished' }
  view.rerender(React.createElement(AgentResponseCodeChanges,{events:[...events,done]}))
  assert.ok(view.getByText('Added'))
  view.rerender(React.createElement(AgentResponseCodeChanges,{events:[...events,{...done,type:'tool.error',id:'oops'},done]}))
  assert.ok(view.getByText('Attention'))
  assert.equal(view.queryByText('Added'),null)
  cleanup()
})
