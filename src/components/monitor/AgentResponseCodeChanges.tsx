import { memo, useMemo, useState } from 'react'
import { Collapsible } from '@base-ui/react/collapsible'
import type { AgentActivityEvent } from '../../types/nexus'

type DiffLine = { kind: 'add' | 'remove' | 'context' | 'meta'; text: string }
type FileEdit = { path: string; action: 'added' | 'removed' | 'modified' | 'changed'; diff: DiffLine[] }

const PATH_KEYS = ['path', 'filePath', 'filepath', 'file_path', 'filename', 'file', 'target', 'targetPath', 'relativePath']
const PATCH_KEYS = ['patch', 'diff', 'unifiedDiff', 'unified_diff']
const OLD_TEXT_KEYS = ['oldText', 'old_text', 'oldString', 'old_string', 'before']
const NEW_TEXT_KEYS = ['newText', 'new_text', 'newString', 'new_string', 'after']

function recordFrom(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  if (typeof value !== 'string') return null
  try {
    const parsed: unknown = JSON.parse(value)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null
  } catch {
    return null
  }
}

function stringAt(record: Record<string, unknown> | null, keys: string[]): string {
  if (!record) return ''
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) return value
  }
  return ''
}

function cleanPath(value: string): string {
  const path = value.trim().replace(/^['"`]|['"`,;]+$/g, '').replace(/\\/g, '/')
  if (!path || path.length > 240 || /[\r\n]/.test(path)) return ''
  return path
}

function isFilePath(path: string): boolean {
  return path.includes('/')
    || /\.[A-Za-z0-9]{1,12}$/.test(path)
    || ['dockerfile', 'makefile', 'readme', 'license', 'gemfile', 'procfile', 'justfile'].includes(path.toLowerCase())
}

function pathFromLabel(label: string): string {
  const candidates = label.match(/(?:[A-Za-z]:[\\/])?[A-Za-z0-9_.@-]+(?:[\\/][A-Za-z0-9_.@-]+)+(?:\.[A-Za-z0-9]{1,12})?|\b[A-Za-z0-9_.@-]+\.[A-Za-z0-9]{1,12}\b/g) || []
  return candidates.map(cleanPath).find((value) => value && /\.[A-Za-z0-9]{1,12}$/.test(value)) || ''
}

function diffFromPair(before: string, after: string): DiffLine[] {
  const oldLines = before ? before.replace(/\r/g, '').split('\n').slice(0, 100) : []
  const newLines = after ? after.replace(/\r/g, '').split('\n').slice(0, 100) : []
  const width = newLines.length + 1
  const table = new Uint16Array((oldLines.length + 1) * width)
  for (let oldIndex = oldLines.length - 1; oldIndex >= 0; oldIndex -= 1) {
    for (let newIndex = newLines.length - 1; newIndex >= 0; newIndex -= 1) {
      const cell = oldIndex * width + newIndex
      table[cell] = oldLines[oldIndex] === newLines[newIndex]
        ? table[(oldIndex + 1) * width + newIndex + 1] + 1
        : Math.max(table[(oldIndex + 1) * width + newIndex], table[cell + 1])
    }
  }
  const diff: DiffLine[] = []
  let oldIndex = 0
  let newIndex = 0
  while (oldIndex < oldLines.length || newIndex < newLines.length) {
    if (oldIndex < oldLines.length && newIndex < newLines.length && oldLines[oldIndex] === newLines[newIndex]) {
      diff.push({ kind: 'context', text: `  ${oldLines[oldIndex]}` })
      oldIndex += 1
      newIndex += 1
    } else if (oldIndex < oldLines.length && (newIndex >= newLines.length || table[(oldIndex + 1) * width + newIndex] >= table[oldIndex * width + newIndex + 1])) {
      diff.push({ kind: 'remove', text: `- ${oldLines[oldIndex++]}` })
    } else {
      diff.push({ kind: 'add', text: `+ ${newLines[newIndex++]}` })
    }
    if (diff.length >= 52) {
      diff.push({ kind: 'meta', text: '  … diff preview shortened' })
      break
    }
  }
  return diff.filter((line) => line.kind !== 'context' || diff.some((entry) => entry.kind === 'add' || entry.kind === 'remove'))
}

function diffFromPatch(value: string): DiffLine[] {
  const sourceLines = value.replace(/\r/g, '').split('\n')
  if (!sourceLines.some((line) => line.startsWith('+++ ') || line.startsWith('--- ') || line.startsWith('@@'))) return []
  const diff = sourceLines
    .filter((line) => line.startsWith('@@') || line.startsWith('+') || line.startsWith('-') || line.startsWith(' '))
    .filter((line) => !line.startsWith('+++') && !line.startsWith('---'))
    .slice(0, 52)
    .map((text): DiffLine => ({
      kind: text.startsWith('+') ? 'add' : text.startsWith('-') ? 'remove' : text.startsWith('@@') ? 'meta' : 'context',
      text,
    }))
  return diff.some((line) => line.kind === 'add' || line.kind === 'remove') ? diff : []
}

function editsFromPatch(patch: string, fallbackPath: string, action: FileEdit['action']): FileEdit[] {
  const chunks = patch.split(/(?=^diff --git )/m)
  const sections = chunks.length > 1 ? chunks : patch.split(/(?=^--- a\/)/m)
  const edits = sections.flatMap((section): FileEdit[] => {
    const pathMatch = section.match(/^\+\+\+\s+b\/(.+)$/m) || section.match(/^---\s+a\/(.+)$/m)
    const path = cleanPath(pathMatch?.[1] || fallbackPath)
    const diff = diffFromPatch(section)
    return path && diff.length ? [{ path, action, diff }] : []
  })
  return edits.length ? edits : fallbackPath ? [{ path: fallbackPath, action, diff: diffFromPatch(patch) }] : []
}

function eventFileEdits(event: AgentActivityEvent): FileEdit[] {
  const type = event.type.toLowerCase()
  const payload = event.payload || {}
  const input = recordFrom(payload.toolInput)
  const output = recordFrom(payload.toolOutput || payload.commandOutput)
  const toolName = typeof payload.toolName === 'string' ? payload.toolName : ''
  const command = typeof payload.command === 'string' ? payload.command : ''
  const actionText = [type, toolName, String(payload.toolAction || ''), event.label, command].join(' ').toLowerCase()
  const writeCommand = /(?:git\s+apply|apply_patch|patch\s+-|(?:set-content|out-file|tee)\b|(?:cat|echo|printf)\b.{0,120}(?:>{1,2})|(?:touch|rm|mv|cp)\s|(?:writefile|write_file|edit_file|patch_file))/i.test(command)
  const hasMutationSignal = /(?:write|edit|patch|apply[_ .-]?patch|create|delete|remove|rename|move|save)/i.test(actionText)
  const isFileWrite = type === 'file.writing' || type === 'file.patching'
    || (/^file\.(?:finished|updated|created|deleted|removed)$/.test(type) && hasMutationSignal)
    || (/^tool\./.test(type) && hasMutationSignal)
    || (/^command\./.test(type) && (hasMutationSignal || writeCommand))
  if (!isFileWrite) return []

  let path = cleanPath(stringAt(input, PATH_KEYS) || stringAt(output, PATH_KEYS))
  const patch = stringAt(input, PATCH_KEYS) || stringAt(output, PATCH_KEYS) || (/(?:diff --git|^\+\+\+ |^--- |^@@ )/m.test(command) ? command : '')
  if (!path) path = pathFromLabel(event.label) || pathFromLabel(command)
  const action: FileEdit['action'] = /\b(?:delete|remove|deleted|removed)\b/.test(actionText)
    ? 'removed'
    : /\b(?:create|created|new file|added)\b/.test(actionText)
      ? 'added'
      : /\b(?:write|writing|edit|editing|patch|patching|modified|updated|saved)\b/.test(actionText)
        ? 'modified'
        : 'changed'
  if (patch) {
    const patchedFiles = editsFromPatch(patch, path, action)
    if (patchedFiles.length) return patchedFiles.filter((file) => isFilePath(file.path))
  }
  if (!path || !isFilePath(path)) return []
  const oldText = stringAt(input, OLD_TEXT_KEYS) || stringAt(output, OLD_TEXT_KEYS)
  const newText = stringAt(input, NEW_TEXT_KEYS) || stringAt(output, NEW_TEXT_KEYS)
  const diff = oldText || newText ? diffFromPair(oldText, newText) : []
  return [{ path, action, diff }]
}

function collectFileEdits(events: AgentActivityEvent[]): FileEdit[] {
  const files = new Map<string, FileEdit>()
  for (const event of events) {
    for (const edit of eventFileEdits(event)) {
      const key = edit.path.toLowerCase()
      const previous = files.get(key)
      files.set(key, {
        ...edit,
        diff: edit.diff.length >= (previous?.diff.length || 0) ? edit.diff : previous?.diff || [],
      })
    }
  }
  return [...files.values()]
}

export const AgentResponseCodeChanges = memo(function AgentResponseCodeChanges({ events }: { events: AgentActivityEvent[] }) {
  const files = useMemo(() => collectFileEdits(events), [events])
  const [expanded, setExpanded] = useState(false)
  if (!files.length) return null

  const label = files.length === 1 ? 'Edited 1 file' : `Edited ${files.length} files`
  const preview = files.length > 5 ? files.slice(0, 3) : files
  const remaining = files.slice(preview.length)
  const renderFiles = (items: FileEdit[]) => <ul className="dy-code-changes__files">
    {items.map((file) => (
      <li key={file.path}>
        <code>{file.path}</code>
        <span className="dy-code-changes__action" data-change={file.action}>{file.action}</span>
      </li>
    ))}
  </ul>

  return (
    <div className="dy-code-changes" role="group" aria-label={`Workspace changes: ${label}`}>
      <span className="dy-code-changes__icon" aria-hidden="true"><svg viewBox="0 0 20 20" fill="none"><path d="M4.5 2.5h7l4 4v11h-11zM11.5 2.5v4h4M7 10h6M7 13h6" /></svg></span>
      <div className="dy-code-changes__title">
        <span className="dy-code-changes__summary">{label}</span>
        {renderFiles(preview)}
        {remaining.length > 0 && <Collapsible.Root open={expanded} onOpenChange={setExpanded}>
          <Collapsible.Trigger className="dy-code-changes__toggle">
            {expanded ? 'Show fewer files' : `Show ${remaining.length} more ${remaining.length === 1 ? 'file' : 'files'}`}
          </Collapsible.Trigger>
          <Collapsible.Panel>{renderFiles(remaining)}</Collapsible.Panel>
        </Collapsible.Root>}
      </div>
    </div>
  )
})
