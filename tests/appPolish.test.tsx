import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { JSDOM } from 'jsdom'
import * as React from 'react'

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true })
Object.assign(globalThis, {
  window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement,
  HTMLButtonElement: dom.window.HTMLButtonElement, Element: dom.window.Element, Node: dom.window.Node,
  MutationObserver: dom.window.MutationObserver, CustomEvent: dom.window.CustomEvent,
  getComputedStyle: dom.window.getComputedStyle, React,
})
window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
Object.defineProperty(dom.window.HTMLElement.prototype, 'getClientRects', { value: () => [{ width: 50, height: 30 }] })
dom.window.HTMLElement.prototype.scrollIntoView = () => {}

const { render, fireEvent, cleanup, waitFor } = await import('@testing-library/react')
const { Button } = await import('../src/components/ui/Button')
const { IconButton } = await import('../src/components/ui/IconButton')
const { Field, Input } = await import('../src/components/ui/Field')
const { StatusChip } = await import('../src/components/ui/StatusChip')
const { Dialog } = await import('../src/components/ui/Dialog')
const { navigateTabList } = await import('../src/components/ui/tabNavigation')
const { ChatPromptHistory } = await import('../src/components/monitor/ChatNavigationControls')

afterEach(cleanup)

test('aria-disabled actions retain focus but suppress clicks for both shared button types', () => {
  let clicks = 0
  const view = render(<><Button aria-disabled="true" onClick={() => clicks++}>Save</Button><IconButton aria-label="Refresh" aria-disabled onClick={() => clicks++} icon={<span>↻</span>} /></>)
  for (const button of view.getAllByRole<HTMLButtonElement>('button')) {
    assert.equal(button.disabled, false)
    button.focus()
    assert.equal(document.activeElement, button)
    fireEvent.click(button)
  }
  assert.equal(clicks, 0)
  view.rerender(<Button onClick={() => clicks++}>Save</Button>)
  fireEvent.click(view.getByRole('button'))
  assert.equal(clicks, 1)
})

test('loading buttons retain their accessible action label and prevent another submission', () => {
  let clicks = 0
  const view = render(<Button loading onClick={() => clicks++}>Save workspace</Button>)
  const button = view.getByRole<HTMLButtonElement>('button', { name: 'Save workspace' })
  assert.equal(button.getAttribute('aria-busy'), 'true')
  assert.equal(button.disabled, true)
  fireEvent.click(button)
  assert.equal(clicks, 0)
})

test('field validation references the actual error and preserves caller hint associations', () => {
  const view = render(<Field label="Workspace" hint="Select a folder" error="Folder is unavailable" required><Input aria-describedby="existing-hint" /></Field>)
  const input = view.getByRole<HTMLInputElement>('textbox', { name: 'Workspace' })
  const error = view.getByRole('alert')
  assert.equal(input.required, true)
  assert.equal(input.getAttribute('aria-invalid'), 'true')
  assert.equal(input.getAttribute('aria-errormessage'), error.id)
  assert.ok(input.getAttribute('aria-describedby')?.startsWith('existing-hint '))
  view.rerender(<Field label="Workspace" hint="Select a folder"><Input /></Field>)
  assert.equal(input.hasAttribute('aria-errormessage'), false)
})

test('status chips avoid duplicate labels while preserving numeric values and live semantics', () => {
  const view = render(<StatusChip label="Connected" live />)
  assert.equal(view.getByRole('status').textContent, 'Connected')
  assert.equal(view.getByRole('status').getAttribute('aria-label'), 'Connected')
  assert.equal(view.getByRole('status').getAttribute('aria-atomic'), 'true')
  view.rerender(<StatusChip label="Queued" value={0} live />)
  assert.equal(view.getByRole('status').textContent, 'Queued0')
  assert.equal(view.getByRole('status').getAttribute('aria-label'), 'Queued: 0')
})

test('vertical tab navigation skips disabled tabs and leaves horizontal arrows to their owner', () => {
  const activations: string[] = []
  const values = ['overview', 'disabled', 'history']
  const view = render(<div role="tablist" aria-orientation="vertical">{values.map((value, index) => <button key={value} role="tab" disabled={index === 1} onKeyDown={(event) => navigateTabList(event, values, value, (next) => activations.push(next))}>{value}</button>)}</div>)
  const tabs = view.getAllByRole<HTMLButtonElement>('tab')
  fireEvent.keyDown(tabs[0], { key: 'ArrowDown' })
  assert.deepEqual(activations, ['history'])
  assert.equal(document.activeElement, tabs[2])
  fireEvent.keyDown(tabs[2], { key: 'ArrowRight' })
  assert.deepEqual(activations, ['history'])
  fireEvent.keyDown(tabs[2], { key: 'ArrowDown' })
  assert.equal(activations.at(-1), 'overview')
})

test('dialog Tab loop excludes controls inherited from disabled fieldsets and hidden sections', async () => {
  const view = render(<Dialog open title="Review" onClose={() => {}}><Button>First action</Button><fieldset disabled><button>Disabled child</button></fieldset><div aria-hidden="true"><button>Hidden child</button></div><Button>Last action</Button></Dialog>)
  const last = view.getByRole('button', { name: 'Last action' })
  last.focus()
  fireEvent.keyDown(last, { key: 'Tab' })
  await waitFor(() => assert.equal(document.activeElement, view.getByRole('button', { name: 'Close dialog' })))
})

test('recent prompts deduplicate entries, exclude blanks and explain unmatched searches', () => {
  const inserted: string[] = []
  const view = render(<ChatPromptHistory entries={['  Review code  ', 'Review code', '', 'Draft a reply']} onClose={() => {}} onInsert={(text) => inserted.push(text)} />)
  assert.equal(view.getAllByRole('listitem').length, 2)
  const search = view.getByRole('searchbox')
  fireEvent.change(search, { target: { value: 'nothing matches' } })
  assert.equal(view.queryAllByRole('listitem').length, 0)
  assert.match(view.getByText(/No prompts match/).textContent || '', /clear the search/)
  fireEvent.click(view.getByRole('button', { name: 'Clear' }))
  assert.equal(document.activeElement, search)
  fireEvent.click(view.getByRole('button', { name: 'Review code' }))
  assert.deepEqual(inserted, ['Review code'])
})
