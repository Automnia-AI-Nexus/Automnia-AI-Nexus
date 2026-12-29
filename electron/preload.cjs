const { contextBridge, ipcRenderer, webUtils } = require('electron')
const supportsMainIpcV2 = process.argv.includes('--automnia-main-ipc-v2')

if (process.env.AUTOMNIA_ELECTRON_E2E_SCREENSHOT_DIR && process.env.CONTROL_CENTER_TOKEN) {
  try {
    localStorage.setItem('control-center-token', process.env.CONTROL_CENTER_TOKEN)
    sessionStorage.removeItem('control-center-token')
    sessionStorage.removeItem('control-center-signed-out')
    localStorage.removeItem('control-center-signed-out')
  } catch {
    // Screenshot E2E falls back to the main-process bootstrap if storage is unavailable.
  }
}

if (process.platform === 'darwin') {
  ipcRenderer.on('automnia:thermal-rendering', (_event, reduced) => {
    document.documentElement?.toggleAttribute('data-thermal-pressure', reduced === true)
  })
}

contextBridge.exposeInMainWorld('automniaDesktop', {
  ...(process.argv.includes('--automnia-titlebar') ? {
    setTitleBarTheme: white => ipcRenderer.send('automnia:titlebar-theme', white === true),
    openWindowMenu: (index, left, bottom) => ipcRenderer.invoke('automnia:open-window-menu', index, left, bottom),
    onOpenHelp: listener => {
      const open = () => listener()
      ipcRenderer.on('automnia:open-help', open)
      return () => ipcRenderer.removeListener('automnia:open-help', open)
    },
  } : {}),
  ...(supportsMainIpcV2 ? { copyText: (text) => ipcRenderer.invoke('automnia:copy-text', text) } : {}),
  ...(supportsMainIpcV2 ? { copyImageAt: (x, y) => ipcRenderer.invoke('automnia:copy-image-at', x, y) } : {}),
  terminal: {
    open: (agent, cols, rows) => ipcRenderer.invoke('automnia:terminal-open', agent, cols, rows),
    control: (id, kind, value, rows) => ipcRenderer.send('automnia:terminal-control', id, kind, value, rows),
    listen: listener => {
      const receive = (_event, packet) => listener(packet)
      ipcRenderer.on('automnia:terminal-output', receive)
      return () => ipcRenderer.removeListener('automnia:terminal-output', receive)
    },
  },
  nuance: {
    profile: id => ipcRenderer.invoke('nuance:profile', id),
    save: (id, options) => ipcRenderer.invoke('nuance:save', id, options),
    forget: id => ipcRenderer.invoke('nuance:forget', id),
    start: (id, name, delegate) => ipcRenderer.invoke('nuance:start', id, name, delegate),
    target: (ticket, target) => ipcRenderer.invoke('nuance:target', ticket, target),
    camera: ticket => ipcRenderer.invoke('nuance:camera', ticket),
    end: ticket => ipcRenderer.invoke('nuance:end', ticket),
    open: page => ipcRenderer.invoke('nuance:open', page),
  },
  commandBar: {
    update: state => ipcRenderer.send('command-bar:state', state),
    listen: handler => {
      const listener = (_event, data) => handler(data)
      ipcRenderer.on('command-bar:input', listener)
      return () => ipcRenderer.removeListener('command-bar:input', listener)
    },
  },
  showNotificationWindow: () => ipcRenderer.send('automnia:show-notification-window'),
  requestMicrophoneAccess: () => ipcRenderer.invoke('automnia:microphone-request'),
  openCameraSettings: () => ipcRenderer.invoke('automnia:camera-settings'),
  openPointerSettings: () => ipcRenderer.invoke('automnia:pointer-settings'),
  openMicrophoneSettings: () => ipcRenderer.invoke('automnia:microphone-settings'),
  getPathForFile: (file) => {
    if (!file) return ''
    if (webUtils && typeof webUtils.getPathForFile === 'function') {
      return webUtils.getPathForFile(file)
    }
    return typeof file.path === 'string' ? file.path : ''
  },
  pickDirectory: (options = {}) => ipcRenderer.invoke('automnia:pick-directory', {
    startPath: typeof options.startPath === 'string' ? options.startPath : '',
  }),
  ...(supportsMainIpcV2 ? { openArtifact: (input = {}) => ipcRenderer.invoke('automnia:open-artifact', {
    path: typeof input.path === 'string' ? input.path : '',
    mode: input.mode === 'default' ? 'default' : 'editor',
    line: Number.isSafeInteger(input.line) ? input.line : undefined,
    column: Number.isSafeInteger(input.column) ? input.column : undefined,
  }) } : {}),
  bootstrapControlCenterSession: () => ipcRenderer.invoke('automnia:bootstrap-control-center-session'),
  ...(supportsMainIpcV2 ? { cursorAgent: {
    setSettings: (settings = {}) => ipcRenderer.invoke('automnia:cursor-agent-set-settings', {
      enabled: settings.enabled === true,
      agentId: typeof settings.agentId === 'string' ? settings.agentId : '',
      agentPortrait: settings.agentPortrait, agentRarity: settings.agentRarity, appearance: settings.appearance,
      nuanceMode: settings.nuanceMode, orchestrate: settings.orchestrate,
      agentName: typeof settings.agentName === 'string' ? settings.agentName : '',
      includeClipboard: settings.includeClipboard !== false,
    }),
  } } : {}),
  ...(supportsMainIpcV2 ? { quickAgentRuntime: {
    live: (session, update) => ipcRenderer.send('automnia:cursor-live', session, update),
    onControl: listener => {
      const wrapped = (_, event) => listener(event)
      ipcRenderer.on('automnia:cursor-control', wrapped)
      return () => ipcRenderer.removeListener('automnia:cursor-control', wrapped)
    },
    onSubmit: (listener) => {
      if (typeof listener !== 'function') return () => {}
      const wrapped = (_event, request) => listener(request)
      ipcRenderer.on('automnia:quick-agent-submit', wrapped)
      return () => ipcRenderer.removeListener('automnia:quick-agent-submit', wrapped)
    },
    complete: (requestId, result = {}) => ipcRenderer.send('automnia:quick-agent-complete', {
      requestId: typeof requestId === 'string' ? requestId : '',
      ok: result.ok === true,
      message: typeof result.message === 'string' ? result.message.slice(0, 500) : '',
    }),
  } } : {}),
  updates: {
    getState: () => ipcRenderer.invoke('automnia:update-get-state'),
    check: () => ipcRenderer.invoke('automnia:update-check'),
    download: () => ipcRenderer.invoke('automnia:update-download'),
    install: () => ipcRenderer.invoke('automnia:update-install'),
    defer: (hours = 24) => ipcRenderer.invoke('automnia:update-defer', hours),
    setPreferences: (preferences = {}) => ipcRenderer.invoke('automnia:update-set-preferences', {
      autoDownload: preferences.autoDownload === true,
    }),
    openReleaseNotes: () => ipcRenderer.invoke('automnia:update-open-release-notes'),
    openManualDownload: () => ipcRenderer.invoke('automnia:update-open-manual-download'),
    onState: (listener) => {
      if (typeof listener !== 'function') return () => {}
      const wrapped = (_event, state) => listener(state)
      ipcRenderer.on('automnia:update-state', wrapped)
      return () => ipcRenderer.removeListener('automnia:update-state', wrapped)
    },
  },
})
