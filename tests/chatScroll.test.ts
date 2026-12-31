import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { followsAfterScroll, stabilizeStreamingReply } from '../src/components/monitor/chatScroll'

test('reading near the end stays detached until scrolling back to the bottom', () => {
  assert.equal(followsAfterScroll(true, 0.5), false)
  assert.equal(followsAfterScroll(false, 42), false)
  assert.equal(followsAfterScroll(false, 2), false)
  assert.equal(followsAfterScroll(false, 0.5), true)
})

test('stream contractions keep the scroll range until recovery, resize or completion', t => {
  const { window } = new JSDOM('<div><article></article></div>')
  t.after(() => window.close())
  const host = window.document.querySelector('div')!
  let resize: (height: number, width?: number) => void
  let disconnected = false
  class Observer {
    constructor(callback: ResizeObserverCallback) {
      resize = (height, width = 600) => callback([{
        borderBoxSize: [{ blockSize: height, inlineSize: width }],
      } as ResizeObserverEntry], this as unknown as ResizeObserver)
    }
    observe(element: Element) { assert.equal(element, host.firstElementChild) }
    disconnect() { disconnected = true }
  }
  const original = { window: globalThis.window, ResizeObserver: globalThis.ResizeObserver }
  Object.assign(globalThis, { window, ResizeObserver: Observer })
  t.after(() => { Object.assign(globalThis, original) })
  let release: (() => void) | undefined
  t.mock.method(window, 'setTimeout', (callback: () => void) => { release = callback; return 1 })
  t.mock.method(window, 'clearTimeout', () => { release = undefined })
  const stop = stabilizeStreamingReply(host)!
  resize!(2800)
  resize!(32)
  assert.equal(host.style.minHeight, '2800px')
  assert.ok(release)
  resize!(2850)
  assert.equal(release, undefined)
  assert.equal(host.style.minHeight, '2850px')
  resize!(1200)
  const firstCount = window.setTimeout.mock.callCount()
  resize!(1250)
  assert.equal(window.setTimeout.mock.callCount(), firstCount + 1)
  assert.equal(host.style.minHeight, '2850px')
  const settle = release as (() => void) | undefined
  assert.ok(settle)
  settle()
  assert.equal(host.style.minHeight, '1250px')
  resize!(780, 920)
  assert.equal(host.style.minHeight, '780px')
  resize!(500, 920)
  stop()
  assert.equal(release, undefined)
  assert.equal(disconnected, true)
  assert.equal(host.style.minHeight, '')
})
