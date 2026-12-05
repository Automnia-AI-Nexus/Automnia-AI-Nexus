const fs = require('node:fs')

// The file can change after selection. Read at most one byte beyond the
// observed size and reject size changes instead of buffering an unbounded file.
async function readBoundedRegularFile(filePath, maxBytes) {
  const handle = await fs.promises.open(filePath, 'r')
  try {
    const stat = await handle.stat()
    if (!stat.isFile()) throw Object.assign(new Error('Not a regular file'), { code: 'NOT_FILE' })
    if (!stat.size) throw Object.assign(new Error('File is empty'), { code: 'EMPTY_FILE' })
    if (stat.size > maxBytes) throw Object.assign(new Error('File exceeds the size limit'), { code: 'TOO_LARGE' })
    const data = Buffer.allocUnsafe(stat.size + 1)
    let offset = 0
    while (offset < data.length) {
      const { bytesRead } = await handle.read(data, offset, data.length - offset, null)
      if (!bytesRead) break
      offset += bytesRead
    }
    if (offset !== stat.size) throw Object.assign(new Error('File changed while reading'), { code: 'FILE_CHANGED' })
    return data.subarray(0, offset)
  } finally {
    await handle.close()
  }
}

module.exports = { readBoundedRegularFile }
