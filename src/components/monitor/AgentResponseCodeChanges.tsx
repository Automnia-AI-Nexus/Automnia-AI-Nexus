import { memo, useMemo, useState } from 'react'
import { shallow } from 'zustand/shallow'
import { Collapsible } from '@base-ui/react/collapsible'
import { FileCodeIcon } from '@phosphor-icons/react/dist/csr/FileCode'
import { CaretRightIcon } from '@phosphor-icons/react/dist/csr/CaretRight'
import type { AgentActivityEvent } from '../../types/nexus'
import { workCallId, workEventOutcome } from '../../utils/workEventOutcome'
import { DiffCounts, ResponseCodeBlock } from './ResponseCodeBlock'
import { diffFromText, diffPreview, patchFiles, visibleDiffText, type PatchFile } from './responseDiff'
import { ArtifactEditorButton, ArtifactLink } from './ArtifactPreview'

type FileEdit = PatchFile & { outcome: ReturnType<typeof workEventOutcome> }
const paths = ['path', 'filePath', 'filepath', 'file_path', 'filename', 'file', 'target']
const patches = ['patch', 'diff', 'unifiedDiff', 'unified_diff']
const beforeKeys = ['oldText', 'old_text', 'oldString', 'old_string', 'before']
const afterKeys = ['newText', 'new_text', 'newString', 'new_string', 'after']
const patchMarker = /^(?:\*\*\* (?:Begin Patch|Update File:|Add File:|Delete File:)|diff --git |--- |@@)/m

function record(value: unknown): Record<string, unknown> | undefined {
  try {
    const candidate: unknown = typeof value === 'string' ? JSON.parse(value) : value
    return candidate && typeof candidate === 'object' && !Array.isArray(candidate) ? candidate as Record<string, unknown> : undefined
  } catch { return undefined }
}

function field(source: Record<string, unknown> | undefined, keys: string[]) {
  for (const key of keys) if (typeof source?.[key] === 'string') return source[key] as string
  return undefined
}

