const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const vm = require('node:vm')

function composer() {
  class Element {
    constructor(tag = '') { this.tag = tag; this.children = []; this.listeners = {}; this.style = { setProperty() {} }; this.classList = { values: new Set(), add: (...v) => v.forEach((x) => this.classList.values.add(x)), remove: (...v) => v.forEach((x) => this.classList.values.delete(x)), contains: (v) => this.classList.values.has(v) }; this.value = ''; this.hidden = false }
    addEventListener(type, listener) { this.listeners[type] = listener }
    append(...children) { this.children.push(...children) }
    replaceChildren(...children) { this.children = children }
    querySelectorAll(tag) { return this.children.flatMap((child) => [...(child.tag === tag ? [child] : []), ...child.querySelectorAll(tag)]) }
    setAttribute(name, value) { (this.attributes ||= {})[name] = value }
    getAttribute(name) { return this.attributes?.[name] }
    removeAttribute(name) { delete this.attributes?.[name] }
    focus() {}
    contains() { return false }
  }
  const ids = Object.fromEntries(['live', 'live-face', 'live-state', 'live-caption', 'live-reviews', 'live-mic', 'live-sound', 'live-interrupt', 'live-start', 'team', 'quick-agent', 'prompt', 'quick-agent-form', 'file-input', 'file-list', 'clipboard-context', 'quick-agent-status', 'send-button', 'send-label', 'agent-name', 'automnia-mark', 'composer-meter', 'refresh-context', 'image-preview', 'preview-image', 'close-preview'].map((id) => [id, new Element()]))
  ids['image-preview'].hidden = true
  const selectors = Object.fromEntries(['.quick-agent__bubble', '.quick-agent__add', '.quick-agent__close', '.quick-agent__logo'].map((key) => [key, new Element()]))
  const callbacks = {}
  let payload
  const fileDialogStates = []
  const bridge = {
    onOpen: (f) => { callbacks.open = f }, onContext: (f) => { callbacks.context = f }, onLogo() {}, onFade: (f) => { callbacks.fade = f }, onCollapse: (f) => { callbacks.collapse = f },
    submit: async (p) => { payload = p; return { ok: false, message: 'Retry this draft' } }, close: async () => true, setFileDialogOpen: (state) => fileDialogStates.push(state),
  }
  const window = { automniaQuickAgent: bridge, setTimeout: (f) => { f(); return 1 }, clearTimeout() {}, requestAnimationFrame: (f) => f(), addEventListener() {} }
  const document = { getElementById: (id) => ids[id], querySelector: (s) => selectors[s], createElement: (tag) => new Element(tag) }
  const URL = { createObjectURL: () => 'blob:preview', revokeObjectURL() {} }
  vm.runInNewContext(fs.readFileSync('electron/quick-agent.js', 'utf8'), { window, document, URL, Blob, ArrayBuffer, Uint8Array, Error })
  return { ids, callbacks, bridge, getPayload: () => payload, fileDialogStates }
}

test('quick composer waits for file reads, previews images, and retains a failed draft', async () => {
  const ui = composer()
  ui.callbacks.open({})
  let finishRead
  const data = new Uint8Array([1, 2, 3]).buffer
  const file = { name: 'screen.png', type: 'image/png', size: 3, lastModified: 5, arrayBuffer: () => new Promise((resolve) => { finishRead = resolve }) }
  const event = { preventDefault() {}, dataTransfer: { files: [file] } }
  ui.ids['quick-agent'].listeners.drop(event)
  assert.equal(ui.ids['send-button'].disabled, true)
  await ui.ids['quick-agent-form'].listeners.submit({ preventDefault() {} })
  assert.equal(ui.getPayload(), undefined)
  finishRead(data)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(ui.ids['send-button'].disabled, false)
  assert.equal(ui.ids['file-list'].children[0].children[0].children[0].tag, 'img')
  ui.ids.prompt.value = 'Describe the image'
  await ui.ids['quick-agent-form'].listeners.submit({ preventDefault() {} })
  assert.equal(ui.getPayload().attachments[0].data.byteLength, 3)
  assert.equal(ui.ids.prompt.value, 'Describe the image')
  assert.equal(ui.ids['file-list'].children.length, 1)
  ui.callbacks.collapse()
  ui.callbacks.open({})
  assert.equal(ui.ids.prompt.value, 'Describe the image')
  assert.equal(ui.ids['file-list'].children.length, 1)
})

