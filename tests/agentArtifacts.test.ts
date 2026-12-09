import assert from 'node:assert/strict'
import { test } from 'node:test'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import express from 'express'
import { resolveAgentArtifact, readAgentArtifact } from '../server/services/filesystem/agentArtifact'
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
  const app = express()
  app.use(express.json())
  registerCommandConsoleFileRoutes(app, {
    controlFiles: { files: [], isAllowedFile: () => false } as never,
    uploadLimitBytes: 1024, persistCommandConsoleUpload: async () => null,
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
    const resolved = await request('resolve', { agentId: 'agent', path: 'image.png' })
    const payload = await resolved.json() as { data: { path: string } }
    assert.equal(payload.data.path, await resolveAgentArtifact('image.png', workspace))
    assert.equal((await request('preview', { agentId: 'unknown', path: 'image.png' })).status, 404)
    assert.equal((await request('preview', { agentId: 'agent', path: '../image.png' })).status, 404)
    assert.equal((await request('anything', { agentId: 'agent', path: 'image.png' })).status, 400)
  } finally { server.close(); await rm(workspace, { recursive: true, force: true }) }
})