function cleanPath(value: string) {
  const path = value.trim().replace(/^['"`]|['"`,;]+$/g, '').replaceAll('\\', '/')
  return path.length <= 4096 && !/[\r\n]/.test(path) ? path : ''
}

// Recognize a literal leading rm command only. Never infer edits from echoed
// commands, substitutions, wildcard paths, or arbitrary shell output.
function removedPaths(command: string): string[] {
  const first = command.split(/\s+&&\s+/)[0]
  if (!/^(?:\/bin\/)?rm\s+/.test(first) || /[\n\r`$*?{}<>;|&\\]/.test(first)) return []
  const tokens = first.match(/"[^"\n]*"|'[^'\n]*'|[^\s"']+/g)
  if (!tokens || tokens.join(' ') !== first.trim().replace(/\s+/g, ' ')) return []
  let options = true
  const result: string[] = []
  for (const token of tokens.slice(1)) {
    if (options && token === '--') { options = false; continue }
    if (options && /^-[A-Za-z]+$/.test(token)) continue
    if (options && token.startsWith('-')) return []
    const path = cleanPath(token)
    if (path) result.push(path)
  }
  return result
}

function eventEdits(event: AgentActivityEvent): PatchFile[] {
  const payload = event.payload || {}
  const rawInput = payload.toolInput ?? payload.args ?? payload.arguments ?? payload.input ?? payload.params
  const input = record(rawInput) ?? record(payload.arguments) ?? record(payload.args)
  const rawOutput = payload.toolOutput ?? payload.commandOutput ?? payload.output ?? payload.result
  const output = record(rawOutput)
  const details = record(output?.details)
  const command = field(payload, ['command', 'cmd']) || field(input, ['command', 'cmd']) || ''
  const removed = removedPaths(command)
  if (/^(?:file|tool|command)\./i.test(event.type) && removed.length) return removed.map(path => ({ path, action: 'removed', diff: diffPreview([]) }))
  const operation = `${event.type} ${field(payload, ['toolAction', 'action', 'operation']) || ''} ${field(payload, ['toolName', 'tool', 'name']) || ''}`.toLowerCase()
  const mutates = /(?:^|[.\s_:-])(?:write|writing|edit|editing|patch|patching|create|created|update|updated|delete|deleted|remove|removed|rename|move)(?:$|[.\s_:-])/.test(operation)
  const writesCommand = /(?:\bgit\s+apply\b|\bapply_patch\b|\bpatch\s+-|\b(?:set-content|out-file|tee)\b)/i.test(command)
  if (!/^(?:file|tool|command)\./i.test(event.type) || (!mutates && !writesCommand)) return []

  const action: PatchFile['action'] = /(?:^|[.\s_:-])(?:deleted?|removed?)(?:$|[.\s_:-])/.test(operation) ? 'removed' : /(?:^|[.\s_:-])created?(?:$|[.\s_:-])/.test(operation) ? 'added' : 'modified'
  const inferredPath = event.label.match(/(?:[A-Za-z]:[\\/])?[\w.@/-]+(?:[\\/][\w.@/-]+)*\.[A-Za-z0-9]{1,12}\b/)?.[0] || ''
  const path = cleanPath(field(input, paths) || field(output, paths) || field(payload, paths) || inferredPath)
  const patch = field(input, patches) || field(output, patches) || field(details, patches) || [field(input, ['input', 'text']), rawInput, rawOutput, command]
    .find((value): value is string => typeof value === 'string' && patchMarker.test(value))
  const shortened = payload.toolInputTruncated === true || payload.toolOutputTruncated === true || payload.commandTruncated === true || payload.commandOutputTruncated === true
  const fromPatch = patch ? patchFiles(patch, path, action)
    .map((file) => ({ ...file, path: cleanPath(file.path), diff: { ...file.diff, shortened: file.diff.shortened || shortened } }))
    .filter((file) => file.path) : []
  if (fromPatch.length) return fromPatch
  if (!path) return []
  if (Array.isArray(input?.edits)) {
    const rows = []
    let shortenedBatch = shortened || input.edits.length > 32
    for (const item of input.edits.slice(0, 32)) {
      const edit = record(item)
      const oldText = field(edit, beforeKeys)
      const newText = field(edit, afterKeys)
      if (oldText === undefined || newText === undefined) { shortenedBatch = true; continue }
      const preview = diffFromText(oldText, newText)
      if (!preview.rows.length) continue
      if (rows.length) rows.push({ kind: 'hunk' as const, text: '@@' })
      rows.push(...preview.rows)
      shortenedBatch ||= preview.shortened
      if (rows.length > 160) { shortenedBatch = true; break }
    }
    if (rows.length) return [{ path, action, diff: diffPreview(rows.slice(0, 160), shortenedBatch) }]
  }
  const before = field(input, beforeKeys) ?? field(output, beforeKeys)
  const after = field(input, afterKeys) ?? field(output, afterKeys)
  const diff = before !== undefined && after !== undefined ? diffFromText(before, after) : diffPreview([])
  return [{ path, action, diff: { ...diff, shortened: diff.shortened || shortened } }]
}

function collectFileEdits(events: readonly AgentActivityEvent[]) {
  const outcomes = new Map<string, FileEdit['outcome']>()
  const attempts = new Map<string, { call: string; edit: FileEdit }>()
  for (const event of events) {
    // Approval grants permission to try an edit. It cannot confirm a write.
    if (!/^(?:file|tool|command)\./i.test(event.type)) continue
    const call = workCallId(event.payload || {})
    const outcome = workEventOutcome(event)
    if (call && outcome !== 'active' && (!outcomes.has(call) || outcome === 'failed')) outcomes.set(call, outcome)
    for (const edit of eventEdits(event)) {
      const key = `${call || event.id}\0${edit.path}`
      const prior = attempts.get(key)?.edit
      attempts.set(key, { call, edit: { ...edit, outcome, diff: edit.diff.rows.length ? edit.diff : prior?.diff || edit.diff } })
    }
  }
  const files = new Map<string, FileEdit>()
  for (const { call, edit } of attempts.values()) files.set(edit.path, { ...edit, outcome: outcomes.get(call) || edit.outcome })
  return [...files.values()]
}

const actionLabel = { added: 'Added', removed: 'Deleted', modified: 'Modified', changed: 'Changed' }

function ChangedFileRow({ file, streaming, defaultOpen, agentId }: { file: FileEdit; streaming: boolean; defaultOpen: boolean; agentId?: string }) {
  const [open, setOpen] = useState(defaultOpen)
  const hasDiff = file.diff.rows.length > 0
  const status = file.outcome === 'done' ? actionLabel[file.action] : file.outcome === 'failed' ? 'Attention' : file.outcome === 'cancelled' ? 'Cancelled' : file.outcome === 'skipped' ? 'Skipped' : streaming ? 'Pending' : 'Unconfirmed'
  const row = <>
    {agentId && file.action !== 'removed' ? <ArtifactLink path={file.path} agentId={agentId}><code title={file.path}>{file.path}</code></ArtifactLink> : <code title={file.path}>{file.path}</code>}
    {hasDiff && <DiffCounts diff={file.diff} />}
    {agentId && file.action !== 'removed' && <ArtifactEditorButton agentId={agentId} path={file.path} line={file.diff.rows.find(row => row.kind === 'add' && row.newLine)?.newLine} />}
    <span className="dy-code-changes__action" data-change={file.outcome === 'done' ? file.action : file.outcome}>{status}</span>
  </>
  return <li>
    {hasDiff ? <details className="dy-reply-file" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary><CaretRightIcon weight="bold" aria-hidden="true" />{row}</summary>
      {open && <ResponseCodeBlock label={file.outcome === 'done' ? 'Diff' : 'Proposed diff'} diff={file.diff} text={visibleDiffText(file.diff)} copyLabel="Copy diff preview" showCounts={false} />}
    </details> : <div className="dy-reply-file__summary"><FileCodeIcon aria-hidden="true" />{row}<span className="sr-only">Diff unavailable</span></div>}
  </li>
}

export const AgentResponseCodeChanges = memo(function AgentResponseCodeChanges({ events, streaming = false, agentId }: { events: readonly AgentActivityEvent[]; streaming?: boolean; agentId?: string }) {
  const files = useMemo(() => collectFileEdits(events), [events])
  const [expanded, setExpanded] = useState(false)
  if (!files.length) return null
  const preview = files.length > 5 ? files.slice(0, 3) : files
  const remaining = files.slice(preview.length)
  const renderFiles = (items: FileEdit[]) => <ul className="dy-code-changes__files">
    {items.map((file) => <ChangedFileRow key={file.path} file={file} streaming={streaming} defaultOpen={files.length === 1} agentId={agentId} />)}
  </ul>

  return <div className="dy-code-changes" role="group" aria-label="Workspace changes">
    <div className="dy-code-changes__title">
      <span className="dy-code-changes__summary">{files.length} {files.length === 1 ? 'file' : 'files'} · Workspace changes</span>
      {renderFiles(preview)}
      {remaining.length > 0 && <Collapsible.Root open={expanded} onOpenChange={setExpanded}>
        <Collapsible.Trigger className="dy-code-changes__toggle">
          {expanded ? 'Show fewer files' : `Show ${remaining.length} more ${remaining.length === 1 ? 'file' : 'files'}`}
        </Collapsible.Trigger>
        <Collapsible.Panel>{renderFiles(remaining)}</Collapsible.Panel>
      </Collapsible.Root>}
    </div>
  </div>
}, (before, after) => before.agentId === after.agentId && before.streaming === after.streaming && shallow(before.events, after.events))