test('quick composer does not submit while an input method is composing', () => {
  const ui = composer()
  let submissions = 0
  let prevented = 0
  ui.ids['quick-agent-form'].requestSubmit = () => { submissions += 1 }
  const keydown = ui.ids.prompt.listeners.keydown
  keydown({ key: 'Enter', isComposing: true, preventDefault() { prevented += 1 } })
  keydown({ key: 'Enter', keyCode: 229, preventDefault() { prevented += 1 } })
  assert.equal(submissions, 0)
  assert.equal(prevented, 0)
  keydown({ key: 'Enter', preventDefault() { prevented += 1 } })
  assert.equal(submissions, 1)
  assert.equal(prevented, 1)
})

test('reopening keeps the typed draft and discards earlier captured text and Explorer files', async () => {
  const ui = composer()
  ui.callbacks.open({
    text: 'Previous selection',
    attachments: [{ name: 'previous.txt', data: new Uint8Array([1]).buffer }],
  })
  ui.ids.prompt.value = 'Keep this draft'
  ui.callbacks.collapse()
  ui.callbacks.open({ contextPending: true })
  assert.equal(ui.ids['send-button'].disabled, true)
  ui.callbacks.context({ text: 'Current selection' })
  assert.equal(ui.ids['send-button'].disabled, false)
  await ui.ids['quick-agent-form'].listeners.submit({ preventDefault() {} })
  const payload = ui.getPayload()
  assert.equal(payload.prompt, 'Keep this draft')
  assert.equal(payload.clipboardText, 'Current selection')
  assert.equal(payload.attachments.length, 0)
})

test('the eighth manual attachment takes priority over a late clipboard image', async () => {
  const ui = composer()
  ui.callbacks.open({ contextPending: true })
  const data = new Uint8Array([1]).buffer
  const files = Array.from({ length: 8 }, (_, index) => ({
    name: `file-${index}.txt`, type: 'text/plain', size: 1, lastModified: 1, arrayBuffer: async () => data,
  }))
  ui.ids['quick-agent'].listeners.drop({ preventDefault() {}, dataTransfer: { files } })
  await new Promise((resolve) => setImmediate(resolve))
  ui.callbacks.context({ text: 'Current selection', image: { name: 'clipboard.png', mimeType: 'image/png', size: 1, data } })
  await ui.ids['quick-agent-form'].listeners.submit({ preventDefault() {} })
  const payload = ui.getPayload()
  assert.equal(payload.attachments.length, 8)
  assert.equal(payload.clipboardText, 'Current selection')
  assert.equal(payload.clipboardImage, undefined)
})

test('canceling the file picker releases the native dismissal guard', () => {
  const ui = composer()
  ui.ids['file-input'].listeners.cancel()
  assert.deepEqual(ui.fileDialogStates, [false])
})

const imageContext = (name, size = 1) => ({ name, mimeType: 'image/png', size, data: new Uint8Array(size).buffer })
const settle = () => new Promise((resolve) => setImmediate(resolve))
const submit = (ui) => ui.ids['quick-agent-form'].listeners.submit({ preventDefault() {} })

test('new screenshots replace the old screenshot at the eight-attachment boundary', async () => {
  const ui = composer()
  ui.callbacks.open({ image: imageContext('old.png') })
  const files = Array.from({ length: 7 }, (_, i) => ({ name: `${i}.txt`, type: 'text/plain', size: 1, lastModified: 1, arrayBuffer: async () => new Uint8Array([1]).buffer }))
  ui.ids['quick-agent'].listeners.drop({ preventDefault() {}, dataTransfer: { files } })
  await settle()
  ui.callbacks.context({ image: imageContext('new.png'), replaceCapture: true })
  await submit(ui)
  assert.equal(ui.getPayload().clipboardImage.name, 'new.png')
  assert.equal(ui.getPayload().attachments.length, 7)
})

