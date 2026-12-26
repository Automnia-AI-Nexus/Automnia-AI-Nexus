import { createHash } from 'node:crypto'
import { mediaMime } from '../../../src/utils/chatMedia'
import AdmZip from 'adm-zip'
import { promisify } from 'node:util'
import { inflateRaw } from 'node:zlib'
import { constants, promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { assertContainedRegularFilePath } from './atomicControlFile'
import { assertAvatarImageUploadSignature } from './avatarFileService'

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

function validateMedia(bytes: Buffer, mime: string, file: string) {
  const tag = bytes.toString('latin1', 0, 16)
  const iso = tag.slice(4, 8) === 'ftyp' && tag.length >= 12
  const brand = tag.slice(8, 12)
  const valid = () => {
    switch (mime) {
      case 'image/avif': return iso && /^(avif|avis)$/.test(brand)
      case 'image/heic':
      case 'image/heif': return iso && /^(heic|heix|hevc|hevx|mif1|msf1)$/.test(brand)
      case 'video/quicktime': return iso || ['moov', 'mdat', 'wide'].includes(tag.slice(4, 8))
      case 'video/3gpp':
      case 'video/mp4':
      case 'audio/mp4': return iso && !/^(avif|avis|heic|heix|mif1|msf1)$/.test(brand)
      case 'video/webm':
      case 'video/x-matroska': return bytes.length >= 4 && bytes.readUInt32BE() === 0x1a45dfa3
      case 'audio/ogg':
      case 'video/ogg': return tag.startsWith('OggS')
      case 'video/x-msvideo': return tag.startsWith('RIFF') && tag.slice(8, 12) === 'AVI '
      case 'video/mpeg': return tag.startsWith('\x00\x00\x01')
      case 'video/x-flv': return tag.startsWith('FLV')
      case 'video/x-ms-wmv': return bytes.length >= 4 && bytes.readUInt32BE() === 0x3026b275
      case 'audio/wav': return /^(RIFF|RF64)/.test(tag) && tag.slice(8, 12) === 'WAVE'
      case 'audio/mpeg': return tag.startsWith('ID3') || (bytes[0] === 255 && (bytes[1] & 224) === 224)
      case 'audio/aac': return tag.startsWith('ADIF') || (bytes[0] === 255 && (bytes[1] & 246) === 240)
      case 'audio/flac': return tag.startsWith('fLaC')
      case 'audio/aiff': return tag.startsWith('FORM') && ['AIFF', 'AIFC'].includes(tag.slice(8, 12))
      case 'audio/amr': return tag.startsWith('#!AMR')
      case 'audio/x-caf': return tag.startsWith('caff')
      default:
        if (!mime.startsWith('image/')) return false
        assertAvatarImageUploadSignature(bytes, file, mime)
        return true
    }
  }
  if (!valid()) throw new Error('Invalid media file')
}

export async function readAgentArtifact(file: string, expectedDigest?: string): Promise<{ bytes: Buffer; mime: string }> {
  const extension = path.extname(file).toLowerCase()
  const media = mediaMime(file)
  const isPdf = extension === '.pdf'
  const isWord = extension === '.docx'
  const isText = textExtensions.has(extension) || !extension
  if (!media && !isPdf && !isText && !isWord) throw new Error('Preview is unavailable for this file type')
  const limit = isWord ? 8 * 1024 * 1024 : media ? (media.startsWith('image/') ? 25 : 96) * 1024 * 1024 : isPdf ? 30 * 1024 * 1024 : 512 * 1024
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || stat.size > limit || ((media || isPdf) && !stat.size)) throw new Error('File exceeds the preview limit')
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
    if (expectedDigest && createHash('sha256').update(bytes).digest('hex') !== expectedDigest) throw new Error('Upload changed')
    if (isWord) return { bytes: await wordDocumentXml(bytes), mime: 'text/plain; charset=utf-8' }
    if (media) validateMedia(bytes, media, file)
    else if (isPdf && !bytes.subarray(0, 1024).includes(Buffer.from('%PDF-'))) throw new Error('Invalid PDF')
    else if (isText && (bytes.includes(0) || !Buffer.from(bytes.toString('utf8')).equals(bytes))) throw new Error('Not a UTF-8 text file')
    return { bytes, mime: media || (isPdf ? 'application/pdf' : 'text/plain; charset=utf-8') }
  } finally { await handle.close() }
}
