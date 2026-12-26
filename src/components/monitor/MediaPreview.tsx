import { useCallback, useRef, useState, type ReactNode } from 'react'
import { Dialog } from '../ui/Dialog'
import { CopyChatImage } from './CopyChatImage'
import { mediaKind } from '../../utils/chatMedia'
import './chat-media.css'

export function MediaStage({ source, name, kind }: { source: string; name: string; kind: 'image' | 'audio' | 'video' }) {
  const [failed, fail] = useState(false)
  const [zoom, setZoom] = useState(1)
  const local = source.startsWith('blob:')
  const player = { src: source, controls: true, preload: 'metadata', 'aria-label': name, onError: () => fail(true) }
  return <div className="au-media-stage" data-media={kind}>
    <div className="au-media-tools">
      <span>{kind === 'image' ? 'Image' : kind === 'audio' ? 'Audio' : 'Video'}</span>
      {kind === 'image' && !failed && <>
        <button type="button" aria-label="Zoom out" disabled={zoom <= 1} onClick={() => setZoom(zoom - .5)}>−</button>
        <button type="button" aria-label="Fit image" onClick={() => setZoom(1)}>{zoom === 1 ? 'Fit' : zoom * 100 + '%'}</button>
        <button type="button" aria-label="Zoom in" disabled={zoom >= 4} onClick={() => setZoom(zoom + .5)}>+</button>
      </>}
      {local ? <a href={source} download={name}>Save a copy</a>
        : <a href={source} target="_blank" rel="noopener noreferrer">Open original</a>}
    </div>
    <div className="au-media-canvas">
      {failed ? <p role="alert">This format or codec couldn’t be displayed. Open the original file in a compatible app.</p>
        : kind === 'video' ? <video {...player} playsInline/>
        : kind === 'audio' ? <div className="au-media-audio"><strong>{name}</strong><audio {...player}/></div>
        : <span className="dy-chat-image-frame" style={{ width: zoom * 100 + '%', maxWidth: 'none' }}>
          <img src={source} alt={name} referrerPolicy="no-referrer" onError={() => fail(true)}
            style={{ maxHeight: zoom === 1 ? '60dvh' : 'none' }}/>
          <CopyChatImage source={source}/>
        </span>}
    </div>
  </div>
}

export function MediaButton({ source, name, children, kind }: {
  source: string; name: string; children: ReactNode; kind: 'image' | 'audio' | 'video'
}) {
  const [open, setOpen] = useState(false)
  return <>
    <button className="au-media-open" type="button" aria-label={'Preview ' + name} aria-haspopup="dialog" onClick={() => setOpen(true)}>{children}</button>
    {open && <Dialog open title={name} className="dy-artifact-dialog" onClose={() => setOpen(false)}>
      <MediaStage source={source} name={name} kind={kind}/>
    </Dialog>}
  </>
}

export function RemotePlayer({ href, label }: { href: string; label: string }) {
  const inline = useRef<HTMLMediaElement | null>(null)
  const kind = mediaKind(href)
  if (!href.startsWith('https:') || (kind !== 'audio' && kind !== 'video')) return null
  const props = { className: 'dy-chat-media-player', src: href, controls: true, preload: 'none', 'aria-label': label,
    ref: (element: HTMLMediaElement | null) => { inline.current = element } }
  return <span className="au-remote-media">
    {kind === 'audio' ? <audio {...props} crossOrigin="anonymous"/> : <video {...props} crossOrigin="anonymous" playsInline/>}
    <span onClickCapture={() => inline.current?.pause()}>
      <MediaButton source={href} name={label} kind={kind}>Expand {kind}</MediaButton>
    </span>
  </span>
}

// Create URLs only while the corresponding draft is on screen.
export function DraftMedia({ file }: { file: File }) {
  const [src, change] = useState('')
  const kind = mediaKind(file.name)
  const mount = useCallback((element: HTMLSpanElement | null) => {
    if (!element || !kind) return
    const url = URL.createObjectURL(file)
    change(url)
    return () => URL.revokeObjectURL(url)
  }, [file, kind])
  if (!kind) return null
  return <span ref={mount} className="au-draft-media">{src && <MediaButton source={src} name={file.name} kind={kind}>
    {kind === 'image' ? <img src={src} alt={file.name} loading="lazy" decoding="async" /> : <><span aria-hidden="true">▶</span><span title={file.name}>{file.name}</span></>}
  </MediaButton>}</span>
}
