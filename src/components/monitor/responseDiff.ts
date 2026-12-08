export type DiffRow = { kind: 'add' | 'remove' | 'context' | 'hunk' | 'note'; text: string; oldLine?: number; newLine?: number }
export type DiffPreview = { rows: DiffRow[]; added: number; removed: number; shortened: boolean }
type FileAction = 'added' | 'removed' | 'modified' | 'changed'
export type PatchFile = { path: string; action: FileAction; diff: DiffPreview }

const MAX_ROWS = 160
const MAX_PAIR_LINES = 160

export function diffPreview(rows: DiffRow[], shortened = false): DiffPreview {
  let added = 0
  let removed = 0
  for (const row of rows) {
    if (row.kind === 'add') added++
    if (row.kind === 'remove') removed++
  }
  return { rows, added, removed, shortened }
}

export function visibleDiffText(diff: DiffPreview) {
  return diff.rows.map((row) => `${row.kind === 'add' ? '+' : row.kind === 'remove' ? '-' : row.kind === 'context' ? ' ' : ''}${row.text}`).join('\n')
}

export function patchFiles(text: string, fallbackPath = '', fallbackAction: FileAction = 'changed'): PatchFile[] {
  const files: PatchFile[] = []
  let path = fallbackPath
  let action = fallbackAction
  let hasFileHeader = false
  let rows: DiffRow[] = []
  let shortened = false
  let oldLine = 0
  let newLine = 0
  let oldRemaining = 0
  let newRemaining = 0
  const flush = () => {
    if (rows.length || path) files.push({ path, action, diff: diffPreview(rows, shortened) })
    path = ''
    action = fallbackAction
    hasFileHeader = false
    rows = []
    shortened = false
    oldLine = newLine = oldRemaining = newRemaining = 0
  }
  const push = (row: DiffRow) => {
    if (rows.length < MAX_ROWS) rows.push(row)
    else shortened = true
  }
  const input = text.replaceAll('\r\n', '\n').split('\n')
  for (let index = 0; index < input.length; index++) {
    const line = input[index]
    const applyFile = /^\*\*\* (Add|Delete|Update) File: (.+)$/.exec(line)
    if (applyFile) {
      if (rows.length || hasFileHeader) flush()
      path = applyFile[2]
      action = applyFile[1] === 'Add' ? 'added' : applyFile[1] === 'Delete' ? 'removed' : 'modified'
      hasFileHeader = true
      continue
    }
    if (line.startsWith('*** Move to: ')) {
      if (path) push({ kind: 'note', text: `Moved from ${path}` })
      path = line.slice(13)
      continue
    }
    if (line.startsWith('diff --git ')) {
      if (rows.length || hasFileHeader) flush()
      continue
    }
    if (oldRemaining <= 0 && newRemaining <= 0 && line.startsWith('--- ') && input[index + 1]?.startsWith('+++ ')) {
      if (rows.length || hasFileHeader) flush()
      const before = line.slice(4).split('\t', 1)[0]
      const after = input[++index].slice(4).split('\t', 1)[0]
      path = (after === '/dev/null' ? before : after).replace(/^[ab]\//, '') || path
      action = before === '/dev/null' ? 'added' : after === '/dev/null' ? 'removed' : 'modified'
      hasFileHeader = true
      continue
    }
    if (line.startsWith('@@')) {
      const range = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line)
      oldLine = Number(range?.[1] || 0)
      newLine = Number(range?.[3] || 0)
      oldRemaining = range ? Number(range[2] ?? 1) : 0
      newRemaining = range ? Number(range[4] ?? 1) : 0
      if (line !== '@@') push({ kind: 'hunk', text: line })
      continue
    }
    const sign = line[0]
    if (sign === '+' || sign === '-' || sign === ' ') {
      const old = sign !== '+' && oldLine > 0 ? oldLine++ : undefined
      const next = sign !== '-' && newLine > 0 ? newLine++ : undefined
      if (sign !== '+') oldRemaining--
      if (sign !== '-') newRemaining--
      push({ kind: sign === '+' ? 'add' : sign === '-' ? 'remove' : 'context', text: line.slice(1), oldLine: old, newLine: next })
    } else if (line.startsWith('\\ No newline')) {
      push({ kind: 'note', text: line })
    }
  }
  flush()
  return files
}

function textLines(text: string) {
  const normalized = text.replaceAll('\r\n', '\n')
  return normalized ? normalized.replace(/\n$/, '').split('\n') : []
}

export function diffFromText(before: string, after: string): DiffPreview {
  const oldText = textLines(before)
  const newText = textLines(after)
  let prefix = 0
  while (prefix < oldText.length && prefix < newText.length && oldText[prefix] === newText[prefix]) prefix++
  if (prefix === oldText.length && prefix === newText.length) return diffPreview([])
  let suffix = 0
  while (suffix < oldText.length - prefix && suffix < newText.length - prefix && oldText.at(-1 - suffix) === newText.at(-1 - suffix)) suffix++
  const start = Math.max(0, prefix - 3)
  const oldEnd = oldText.length - Math.max(0, suffix - 3)
  const newEnd = newText.length - Math.max(0, suffix - 3)
  const oldLines = oldText.slice(start, Math.min(oldEnd, start + MAX_PAIR_LINES))
  const newLines = newText.slice(start, Math.min(newEnd, start + MAX_PAIR_LINES))
  const width = newLines.length + 1
  const table = new Uint16Array((oldLines.length + 1) * width)
  for (let old = oldLines.length - 1; old >= 0; old--) {
    for (let next = newLines.length - 1; next >= 0; next--) {
      const cell = old * width + next
      table[cell] = oldLines[old] === newLines[next]
        ? table[cell + width + 1] + 1 : Math.max(table[cell + width], table[cell + 1])
    }
  }
  const rows: DiffRow[] = []
  let old = 0
  let next = 0
  while ((old < oldLines.length || next < newLines.length) && rows.length < MAX_ROWS) {
    if (old < oldLines.length && next < newLines.length && oldLines[old] === newLines[next]) {
      rows.push({ kind: 'context', text: oldLines[old++] })
      next++
    } else if (old < oldLines.length && (next >= newLines.length || table[(old + 1) * width + next] >= table[old * width + next + 1])) {
      rows.push({ kind: 'remove', text: oldLines[old++] })
    } else {
      rows.push({ kind: 'add', text: newLines[next++] })
    }
  }
  return diffPreview(rows, old + start < oldEnd || next + start < newEnd)
}