test('text replaces screenshots and successive text captures replace each other', async () => {
  const ui = composer()
  ui.callbacks.open({ image: imageContext('old.png'), captureRevision: 1 })
  ui.callbacks.context({ text: 'First copy', replaceCapture: true, captureRevision: 2 })
  ui.callbacks.context({ text: 'Latest copy', replaceCapture: true, captureRevision: 3 })
  await submit(ui)
  assert.equal(ui.getPayload().clipboardText, 'Latest copy')
  assert.equal(ui.getPayload().clipboardImage, undefined)
})

test('late context cannot overwrite a newer capture or reblock Send', async () => {
  const ui = composer()
  ui.callbacks.open({ text: 'Newest', captureRevision: 5 })
  ui.callbacks.context({ text: 'Old', captureRevision: 4, contextPending: true })
  assert.equal(ui.ids['send-button'].disabled, false)
  await submit(ui)
  assert.equal(ui.getPayload().clipboardText, 'Newest')
})

test('clipboard clear removes old context while preserving the typed draft', async () => {
  const ui = composer()
  ui.callbacks.open({ image: imageContext('old.png') })
  ui.ids.prompt.value = 'Keep this'
  ui.callbacks.context({ replaceCapture: true })
  assert.equal(ui.ids['clipboard-context'].hidden, true)
  await submit(ui)
  assert.equal(ui.getPayload().prompt, 'Keep this')
  assert.equal(ui.getPayload().clipboardImage, undefined)
})

test('a file read completed after collapse never enters the reopened draft', async () => {
  const ui = composer()
  ui.callbacks.open({})
  let finish
  ui.ids['quick-agent'].listeners.drop({ preventDefault() {}, dataTransfer: { files: [{ name: 'late.txt', type: 'text/plain', size: 1, arrayBuffer: () => new Promise((resolve) => { finish = resolve }) }] } })
  ui.callbacks.collapse()
  ui.callbacks.open({ text: 'New capture' })
  assert.equal(ui.ids['send-button'].disabled, false, 'a canceled old read must not block the new composer')
  finish(new Uint8Array([1]).buffer)
  await settle()
  await submit(ui)
  assert.equal(ui.getPayload().attachments.length, 0)
})

test('pasting copied text avoids sending the same text as context twice', async () => {
  const ui = composer()
  ui.callbacks.open({ text: 'Copied words' })
  ui.ids.prompt.listeners.paste({ clipboardData: { files: [], getData: () => 'Copied words' } })
  ui.ids.prompt.value = 'Copied words'
  ui.ids.prompt.listeners.input()
  ui.callbacks.context({ text: 'Copied words', replaceCapture: true })
  await submit(ui)
  assert.equal(ui.getPayload().prompt, 'Copied words')
  assert.equal(ui.getPayload().clipboardText, '')
})

test('repeated image pastes keep only the latest pasted screenshot', async () => {
  const ui = composer()
  ui.callbacks.open({})
  const paste = (name) => ui.ids.prompt.listeners.paste({ preventDefault() {}, clipboardData: { files: [{ name, type: 'image/png', size: 1, arrayBuffer: async () => new Uint8Array([1]).buffer }] } })
  paste('first.png')
  await settle()
  paste('second.png')
  await settle()
  await submit(ui)
  assert.equal(ui.getPayload().attachments.length, 1)
  assert.equal(ui.getPayload().attachments[0].name, 'second.png')
})

test('a new automatic capture replaces the pasted screenshot as well', async () => {
  const ui = composer()
  ui.callbacks.open({})
  ui.ids.prompt.listeners.paste({ preventDefault() {}, clipboardData: { files: [{ name: 'pasted.png', type: 'image/png', size: 1, arrayBuffer: async () => new Uint8Array([1]).buffer }] } })
  await settle()
  ui.callbacks.context({ image: imageContext('new.png'), replaceCapture: true })
  await submit(ui)
  assert.equal(ui.getPayload().attachments.length, 0)
  assert.equal(ui.getPayload().clipboardImage.name, 'new.png')
})

