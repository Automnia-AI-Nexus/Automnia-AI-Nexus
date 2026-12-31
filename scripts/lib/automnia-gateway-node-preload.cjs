// A packed distribution saves thousands of slow Windows file opens. Validate
// every requested member against its installed source metadata and checksum.
// Keep only the index in memory and release the handle after startup.
function openGatewayPack(directory, fs, path) {
  const filename = path.join(directory, 'automnia-gateway.chunks')
  if (!fs.existsSync(filename)) return
  const { createHash } = require('node:crypto')
  let fd
  try {
    fd = fs.openSync(filename, 'r')
    const size = fs.fstatSync(fd).size
    function read(start, length) {
      const buffer = Buffer.allocUnsafe(length)
      if (fs.readSync(fd, buffer, 0, length, start) !== length) throw new Error('Incomplete Gateway cache')
      return buffer
    }
    const length = read(size - 4, 4).readUInt32LE()
    if (length > 8 * 1024 * 1024 || length + 4 > size) throw new Error('Invalid Gateway cache index')
    let entries = JSON.parse(read(size - length - 4, length).toString())
    setTimeout(() => {
      entries = null
      fs.closeSync(fd)
    }, 240_000).unref()
    return (name) => {
      const member = entries?.[name]
      if (!Array.isArray(member)) return
      const [offset, bytes, mtime, digest] = member
      if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(bytes) ||
          bytes < 0 || offset + bytes > size - length - 4) return
      const stat = fs.lstatSync(path.join(directory, name))
      if (!stat.isFile() || stat.size !== bytes || stat.mtimeMs !== mtime) return
      const source = read(offset, bytes)
      if (createHash('sha256').update(source).digest('hex') === digest) return source
    }
  } catch {
    if (fd !== undefined) fs.closeSync(fd)
  }
}

// Most of the shipped Gateway graph consists of flat ESM chunks. Resolving
// each edge through realpath on a synced Windows folder is more expensive than
// reading the source. Index regular siblings once per isolate. Never redirect
// package imports, links, non-local paths, or plugin-owned modules.
function installGatewayChunkLoader(directory, modules = require('node:module')) {
  const fs = require('node:fs')
  const path = require('node:path')
  const { pathToFileURL } = require('node:url')
  if (typeof modules.registerHooks !== 'function') return
  const canonical = fs.realpathSync(directory)
  const base = pathToFileURL(canonical).href + '/'
  const codexRoot = base + 'extensions/codex/dist/'
  const codexSetup = codexRoot + '.setup/'
  const codexContracts = new Set([codexRoot + 'tool-profile-api.js', codexRoot + 'doctor-contract-api.js'])
  const chunks = new Map()
  for (const file of fs.readdirSync(canonical, { withFileTypes: true })) {
    if (!file.isFile() || !/^[A-Za-z0-9_.-]+\.mjs$/u.test(file.name)) continue
    chunks.set('./' + file.name, base + file.name)
  }
  if (!chunks.size) return
  const packed = openGatewayPack(canonical, fs, path)
  return modules.registerHooks({
    resolve(specifier, context, next) {
      const parent = context.parentURL
      // Before plugins finish loading, the tool catalog and doctor import
      // these contracts directly. Resolve only the bundled host SDK exports.
      if ((parent?.startsWith(codexSetup) || codexContracts.has(parent)) && /^openclaw\/plugin-sdk\/[a-z0-9-]+$/u.test(specifier)) {
        return next(specifier, { ...context, parentURL: base + 'entry.js' })
      }
      const url = chunks.get(specifier)
      if (url && parent?.startsWith(base) && parent.lastIndexOf('/') === base.length - 1 &&
          !context.importAttributes?.type && !context.conditions?.includes('require')) {
        return { url, shortCircuit: true, format: 'module' }
      }
      return next(specifier, context)
    },
    load(url, context, next) {
      if (url.startsWith(base) && context.format === 'module' && !context.importAttributes?.type) {
        const name = url.slice(base.length)
        if (chunks.get('./' + name) === url) {
          try {
            return { source: packed?.(name) ?? fs.readFileSync(path.join(canonical, name)), shortCircuit: true, format: 'module' }
          } catch { /* Use the normal loader's file and diagnostic handling. */ }
        }
      }
      return next(url, context)
    },
  })
}

module.exports = { installGatewayChunkLoader }

// On macOS and Linux limit the directory scan to the main isolate. Many short-lived
// workers load only a handful of modules and don't amortize a full index.
if (process.env.AUTOMNIA_MANAGED_GATEWAY_STARTUP === 'defer' &&
    (process.platform === 'win32' || (['darwin', 'linux'].includes(process.platform) && require('node:worker_threads').isMainThread))) {
  if (process.env.AUTOMNIA_GATEWAY_CHUNK_LOADER !== '0') {
    try {
      installGatewayChunkLoader(__dirname)
    } catch {
      // A read-only or unavailable directory must never block regular boot.
    }
  }
}

// Some Windows OpenClaw workers generate this warning thousands of times
// during startup. Limit it before Node formats and forwards it to the host.
if (process.platform === 'win32' && process.env.AUTOMNIA_MANAGED_GATEWAY_STARTUP === 'defer') {
  const emitWarning = process.emitWarning
  let reportedFileDescriptorWarning = false
  process.emitWarning = function (warning, ...args) {
    const message = typeof warning === 'string' ? warning : warning?.message
    if (typeof message === 'string' && /^File descriptor \d+ closed but not opened in unmanaged mode$/u.test(message)) {
      if (reportedFileDescriptorWarning) return
      reportedFileDescriptorWarning = true
    }
    return Reflect.apply(emitWarning, this, [warning, ...args])
  }
}
