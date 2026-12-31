// Local desktop shell. No HTTP endpoints, command strings, or renderer-supplied
// executable/environment. Only the requesting main frame owns the PTY.
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { randomUUID } = require('node:crypto')

function terminalWorkspace(state, id) {
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9_.-]{0,127}$/i.test(id)) throw Error('Invalid agent')
  const config = JSON.parse(fs.readFileSync(path.join(state, 'openclaw.json'), 'utf8'))
  const entries = config.agents?.entries || {}
  const agent = Object.hasOwn(entries, id) ? entries[id] : config.agents?.list?.find(entry => entry.id === id)
  if (!agent && !(id === 'main' && !Object.keys(entries).length)) throw Error('Agent is no longer configured')
  const configured = agent?.workspace || config.agents?.defaults?.workspace
  const cwd = configured ? configured.replace(/^~(?=[/\\])/, () => os.homedir()) : path.join(state, id === 'main' ? 'workspace' : 'workspace-' + id)
  if (!path.isAbsolute(cwd) || !fs.statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) throw Error('Choose an existing agent workspace in settings')
  return cwd
}

function terminalEnv() {
  const env = {}
  for (const key of ['HOME','USER','LOGNAME','SHELL','PATH','LANG','LC_ALL','LC_CTYPE','TMPDIR','TMP','TEMP','USERPROFILE','SystemRoot','ComSpec','PATHEXT','APPDATA','LOCALAPPDATA','ProgramFiles','ProgramData','HOMEDRIVE','HOMEPATH','SSH_AUTH_SOCK']) {
    if (process.env[key]) env[key] = process.env[key]
  }
  return { ...env, TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'Automnia' }
}

function validSize(cols, rows) {
  return Number.isInteger(cols) && cols >= 2 && cols <= 600 && Number.isInteger(rows) && rows >= 1 && rows <= 300
}

function registerAgentTerminal(ipc, trusted, stateDir) {
  const sessions = new Map()
  const closeAll = () => {
    for (const session of sessions.values()) session.close()
  }
  ipc.handle('automnia:terminal-open', (event, agent, cols, rows) => {
    if (!trusted(event) || !validSize(cols, rows)) throw Error('Invalid terminal request')
    const cwd = terminalWorkspace(stateDir(), agent)
    const win = process.platform === 'win32'
    const executable = win ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
      : os.userInfo().shell || '/bin/sh'
    const owner = event.sender
    if (sessions.size >= 8) throw Error('Close a shell before starting another.')
    const id = randomUUID()
    const shell = require('node-pty').spawn(executable, win ? ['-NoLogo'] : ['-l'], {
      name: 'xterm-256color', cols, rows, cwd, env: terminalEnv(),
    })
    function close() {
      if (!sessions.has(id)) return
      release()
      try { shell.kill() } catch { /* already exited */ }
    }
    function release() {
      sessions.delete(id)
      owner.removeListener('destroyed', close)
      owner.removeListener('render-process-gone', close)
      owner.removeListener('did-start-navigation', navigate)
    }
    function navigate(_event, _url, sameDocument, mainFrame) {
      if (mainFrame && !sameDocument) close()
    }
    const active = { owner, shell, close, pending: 0 }
    sessions.set(id, active)
    owner.once('destroyed', close)
    owner.once('render-process-gone', close)
    owner.on('did-start-navigation', navigate)
    shell.onData(data => {
      if (!sessions.has(id) || owner.isDestroyed()) return
      active.pending += data.length
      if (active.pending > 262144) shell.pause()
      try { owner.send('automnia:terminal-output', { id, data }) } catch { close() }
    })
    shell.onExit(({ exitCode }) => {
      if (!sessions.has(id)) return
      release()
      try { if (!owner.isDestroyed()) owner.send('automnia:terminal-output', { id, exitCode }) } catch { /* renderer closed during exit */ }
      try { shell.kill() } catch { /* already exited */ }
    })
    return { id, cwd }
  })
  ipc.on('automnia:terminal-control', (event, id, kind, value, rows) => {
    const active = sessions.get(id)
    if (!trusted(event) || !active || active.owner !== event.sender) return
    try {
      if (kind === 'close') return active.close()
      if (kind === 'input' && typeof value === 'string' && value.length <= 65536) active.shell.write(value)
      if (kind === 'resize' && validSize(value, rows)) active.shell.resize(value, rows)
      if (kind === 'ack' && Number.isSafeInteger(value) && value > 0) {
        const before = active.pending
        active.pending = Math.max(0, before - value)
        if (before >= 65536 && active.pending < 65536) active.shell.resume()
      }
    } catch { active.close() }
  })
  return closeAll
}

module.exports = { registerAgentTerminal, terminalWorkspace, terminalEnv }
