const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

const source = fs.readFileSync(path.join(__dirname, '../electron/main.cjs'), 'utf8')
const start = source.indexOf('async function quickAgentClipboardImageFingerprint() {')
const end = source.indexOf('\nasync function observeQuickAgentClipboardImage()', start)
assert.ok(start >= 0 && end > start)
const load = (clipboard) => new Function('clipboard', 'createHash', `${source.slice(start, end)}; return quickAgentClipboardImageFingerprint;`)(clipboard, createHash)

test('an empty native clipboard never calls Electron read(format) without a format', async () => {
  const fingerprint = load({ readImage: () => ({ isEmpty: () => true }), read() { throw new Error('Insufficient number of arguments.') } })
  assert.equal(await fingerprint(), '')
})

test('native image fingerprint remains stable and browser clipboard image fallback is still supported', async () => {
  const bytes = Buffer.from('image')
  const expected = createHash('sha256').update(bytes).digest('hex')
  assert.equal(await load({ readImage: () => ({ isEmpty: () => false, toPNG: () => bytes }) })(), expected)
  assert.equal(await load({ read: async () => [{ types: ['image/png'], getType: async () => new Blob([bytes]) }] })(), expected)
  assert.equal(await load({})(), '')
})
