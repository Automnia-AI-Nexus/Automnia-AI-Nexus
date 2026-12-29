const path = require('node:path')
const { BrowserWindow, ipcMain, screen, app, powerMonitor } = require('electron')

// Only the authenticated workspace knows the agent, the current turn and the microphone.
module.exports = function registerCommandBar(trusted, workspace) {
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
    const area = screen.getDisplayMatching(main.getNormalBounds()).workArea
    const width = Math.min(560, area.width)
    const height = state.status || state.voice || state.target || state.transcript || state.ack ? 82 : 62
    const bounds = { x: area.x + Math.round((area.width - width) / 2), y: area.y, width, height }
    const current = bar.getBounds()
    if (current.x !== bounds.x || current.y !== bounds.y || current.width !== width || current.height !== height) bar.setBounds(bounds)
    bar.webContents.send('command-bar:state', state)
    if (!shown) bar.showInactive()
    shown = true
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
    if (!['send', 'stop', 'voice', 'discard', 'open'].includes(action?.kind) || action.agentId !== state.agentId) return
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
    emit({ kind: action.kind, agentId: state.agentId, target: action.target, text: action.text, serial: action.serial })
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
