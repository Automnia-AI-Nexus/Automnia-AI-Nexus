import assert from 'node:assert/strict'
import { test } from 'node:test'
import { once } from 'node:events'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import express from 'express'
import AdmZip from 'adm-zip'
import { resolveAgentArtifact, readAgentArtifact } from '../server/services/filesystem/agentArtifact'
import { createCommandConsoleUploadService } from '../server/services/filesystem/commandConsoleUploadService'
import { registerCommandConsoleFileRoutes } from '../server/routes/commandConsoleFileRoutes'
import { artifactReference, looksLikeFilePath } from '../src/components/monitor/artifactReference'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aWQAAAAASUVORK5CYII=', 'base64')

test('local file references preserve line numbers and reject unrelated URL schemes', () => {
  assert.deepEqual(artifactReference('src/code.ts:12:3'), { path: 'src/code.ts', line: 12, column: 3 })
  assert.deepEqual(artifactReference('<file:///Users/me/My%20File.pdf#L4>'), { path: 'file:///Users/me/My%20File.pdf', line: 4, column: undefined })
  assert.equal(artifactReference('javascript:alert(1)'), null)
  assert.equal(artifactReference('https://example.com/a.png'), null)
  assert.equal(looksLikeFilePath('src/app.tsx'), true)
  assert.equal(looksLikeFilePath('exec'), false)
  assert.equal(looksLikeFilePath('1.2'), false)
})

test('artifact previews are bounded, type-checked, and scoped to the agent workspace', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'automnia-artifact-home-'))
  const workspace = path.join(home, 'project')
  const outside = await mkdtemp(path.join(os.tmpdir(), 'automnia-artifact-outside-'))
  await mkdir(workspace)
  try {
    await writeFile(path.join(workspace, 'my image.png'), png)
    await writeFile(path.join(workspace, 'report.pdf'), '%PDF-1.7\nfixture')
    const doc = new AdmZip()
    const xml = '<w:document xmlns:w="urn:word"><w:p><w:t>Résumé</w:t></w:p></w:document>'
    doc.addFile('word/document.xml', Buffer.from(xml))
    await writeFile(path.join(workspace, 'Résumé.docx'), doc.toBuffer())
    const preview = await readAgentArtifact(await resolveAgentArtifact('Résumé.docx', workspace, home))
    assert.equal(preview.bytes.toString(), xml)
    doc.addFile('word/document.xml', Buffer.alloc(2 * 1024 * 1024 + 1))
    await writeFile(path.join(workspace, 'big.docx'), doc.toBuffer())
    await assert.rejects(readAgentArtifact(await resolveAgentArtifact('big.docx', workspace, home)))
    await writeFile(path.join(workspace, 'code.ts'), 'const answer = 42\n')
    await writeFile(path.join(home, 'secret.txt'), 'outside project')
    await writeFile(path.join(outside, 'outside.png'), png)
    await writeFile(path.join(workspace, 'fake.png'), 'not a png')
    await writeFile(path.join(workspace, 'big.txt'), Buffer.alloc(512 * 1024 + 1, 65))
    const imagePath = await resolveAgentArtifact('my%20image.png', workspace, home)
    assert.deepEqual((await readAgentArtifact(imagePath)).bytes, png)
    assert.equal((await readAgentArtifact(await resolveAgentArtifact('report.pdf', workspace, home))).mime, 'application/pdf')
    assert.match((await readAgentArtifact(await resolveAgentArtifact('code.ts', workspace, home))).bytes.toString(), /answer/)
    assert.equal(await resolveAgentArtifact(pathToFileURL(path.join(workspace, 'my image.png')).href, workspace, home), imagePath)
    await assert.rejects(resolveAgentArtifact('../secret.txt', workspace, home))
    await assert.rejects(resolveAgentArtifact(path.join(outside, 'outside.png'), workspace, home))
    await assert.rejects(readAgentArtifact(await resolveAgentArtifact('fake.png', workspace, home)))
    await assert.rejects(readAgentArtifact(await resolveAgentArtifact('big.txt', workspace, home)))
    if (process.platform !== 'win32') {
      await symlink(path.join(outside, 'outside.png'), path.join(workspace, 'escape.png'))
      await assert.rejects(resolveAgentArtifact('escape.png', workspace, home))
    }
  } finally { await rm(home, { recursive: true, force: true }); await rm(outside, { recursive: true, force: true }) }
})

