const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')

const safeDefaultExtensions = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.pdf', '.html', '.htm', '.txt', '.md', '.csv', '.tsv', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.odt', '.ods', '.odp', '.mp3', '.wav', '.m4a', '.mp4', '.mov', '.webm', '.flac', '.heic', '.avif', '.heif', '.m4v', '.ogg', '.oga', '.ogv', '.opus', '.aac', '.mkv', '.avi', '.mpg', '.mpeg', '.aif', '.aiff', '.amr', '.caf', '.wmv', '.3gp', '.flv', '.rtf'])

function editorCandidates() {
  if (process.platform === 'darwin') return [
    path.join(os.homedir(), 'Applications/Visual Studio Code (Intel).app/Contents/Resources/app/bin/code'),
    path.join(os.homedir(), 'Applications/Visual Studio Code.app/Contents/Resources/app/bin/code'),
    '/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code',
    '/opt/homebrew/bin/code', '/usr/local/bin/code', 'code',
  ]
  if (process.platform === 'win32') return [
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'Microsoft VS Code', 'Code.exe'),
    process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Microsoft VS Code', 'Code.exe'),
    process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'], 'Microsoft VS Code', 'Code.exe'),
    'code',
  ].filter(Boolean)
  return ['/usr/bin/code', '/snap/bin/code', 'code']
}

async function openWithEditorCli(file, suffix, options = {}) {
  const candidates = options.candidates || editorCandidates()
  const spawnProcess = options.spawnProcess || spawn
  // The VS Code CLI can forward its environment to a GUI process. Do not
  // forward the control-center token or other runtime credentials.
  const allowedEnv = new Set(['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TMPDIR', 'TMP', 'TEMP', 'USERPROFILE', 'USERNAME', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'PATHEXT', 'HOMEDRIVE', 'HOMEPATH', 'DISPLAY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'DBUS_SESSION_BUS_ADDRESS', 'XAUTHORITY', 'SSH_AUTH_SOCK'])
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => allowedEnv.has(key.toUpperCase())))
  for (const command of candidates) {
    if (path.isAbsolute(command) && !fs.existsSync(command)) continue
    const succeeded = await new Promise((resolve) => {
      let settled = false
      let timer
      const finish = (value) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(value)
      }
      try {
        const child = spawnProcess(command, suffix ? ['--goto', `${file}${suffix}`] : [file], { detached: true, stdio: 'ignore', windowsHide: true, env })
        child.once('error', () => finish(false))
        child.once('exit', code => finish(code === 0))
        child.once('spawn', () => { timer = setTimeout(() => finish(true), 5000) })
        child.unref()
      } catch { finish(false) }
    })
    if (succeeded) return true
  }
  return false
}

async function openArtifact(input, shell, options = {}) {
  try {
    if (typeof input?.path !== 'string' || !path.isAbsolute(input.path) || input.path.length > 4096 || /[\0\r\n]/.test(input.path) || /^\\\\/.test(input.path)) throw new Error('Invalid file path.')
    const file = await fs.promises.realpath(input.path)
    if (/^\\\\/.test(file) || !(await fs.promises.stat(file)).isFile()) throw new Error('File is unavailable.')
    if (input.mode === 'default') {
      if (!safeDefaultExtensions.has(path.extname(file).toLowerCase())) throw new Error('Open this file in VS Code instead.')
      const error = await shell.openPath(file)
      if (error) throw new Error(error)
    } else {
      const normalized = file.replaceAll('\\', '/')
      const uriPath = normalized.startsWith('/') ? normalized : `/${normalized}`
      let encoded = encodeURI(uriPath).replaceAll('#', '%23').replaceAll('?', '%3F').replaceAll(':', '%3A')
      if (process.platform === 'win32') encoded = encoded.replace(/^\/([a-z])%3A/i, '/$1:')
      const suffix = Number.isSafeInteger(input.line) && input.line > 0 && input.line <= 10000000
        ? `:${input.line}${Number.isSafeInteger(input.column) && input.column > 0 && input.column <= 10000000 ? `:${input.column}` : ''}` : ''
      const uri = `vscode://file${encoded}${suffix}`
      if ((options.platform || process.platform) === 'darwin') {
        // The registered URL handler can point to a different, incompatible
        // app copy. Prefer a working local CLI when one is available.
        if (!await openWithEditorCli(file, suffix, options)) {
          try { await shell.openExternal(uri) } catch { throw new Error('Could not open VS Code. Check that a compatible version is installed and try again.') }
        }
      } else {
        try { await shell.openExternal(uri) } catch {
          if (!await openWithEditorCli(file, suffix, options)) throw new Error('Could not open VS Code. Check that it is installed and try again.')
        }
      }
    }
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error?.message || 'Could not open the file.' }
  }
}

module.exports = { openArtifact, openWithEditorCli }
