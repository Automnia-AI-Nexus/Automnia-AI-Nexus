import assert from 'node:assert/strict'
import { test } from 'node:test'
import { quickLinksPosition } from '../src/components/layout/quickLinksPosition'

test('quick links remains inside the viewport near the left edge', () => {
  const position = quickLinksPosition({ top: 40, bottom: 70, right: 85 }, 600, 800, 320, 400)
  assert.equal(position.right, 264)
  assert.equal(position.top, 78)
  assert.equal(position.maxHeight, 706)
})

test('quick links opens above a low trigger without overlapping it', () => {
  const position = quickLinksPosition({ top: 720, bottom: 750, right: 580 }, 600, 800, 320, 400)
  assert.equal(position.top, 312)
  assert.equal(position.right, 20)
  assert.equal(position.maxHeight, 696)
})

test('quick links limits its height in a short viewport', () => {
  const position = quickLinksPosition({ top: 35, bottom: 65, right: 290 }, 320, 150, 288, 500)
  assert.equal(position.top, 73)
  assert.equal(position.maxHeight, 61)
  assert.equal(position.right, 16)
})
