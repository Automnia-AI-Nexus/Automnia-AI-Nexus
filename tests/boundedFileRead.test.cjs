const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { readBoundedRegularFile } = require('../electron/bounded-file-read.cjs')

test('selected files are read only within the attachment budget', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'automnia-bounded-read-'))
  try {
    const file = path.join(dir, 'selected.txt')
    await fs.writeFile(file, 'hello')
    assert.equal((await readBoundedRegularFile(file, 5)).toString(), 'hello')
    await assert.rejects(readBoundedRegularFile(file, 4), { code: 'TOO_LARGE' })
    await fs.writeFile(file, '')
    await assert.rejects(readBoundedRegularFile(file, 5), { code: 'EMPTY_FILE' })
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})