test('capture removal and image preview controls operate independently', async () => {
  const ui = composer()
  ui.callbacks.open({ text: 'Keep the text', image: imageContext('image.png') })
  const buttons = ui.ids['clipboard-context'].querySelectorAll('button')
  const enlarge = buttons.find((button) => button.title === 'Enlarge image')
  enlarge.listeners.click()
  assert.equal(ui.ids['image-preview'].hidden, false)
  ui.ids['close-preview'].listeners.click()
  assert.equal(ui.ids['image-preview'].hidden, true)
  buttons.find((button) => button.title === 'Remove captured image').listeners.click()
  await submit(ui)
  assert.equal(ui.getPayload().clipboardText, 'Keep the text')
  assert.equal(ui.getPayload().clipboardImage, undefined)
})

test('clipboard refresh failures release the busy state and retain the draft', async () => {
  const ui = composer()
  ui.callbacks.open({ text: 'Keep this context' })
  ui.bridge.refresh = async () => { throw new Error('Clipboard busy') }
  ui.ids['refresh-context'].listeners.click()
  await settle()
  assert.equal(ui.ids['send-button'].disabled, false)
  await submit(ui)
  assert.equal(ui.getPayload().clipboardText, 'Keep this context')
})

test('rarity and accessibility updates do not discard captured content', async () => {
  const ui = composer()
  ui.callbacks.open({ text: 'Keep this context' })
  ui.callbacks.context({ appearanceOnly: true, agentRarity: 'legendary', appearance: { whiteTheme: true, motion: 'reduced', highContrast: true } })
  assert.equal(ui.ids['quick-agent'].getAttribute('data-theme'), 'white')
  assert.equal(ui.ids['quick-agent'].getAttribute('data-rarity'), 'legendary')
  assert.equal(ui.ids['quick-agent'].getAttribute('data-motion'), 'reduced')
  ui.callbacks.context({ appearanceOnly: true, appearance: { whiteTheme: false } })
  assert.equal(ui.ids['quick-agent'].getAttribute('data-theme'), 'dark')
  await submit(ui)
  assert.equal(ui.getPayload().clipboardText, 'Keep this context')
})

test('the popup stays inside a secondary display work area and the marker can reach the display edge', () => {
  const source = fs.readFileSync('electron/main.cjs', 'utf8')
  const start = source.indexOf('function quickAgentOverlayBounds(')
  const end = source.indexOf('\nfunction quickAgentIsInBackground()', start)
  assert.ok(start >= 0 && end > start)
  const bounds = { x: -800, y: -20, width: 800, height: 600 }
  const workArea = { ...bounds, height: 560 }
  const screen = { getDisplayNearestPoint: () => ({ bounds, workArea }) }
  const { overlay, origin } = new Function('screen', `${source.slice(start, end)}; return { overlay: quickAgentOverlayBounds, origin: quickAgentPopupOrigin };`)(screen)
  const point = { x: -1, y: 579 }
  const popup = overlay(point, true)
  assert.equal(popup.x + popup.width, -4)
  assert.equal(popup.y + popup.height, 536)
  assert.deepEqual(origin(point, popup), { x: '482px', y: '388px' })
  const video = overlay(point, true, 'video')
  assert.equal(video.height, 548)
  assert.equal(video.y + video.height, 536)
  const marker = overlay(point, false)
  assert.equal(marker.x + marker.width, 0)
  assert.equal(marker.y + marker.height, 580)
})

