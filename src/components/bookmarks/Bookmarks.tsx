import { useNoticeExpiry } from '../../hooks/useNoticeExpiry'
import { BookmarksIcon } from '@phosphor-icons/react/dist/csr/Bookmarks'
import { useNexusStore } from '../../store/nexusStore'
import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Button, Dialog, Field, IconButton, Input, Select, Textarea } from '../ui'
import { FormFeedback } from '../ui/FormFeedback'
import { ResponseMarkdown } from '../monitor/ResponseMarkdown'
import { foldedText } from '../../store/chatArchive'
import { copyText } from '../../utils/copyText'
import { readBookmarks, saveBookmarks, subscribeBookmarks, type Bookmark } from './bookmarkStore'
import './bookmarks.css'

export function BookmarkButton({ kind, sourceId, title, text }: Pick<Bookmark, 'kind' | 'sourceId' | 'title' | 'text'>) {
  const bookmarks = useSyncExternalStore(subscribeBookmarks, readBookmarks, readBookmarks)
  const [notice, setNotice] = useState('')
  const noticePhase = useNoticeExpiry(notice, () => setNotice(''))
  const id = `${kind}:${sourceId}`
  const saved = bookmarks.some((entry) => entry.id === id)
  return <>
    <Button size="compact" variant="quiet" aria-pressed={saved} aria-label={`${saved ? 'Remove bookmark for' : 'Bookmark'} ${title}`} onClick={() => {
      try {
        const current = readBookmarks()
        const result = saveBookmarks(saved ? current.filter((entry) => entry.id !== id) : [{ id, kind, sourceId, title: title.slice(0, 200), text, savedAt: new Date().toISOString() }, ...current])
        setNotice(result.ok ? '' : result.message)
      } catch (error) { setNotice(error instanceof Error ? error.message : 'Could not save the bookmark.') }
    }}>{saved ? 'Bookmarked' : 'Bookmark'}</Button>
    {notice && <span data-notice-phase={noticePhase} role="status" className="text-xs text-slate-300">{notice}</span>}
  </>
}

