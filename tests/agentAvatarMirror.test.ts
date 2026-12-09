import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { mirrorAgentAvatar } from '../server/services/filesystem/agentAvatarMirror'

test('avatar survives a project change and can be restored from agent storage', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'automnia-avatar-'))
  try {
    const oldWorkspace = path.join(root, 'old')
    const newWorkspace = path.join(root, 'new')
    const agentDir = path.join(root, 'agent')
    await fs.mkdir(path.join(oldWorkspace, '.openclaw', 'avatars'), { recursive: true })
    const bytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')
    await fs.writeFile(path.join(oldWorkspace, '.openclaw', 'avatars', 'original.svg'), bytes)
    const avatar = await mirrorAgentAvatar('agent-1', '.openclaw/avatars/original.svg', oldWorkspace, newWorkspace, agentDir)
    assert.deepEqual(await fs.readFile(path.join(newWorkspace, avatar)), bytes)
    await fs.unlink(path.join(newWorkspace, avatar))
    await mirrorAgentAvatar('agent-1', avatar, newWorkspace, newWorkspace, agentDir)
    assert.deepEqual(await fs.readFile(path.join(newWorkspace, avatar)), bytes)
    assert.equal(await mirrorAgentAvatar('agent-1', '../outside.svg', oldWorkspace, newWorkspace, agentDir), '../outside.svg')
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})
