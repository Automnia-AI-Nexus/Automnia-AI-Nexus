import { useEffect, useRef, useState } from 'react'
import { copyText } from '../../utils/copyText'
import type { DiffPreview } from './responseDiff'
import { HighlightedCode } from './HighlightedCode'
import './response-details.css'

export function CopyDetailButton({ text, label }: { text: string; label: string }) {
  const [feedback, setFeedback] = useState('')
  const [pending, setPending] = useState(false)
  const copying = useRef(false)
  const timeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const attempt = useRef(0)
  useEffect(() => () => { attempt.current++; clearTimeout(timeout.current) }, [])

  const copy = async () => {
    if (copying.current) return
    copying.current = true
    setPending(true)
    const current = ++attempt.current
    clearTimeout(timeout.current)
    const message = await copyText(text).then(() => 'Copied', () => 'Copy failed')
    copying.current = false
    if (attempt.current !== current) return
    setPending(false)
    setFeedback(message)
    timeout.current = setTimeout(() => setFeedback(''), 2400)
  }
  return <>
    <button type="button" className="dy-reply-copy-detail" title={label} aria-label={feedback || label} aria-busy={pending || undefined} data-feedback={feedback ? feedback === 'Copied' ? 'copied' : 'error' : undefined} onClick={() => void copy()}>
      <span key={feedback}>{pending ? 'Copying…' : feedback || 'Copy'}</span>
    </button>
    <span className="sr-only" role="status">{feedback}</span>
  </>
}

export function DiffCounts({ diff }: { diff: DiffPreview }) {
  return <span className="dy-reply-diff-counts" role="group" aria-label={`${diff.added} additions, ${diff.removed} deletions${diff.shortened ? ' in preview' : ''}`}>
    <span data-kind="add" aria-hidden="true">+{diff.added}</span><span data-kind="remove" aria-hidden="true">−{diff.removed}</span>
  </span>
}

export function ResponseCodeBlock({ label, text, diff, copyLabel, showCounts = true }: { label: string; text: string; diff?: DiffPreview; copyLabel?: string; showCounts?: boolean }) {
  const [wrap, setWrap] = useState(false)
  const [changesOnly, setChangesOnly] = useState(false)
  const canFilter = diff?.rows.some(row => row.kind === 'context') && (diff.added > 0 || diff.removed > 0)
  const numbered = diff?.rows.some((row) => row.oldLine !== undefined || row.newLine !== undefined)
  return <div className="dy-reply-code" data-diff={Boolean(diff)} data-wrap={wrap}>
    <div className="dy-reply-code__header">
      <span className="dy-reply-code__label">{label}</span>
      {!diff && <span className="dy-reply-code__lines">{text ? text.split('\n').length : 0} {text && !text.includes('\n') ? 'line' : 'lines'}</span>}
      {diff && showCounts && <DiffCounts diff={diff} />}
      {canFilter && <button type="button" className="dy-reply-wrap" aria-pressed={changesOnly} onClick={() => setChangesOnly(value => !value)} title="Hide unchanged lines in this view">Changes only</button>}
      <button type="button" className="dy-reply-wrap" aria-label={`Wrap ${label.toLowerCase()} lines`} aria-pressed={wrap} title={wrap ? 'Turn off line wrapping' : 'Wrap lines'} onClick={() => setWrap((current) => !current)}>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d={wrap ? 'M3 5h18M3 12h18M3 19h12' : 'M3 5h16M3 11h13a4 4 0 0 1 0 8h-5m3-3-3 3 3 3M3 19h3'} />
        </svg>
      </button>
      <CopyDetailButton text={text} label={copyLabel || (diff ? 'Copy diff' : `Copy ${label.toLowerCase()}`)} />
    </div>
    {diff ? <div className="dy-reply-diff" role="region" aria-label={label} tabIndex={0} data-numbered={numbered || undefined}>
      <div className="dy-reply-diff__rows">
        {diff.rows.map((row, index) => changesOnly && canFilter && row.kind === 'context' ? null : <div key={index} className="dy-reply-diff__row" data-kind={row.kind}>
          {numbered && <><span className="dy-reply-diff__line" aria-hidden="true">{row.oldLine}</span><span className="dy-reply-diff__line" aria-hidden="true">{row.newLine}</span></>}
          <span className="dy-reply-diff__sign" aria-hidden="true">{row.kind === 'add' ? '+' : row.kind === 'remove' ? '−' : ''}</span>
          <code>{row.kind === 'add' ? <span className="sr-only">Added: </span> : row.kind === 'remove' ? <span className="sr-only">Deleted: </span> : null}{row.text}</code>
        </div>)}
      </div>
    </div> : <pre className="dy-reply-code__text" tabIndex={0} aria-label={label}><HighlightedCode text={text} language={label} /></pre>}
    {diff?.shortened && <p className="dy-reply-code__note">Diff preview shortened</p>}
  </div>
}
