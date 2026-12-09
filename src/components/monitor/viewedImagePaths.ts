import type { WorkItem } from './agentWorkTimeline'

/** Only extract image references from actual image-viewing calls. */
export function viewedImagePaths(item: Pick<WorkItem, 'label' | 'action' | 'input' | 'output' | 'target' | 'outcome'>): string[] {
  if (item.outcome !== 'done') return []
  if (!/\b(?:view[_ .-]?image|image[_ .-]?view|read[_ .-]?image)\b/i.test(`${item.label} ${item.action}`)) return []
  const paths: string[] = []
  const visit = (value: unknown, depth: number, key = '') => {
    if (depth > 8 || paths.length >= 8) return
    if (typeof value === 'string') {
      const trimmed = value.trim()
      if ((trimmed.startsWith('{') || trimmed.startsWith('[')) && trimmed.length <= 100_000) {
        try { visit(JSON.parse(trimmed), depth + 1); return } catch { /* A truncated output can still have a valid input path. */ }
      }
      if (/^(?:images?|paths?|file_path|filePath|filepath|filename|target)$/i.test(key) && /\.(?:png|jpe?g|webp|gif|bmp)$/i.test(trimmed)
        && !/^(?:https?:|data:|file:)/i.test(trimmed) && !paths.includes(trimmed)) paths.push(trimmed)
      return
    }
    if (Array.isArray(value)) { for (const part of value) visit(part, depth + 1, key); return }
    if (value && typeof value === 'object') for (const [name, part] of Object.entries(value)) visit(part, depth + 1, name)
  }
  visit(item.output, 0)
  visit(item.input, 0)
  visit(item.target, 0, 'path')
  return paths
}
