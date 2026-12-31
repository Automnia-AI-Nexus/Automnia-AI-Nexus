import { MediaButton, RemotePlayer } from './MediaPreview'
import { mediaKind } from '../../utils/chatMedia'
import { memo, useLayoutEffect, useRef } from 'react'
import { stabilizeStreamingReply } from './chatScroll'
import type { ReactNode } from 'react'
import { safeMarkdownUrl } from '../../utils/markdownUrl'
import { ResponseCodeBlock } from './ResponseCodeBlock'
import { diffPreview, patchFiles, type DiffRow } from './responseDiff'
import { useStreamedReplyText } from './chatTextMotion'
import { ArtifactLink, InlineArtifactImage } from './ArtifactPreview'
import { ArtifactAgentContext } from './artifactContext'
import { artifactReference, displayArtifactPath, looksLikeFilePath } from './artifactReference'

function isImagePath(path: string) {
  return mediaKind(artifactReference(path)?.path || '') === 'image'
}

function inline(text: string, depth = 0): ReactNode {
  if (text.length > 16_384 || depth > 4) return text
  const parts: ReactNode[] = []
  const pattern = /`([^`\n]{1,2048})`|\*\*([^*\n]{1,2048})\*\*|(!?)\[((?:\[redacted\]|[^\]\n]){0,200})\]\((<[^>\n]{1,2048}>|(?:[^()\n]|\([^()\n]{0,256}\)){1,2048})\)|(https?:\/\/[^\s<>"`]{1,2048})|(?<![\w:/\\])((?:(?:file:\/\/(?:localhost)?)?\/|[a-z]:[\\/]|~[\\/]|\.{1,2}[\\/])?[\p{L}\p{M}\d_.@%-]+(?:[\\/](?:\[redacted\]|[\p{L}\p{M}\d_.@%-]+))+\.[a-z][a-z0-9]{0,14}(?:#L\d+(?:-L\d+)?|:\d+(?::\d+)?)?)(?![\w\\/])|~~([^~\n]{1,2048})~~|\*([^*\n]{1,2048})\*|(?<![\w./:@\\-])([\p{L}\d_@-][\p{L}\d_@.-]{0,200}\.[a-z0-9]{2,6})(?![\w/\\])/giu
  let offset = 0
  for (const match of text.matchAll(pattern)) {
    if (match.index > offset) parts.push(text.slice(offset, match.index))
    if (match[1]) {
      const path = displayArtifactPath(match[1])
      const code = <code key={match.index} className="dy-reply-inline-code rounded border border-white/10 px-1 font-mono text-[0.92em]">{path}</code>
      parts.push(looksLikeFilePath(path) ? <span key={match.index}><ArtifactLink path={path}>{path}</ArtifactLink>{isImagePath(path) && <InlineArtifactImage linked key={match[1]} path={path} alt={path} />}</span> : code)
    }
    else if (match[2]) parts.push(<strong key={match.index} className="font-semibold text-slate-100">{inline(match[2], depth + 1)}</strong>)
    else if (match[4] !== undefined) {
      const target = match[5].replace(/^<([^<>]+)>$/, '$1')
      const label = displayArtifactPath(match[4]) || displayArtifactPath(target)
      const href = safeMarkdownUrl(target)
      const playable = ['audio', 'video'].includes(mediaKind(target))
      if (match[3] && !playable && href?.startsWith('https:')) parts.push(<InlineArtifactImage key={`${match.index}:${href}`} path={href} alt={label} />)
      else if (match[3] && !playable && !href && isImagePath(target) && artifactReference(target)) parts.push(<InlineArtifactImage key={`${match.index}:${target}`} path={target} alt={label} />)
      else if (href) {
        const isImage = /^https:/i.test(href) && mediaKind(href) === 'image'
        parts.push(<span key={match.index}><a href={href} target="_blank" rel="noopener noreferrer" className="text-cyan-200 underline decoration-cyan-200/40 underline-offset-2">{label}</a>
          {isImage && <InlineArtifactImage linked key={href} path={href} alt={label} />}
          {playable && <RemotePlayer href={href} label={label}/>}
        </span>)
      }
      else if (artifactReference(target)) {
        parts.push(<span key={match.index}><ArtifactLink path={target}>{label}</ArtifactLink>{isImagePath(target) && <InlineArtifactImage linked key={target} path={target} alt={label} />}</span>)
      }
      else parts.push(match[0])
    } else if (match[6]) {
      const raw = match[6]
      let end = raw.length
      while (end > 0 && /[.,!?;:]/.test(raw[end - 1])) end -= 1
      for (const [open, close] of [['(', ')'], ['[', ']'], ['{', '}']]) {
        const visible = raw.slice(0, end)
        const opens = visible.split(open).length
        let closes = visible.split(close).length
        while (raw[end - 1] === close && closes > opens) { end -= 1; closes -= 1 }
      }
      const urlText = raw.slice(0, end)
      const href = safeMarkdownUrl(urlText)
      parts.push(href ? <a key={match.index} href={href} target="_blank" rel="noopener noreferrer" className="text-cyan-200 underline decoration-cyan-200/40 underline-offset-2">{urlText}</a> : urlText, raw.slice(end))
      if (href?.startsWith('https:') && mediaKind(href)) {
        parts.push(mediaKind(href) === 'image'
          ? <MediaButton key={href + match.index} source={href} name={urlText} kind="image">Preview image</MediaButton>
          : <RemotePlayer key={href + match.index} href={href} label={urlText}/>)
      }
    } else if (match[7] || match[10]) {
      const path = match[7] || match[10]
      if (match[7] || mediaKind(path) || /\.(?:html?|pdf|docx?|pptx?|xlsx?|csv|tsv|txt|md|rtf|od[stp])$/i.test(path)) parts.push(<span key={match.index}><ArtifactLink path={path}>{displayArtifactPath(path)}</ArtifactLink>{isImagePath(path) && <InlineArtifactImage linked key={path} path={path} alt={path} />}</span>)
      else parts.push(path)
    }
    else if (match[8]) parts.push(<del key={match.index}>{inline(match[8], depth + 1)}</del>)
    else if (match[9]) parts.push(<em key={match.index}>{inline(match[9], depth + 1)}</em>)
    offset = match.index + match[0].length
  }
  parts.push(text.slice(offset))
  return parts
}

function listLine(line: string) {
  const match = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.+)$/)
  return match ? { indent: match[1].replace(/\t/g, '  ').length, ordered: /^\d/.test(match[2]), number: Number.parseInt(match[2], 10), text: match[3] } : null
}