function BookmarkNote({ bookmark }: { bookmark: Bookmark }) {
  const [note, setNote] = useState(bookmark.note || '')
  const [notice, setNotice] = useState<{ text: string; tone: 'success' | 'error' | 'info' }>()
  const noticePhase = useNoticeExpiry(notice, () => setNotice(undefined))
  const changed = note.trim() !== (bookmark.note || '').trim()
  return <form className="mt-3 space-y-2" onSubmit={(event) => {
    event.preventDefault()
    if (!changed) return
    try {
      const current = readBookmarks()
      if (!current.some((entry) => entry.id === bookmark.id)) throw new Error('This bookmark was removed. Copy your note before closing.')
      const result = saveBookmarks(current.map((entry) => entry.id === bookmark.id ? { ...entry, note: note.trim() } : entry))
      setNote(note.trim())
      setNotice({ tone: result.ok ? 'success' : 'info', text: result.ok ? 'Note saved.' : result.message })
    } catch (error) { setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Could not save this note.' }) }
  }}>
    <Field label="Your note"><Textarea rows={3} maxLength={2000} value={note} onChange={(event) => { setNote(event.target.value); setNotice(undefined) }} placeholder="Why this is useful or what to do next" /></Field>
    <Button type="submit" size="compact" disabled={!changed}>Save note</Button>
    {notice && <div data-notice-phase={noticePhase}><FormFeedback tone={notice.tone}>{notice.text}</FormFeedback></div>}
  </form>
}

export function Bookmarks({ className, iconOnly }: { className?: string; iconOnly?: boolean }) {
  const bookmarks = useSyncExternalStore(subscribeBookmarks, readBookmarks, readBookmarks)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<Bookmark['kind'] | ''>('')
  const [selectedId, setSelectedId] = useState('')
  const [removed, setRemoved] = useState<Bookmark | null>(null)
  const [notice, setNotice] = useState('')
  const noticePhase = useNoticeExpiry(notice, () => setNotice(''))
  const search = useRef<HTMLInputElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const returnToId = useRef('')
  const selected = bookmarks.find((entry) => entry.id === selectedId)
  const originalAvailable = useNexusStore((state) => !selected || (selected.kind === 'response' ? state.agentResponses.some((entry) => entry.id === selected.sourceId) : state.missionHistory.some((entry) => entry.id === selected.sourceId) || state.missionReports.some((entry) => entry.missionId === selected.sourceId)))
  const term = foldedText(query)
  const filtered = useMemo(() => {
    if (!open || selected) return []
    return bookmarks.filter(entry => (!kind || entry.kind === kind) &&
      (!term || [entry.title, entry.note, entry.text].some(value => value && foldedText(value).includes(term))))
  }, [bookmarks, kind, open, selected, term])
  const showingDetail = Boolean(selected)

  useLayoutEffect(() => {
    if (!open) return
    if (showingDetail) {
      heading.current?.focus()
    } else {
      const previous = Array.from(list.current?.querySelectorAll<HTMLButtonElement>('[data-bookmark-id]') || [])
        .find((button) => button.dataset.bookmarkId === returnToId.current)
      const target = previous || search.current
      target?.focus()
      returnToId.current = ''
    }
  }, [open, showingDetail])

  const close = () => {
    setOpen(false)
    setQuery('')
    setKind('')
    setRemoved(null)
    setSelectedId('')
    setNotice('')
    returnToId.current = ''
  }
  const clearFilters = () => {
    setQuery('')
    setKind('')
    search.current?.focus()
  }

  return <>
    {iconOnly ? <IconButton size="compact" variant="quiet" className={className} aria-haspopup="dialog"
      aria-label="Bookmarks" title={bookmarks.length ? 'Bookmarks (' + bookmarks.length + ')' : 'Bookmarks'}
      onClick={() => setOpen(true)} icon={<BookmarksIcon aria-hidden="true"/>}/> :
    <Button size="compact" variant="quiet" className={className} aria-haspopup="dialog" onClick={() => setOpen(true)}>Bookmarks{bookmarks.length ? ` (${bookmarks.length})` : ''}</Button>}
    <Dialog open={open} title="Saved bookmarks" description="Copies saved on this device. Clearing response history does not remove these bookmarks." onClose={close} footer={<>
      <Button size="compact" disabled={!bookmarks.length} onClick={() => {
        const url = URL.createObjectURL(new Blob([JSON.stringify({ format: 'automnia-bookmarks', version: 1, bookmarks }, null, 2)], { type: 'application/json' }))
        const link = document.createElement('a'); link.href = url; link.download = 'automnia-bookmarks.json'; link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      }}>Export bookmarks</Button>
      {removed && <Button size="compact" onClick={() => {
        try {
          const current = readBookmarks()
          const result = current.some((entry) => entry.id === removed.id) ? null : saveBookmarks([removed, ...current])
          setRemoved(null)
          setNotice(result && !result.ok ? result.message : 'Bookmark restored.')
          if (selected) heading.current?.focus()
          else search.current?.focus()
        } catch (error) { setNotice(error instanceof Error ? error.message : 'Could not restore this bookmark.') }
      }}>Undo removal</Button>}
    </>}>
      {!selected && <div className="mb-3 space-y-2">
        <div className="bookmark-filters">
          <Input ref={search} type="search" aria-label="Search bookmarks" placeholder="Search titles, text, and notes" value={query} onChange={(event) => setQuery(event.target.value)} />
          <Select aria-label="Bookmark type" value={kind} onChange={(event) => setKind(event.target.value as typeof kind)}>
            <option value="">All types</option>
            <option value="response">Responses</option>
            <option value="mission">Missions</option>
          </Select>
        </div>
        {!!bookmarks.length && <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
          <p role="status" className="text-xs text-slate-300">{filtered.length} of {bookmarks.length} {bookmarks.length === 1 ? 'bookmark' : 'bookmarks'}</p>
          {(query || kind) && <Button variant="quiet" size="compact" onClick={clearFilters}>Clear filters</Button>}
        </div>}
      </div>}
      <div>
        {selected ? <article>
          <Button size="compact" onClick={() => { setSelectedId(''); setNotice('') }}>Back to bookmarks</Button>
          <h3 ref={heading} tabIndex={-1} className="my-3 break-words text-lg font-semibold">{selected.title}</h3>
          <p className="mb-3 text-xs text-slate-400">Saved {new Date(selected.savedAt).toLocaleString()}</p>
          {!originalAvailable && <p className="mb-3 text-sm text-amber-200">The original isn’t loaded. You’re viewing your saved copy.</p>}
          {selected.kind === 'mission' ? <pre className="dui-document-surface">{selected.text}</pre> : <ResponseMarkdown text={selected.text} />}
          <BookmarkNote key={selected.id} bookmark={selected} />
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="compact" onClick={() => { void copyText(selected.text).then(() => setNotice('Copied.'), () => setNotice('Select the text to copy it. Clipboard access was unavailable.')) }}>Copy saved text</Button>
            <Button size="compact" variant="quiet" onClick={() => {
              try {
                const result = saveBookmarks(readBookmarks().filter((entry) => entry.id !== selected.id))
                setRemoved(selected)
                setSelectedId('')
                setNotice(result.ok ? 'Bookmark removed.' : result.message)
              } catch (error) { setNotice(error instanceof Error ? error.message : 'Could not remove this bookmark.') }
            }}>Remove bookmark</Button>
          </div>
        </article> : filtered.length ? <ul ref={list} className="space-y-2">{filtered.map((entry) => <li key={entry.id}><button type="button" className="bookmark-card" data-bookmark-id={entry.id} onClick={() => { returnToId.current = entry.id; setNotice(''); setSelectedId(entry.id) }}>
          <strong className="block break-words text-sm">{entry.title}</strong><span className="mt-1 block text-xs text-slate-400">{entry.kind === 'mission' ? 'Mission' : 'Response'} · {new Date(entry.savedAt).toLocaleDateString()}</span>
        </button></li>)}</ul> : <p className="py-4 text-sm text-slate-300">{bookmarks.length ? 'No bookmarks match these filters.' : 'Use Bookmark on a mission report to keep it here.'}</p>}
      </div>
      {notice && <p data-notice-phase={noticePhase} className="mt-2 text-sm text-slate-300" role="status">{notice}</p>}
    </Dialog>
  </>
}
