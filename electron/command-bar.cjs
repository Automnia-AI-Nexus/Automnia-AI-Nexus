const path = require('node:path')
const { BrowserWindow, ipcMain, screen, app, powerMonitor } = require('electron')

// Only the authenticated workspace knows the agent, the current turn and the microphone.
module.exports = function registerCommandBar(trusted, workspace) {
  let height = 56
  let bar, state, ready = false, shown = false, locked = false
  const emit = data => {
    const win = workspace()
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('command-bar:input', data)
  }
  function hide() {
    if (shown) emit({ kind: 'hide' })
    shown = false
    if (bar && !bar.isDestroyed()) bar.hide()
  }
  function reset() {
    height = 56
    state = undefined
    hide()
    if (bar && !bar.isDestroyed()) bar.destroy()
    bar = undefined
    ready = false
  }
  function refresh() {
    const main = workspace()
    if (!state || !main || main.isDestroyed() || locked || (main.isVisible() && !main.isMinimized())) return hide()
    if (!bar) {
      const win = new BrowserWindow({
        title: 'Automnia Command Bar', show: false, frame: false, transparent: true, hasShadow: false,
        resizable: false, skipTaskbar: true, alwaysOnTop: true, fullscreenable: false, autoHideMenuBar: true,
        webPreferences: { preload: path.join(__dirname, 'command-bar-preload.cjs'), sandbox: true,
          contextIsolation: true, nodeIntegration: false, webviewTag: false },
      })
      bar = win
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      win.webContents.on('will-navigate', e => e.preventDefault())
      win.webContents.once('did-finish-load', () => {
        if (win !== bar) return
        ready = true
        refresh()
      })
      win.on('closed', () => {
        if (bar !== win) return
        bar = undefined
        ready = false
        hide()
      })
      win.webContents.on('render-process-gone', () => { if (bar === win) win.destroy() })
      void win.loadFile(path.join(__dirname, 'command-bar.html')).catch(() => { if (!win.isDestroyed()) win.destroy() })
    }
    if (!ready) return
    const { workArea: area, scaleFactor } = screen.getDisplayMatching(main.getNormalBounds())
    // Keep the compact bar near its reference size on 125% Windows displays.
    const zoom = state.textSize === 'extra-large' ? 1 : 1 / Math.min(1.25, scaleFactor)
    if (Math.abs(bar.webContents.getZoomFactor() - zoom) > 0.001) bar.webContents.setZoomFactor(zoom)
    const width = Math.min(Math.ceil((state.textSize === 'extra-large' ? 394 : 348) * zoom), area.width)
    const bounds = { x: area.x + Math.round((area.width - width) / 2), y: area.y + 12, width, height: Math.min(Math.ceil(height * zoom), area.height - 12) }
    const current = bar.getBounds()
    if (Math.abs(current.x - bounds.x) > 1 || current.y !== bounds.y || Math.abs(current.width - width) > 1 || Math.abs(current.height - bounds.height) > 1) bar.setBounds(bounds)
    bar.webContents.send('command-bar:state', state)
    if (!shown) {
      shown = true
      bar.showInactive()
      emit({ kind: 'show', agentId: state.agentId })
    }
  }
  ipcMain.on('command-bar:state', (event, next) => {
    if (!trusted(event)) return
    if (!next?.agentId) return reset()
    if (state && next.agentId !== state.agentId) reset()
    if (state?.recording && !next.recording && bar?.isFocused()) bar.blur()
    state = next
    refresh()
  })
  ipcMain.on('command-bar:action', (event, action) => {
    if (!shown || !state || !bar || event.sender !== bar.webContents || event.senderFrame !== event.sender.mainFrame) return
    if (action?.agentId !== state.agentId) return
    if (action.kind === 'resize' && Number.isFinite(action.height)) {
      const next = Math.max(56, Math.min(390, Math.ceil(action.height)))
      if (next !== height) { height = next; refresh() }
      return
    }
    if (!['send', 'stop', 'voice', 'discard', 'open', 'disable'].includes(action.kind)) return
    if (action.kind === 'disable') {
      emit({ kind: 'disable', agentId: state.agentId })
      return reset()
    }
    if (action.kind === 'open') {
      const main = workspace()
      emit({ kind: 'open', agentId: state.agentId })
      main.restore()
      main.show()
      main.focus()
      return
    }
    if (action.kind === 'send' && (typeof action.text !== 'string' || !action.text.trim() || action.text.length > 8000)) return
    if (action.kind === 'send' || (action.kind === 'voice' && state.recording)) bar.blur()
    emit({ kind: action.kind, agentId: state.agentId, target: action.target, text: action.text, serial: action.serial, answer: action.answer, questionId: action.questionId })
  })
  app.whenReady().then(() => {
    screen.on('display-added', refresh)
    screen.on('display-removed', refresh)
    screen.on('display-metrics-changed', refresh)
    const pause = () => { locked = true; hide() }
    const resume = () => { locked = false; refresh() }
    powerMonitor.on('lock-screen', pause)
    powerMonitor.on('suspend', pause)
    powerMonitor.on('unlock-screen', resume)
    powerMonitor.on('resume', resume)
  })
  app.on('before-quit', reset)
  return win => {
    for (const event of ['minimize', 'restore', 'show', 'hide']) win.on(event, () => setImmediate(refresh))
    win.on('closed', reset)
    win.webContents.on('render-process-gone', reset)
    win.webContents.on('did-start-navigation', (_event, _url, inPlace, main) => { if (main && !inPlace) reset() })
  }
}
