const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')

// Build only from the patched, shipped distribution. Do not collect state,
// user extensions, node_modules or symlinks. File offsets are byte lengths.
function buildGatewayChunks(directory) {
  const target = path.join(directory, 'automnia-gateway.chunks')
  const temp = target + '.' + randomUUID()
  const entries = {}
  let offset = 0
  try {
    const fd = fs.openSync(temp, 'wx')
    try {
      for (const file of fs.readdirSync(directory, { withFileTypes: true })) {
        if (!file.isFile() || !/^[A-Za-z0-9_.-]+\.mjs$/u.test(file.name)) continue
        const filename = path.join(directory, file.name)
        const { size, mtimeMs } = fs.statSync(filename)
        const source = fs.readFileSync(filename)
        if (source.length !== size) throw new Error('Gateway source changed during preparation')
        fs.writeFileSync(fd, source)
        entries[file.name] = [offset, size, mtimeMs, createHash('sha256').update(source).digest('hex')]
        offset += size
      }
      const index = Buffer.from(JSON.stringify(entries))
      const footer = Buffer.alloc(4)
      footer.writeUInt32LE(index.length)
      fs.writeFileSync(fd, index)
      fs.writeFileSync(fd, footer)
    } finally { fs.closeSync(fd) }
    fs.renameSync(temp, target)
  } finally { fs.rmSync(temp, { force: true }) }
}

module.exports = { buildGatewayChunks }
