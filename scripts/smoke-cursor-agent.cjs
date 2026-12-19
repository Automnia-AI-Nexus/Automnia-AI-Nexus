// Isolated renderer smoke: never uses the live app, system clipboard, or an agent.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

if (!process.versions.electron) {
  const { spawn } = require('node:child_process')
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(require('electron'), [__filename], { env, stdio: 'inherit', windowsHide: true })
  child.on('error', (error) => { console.error(error); process.exitCode = 1 })
  child.on('exit', (code) => { process.exitCode = code ?? 1 })
} else {
  const { app, BrowserWindow, ipcMain, nativeImage } = require('electron')
  const root = path.resolve(__dirname, '..')
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'automnia-cursor-smoke-'))
  const output = path.join(root, '.tmp', 'cursor-agent-review')
  app.setPath('userData', profile)
  app.commandLine.appendSwitch('disable-background-timer-throttling')
  app.commandLine.appendSwitch('disable-renderer-backgrounding')
  let win
  const failures = []
  const results = []
  const sent = []
  let accept = false
  ipcMain.handle('automnia:quick-agent-submit', (_event, request) => {
    sent.push(request)
    return accept ? { ok: true } : { ok: false, message: 'Test handoff failed; draft retained.' }
  })
  ipcMain.handle('automnia:quick-agent-close', () => { win.webContents.send('automnia:quick-agent-collapse'); return true })
  ipcMain.handle('automnia:quick-agent-refresh', () => ({ ok: true }))
  const evaluate = (script) => win.webContents.executeJavaScript(script)
  const settle = () => evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 240))))')

  app.whenReady().then(async () => {
    fs.mkdirSync(output, { recursive: true })
    win = new BrowserWindow({
      show: false, frame: false, transparent: true, backgroundColor: '#00000000',
      width: 502, height: 408,
      webPreferences: { preload: path.join(root, 'electron', 'quick-agent-preload.cjs'), sandbox: true, contextIsolation: true, backgroundThrottling: false, offscreen: true },
    })
    win.webContents.on('console-message', (event) => { if (event.level === 'error') failures.push(event.message) })
    win.webContents.on('preload-error', (_event, _file, error) => failures.push(error.message))
    await win.loadFile(path.join(root, 'electron', 'quick-agent.html'))
    const logo = nativeImage.createFromPath(path.join(root, 'public', 'brand', 'automnia-ai-nexus-emblem-v2.png')).resize({ width: 128 }).toPNG()
    const data = logo.buffer.slice(logo.byteOffset, logo.byteOffset + logo.byteLength)
    const logoUrl = `data:image/png;base64,${logo.toString('base64')}`
    const agentPortrait = nativeImage.createFromPath(path.join(root, 'public', 'agents', 'sarah-cooper.jpg')).resize({ width: 96 }).toDataURL()
    const checkMarker = async () => {
      const src = await evaluate(`document.getElementById('automnia-mark').src`)
      assert.ok(src === logoUrl, 'The cursor must keep the Automnia emblem when an agent portrait loads')
    }
    win.webContents.send('automnia:quick-agent-logo', logoUrl)
    win.webContents.send('automnia:quick-agent-context', { appearanceOnly: true, agentPortrait })
    await settle()
    await checkMarker()
    const captured = { name: 'screenshot.png', mimeType: 'image/png', size: data.byteLength, data }
    const contexts = [
      { label: 'nuance-video', width: 502, height: 548, nuanceMode: 'video' },
      { label: 'nuance-voice', width: 502, height: 548, nuanceMode: 'voice' },
      { label: 'standard', width: 502, height: 408 },
      { label: 'compact', width: 328, height: 260 },
      { label: 'small', width: 280, height: 240 },
    ]
    for (const view of contexts) {
      win.setSize(view.width, view.height)
      win.webContents.send('automnia:quick-agent-open', {
        nuanceMode: view.nuanceMode, orchestrate: view.nuanceMode === 'video', agentName: 'Research agent', agentPortrait, agentRarity: 'epic', image: captured,
        text: 'Selected text remains readable without pushing Send outside the popup. '.repeat(10),
        attachments: Array.from({ length: 7 }, (_, index) => ({ name: `reference-${index + 1}.txt`, mimeType: 'text/plain', size: 1, data: new Uint8Array([1]).buffer })),
      })
      await settle()
      assert.ok(await evaluate(`document.querySelector('.quick-agent__logo').src`) === agentPortrait, 'Popup lost the agent portrait')
      if (view.nuanceMode === 'video') {
        assert.ok(await evaluate(`document.getElementById('live-face').src`) === agentPortrait, 'Video preview lost the agent portrait')
      }
      const layout = await evaluate(`(() => {
        const box = document.querySelector('.quick-agent__bubble')
        const prompt = document.getElementById('prompt')
        const send = document.getElementById('send-button').getBoundingClientRect()
        const bounds = box.getBoundingClientRect()
        const toolbar = document.querySelector('.quick-agent__toolbar').getBoundingClientRect()
        const image = document.querySelector('.quick-agent__context-image').getBoundingClientRect()
        const attachments = document.querySelector('.quick-agent__attachments').getBoundingClientRect()
        return { width: innerWidth, height: innerHeight, horizontalOverflow: box.scrollWidth > box.clientWidth + 1,
          verticalOverflow: box.scrollHeight > box.clientHeight + 1, promptHeight: prompt.getBoundingClientRect().height,
          sendVisible: send.top >= bounds.top && send.bottom <= bounds.bottom && send.right <= bounds.right,
          toolbarVisible: toolbar.bottom <= bounds.bottom, images: document.querySelectorAll('.quick-agent__context-image').length,
          imageVisibleHeight: Math.max(0, Math.min(image.bottom, attachments.bottom) - Math.max(image.top, attachments.top)),
          font: getComputedStyle(prompt).fontFamily, background: getComputedStyle(box).backgroundColor }
      })()`)
      assert.equal(layout.horizontalOverflow, false, `${view.label}: horizontal overflow`)
      assert.equal(layout.verticalOverflow, false, `${view.label}: vertical overflow`)
      assert.equal(layout.sendVisible, true, `${view.label}: Send clipped`)
      assert.equal(layout.toolbarVisible, true, `${view.label}: toolbar clipped`)
      assert.ok(layout.promptHeight >= 41.5, `${view.label}: prompt collapsed (${layout.promptHeight}px)`)
      assert.equal(layout.images, 1)
      assert.ok(layout.imageVisibleHeight >= 24, `${view.label}: screenshot preview clipped`)
      assert.equal(await evaluate(`(() => {
        const close = document.querySelector('.quick-agent__close')
        const send = document.getElementById('send-button')
        send.focus()
        send.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
        if (document.activeElement !== close) return false
        close.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }))
        return document.activeElement === send
      })()`), true, `${view.label}: focus escaped`)
      fs.writeFileSync(path.join(output, `${view.label}.png`), (await win.webContents.capturePage()).toPNG())
      results.push({ ...view, ...layout })
    }
    win.setSize(502, 408)
    await evaluate(`document.querySelector('.quick-agent__image-button').click()`)
    assert.equal(await evaluate(`document.getElementById('image-preview').hidden`), false)
    assert.equal(await evaluate(`document.querySelector('.quick-agent__bubble').inert`), true)
    await evaluate(`document.getElementById('close-preview').click()`)
    assert.equal(await evaluate(`document.getElementById('image-preview').hidden`), true)
    await evaluate(`document.getElementById('prompt').value = 'Keep this draft'; document.getElementById('prompt').dispatchEvent(new Event('input')); document.getElementById('quick-agent-form').requestSubmit()`)
    await settle()
    assert.equal(sent.length, 1)
    assert.equal(await evaluate(`document.getElementById('prompt').value`), 'Keep this draft')
    assert.equal(await evaluate(`document.querySelector('.quick-agent--open') !== null`), true)
    win.webContents.send('automnia:quick-agent-context', { text: 'Newest copied text', replaceCapture: true, captureRevision: 10 })
    await settle()
    assert.equal(await evaluate(`document.querySelectorAll('.quick-agent__context-image').length`), 0)
    accept = true
    await evaluate(`document.getElementById('quick-agent-form').requestSubmit()`)
    await settle()
    assert.equal(sent.at(-1).clipboardText, 'Newest copied text')
    assert.ok(sent.at(-1).clipboardImage == null)
    assert.equal(await evaluate(`document.getElementById('prompt').value`), '')
    assert.equal(await evaluate(`document.querySelector('.quick-agent--open') !== null`), false)
    win.setSize(40, 40)
    await settle()
    await checkMarker()
    const marker = await evaluate(`(() => { const s = getComputedStyle(document.querySelector('.quick-agent__mark')); return { background: s.backgroundColor, border: s.borderTopWidth, pulse: getComputedStyle(document.querySelector('.quick-agent__mark'), '::before').animationName } })()`)
    assert.equal(marker.background, 'rgba(0, 0, 0, 0)')
    assert.equal(marker.border, '0px')
    assert.equal(marker.pulse, 'cursor-agent-pulse')
    fs.writeFileSync(path.join(output, 'marker.png'), (await win.webContents.capturePage()).toPNG())
    assert.deepEqual(failures, [])
    const report = { viewports: results, marker, errors: failures, handoffs: sent.length, providerRequest: false }
    fs.writeFileSync(path.join(output, 'verification.json'), JSON.stringify(report, null, 2))
    console.log(JSON.stringify(report))
    win.destroy()
    app.exit(0)
  }).catch((error) => {
    console.error(error)
    if (win && !win.isDestroyed()) win.destroy()
    app.exit(1)
  })
}
