import { spawn } from 'node:child_process'
import { createConnection, createServer } from 'node:net'
import { lstat, realpath, rm, unlink } from 'node:fs/promises'
import path from 'node:path'
import { once } from 'node:events'

// One controller across Gateway, Control Center and checkout processes.
// Abstract sockets disappear on exit. Darwin uses a user-owned filesystem socket.
const mac = process.platform === 'darwin'
const suffix = process.env.AUTOMNIA_NOCA_SERVICE === 'computer' ? '' : '-' + process.env.AUTOMNIA_NOCA_SERVICE
const address = (mac ? '/tmp/' : '\0') + 'automnia-noca-' + process.getuid() + suffix + '.sock'
const lock = createServer(socket => socket.destroy())
async function acquire() {
  try {
    lock.listen(address)
    await once(lock, 'listening')
  } catch (error) {
    if (error.code !== 'EADDRINUSE') throw error
    if (mac) {
      const file = await lstat(address)
      if (file.isSocket() && file.uid === process.getuid()) {
        const socket = createConnection(address)
        try { await once(socket, 'connect') } catch (probe) {
          if (probe.code !== 'ECONNREFUSED') throw probe
          const current = await lstat(address)
          if (current.ino !== file.ino || current.dev !== file.dev) throw error
          await unlink(address)
          lock.listen(address)
          return once(lock, 'listening')
        } finally { socket.destroy() }
      }
    }
    process.exit(22)
  }
}

await acquire()
process.umask(0o077)
// Resolve this before launch. A packaged app may use a symlinked TMPDIR.
const work = process.cwd()
const privateSession = /^automnia-noca-[a-zA-Z0-9]{6}$/.test(path.basename(work))
  && process.env.NOCA_SERVICE_AUTH_TOKEN_FILE === path.join(process.env.TMPDIR, 'access')
  && await realpath(process.env.TMPDIR) === work && (await lstat(work)).uid === process.getuid()
const browser = process.env.AUTOMNIA_CHROME && spawn(process.env.AUTOMNIA_CHROME, [
  process.env.BROWSER_HEADLESS === 'false' ? '--new-window' : '--headless=new', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=' + process.env.AUTOMNIA_CDP_PORT,
  '--user-data-dir=' + process.env.BROWSER_USER_DATA_DIR, '--no-first-run', '--no-default-browser-check', '--disable-sync', 'about:blank',
], { detached: true, stdio: 'ignore' })
const child = spawn(process.env.AUTOMNIA_NOCA_EXECUTABLE, [], { detached: true, stdio: 'ignore' })
function signalGroup(signal) {
  for (const proc of [child, browser]) {
    if (!proc?.pid) continue
    try { process.kill(-proc.pid, signal) } catch (error) { if (error.code !== 'ESRCH') throw error }
  }
}
let closing
function stop() {
  if (closing) return
  signalGroup('SIGTERM')
  closing = setTimeout(() => signalGroup('SIGKILL'), 1800)
}
// EOF also covers an unexpected Gateway exit. The PyInstaller bootloader
// and its workers all belong to the detached process group.
if (browser) browser.once('error', stop)
process.stdin.once('end', stop).resume()
process.stdin.once('error', stop)
for (const signal of ['SIGINT', 'SIGHUP', 'SIGTERM']) process.once(signal, stop)
child.once('error', () => { process.exitCode = 1 })
child.once('close', code => {
  clearTimeout(closing)
  signalGroup('SIGKILL')
  process.stdin.destroy()
  lock.close()
  // The parent's usual cleanup cannot run if the Gateway was killed.
  if (privateSession) void rm(work, { recursive: true, force: true }).catch(() => {})
  process.exitCode = closing ? 0 : (code || 1)
})
