const { test } = require('node:test')
const assert = require('node:assert/strict')
const { mkdtemp, realpath, rm, writeFile } = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { EventEmitter } = require('node:events')
const { openArtifact } = require('../electron/open-artifact.cjs')

test('native opener encodes file names and passes line and column to VS Code', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'automnia-open-'))
  const file = path.join(dir, 'example #1.ts')
  await writeFile(file, 'const a = 1')
  const external = []
  const shell = { openExternal: async uri => { external.push(uri) }, openPath: async () => '' }
  try {
    assert.deepEqual(await openArtifact({ path: file, mode: 'editor', line: 12, column: 3 }, shell, { candidates: [] }), { ok: true })
    const actualPath = (await realpath(file)).replaceAll('\\', '/')
    assert.ok(external[0].startsWith('vscode://file/'))
    assert.ok(external[0].includes('example%20%231.ts:12:3'))
    assert.ok(decodeURIComponent(external[0]).includes(actualPath))
    assert.equal((await openArtifact({ path: path.join(dir, 'missing.ts'), mode: 'editor' }, shell)).ok, false)
    assert.equal((await openArtifact({ path: 'relative.ts', mode: 'editor' }, shell)).ok, false)
    assert.equal((await openArtifact({ path: dir, mode: 'editor' }, shell)).ok, false)
    assert.equal(external.length, 1)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('default opening permits documents but refuses executable files and reports failures', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'automnia-open-'))
  const doc = path.join(dir, 'report.pdf')
  const executable = path.join(dir, 'run.sh')
  await writeFile(doc, '%PDF-1.7')
  await writeFile(executable, 'echo hi')
  const opened = []
  const shell = { openExternal: async () => {}, openPath: async file => { opened.push(file); return '' } }
  try {
    assert.equal((await openArtifact({ path: doc, mode: 'default' }, shell)).ok, true)
    assert.equal((await openArtifact({ path: executable, mode: 'default' }, shell)).ok, false)
    assert.deepEqual(opened, [await realpath(doc)])
    for (const name of ['Résumé.final.html', 'Résumé.htm', 'Résumé 2026.doc', 'Résumé 2026.docx']) {
      const file = path.join(dir, name)
      await writeFile(file, 'fixture')
      assert.equal((await openArtifact({ path: file, mode: 'default' }, shell)).ok, true)
      assert.equal(opened.at(-1), await realpath(file))
    }
    assert.equal((await openArtifact({ path: doc, mode: 'default' }, { ...shell, openPath: async () => 'No app installed' })).error, 'No app installed')
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('VS Code CLI opens the requested file when its URL handler is not registered', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'automnia-open-'))
  const file = path.join(dir, 'my file.ts')
  await writeFile(file, 'const a = 1')
  const attempts = []
  const previousToken = process.env.CONTROL_CENTER_TOKEN
  process.env.CONTROL_CENTER_TOKEN = 'do-not-forward'
  const spawnProcess = (command, args, options) => {
    attempts.push({ command, args, options })
    const child = new EventEmitter()
    child.unref = () => {}
    queueMicrotask(() => { child.emit('spawn'); child.emit('exit', 0) })
    return child
  }
  try {
    const result = await openArtifact({ path: file, mode: 'editor', line: 7, column: 2 }, { openExternal: async () => { throw new Error('No handler') } }, { platform: 'win32', candidates: ['code'], spawnProcess })
    assert.equal(result.ok, true)
    assert.equal(attempts[0].command, 'code')
    assert.deepEqual(attempts[0].args, ['--goto', `${await realpath(file)}:7:2`])
    assert.equal(attempts[0].options.shell, undefined)
    assert.equal(attempts[0].options.env.CONTROL_CENTER_TOKEN, undefined)
  } finally {
    if (previousToken === undefined) delete process.env.CONTROL_CENTER_TOKEN
    else process.env.CONTROL_CENTER_TOKEN = previousToken
    await rm(dir, { recursive: true, force: true })
  }
})
