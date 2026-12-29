const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('commandBar', {
  listen: callback => ipcRenderer.on('command-bar:state', (_e, data) => callback(data)),
  send: input => ipcRenderer.send('command-bar:action', input),
})