function readList(lines: string[], start: number, depth = 0): { block: ReactNode; next: number } {
  const first = listLine(lines[start])!
  if (depth >= 20) return { block: <p key={start}>{lines[start]}</p>, next: start + 1 }
  const items: ReactNode[] = []
  let index = start
  while (index < lines.length) {
    const entry = listLine(lines[index])
    if (!entry || entry.indent !== first.indent || entry.ordered !== first.ordered) break
    const key = index++
    const children: ReactNode[] = []
    while (index < lines.length && (listLine(lines[index])?.indent ?? -1) > first.indent) {
      const child = readList(lines, index, depth + 1)
      children.push(child.block)
      index = child.next
    }
    const task = entry.text.match(/^\[([ xX])\]\s+(.+)$/)
    items.push(<li key={key}>{task ? <label className="dy-reply-task"><input type="checkbox" checked={task[1] !== ' '} disabled /><span>{inline(task[2])}</span></label> : inline(entry.text)}{children}</li>)
  }
  return { block: first.ordered ? <ol key={start} start={first.number} className="my-2 list-decimal space-y-1 pl-5">{items}</ol> : <ul key={start} className="my-2 list-disc space-y-1 pl-5">{items}</ul>, next: index }
}

const fencePattern = /^\s*(`{3,}|~{3,})([\w+-]*)\s*$/
const headingPattern = /^(#{1,6})\s+(.+)$/
const rulePattern = /^\s{0,3}(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/

// Pipes inside code spans or escaped with a backslash belong to the cell.
function tableCells(line: string): string[] | null {
  if (!line.includes('|')) return null
  const cells: string[] = []
  let cell = '', ticks = 0, pipes = 0
  for (let index = 0; index < line.length; index++) {
    const char = line[index]
    if (char === '\\' && line[index + 1] === '|') { cell += '|'; index++; continue }
    if (char === '`') {
      let run = 1
      while (line[index + run] === '`') run++
      ticks = ticks === run ? 0 : ticks || run
      cell += '`'.repeat(run); index += run - 1
    } else if (char === '|' && !ticks) { cells.push(cell.trim()); cell = ''; pipes++ }
    else cell += char
  }
  if (!pipes || cells.length > 64) return null
  const trailingDelimiter = !cell.trim()
  cells.push(cell.trim())
  if (line.trimStart().startsWith('|')) cells.shift()
  if (trailingDelimiter) cells.pop()
  return cells
}

function tableHeader(lines: string[], index: number) {
  const header = tableCells(lines[index] || '')
  if (!header?.length) return null
  const divider = tableCells(lines[index + 1] || '')
  if (!divider || header.length !== divider.length || !divider.every(cell => /^:?-{3,}:?$/.test(cell))) return null
  return { header, align: divider.map(cell => cell.endsWith(':') ? cell.startsWith(':') ? 'center' as const : 'right' as const : 'left' as const) }
}

function isFenceEnd(line: string, marker: string) {
  const trimmed = line.trim()
  return trimmed.length >= marker.length && [...trimmed].every((character) => character === marker[0])
}

const MarkdownLine = memo(function MarkdownLine({ text, separator }: { text: string; separator: boolean }) {
  return <span>{separator && '\n'}{inline(text)}</span>
})