function desktopGesture() {
  const source = fs.readFileSync('electron/main.cjs', 'utf8')
  const start = source.indexOf('async function openQuickAgentBubble(')
  const end = source.indexOf('\nfunction startQuickAgentHook()', start)
  const timingStart = source.indexOf('const QUICK_AGENT_HOLD_MS')
  const timingEnd = source.indexOf('\nconst quickAgentMoveScheduler', timingStart)
  assert.ok(start >= 0 && end > start && timingStart >= 0 && timingEnd > timingStart)

  const hook = new EventEmitter()
  const actions = []
  const timers = new Map()
  const origin = { x: 80, y: 120 }
  let pointer = origin
  let time = 0
  let resolveSelection
  const selection = new Promise((resolve) => { resolveSelection = resolve })
  const win = {
    isVisible: () => true,
    setBounds: () => actions.push('resize'),
    setIgnoreMouseEvents(ignore) { if (!ignore) actions.push('interactive') },
    setFocusable() {},
    show: () => actions.push('show'),
    showInactive: () => actions.push('show inactive'),
    focus: () => actions.push('focus'),
    isDestroyed: () => false,
  }
  const context = vm.createContext({
    hook,
    quickAgentSettings: { enabled: true, includeClipboard: false },
    quickAgentHookStarted: true,
    quickAgentHookListenersBound: false,
    quickAgentFileDialogOpen: false,
    quickAgentPopupOpen: false,
    quickAgentPopupOpening: false,
    quickAgentOpenGeneration: 0,
    quickAgentCaptureRevision: 0,
    quickAgentClipboardImageMonitorGeneration: 0,
    quickAgentCollapseTimer: null,
    quickAgentHold: null,
    quickAgentWaitingForRelease: false,
    quickAgentLastPoint: origin,
    quickAgentWindow: win,
    quickAgentMoveScheduler: { push() {} },
    quickAgentIsInBackground: () => context.background,
    background: true,
    quickAgentEventPoint: (event) => ({ x: event.x, y: event.y }),
    isQuickAgentPointInsideMarker: () => true,
    isQuickAgentPointInsideBubble: () => false,
    collapseQuickAgentBubble: () => {
      context.quickAgentOpenGeneration += 1
      context.quickAgentPopupOpening = false
      context.quickAgentPopupOpen = false
      context.quickAgentWaitingForRelease = false
      actions.push('collapse')
    },
    require: () => ({ prepareSelection: () => ({ read: () => selection, cancel() {} }) }),
    buildQuickAgentOpenContext: async (capture) => capture || {},
    appendDesktopDiagnostic: (_name, data) => actions.push(data.message),
    createQuickAgentWindow: () => win,
    quickAgentOverlayBounds: () => ({}),
    quickAgentPopupOrigin: (point) => point,
    quickAgentSendToOverlay: (_, data) => { if (data.text) actions.push(data.text); return true },
    screen: { getCursorScreenPoint: () => pointer },
    setTimeout(callback, delay) {
      timers.set(callback, time + delay)
      return callback
    },
    clearTimeout(callback) { timers.delete(callback) },
  })
  vm.runInContext(`${source.slice(timingStart, timingEnd)}\n${source.slice(start, end)}\nbindQuickAgentHookListeners(hook)`, context)
  return {
    actions,
    toggleBackground: (background) => { context.background = background },
    press: (modifiers) => hook.emit('mousedown', { ...origin, button: 1, ...modifiers }),
    release: () => hook.emit('mouseup', { ...pointer, button: 1 }),
    move: (dx, dy) => {
      pointer = { x: origin.x + dx, y: origin.y + dy }
      hook.emit('mousemove', pointer)
    },
    enableCapture: () => { context.quickAgentSettings.includeClipboard = true },
    completeSelection: async (text) => {
      resolveSelection({ text })
      await new Promise((resolve) => setImmediate(resolve))
    },
    tick(ms) {
      time += ms
      for (const [callback, due] of timers) {
        if (due > time) continue
        timers.delete(callback)
        callback()
      }
    },
  }
}

test('drag selection appears during the hold, and movement, release and outside clicks preserve it', async () => {
  const ui = desktopGesture()
  ui.enableCapture()
  ui.press()
  ui.move(100, 30)
  ui.tick(2999)
  assert.deepEqual(ui.actions, [])
  ui.tick(1)
  await ui.completeSelection('Selected while dragging')
  assert.deepEqual(ui.actions, ['resize', 'show inactive', 'Selected while dragging'])
  ui.move(120, 45)
  ui.release()
  ui.press()
  ui.release()
  assert.deepEqual(ui.actions, ['resize', 'show inactive', 'Selected while dragging', 'interactive'])
})

test('a slow native selection never delays showing or takes foreground focus', async () => {
  const ui = desktopGesture()
  ui.press()
  ui.tick(3000)
  assert.deepEqual(ui.actions, ['resize', 'show inactive'])
  ui.release()
  await ui.completeSelection()
  assert.deepEqual(ui.actions, ['resize', 'show inactive', 'interactive'])
})

