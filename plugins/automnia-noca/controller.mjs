import { execFile, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import { access, lstat, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { Agent, request } from 'node:https'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { host } from './platform.mjs'

export const { supported, version, installDir } = host
const executable = supported && path.join(installDir, host.executable)
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
export async function installed() {
  if (!executable) return false
  try {
    if (!(await lstat(executable)).isFile()) return false
    await access(executable, constants.X_OK)
    const digest = createHash('sha256')
    for await (const bytes of createReadStream(executable)) digest.update(bytes)
    return digest.digest('hex') === host.executableHash
  } catch { return false }
}

async function availablePort() {
  const server = createServer()
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port
      server.close(() => resolve(port))
    })
  })
}

// Only the adapter supplies routes. Never follow redirects or disable TLS verification.
function client(port, ca, token) {
  const agent = new Agent({ keepAlive: true, maxSockets: 2, maxFreeSockets: 1, timeout: 5000 })
  const call = (route, body, signal, timeout = 40_000) => new Promise((resolve, reject) => {
    const deadline = AbortSignal.timeout(timeout)
    const req = request({
      hostname: '127.0.0.1', port, ca, agent, path: route,
      method: body ? 'POST' : 'GET',
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
      headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    }, response => {
      const parts = []
      let length = 0
      response.on('error', reject)
      response.on('data', bytes => {
        length += bytes.length
        if (length > 32 * 1024 * 1024) response.destroy(new Error('NOCA response exceeded 32 MB. Select a smaller window.'))
        else parts.push(bytes)
      })
      response.on('end', () => {
        const bytes = Buffer.concat(parts)
        if (route.startsWith('/artifacts/') && response.statusCode === 200) return resolve(bytes)
        let result
        try { result = JSON.parse(bytes.toString()) } catch { /* No raw response in error messages. */ }
        if (response.statusCode === 503 && route === '/health/ready' && result?.data?.ready === false) {
          resolve(result)
        } else if (response.statusCode !== 200 || result?.ok !== true) {
          const error = result?.error
          const capability = error?.details?.capability
          const reason = typeof capability === 'string' && /^[\w.:-]{1,128}$/.test(capability) ? ' (' + capability + ')' : ''
          const failure = new Error('NOCA ' + (error?.code || response.statusCode) + reason + ': ' +
            (error?.message || 'Controller unavailable. Check the desktop and request format.'))
          failure.code = error?.code
          failure.capability = capability
          reject(failure)
        } else resolve(result)
      })
    })
    req.on('error', error => {
      if (deadline.aborted && !signal?.aborted) reject(new Error('NOCA timed out waiting for the controller.'))
      else reject(error)
    })
    req.end(body ? JSON.stringify(body) : undefined)
  })
  call.close = () => agent.destroy()
  return call
}

