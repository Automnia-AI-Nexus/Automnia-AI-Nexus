const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const vm = require('node:vm')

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

test('clipboard fallback is read-only and ignores a superseded composer', async () => {
  const begin = source.indexOf('function rememberQuickAgentClipboardSnapshot(')
  const finish = source.indexOf('function quickAgentMimeType(', begin)
  const context = vm.createContext({
    quickAgentOpenGeneration: 2, createHash, Buffer, quickAgentClipboardImageState: {},
    clipboard: { readText: async () => 'Copied text' },
    readQuickAgentClipboardImage: async () => null,
  })
  vm.runInContext(source.slice(begin, finish), context)
  assert.equal((await context.readQuickAgentClipboardContext(1)).text, '')
  assert.equal((await context.readQuickAgentClipboardContext(2)).text, 'Copied text')
  assert.doesNotMatch(source, /quickAgentHook\.keyTap/)
})

test('native empty image reads do not fall through to the incompatible read(format) API', async () => {
  const begin = source.indexOf('async function readQuickAgentClipboardImage() {')
  const finish = source.indexOf('\nfunction rememberQuickAgentClipboardSnapshot(', begin)
  const readImage = new Function('clipboard', `${source.slice(begin, finish)}; return readQuickAgentClipboardImage;`)({
    readImage: () => ({ isEmpty: () => true }),
    read() { throw new Error('Insufficient number of arguments') },
  })
  assert.equal(await readImage(), null)
})

function monitor() {
  const begin = source.indexOf('async function observeQuickAgentClipboardImage() {')
  const finish = source.indexOf('\nfunction startQuickAgentClipboardImageMonitor()', begin)
  const messages = []
  let bytes = null
  let text = ''
  const hash = () => bytes ? createHash('sha256').update(bytes).digest('hex') : ''
  const context = vm.createContext({
    createHash, Buffer, Date,
    quickAgentClipboardImageMonitorPaused: false,
    quickAgentClipboardImageMonitorBusy: false,
    quickAgentClipboardImageMonitorGeneration: 0,
    quickAgentPendingRequests: new Map(),
    quickAgentIsInBackground: () => true,
    quickAgentLastClipboardPollAt: 0,
    quickAgentPopupOpen: true,
    quickAgentPopupOpening: false,
    quickAgentClipboardImageState: { initialized: false, hash: '', changedAt: 0 },
    quickAgentClipboardTextHash: '',
    quickAgentCaptureRevision: 0,
    clipboard: { readText: async () => text },
    quickAgentClipboardImageFingerprint: async () => hash(),
    readQuickAgentClipboardImage: async () => bytes ? { name: 'clipboard.png', mimeType: 'image/png', size: bytes.length, data: bytes } : null,
    quickAgentSendToOverlay: (_channel, message) => { messages.push(message); return true },
    appendDesktopDiagnostic: (_name, detail) => { throw new Error(detail.message) },
  })
  vm.runInContext(source.slice(begin, finish), context)
  return {
    context, messages,
    copyText: (value) => { text = value; bytes = null },
    copyImage: (value) => { bytes = Buffer.from(value); text = 'image metadata' },
    poll: () => context.observeQuickAgentClipboardImage(),
  }
}

test('clipboard watcher publishes fresh text and images to the open composer and clears old context', async () => {
  const ui = monitor()
  await ui.poll()
  assert.equal(ui.messages.length, 0)
  ui.copyText('New copied text')
  await ui.poll()
  assert.equal(ui.messages.at(-1).text, 'New copied text')
  assert.equal(ui.messages.at(-1).replaceCapture, true)
  ui.copyImage('screenshot one')
  await ui.poll()
  assert.equal(ui.messages.at(-1).text, '')
  assert.equal(Buffer.from(ui.messages.at(-1).image.data).toString(), 'screenshot one')
  ui.copyImage('screenshot two')
  await ui.poll()
  assert.equal(Buffer.from(ui.messages.at(-1).image.data).toString(), 'screenshot two')
  ui.copyText('')
  await ui.poll()
  assert.equal(ui.messages.at(-1).image, null)
  assert.equal(ui.messages.at(-1).text, '')
  assert.equal(ui.messages.length, 4)
})

test('clipboard watcher suppresses unchanged content, synthetic selection copies, and in-flight sends', async () => {
  const ui = monitor()
  await ui.poll()
  ui.copyText('First')
  await ui.poll()
  await ui.poll()
  assert.equal(ui.messages.length, 1)
  ui.context.quickAgentClipboardImageMonitorPaused = true
  ui.copyText('Synthetic selection')
  await ui.poll()
  assert.equal(ui.messages.length, 1)
  ui.copyText('User copy during send')
  ui.context.quickAgentClipboardImageMonitorPaused = false
  ui.context.quickAgentPendingRequests.set('request', {})
  await ui.poll()
  assert.equal(ui.messages.length, 1)
  ui.context.quickAgentPendingRequests.clear()
  await ui.poll()
  assert.equal(ui.messages.at(-1).text, 'User copy during send')
})

test('a previewed screenshot stays sendable after clipboard changes and cannot be forged', async () => {
  const begin = source.indexOf('async function quickAgentClipboardImagePayloadIsRecent(input) {')
  const finish = source.indexOf('\nasync function openQuickAgentBubble(', begin)
  const data = Buffer.from('previewed image')
  const valid = new Function('createHash', 'Buffer', `
    const quickAgentAttachmentBytes = (value) => value
    const quickAgentSettings = { enabled: true, includeClipboard: true }
    const quickAgentApprovedImageHash = '${createHash('sha256').update(data).digest('hex')}'
    ${source.slice(begin, finish)}
    return quickAgentClipboardImagePayloadIsRecent
  `)(createHash, Buffer)
  assert.equal(await valid({ mimeType: 'image/png', data }), true)
  assert.equal(await valid({ mimeType: 'image/png', data: Buffer.from('other image') }), false)
  assert.equal(await valid({ mimeType: 'text/plain', data }), false)
})

test('restoring an older clipboard cannot overwrite the fresh selection on the first watcher poll', async () => {
  const ui = monitor()
  await ui.poll()
  ui.copyText('Old clipboard restored after selection capture')
  const begin = source.indexOf('function rememberQuickAgentClipboardSnapshot(')
  const finish = source.indexOf('\nasync function readQuickAgentClipboardContext(', begin)
  vm.runInContext(source.slice(begin, finish), ui.context)
  ui.context.rememberQuickAgentClipboardSnapshot('Old clipboard restored after selection capture', null)
  await ui.poll()
  assert.equal(ui.messages.length, 0)
  ui.copyText('New user copy')
  await ui.poll()
  assert.equal(ui.messages.at(-1).text, 'New user copy')
})