test('quick clicks, drags, modified clicks, and showing Automnia cancel hold activation', async () => {
  const ui = desktopGesture()
  await ui.completeSelection()
  ui.press()
  ui.tick(100)
  ui.release()
  ui.press()
  ui.tick(100)
  ui.release()
  ui.tick(500)

  ui.press()
  ui.move(8, 0)
  ui.move(0, 0)
  ui.tick(500)
  ui.release()

  ui.press({ shiftKey: true })
  ui.tick(3100)
  ui.release()

  ui.press()
  ui.toggleBackground(false)
  ui.tick(3100)
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(ui.actions, [])
})

test('image worker preserves transparency-capable formats', async () => {
  let type
  let result
  const context = { drawImage() {} }
  const worker = { postMessage: (blob) => { result = blob } }
  class Canvas { getContext() { return context } async convertToBlob(options) { type = options.type; return { type } } }
  vm.runInNewContext(fs.readFileSync('src/components/monitor/attachmentImage.worker.js', 'utf8'), { self: worker, OffscreenCanvas: Canvas, createImageBitmap: async () => ({ width: 2000, height: 1000, close() {} }) })
  await worker.onmessage({ data: { type: 'image/png' } })
  assert.equal(type, 'image/png')
  assert.equal(result.type, 'image/png')
  await worker.onmessage({ data: { type: 'image/jpeg' } })
  assert.equal(type, 'image/jpeg')
})

test('Cursor Live renders video, handles review, and switches cleanly to voice only', async () => {
  const ui = composer()
  const controls = []
  ui.bridge.control = (...args) => controls.push(args)
  ui.callbacks.open({ session: 12, nuanceMode: 'video', orchestrate: true })
  assert.equal(ui.ids.team.textContent, 'Team')
  assert.equal(ui.ids['composer-meter'].textContent, '')
  ui.ids['live-start'].onclick()
  ui.callbacks.context({ live: { ready: true, caption: 'Hello' } })
  ui.callbacks.context({ live: { frame: 'data:image/jpeg;base64,ABC' } })
  assert.equal(ui.ids['live-face'].src, 'data:image/jpeg;base64,ABC')
  ui.callbacks.context({ live: { reviews: [{ key: 'request', name: 'Mira', task: 'Review draft' }] } })
  ui.ids['live-reviews'].children[0].children[2].onclick()
  assert.deepEqual(controls, [[12, 'start'], [12, 'approve', 'request']])
  ui.callbacks.collapse()
  ui.callbacks.open({ session: 14, nuanceMode: 'voice' })
  assert.equal(ui.ids['live-face'].hidden, true)
  assert.equal(ui.ids['live-reviews'].hidden, true)
  assert.equal(ui.ids.team.textContent, 'Live')
})

test('only the trusted app window can request background notification permission', () => {
  const source = fs.readFileSync('electron/main.cjs', 'utf8')
  const policy = source.slice(source.indexOf('function configureRendererPermissionPolicy('), source.indexOf('function configureTextAssistance('))
  const origin = 'http://127.0.0.1:9321'
  const session = { setPermissionCheckHandler(fn) { this.check = fn }, setPermissionRequestHandler(fn) { this.request = fn } }
  const webContents = { session }
  vm.runInNewContext(policy + '; configureRendererPermissionPolicy({ webContents })', { URL, webContents, controlCenterOrigin: () => origin, isDev: false })
  assert.equal(session.check(webContents, 'notifications', origin), true)
  assert.equal(session.check({}, 'notifications', origin), false)
  assert.equal(session.check(webContents, 'notifications', 'https://example.org'), false)
  assert.equal(session.check(webContents, 'notifications', origin, { isMainFrame: false }), false)
  assert.equal(session.check(webContents, 'geolocation', origin), false)
  let granted
  session.request(webContents, 'notifications', allowed => { granted = allowed }, { requestingUrl: origin })
  assert.equal(granted, true)
})