async function supervisor(env, cwd, signal) {
  const options = { cwd, windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] }
  const inherit = names => Object.fromEntries(names.filter(k => process.env[k]).map(k => [k, process.env[k]]))
  if (process.platform === 'win32') {
    const system = path.join(process.env.SystemRoot, 'System32')
    const ps = path.join(system, 'WindowsPowerShell', 'v1.0')
    const script = await readFile(new URL('./host.ps1', import.meta.url), 'utf8')
    const inherited = inherit(['SystemRoot', 'WINDIR', 'SystemDrive', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'ProgramData', 'ProgramFiles', 'COMSPEC', 'USERNAME'])
    return spawn(path.join(ps, 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', script], {
      ...options, env: { ...env, ...inherited, PATH: [system, ps, process.env.SystemRoot].join(';'), TEMP: cwd, TMP: cwd },
    })
  }
  // A config file works with both OpenSSL and the LibreSSL shipped on macOS.
  const config = path.join(cwd, 'openssl.cnf')
  await writeFile(config, [
    '[req]', 'distinguished_name=dn', 'prompt=no', 'x509_extensions=extensions',
    '[dn]', 'CN=localhost', '[extensions]', 'subjectAltName=IP:127.0.0.1', 'extendedKeyUsage=serverAuth',
  ].join('\n') + '\n', { mode: 0o600 })
  const base = { PATH: '/usr/bin:/bin', TMPDIR: cwd }
  try {
    await promisify(execFile)('/usr/bin/openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
      '-sha256', '-config', config, '-keyout', env.NOCA_SERVICE_TLS_KEY_FILE, '-out', env.NOCA_SERVICE_TLS_CERT_FILE],
    { cwd, env: base, timeout: 15_000, signal })
  } catch {
    signal?.throwIfAborted()
    throw new Error('NOCA could not create its local certificate. Check /usr/bin/openssl.')
  }
  const inherited = inherit(['HOME', 'USER', 'LOGNAME', 'LANG', 'LC_CTYPE', 'LC_ALL', 'DISPLAY', 'XAUTHORITY',
    'XDG_SESSION_TYPE', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS', 'AT_SPI_BUS_ADDRESS', '__CF_USER_TEXT_ENCODING'])
  const script = fileURLToPath(new URL('./host-posix.mjs', import.meta.url))
  return spawn(process.execPath, [script], {
    ...options, env: { ...base, ...inherited, ...env, ELECTRON_RUN_AS_NODE: '1' },
  })
}

export async function launch(signal) {
  signal?.throwIfAborted()
  if (host.issue) throw new Error(host.issue)
  if (!await installed()) throw new Error('Set up NVIDIA NOCA in Agent Settings → Permissions first.')
  signal?.throwIfAborted()
  const port = await availablePort()
  const dir = await mkdtemp(path.join(tmpdir(), 'automnia-noca-'))
  const token = randomBytes(32).toString('hex')
  const cert = path.join(dir, 'session.crt')
  const key = path.join(dir, 'session.key')
  const auth = path.join(dir, 'access')
  const env = {
    AUTOMNIA_NOCA_EXECUTABLE: executable,
    COMPUTER_INTERACTION_HOST: '127.0.0.1', COMPUTER_INTERACTION_PORT: String(port),
    NOCA_SERVICE_TLS_CERT_FILE: cert, NOCA_SERVICE_TLS_KEY_FILE: key,
    NOCA_SERVICE_AUTH_TOKEN_FILE: auth, NOCA_SERVICE_CREDENTIAL_FORMAT: 'sha256-v1',
  }
  const cleanup = () => rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }).catch(() => {})
  let child
  try {
    await writeFile(auth, 'sha256:' + hash(token), { mode: 0o600 })
    child = await supervisor(env, dir, signal)
  } catch (error) {
    await cleanup()
    throw error
  }
  child.stdin.on('error', () => {})
  let closed = false
  const done = new Promise(resolve => {
    child.on('error', () => { closed = true })
    child.once('close', () => { closed = true; resolve(cleanup()) })
  })
  let call
  const stop = async () => {
    call?.close()
    child.stdin.end()
    const deadline = setTimeout(() => { if (!closed) child.kill() }, 3000)
    try { await done } finally { clearTimeout(deadline) }
  }
  try {
    const end = Date.now() + 35_000
    let unavailable = ''
    while (Date.now() < end && !closed) {
      await delay(call ? 150 : 100, undefined, { signal })
      try {
        if (!call) {
          const pem = await readFile(cert, 'utf8')
          if (!pem.includes('-----END CERTIFICATE-----')) continue
          call = client(port, pem, token)
        }
        const { data } = await call('/health/ready', undefined, signal, 1500)
        if (!data.ready) {
          const names = { desktop_identity: 'desktop session', input_backend: 'input', physical_input: 'input access',
            root_registry: 'window discovery', semantic_worker: 'accessibility', visual_adapter: 'screen capture' }
          const components = (data.components || []).filter(c => c.status !== 'ready').map(c => names[c.name]).filter(Boolean)
          if (components.length) unavailable = 'NOCA is waiting for ' + components.join(', ') + '. '
          continue
        }
        signal?.throwIfAborted()
        await rm(key, { force: true })
        return { call, stop, get closed() { return closed } }
      } catch (error) {
        signal?.throwIfAborted()
        if (!error.message.startsWith('NOCA timed out') && !['ENOENT', 'ECONNREFUSED', 'ECONNRESET'].includes(error.code)
          && error.name !== 'AbortError' && !error.message.startsWith('NOCA 503')) throw error
      }
    }
    if (child.exitCode === 22) throw new Error('NOCA is already controlling this desktop. Close the other session or wait for it to expire.')
    throw new Error((unavailable || 'NOCA could not start. ') + host.hint)
  } catch (error) {
    await stop()
    throw error
  }
}
