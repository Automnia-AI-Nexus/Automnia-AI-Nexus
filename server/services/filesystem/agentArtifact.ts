import AdmZip from 'adm-zip'
import { promisify } from 'node:util'
import { inflateRaw } from 'node:zlib'
import { constants, promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { assertContainedRegularFilePath } from './atomicControlFile'
import { assertAvatarImageUploadSignature } from './avatarFileService'

const imageTypes: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp' }
const textExtensions = new Set(['.txt', '.md', '.markdown', '.json', '.jsonl', '.csv', '.tsv', '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.css', '.html', '.htm', '.xml', '.svg', '.py', '.sh', '.bash', '.zsh', '.yml', '.yaml', '.toml', '.ini', '.sql', '.rs', '.go', '.java', '.c', '.h', '.cpp', '.hpp', '.diff', '.patch', '.log'])

export async function resolveAgentArtifact(rawPath: string, workspace: string, home = os.homedir()): Promise<string> {
  if (!rawPath || rawPath.length > 4096 || /[\0\r\n]/.test(rawPath) || !path.isAbsolute(workspace)) throw new Error('Invalid file path')
  let target = rawPath.trim()
  if (/^file:/i.test(target)) {
    const url = new URL(target)
    if (url.host || url.search || url.hash) throw new Error('Invalid local file URL')
    target = fileURLToPath(url)
  }
  else {
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) && !/^[a-z]:[\\/]/i.test(target)) throw new Error('Unsupported path')
    try { target = decodeURIComponent(target) } catch { /* A literal percent sign is allowed in file names. */ }
  }
  // Older transcripts contain diagnostic placeholders, including in file URLs.
  // Only expand a whole leading home component, before checking real paths.
  if (!target || /[\0\r\n]/.test(target) || /^[\\/]{2}/.test(target)) throw new Error('Invalid local file path')
  const alias = target.match(/^(?:%USERPROFILE%|~|\/(?:Users|home)\/\[redacted\]|[a-z]:[\\/]Users[\\/]\[redacted\])(?=[\\/]|$)/i)
  if (alias) {
    const relative = target.slice(alias[0].length).replace(/\\/g, '/')
    if (relative.split('/').includes('..')) throw new Error('Invalid home path')
    target = path.join(home, relative)
  }
  const absolute = path.resolve(workspace, target)
  const resolved = await assertContainedRegularFilePath(absolute, { allowedRoots: path.isAbsolute(target) ? [workspace, home] : [workspace], label: 'File' })
  const stat = await fs.lstat(resolved)
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('File is unavailable')
  return resolved
}

async function wordDocumentXml(bytes: Buffer) {
  const archive = new AdmZip(bytes)
  const limit = 2 * 1024 * 1024
  if (archive.getEntryCount() > 1000) throw new Error('Document has too many entries')
  const entry = archive.getEntry('word/document.xml')
  if (!entry || entry.header.encrypted || entry.header.size > limit || ![0, 8].includes(entry.header.method)) {
    throw new Error('Unsupported Word document')
  }
  // Only the body is needed. Never extract files or load external relationships.
  const raw = entry.getCompressedData()
  const xml = entry.header.method === 0 ? raw : await promisify(inflateRaw)(raw, { maxOutputLength: limit })
  if (xml.length !== entry.header.size || xml.includes(0) || xml.includes('<!DOCTYPE')) throw new Error('Invalid Word document')
  return xml
}

export async function readAgentArtifact(file: string): Promise<{ bytes: Buffer; mime: string }> {
  const extension = path.extname(file).toLowerCase()
  const imageMime = imageTypes[extension]
  const isPdf = extension === '.pdf'
  const isWord = extension === '.docx'
  const isText = textExtensions.has(extension) || !extension
  if (!imageMime && !isPdf && !isText && !isWord) throw new Error('Preview is unavailable for this file type')
  const limit = isWord ? 8 * 1024 * 1024 : imageMime ? 15 * 1024 * 1024 : isPdf ? 30 * 1024 * 1024 : 512 * 1024
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || stat.size > limit || ((imageMime || isPdf) && !stat.size)) throw new Error('File exceeds the preview limit')
    const current = await fs.lstat(file)
    if (!current.isFile() || current.isSymbolicLink() || current.dev !== stat.dev || current.ino !== stat.ino) throw new Error('File changed during preview')
    if (await fs.realpath(file) !== file) throw new Error('File changed during preview')
    const buffer = Buffer.allocUnsafe(stat.size + 1)
    let length = 0
    while (length < buffer.length) {
      const result = await handle.read(buffer, length, buffer.length - length, null)
      if (!result.bytesRead) break
      length += result.bytesRead
    }
    if (length !== stat.size || await fs.realpath(file) !== file) throw new Error('File changed during preview')
    const bytes = buffer.subarray(0, length)
    if (isWord) return { bytes: await wordDocumentXml(bytes), mime: 'text/plain; charset=utf-8' }
    if (imageMime) assertAvatarImageUploadSignature(bytes, file, imageMime)
    else if (isPdf && !bytes.subarray(0, 1024).includes(Buffer.from('%PDF-'))) throw new Error('Invalid PDF')
    else if (isText && (bytes.includes(0) || !Buffer.from(bytes.toString('utf8')).equals(bytes))) throw new Error('Not a UTF-8 text file')
    return { bytes, mime: imageMime || (isPdf ? 'application/pdf' : 'text/plain; charset=utf-8') }
  } finally { await handle.close() }
}
