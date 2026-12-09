export type ArtifactReference = { path: string; line?: number; column?: number }

/** Accept local paths, but never reinterpret another URL scheme as a file. */
export function artifactReference(raw: string): ArtifactReference | null {
  let value = raw.trim().replace(/^<([^<>]+)>$/, '$1')
  if (!value || value.length > 4096 || /[\0\r\n]/.test(value)) return null
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) && !/^file:\/\//i.test(value) && !/^[a-z]:[\\/]/i.test(value)) return null
  let line: number | undefined
  let column: number | undefined
  const suffix = value.match(/(?:#L(\d+)(?:-L\d+)?|:(\d+)(?::(\d+))?)$/i)
  if (suffix) {
    line = Number(suffix[1] || suffix[2])
    column = suffix[3] ? Number(suffix[3]) : undefined
    value = value.slice(0, -suffix[0].length)
  }
  if (!value || /[?#]/.test(value) || value.startsWith('//')) return null
  return { path: value, line, column }
}

export function looksLikeFilePath(value: string): boolean {
  const reference = artifactReference(value)
  if (!reference) return false
  return /(?:^|[\\/])(?:[^\\/]+\.[a-z][a-z0-9]{0,14}|README|LICENSE|Dockerfile|Makefile)$/i.test(reference.path)
    && !/^\d+(?:\.\d+)+$/.test(reference.path)
}

export function artifactName(path: string): string {
  let value = path
  try { value = decodeURIComponent(path) } catch { /* Keep the original file name. */ }
  return value.split(/[\\/]/).pop() || 'File'
}
