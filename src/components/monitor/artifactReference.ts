export type ArtifactReference = { path: string; line?: number; column?: number }

// Show a usable home-relative spelling in both current and archived chat.
export function displayArtifactPath(path: string): string {
  return path.replace(/^(?:(?:file:\/\/(?:localhost)?)?\/(?:Users|home)\/(?:\[redacted\]|%5Bredacted%5D)|[a-z]:[\\/]Users[\\/]\[redacted\]|%USERPROFILE%)(?=[\\/]|$)/i, '~')
}

/** Accept local paths, but never reinterpret another URL scheme as a file. */
export function artifactReference(raw: string): ArtifactReference | null {
  let value = raw.trim().replace(/^<([^<>]+)>$/, '$1')
  if (!value || value.length > 4096 || /[\0\r\n]/.test(value)) return null
  // A local HTML link may include a section or cache-busting query.
  // The file resolver needs only the path. Keep other URL schemes rejected.
  value = displayArtifactPath(value)
  if (!/#L\d+(?:-L\d+)?$/i.test(value)) value = value.replace(/(\.html?)[?#].*$/i, '$1')
  let line: number | undefined
  let column: number | undefined
  const suffix = value.match(/(?:#L(\d+)(?:-L\d+)?|:(\d+)(?::(\d+))?)$/i)
  if (suffix) {
    line = Number(suffix[1] || suffix[2])
    column = suffix[3] ? Number(suffix[3]) : undefined
    value = value.slice(0, -suffix[0].length)
  }
  if (!value || /[?#]/.test(value) || /^[\\/]{2}/.test(value)) return null
  if (suffix && !/[\\/]/.test(value) && !/\.[a-z][a-z0-9]{0,14}$/i.test(value) && !/^(?:README|LICENSE|Makefile|Dockerfile)$/i.test(value)) return null
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) && !/^file:\/\/(?:localhost)?\/(?!\/)/i.test(value) && !/^[a-z]:[\\/]/i.test(value)) return null
  if ([line, column].some(n => n !== undefined && (!Number.isSafeInteger(n) || n < 1 || n > 10_000_000))) return null
  return { path: value, line, column }
}

export function looksLikeFilePath(value: string): boolean {
  const reference = artifactReference(value)
  if (!reference) return false
  return /(?:^|[\\/])(?:[^\\/]+\.[a-z][a-z0-9]{0,14}|README|LICENSE|Dockerfile|Makefile)$/i.test(reference.path)
    && !/^\d+(?:\.\d+)+$/.test(reference.path)
}

export function artifactName(path: string): string {
  let value = artifactReference(path)?.path || path
  try { value = decodeURIComponent(value) } catch { /* Keep the original file name. */ }
  return value.split(/[\\/]/).pop() || 'File'
}