test('artifact API resolves real files and serves previews without trusting client workspace paths', async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), 'automnia-artifact-route-'))
  await writeFile(path.join(workspace, 'image.png'), png)
  const uploads = createCommandConsoleUploadService({ uploadsDir: path.join(workspace, 'uploads') })
  const clip = await uploads.persistUpload(Buffer.from('0000ftypisom'), 'sample.mp4', 'video/mp4')
  const app = express()
  app.use(express.json())
  registerCommandConsoleFileRoutes(app, {
    controlFiles: { files: [], isAllowedFile: () => false } as never,
    uploadLimitBytes: 1024, persistCommandConsoleUpload: async () => null,
    resolveUploadedArtifact: uploads.resolveUploadedArtifact,
    resolveAgentArtifactWorkspace: async agentId => agentId === 'agent' ? workspace : undefined,
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    const request = (operation: string, body: object) => fetch(`http://127.0.0.1:${address.port}/api/files/agent-artifact/${operation}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const preview = await request('preview', { agentId: 'agent', path: 'image.png', workspace: '/' })
    assert.equal(preview.status, 200)
    assert.equal(preview.headers.get('content-type'), 'image/png')
    assert.equal(preview.headers.get('x-content-type-options'), 'nosniff')
    assert.deepEqual(Buffer.from(await preview.arrayBuffer()), png)
    const video = await request('preview', { uploadId: clip.id })
    assert.equal(video.headers.get('content-type'), 'video/mp4')
    assert.equal(await video.text(), '0000ftypisom')
    assert.equal((await request('resolve', { uploadId: clip.id })).status, 200)
    await writeFile(clip.path, '0000ftypmp42')
    for (const operation of ['resolve', 'preview']) {
      assert.equal((await request(operation, { uploadId: clip.id })).status, 404)
      assert.equal((await request(operation, { uploadId: '../invalid' })).status, 400)
    }
    const resolved = await request('resolve', { agentId: 'agent', path: 'image.png' })
    const payload = await resolved.json() as { data: { path: string } }
    assert.equal(payload.data.path, await resolveAgentArtifact('image.png', workspace))
    assert.equal((await request('preview', { agentId: 'unknown', path: 'image.png' })).status, 404)
    assert.equal((await request('preview', { agentId: 'agent', path: '../image.png' })).status, 404)
    assert.equal((await request('anything', { agentId: 'agent', path: 'image.png' })).status, 400)
  } finally { server.close(); await rm(workspace, { recursive: true, force: true }) }
})

test('redacted home paths from saved conversations resolve locally without widening access', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'automnia-home-'))
  const workspace = path.join(home, 'workspace')
  const folder = path.join(home, 'Desktop', 'Resumes')
  try {
    await mkdir(workspace)
    await mkdir(folder, { recursive: true })
    const doc = path.join(folder, 'Résumé (1).md')
    await writeFile(doc, '# Resume')
    const resolved = await resolveAgentArtifact(doc, workspace, home)
    for (const prefix of ['/Users/[redacted]', '/home/[redacted]', '/Users/%5Bredacted%5D', '~', '%USERPROFILE%', 'C:\\Users\\[redacted]']) {
      const raw = prefix + '/Desktop/Resumes/Résumé (1).md'
      assert.equal(await resolveAgentArtifact(raw, workspace, home), resolved)
      assert.equal(await resolveAgentArtifact(artifactReference(raw)!.path, workspace, home), resolved)
    }
    if (process.platform !== 'win32') assert.equal(await resolveAgentArtifact('file:///Users/%5Bredacted%5D/Desktop/Resumes/R%C3%A9sum%C3%A9%20(1).md', workspace, home), resolved)
    for (const invalid of ['~/../outside.txt', '/Users/[redacted]/%2e%2e/outside.md', 'file://server/path.txt', '//server/file.txt', '%5C%5Cserver%5Cfile.txt', 'doc%00.txt', 'doc%0a.txt']) {
      await assert.rejects(resolveAgentArtifact(invalid, workspace, home))
    }
  } finally { await rm(home, { recursive: true, force: true }) }
})

test('artifact links accept bare file positions and reject malformed positions and foreign hosts', () => {
  assert.deepEqual(artifactReference('app.ts:4:8'), { path: 'app.ts', line: 4, column: 8 })
  assert.deepEqual(artifactReference('/Users/[redacted]/Desktop/Report.pdf#L42-L47'), { path: '~/Desktop/Report.pdf', line: 42, column: undefined })
  for (const target of ['javascript:123', 'data:5', 'app.ts:0', 'src/file.ts:2:0', 'src/app.ts:111111111111111111111', 'file://server/etc/test.txt', '\\\\server\\a.txt']) {
    assert.equal(artifactReference(target), null, target)
  }
})

test('video and audio previews validate their container and detect changes to uploaded files', async t => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'automnia-media-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  for (const [name, mime, data] of [
    ['track.M4A', 'audio/mp4', '0000ftypM4A '], ['clip.mp4', 'video/mp4', '0000ftypisom'],
    ['voice.mp3', 'audio/mpeg', 'ID3sample'], ['photo.avif', 'image/avif', '0000ftypavif'],
    ['sound.wav', 'audio/wav', 'RIFF0000WAVE'], ['picture.jpeg', 'image/jpeg', '\xff\xd8\xff\xe0JFIF'],
  ]) {
    const file = path.join(root, name)
    await writeFile(file, data, 'latin1')
    assert.equal((await readAgentArtifact(file)).mime, mime)
    await assert.rejects(readAgentArtifact(file, '0'.repeat(64)))
    await writeFile(file, 'wrong format')
    await assert.rejects(readAgentArtifact(file))
  }
})
