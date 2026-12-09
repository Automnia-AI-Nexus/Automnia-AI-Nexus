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

function loadClipboardContext(clipboard, ClipboardItem, keyTap) {
  const contextStart = source.indexOf('async function snapshotQuickAgentClipboard() {')
  const contextEnd = source.indexOf('\nfunction readWindowsExplorerSelectedPaths()', contextStart)
  assert.ok(contextStart >= 0 && contextEnd > contextStart)
  const run = new Function('clipboard', 'ClipboardItem', 'quickAgentHook', 'require', 'setTimeout', 'createHash', 'Buffer', `
    let quickAgentOpenGeneration = 1
    let quickAgentClipboardImageMonitorPaused = false
    let quickAgentClipboardImageMonitorGeneration = 0
    const quickAgentClipboardImageState = { initialized: false, hash: '', changedAt: 0 }
    let quickAgentClipboardTextHash = ''
    const readQuickAgentClipboardImage = async () => null
    const appendDesktopDiagnostic = () => {}
    ${source.slice(contextStart, contextEnd)}
    return () => readQuickAgentClipboardContext(1, true)
  `)
  return run(clipboard, ClipboardItem, { keyTap }, () => ({ UiohookKey: { C: 1, Ctrl: 2 } }), (callback) => callback(), createHash, Buffer)
}

test('selection capture restores all modern clipboard representations in one write', async () => {
  class ClipboardItem {
    constructor(entries) { this.entries = entries }
  }
  let currentText = 'Earlier clipboard'
  let currentHtml = '<strong>Earlier clipboard</strong>'
  const writes = []
  const clipboard = {
    readText: async () => currentText,
    read: async () => [{
      types: ['text/plain', 'text/html'],
      async getType(type) { return type === 'text/plain' ? currentText : currentHtml },
    }],
    async write(items) { writes.push(items) },
  }
  const readContext = loadClipboardContext(clipboard, ClipboardItem, () => {
    currentText = 'Fresh selection'
    currentHtml = '<em>Fresh selection</em>'
  })
  const context = await readContext()
  assert.equal(context.textSource, 'selection')
  assert.equal(context.text, 'Fresh selection')
  assert.equal(writes.length, 1)
  assert.deepEqual(writes[0][0].entries, {
    'text/plain': 'Earlier clipboard',
    'text/html': '<strong>Earlier clipboard</strong>',
  })
})

test('selection capture leaves the clipboard alone when its snapshot fails', async () => {
  const effects = []
  const clipboard = {
    readText: async () => 'Earlier clipboard',
    read: async () => { throw new Error('Clipboard unavailable') },
    write: async () => effects.push('write'),
    clear: () => effects.push('clear'),
  }
  const readContext = loadClipboardContext(clipboard, class {}, () => effects.push('copy'))
  const context = await readContext()
  assert.equal(context.textSource, 'clipboard')
  assert.equal(context.text, 'Earlier clipboard')
  assert.deepEqual(effects, [])
})

test('native empty image reads do not fall through to the incompatible read(format) API', async () => {
  const begin = source.indexOf('async function readQuickAgentClipboardImage() {')
  const finish = source.indexOf('\nasync function snapshotQuickAgentClipboard()', begin)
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

test('selection capture waits for mouse release before synthesizing copy', async () => {
  const begin = source.indexOf('async function snapshotQuickAgentClipboard() {')
  const finish = source.indexOf('\nfunction readWindowsExplorerSelectedPaths()', begin)
  let currentText = 'Old clipboard'
  const effects = []
  const context = vm.createContext({
    quickAgentOpenGeneration: 1,
    quickAgentWaitingForRelease: true,
    quickAgentClipboardImageState: { initialized: false, hash: '', changedAt: 0 },
    quickAgentClipboardTextHash: '',
    createHash, Buffer,
    quickAgentClipboardImageMonitorPaused: false,
    quickAgentClipboardImageMonitorGeneration: 0,
    clipboard: {
      readText: async () => currentText,
      read: async () => [], write: async () => {}, clear() { effects.push('restore') },
    },
    ClipboardItem: class {},
    readQuickAgentClipboardImage: async () => null,
    quickAgentHook: { keyTap() { assert.equal(context.quickAgentWaitingForRelease, false); effects.push('copy'); currentText = 'Selected text' } },
    require: () => ({ UiohookKey: { C: 1, Ctrl: 2 } }),
    setTimeout(callback) { context.quickAgentWaitingForRelease = false; callback() },
    appendDesktopDiagnostic() {},
  })
  vm.runInContext(source.slice(begin, finish), context)
  const result = await context.readQuickAgentClipboardContext(1, true)
  assert.equal(result.text, 'Selected text')
  assert.deepEqual(effects, ['copy', 'restore'])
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
