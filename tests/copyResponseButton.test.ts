import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import * as React from 'react'

const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node, getComputedStyle: dom.window.getComputedStyle, requestAnimationFrame: dom.window.requestAnimationFrame, cancelAnimationFrame: dom.window.cancelAnimationFrame, React })
const { render, fireEvent, cleanup, waitFor } = await import('@testing-library/react')
const { CopyResponseButton } = await import('../src/components/monitor/CopyResponseButton')

test('copy feedback announces success and failure without losing the response text', async () => {
  const copied: string[] = []
  let fail = false
  Object.defineProperty(window, 'automniaDesktop', { configurable: true, value: { copyText: async (text: string) => { if (fail) throw new Error('clipboard unavailable'); copied.push(text) } } })
  const view = render(React.createElement(CopyResponseButton, { text: 'A retained response' }))
  fireEvent.click(view.getByRole('button', { name: 'Copy response' }))
  await waitFor(() => assert.equal(view.getByRole('status').textContent, 'Response copied'))
  assert.deepEqual(copied, ['A retained response'])
  fail = true
  fireEvent.click(view.getByRole('button', { name: 'Response copied' }))
  await waitFor(() => assert.equal(view.getByRole('status').textContent, 'Could not copy response'))
  assert.deepEqual(copied, ['A retained response'])
  cleanup()
})