export const ResponseMarkdown = memo(function ResponseMarkdown({ text, agentId }: { text: string; agentId?: string }) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  if (lines.length > 2000) return <div className="whitespace-pre-wrap break-words">{text}</div>
  const blocks: ReactNode[] = []
  for (let index = 0; index < lines.length;) {
    const line = lines[index]
    const key = index
    if (!line.trim()) { index += 1; continue }
    const fence = line.match(fencePattern)
    if (fence) {
      const body: string[] = []
      index += 1
      while (index < lines.length && !isFenceEnd(lines[index], fence[1])) body.push(lines[index++])
      if (index < lines.length) index += 1
      const code = body.join('\n')
      const files = /^(?:diff|patch)$/i.test(fence[2]) ? patchFiles(code) : []
      const rows = files.flatMap((file): DiffRow[] => file.path && file.diff.rows.length
        ? [{ kind: 'hunk', text: file.path }, ...file.diff.rows] : file.diff.rows)
      const diff = rows.length ? diffPreview(rows.slice(0, 160), rows.length > 160 || files.some((file) => file.diff.shortened)) : undefined
      blocks.push(<ResponseCodeBlock key={key} label={diff ? 'Diff' : fence[2] || 'Code'} text={code} diff={diff} copyLabel={diff ? 'Copy diff' : 'Copy code'} />)
      continue
    }
    const heading = line.match(headingPattern)
    if (heading) { blocks.push(<div key={key} role="heading" aria-level={Math.min(6, heading[1].length + 2)} className="mb-2 mt-4 font-semibold text-slate-100">{inline(heading[2].replace(/\s+#+\s*$/, ''))}</div>); index += 1; continue }
    if (rulePattern.test(line)) { blocks.push(<hr key={key} className="dy-reply-divider" />); index++; continue }
    const table = tableHeader(lines, index)
    if (table) {
      index += 2
      const rows: string[][] = []
      let cells: string[] | null
      while (index < lines.length && lines[index].trim() && (cells = tableCells(lines[index]))) { rows.push(cells); index++ }
      blocks.push(<div key={key} className="dy-reply-table-wrap" role="region" aria-label="Response table" tabIndex={0}><table className="dy-reply-table">
        <thead><tr>{table.header.map((cell, column) => <th key={column} scope="col" style={{ textAlign: table.align[column] }}>{inline(cell)}</th>)}</tr></thead>
        <tbody>{rows.map((row, at) => <tr key={at}>{table.header.map((_, column) => <td key={column} style={{ textAlign: table.align[column] }}>{inline(row[column] || '')}</td>)}</tr>)}</tbody>
      </table></div>)
      continue
    }
    if (listLine(line)) {
      const list = readList(lines, index)
      blocks.push(list.block)
      index = list.next
      continue
    }
    if (line.startsWith('> ')) {
      const quote: string[] = []
      while (index < lines.length && lines[index].startsWith('> ')) quote.push(lines[index++].slice(2))
      const callout = quote[0].match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]$/i)?.[1].toLowerCase()
      const body = (callout ? quote.slice(1) : quote).map((part, offset) => <MarkdownLine key={offset} text={part} separator={offset > 0} />)
      blocks.push(callout
        ? <aside key={key} className="dy-reply-callout" data-kind={callout}><strong className="capitalize">{callout}</strong><div className="whitespace-pre-wrap">{body}</div></aside>
        : <blockquote key={key} className="my-2 whitespace-pre-wrap border-l-2 border-cyan-300/30 pl-3 text-slate-400">{body}</blockquote>)
      continue
    }
    const paragraph = [line]
    index += 1
    while (index < lines.length && lines[index].trim() && !fencePattern.test(lines[index]) && !headingPattern.test(lines[index]) && !rulePattern.test(lines[index]) && !tableHeader(lines, index) && !listLine(lines[index]) && !lines[index].startsWith('> ')) paragraph.push(lines[index++])
    blocks.push(<p key={key} className="my-2 whitespace-pre-wrap break-words">{paragraph.map((part, offset) => <MarkdownLine key={offset} text={part} separator={offset > 0} />)}</p>)
  }
  return <ArtifactAgentContext.Provider value={agentId}><div className="dy-reply-markdown min-w-0 whitespace-normal [overflow-wrap:anywhere]">{blocks}</div></ArtifactAgentContext.Provider>
})

export const StreamedResponseMarkdown = memo(function StreamedResponseMarkdown({
  text,
  streaming,
  agentId,
}: {
  text: string
  streaming: boolean
  agentId?: string
}) {
  const visibleText = useStreamedReplyText(text, streaming)
  const host = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (streaming && host.current) return stabilizeStreamingReply(host.current)
  }, [streaming])
  return <div ref={host} className="dy-command-response-markdown" data-streaming={streaming} data-revealing={streaming && visibleText !== text}><ResponseMarkdown text={visibleText} agentId={agentId} /></div>
})
