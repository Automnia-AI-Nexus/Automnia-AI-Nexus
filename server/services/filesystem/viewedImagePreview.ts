import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { assertContainedRegularFilePath } from './atomicControlFile'
import { assertAvatarImageUploadSignature } from './avatarFileService'

const types: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp' }
const limit = 15 * 1024 * 1024

export async function readViewedImagePreview(rawPath: string, roots = [os.homedir(), process.cwd()]) {
  if (!rawPath || rawPath.length > 4096 || /[\0\r\n]/.test(rawPath)) throw new Error('Invalid image path')
  const home = os.homedir()
  const expanded = rawPath.replace(/^%USERPROFILE%(?=[\\/]|$)/i, home).replace(/^~(?=[/\\]|$)/, home)
  if (!path.isAbsolute(expanded) || /^\\\\/.test(expanded) || (process.platform === 'win32' && /:(?![\\/])/.test(expanded))) throw new Error('Invalid image path')
  const extension = path.extname(expanded).toLowerCase()
  const mime = types[extension]
  if (!mime) throw new Error('Unsupported image type')
  const file = await assertContainedRegularFilePath(expanded, { allowedRoots: roots, label: 'Image' })
  const handle = await fs.open(file, 'r')
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || stat.size < 1 || stat.size > limit) throw new Error('Image size is unavailable or exceeds the limit')
    const buffer = Buffer.allocUnsafe(stat.size + 1)
    let offset = 0
    while (offset < buffer.length) {
      const result = await handle.read(buffer, offset, buffer.length - offset, null)
      if (!result.bytesRead) break
      offset += result.bytesRead
    }
    if (offset !== stat.size) throw new Error('Image changed while reading')
    const bytes = buffer.subarray(0, offset)
    assertAvatarImageUploadSignature(bytes, file, mime)
    return { bytes, mime }
  } finally { await handle.close() }
}
