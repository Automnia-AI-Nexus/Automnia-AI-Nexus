export type Format = 'bold' | 'italic' | 'strike' | 'code' | 'heading' | 'quote' | 'bullet' | 'number' | 'task' | 'block' | 'link'

const inline = { bold: '**', italic: '*', strike: '~~', code: '`' }
const prefix = { heading: '## ', quote: '> ', bullet: '- ', task: '- [ ] ' }

// Selection offsets use UTF-16, just like HTMLTextAreaElement. Expand to
// grapheme boundaries for programmatic selections inside a joined emoji.
const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter() : null

export function formatSelection(text: string, from: number, to: number, action: Format) {
  const segments = graphemes?.segment(text)
  if (from === to) from = to = segments?.containing(from)?.index ?? from
  else {
    from = segments?.containing(from)?.index ?? from
    const last = segments?.containing(to - 1)
    if (last) to = last.index + last.segment.length
  }
  const edit = (value: string, start = 0, end = value.length) =>
    ({ from, to, value, start: from + start, end: from + end })
  const selected = text.slice(from, to)
  if (action === 'link') {
    const label = selected.replace(/\n/g, ' ') || 'Link'
    const value = '[' + label + '](https://)'
    return edit(value, label.length + 3, value.length - 1)
  }
  if (action in inline) {
    const marker = inline[action as keyof typeof inline]
    const size = marker.length
    if (from >= size && text.slice(from - size, from) === marker && text.startsWith(marker, to)) {
      from -= size
      to += size
      return edit(selected)
    }
    const lines = (selected || (action === 'code' ? 'code' : 'text')).split('\n')
    const remove = lines.every(line => !line || (line.length > 2 * size && line.startsWith(marker) && line.endsWith(marker)))
    const value = lines.map(line => !line ? '' : remove ? line.slice(size, -size) : marker + line + marker).join('\n')
    return remove || lines.length > 1 ? edit(value) : edit(value, size, value.length - size)
  }
  if (to > from && text[to - 1] === '\n') to--
  if (from) from = text.lastIndexOf('\n', from - 1) + 1
  const end = text.indexOf('\n', to)
  to = end < 0 ? text.length : end
  const block = text.slice(from, to)
  if (action === 'block') {
    const body = block || 'code'
    let length = 3
    for (const match of body.matchAll(/^`+/gm)) length = Math.max(length, match[0].length + 1)
    const fence = '`'.repeat(length)
    return edit(fence + '\n' + body + '\n' + fence, fence.length + 1, fence.length + 1 + body.length)
  }
  const lines = block.split('\n')
  const leader = (i: number) => action === 'number' ? (i + 1) + '. ' : prefix[action as keyof typeof prefix]
  const remove = lines.every((line, i) => line.startsWith(leader(i)))
  const value = lines.map((line, i) => remove ? line.slice(leader(i).length) : leader(i) + line).join('\n')
  return edit(value, !block ? value.length : 0)
}

export function applyFormat(field: HTMLTextAreaElement, action: Format, fallback: (value: string) => void) {
  const edit = formatSelection(field.value, field.selectionStart, field.selectionEnd, action)
  field.focus({ preventScroll: true })
  field.setSelectionRange(edit.from, edit.to)
  // Keep formatting in the same native undo stack as normal typing.
  if (!document.execCommand?.('insertText', false, edit.value)) {
    field.setRangeText(edit.value, edit.from, edit.to)
    fallback(field.value)
  }
  field.setSelectionRange(edit.start, edit.end)
}