test('trusted capture respects native microphone denial and consumes each active camera ticket once', async () => {
  const source = fs.readFileSync('electron/main.cjs', 'utf8')
  const policy = source.slice(source.indexOf('function configureRendererPermissionPolicy('), source.indexOf('function configureTextAssistance('))
  const origin = 'http://127.0.0.1:9321'
  const session = { setPermissionCheckHandler(fn) { this.check = fn }, setPermissionRequestHandler(fn) { this.request = fn } }
  const webContents = { session }
  let camera = true
  let status = 'denied'
  const nuanceCalls = { cameraAllowed: owner => owner === webContents && camera, consumeCamera: () => { const valid = camera; camera = false; return valid } }
  const microphonePermissions = { request: async () => ({ status }) }
  vm.runInNewContext(policy + '; configureRendererPermissionPolicy({ webContents })', { URL, webContents, controlCenterOrigin: () => origin, isDev: false, nuanceCalls, microphonePermissions })
  const request = (details) => new Promise(resolve => session.request(webContents, 'media', resolve, { requestingUrl: origin, ...details }))
  assert.equal(await request({ mediaTypes: ['audio'] }), false)
  status = 'granted'
  assert.equal(await request({ mediaTypes: ['audio'] }), true)
  assert.equal(await request({ mediaTypes: ['audio'], isMainFrame: false }), false)
  assert.equal(await request({ mediaTypes: ['audio', 'video'] }), false)
  assert.equal(await request({ mediaTypes: [] }), false)
  assert.equal(await request({ mediaTypes: ['video'], requestingUrl: 'https://example.org' }), false)
  assert.equal(await request({ mediaType: 'video' }), true)
  assert.equal(await request({ mediaTypes: ['video'] }), false)
})

test('an old Cursor handoff cannot erase a new session draft or its captured context', async () => {
  const ui = composer()
  ui.callbacks.open({ session: 1, text: 'first capture' })
  let finish
  ui.bridge.submit = () => new Promise(resolve => { finish = resolve })
  const previous = submit(ui)
  ui.callbacks.collapse()
  ui.callbacks.open({ session: 2, text: 'second capture' })
  ui.ids.prompt.value = 'Do this next'
  ui.ids.prompt.listeners.input()
  ui.callbacks.context({ session: 1, text: 'old', agentName: 'Retired agent' })
  finish({ ok: true })
  await previous
  assert.equal(ui.ids.prompt.value, 'Do this next')
  let current
  ui.bridge.submit = async payload => { current = payload; return { ok: true } }
  await submit(ui)
  assert.equal(current.clipboardText, 'second capture')
  assert.equal(current.session, 2)
})

test('late Cursor refresh errors cannot enable Send before the new capture arrives', async () => {
  const ui = composer()
  ui.callbacks.open({ session: 1 })
  let finish
  ui.bridge.refresh = () => new Promise(resolve => { finish = resolve })
  ui.ids['refresh-context'].listeners.click()
  ui.callbacks.open({ session: 2, contextPending: true })
  ui.ids.prompt.value = 'Pending'
  ui.ids.prompt.listeners.input()
  finish({ ok: false, message: 'old clipboard' })
  await settle()
  assert.equal(ui.ids['send-button'].disabled, true)
  ui.callbacks.context({ session: 2, contextPending: false })
  assert.equal(ui.ids['send-button'].disabled, false)
  assert.notEqual(ui.ids['quick-agent-status'].textContent, 'old clipboard')
})

test('Cursor live decisions are single-use and the Nuance text limit does not block normal messages', () => {
  const ui = composer()
  const calls = []
  ui.bridge.control = (...args) => calls.push(args)
  ui.callbacks.open({ session: 7, nuanceMode: 'voice' })
  ui.callbacks.context({ session: 7, live: { reviews: [{ key: 'abc', name: 'Agent', task: 'Draft' }] } })
  const [, decline, approve] = ui.ids['live-reviews'].children[0].children
  approve.onclick()
  decline.onclick()
  assert.deepEqual(calls, [[7, 'approve', 'abc']])
  ui.ids.prompt.value = 'a'.repeat(2001)
  ui.ids.prompt.listeners.input()
  assert.equal(ui.ids.team.disabled, true)
  assert.equal(ui.ids['send-button'].disabled, false)
  assert.equal(ui.ids['composer-meter'].getAttribute('data-over-limit'), 'true')
})
