import test from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ResponseMarkdown } from '../src/components/monitor/ResponseMarkdown'

// The Node test runner's TSX transform uses the classic JSX runtime.
;(globalThis as typeof globalThis & { React: typeof React }).React = React

test('plain web addresses become safe links without swallowing punctuation', () => {
  const html = renderToStaticMarkup(React.createElement(ResponseMarkdown, { text: 'See https://example.com/a_(b). Then https://example.org/test!' }))
  assert.match(html, /href="https:\/\/example\.com\/a_\(b\)"/)
  assert.match(html, /<\/a>\. Then/)
  assert.match(html, /href="https:\/\/example\.org\/test"/)
  assert.match(html, /<\/a>!/)
})

test('code and unsafe credential-bearing addresses are not linked', () => {
  const html = renderToStaticMarkup(React.createElement(ResponseMarkdown, { text: '`https://example.com` https://user:pass@example.org/' }))
  assert.match(html, /<code[^>]*>https:\/\/example\.com<\/code>/)
  assert.doesNotMatch(html, /<a\b/)
})
