import assert from 'node:assert/strict'
import test from 'node:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { formatSelection } from '../src/components/monitor/chatFormatting'
import { FormattedPrompt } from '../src/components/monitor/ComposerFormatting'

;(globalThis as typeof globalThis & { React: typeof React }).React = React
const render = (text: string) => renderToStaticMarkup(React.createElement(FormattedPrompt, { text }))

test('emoji sequences survive inline editing, Markdown rendering and removing formatting', () => {
  const emoji = '👩🏽‍💻🫶🏾🇭🇹❤️‍🔥'
  const original = 'a ' + emoji + ' b'
  const edit = formatSelection(original, 3, original.length - 3, 'bold')
  assert.equal(edit.value, '**' + emoji + '**')
  const next = original.slice(0, edit.from) + edit.value + original.slice(edit.to)
  assert.equal(next.slice(edit.start, edit.end), emoji)
  assert.equal(formatSelection(next, edit.start, edit.end, 'bold').value, emoji)
  assert.match(render(next), /<strong[^>]*>👩🏽‍💻🫶🏾🇭🇹❤️‍🔥<\/strong>/)
  assert.equal(render(original), original)
})

test('formatting uses whole lines, respects a trailing newline and selects the URL for editing', () => {
  const text = 'one\ntwo\nthree'
  const edit = formatSelection(text, 1, 8, 'number')
  assert.equal(edit.value, '1. one\n2. two')
  assert.equal(edit.to, 7)
  assert.equal(formatSelection(edit.value, 0, edit.value.length, 'number').value, 'one\ntwo')
  const link = formatSelection('📸', 0, 2, 'link')
  assert.equal(link.value.slice(link.start, link.end), 'https://')
  assert.match(render(edit.value), /<ol/)
  assert.match(render('## Hello\n> *world*\n- [ ] ~~later~~'), /<del[^>]*>later<\/del>/)
})

test('authored Markdown escapes HTML, does not execute URL schemes or load images automatically', () => {
  const html = render('**Hello** <script>1</script> [unsafe](javascript:bad) ![preview](https://example.org/path.png)')
  assert.doesNotMatch(html, /<script|href="javascript|<img|src="https:/)
  assert.match(html, /&lt;script&gt;/)
})
