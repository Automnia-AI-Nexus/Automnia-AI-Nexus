import { promises as fs } from 'node:fs'
import path from 'node:path'
import { assertAvatarImageUploadSignature, assertAvatarUploadSize, AVATAR_UPLOAD_LIMIT_BYTES, isSupportedAvatarImagePath } from './avatarFileService'

// Keep a durable copy outside the project and a workspace-local copy accepted
// by OpenClaw. Never read a relative avatar outside its original workspace.
export async function mirrorAgentAvatar(agentId: string, avatar: string, oldWorkspace: string, newWorkspace: string, agentDir: string): Promise<string> {
  if (!avatar || /^(?:https?:|data:|file:)/i.test(avatar)) return avatar
  const oldRoot = path.resolve(oldWorkspace)
  const source = path.resolve(oldRoot, avatar)
  const relative = path.relative(oldRoot, source)
  if (!relative || relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative) || !isSupportedAvatarImagePath(source)) return avatar
  const filename = `${agentId}${path.extname(source).toLowerCase()}`
  const durable = path.join(agentDir, 'avatars', filename)
  const target = path.join(newWorkspace, '.openclaw', 'avatars', filename)
  const readSafe = async (candidate: string, root: string) => {
    try {
      const realRoot = await fs.realpath(root)
      const realFile = await fs.realpath(candidate)
      const rel = path.relative(realRoot, realFile)
      if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) return null
      const stat = await fs.stat(realFile)
      if (!stat.isFile()) return null
      assertAvatarUploadSize(stat.size, AVATAR_UPLOAD_LIMIT_BYTES)
      const bytes = await fs.readFile(realFile)
      assertAvatarImageUploadSignature(bytes, candidate)
      return bytes
    } catch { return null }
  }
  const bytes = await readSafe(source, oldRoot) || await readSafe(durable, agentDir)
  if (!bytes) return avatar
  await fs.mkdir(path.dirname(durable), { recursive: true })
  await fs.mkdir(path.dirname(target), { recursive: true })
  const assertSafeDestination = async (file: string, root: string) => {
    const rootReal = await fs.realpath(root)
    const dirReal = await fs.realpath(path.dirname(file))
    const rel = path.relative(rootReal, dirReal)
    if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) throw new Error('Avatar destination is outside its workspace.')
    const stat = await fs.lstat(file).catch(() => null)
    if (stat && !stat.isFile()) throw new Error('Avatar destination is not a regular file.')
  }
  await assertSafeDestination(durable, agentDir)
  await assertSafeDestination(target, newWorkspace)
  const durableBytes = await readSafe(durable, agentDir)
  const targetBytes = await readSafe(target, newWorkspace)
  if (!durableBytes?.equals(bytes)) await fs.writeFile(durable, bytes)
  if (!targetBytes?.equals(bytes)) await fs.writeFile(target, bytes)
  return path.relative(newWorkspace, target)
}
