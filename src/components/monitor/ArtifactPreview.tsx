import { lazy, Suspense, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { apiRequest, apiErrorMessage } from '../../api/client'
import { fetchControlCenterWithAuth } from '../../api/authenticatedFetch'
import { apiUrl } from '../../utils/apiUrl'
import { Dialog } from '../ui/Dialog'
import { artifactName, artifactReference, type ArtifactReference } from './artifactReference'
import { HighlightedCode } from './HighlightedCode'
import { ArtifactAgentContext, AuthoredMessage } from './artifactContext'
import { MediaButton, MediaStage } from './MediaPreview'
import { mediaKind } from '../../utils/chatMedia'
import type { AgentResponse } from '../../types/nexus'
import { CopyChatImage } from './CopyChatImage'
import './artifact-preview.css'

const PdfPreview = lazy(() => import('./PdfPreview'))
function DocumentPreview({ text, name }: { text: string; name: string }) {
  const [source, setSource] = useState(false)
  if (/\.docx$/i.test(name)) {
    const xml = new DOMParser().parseFromString(text, 'application/xml')
    const rows = Array.from(xml.getElementsByTagNameNS('*', 'p'), paragraph =>
      Array.from(paragraph.getElementsByTagNameNS('*', 't'), run => run.textContent).join(''))
    return rows.length ? <div className="dy-document-text">{rows.join('\n')}</div> : <p>No readable Word text. Open the original on your computer.</p>
  }
  const html = /\.html?$/i.test(name)
  const policy = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"
  return <>
    {html && <button type="button" onClick={() => setSource(value => !value)}>{source ? 'Show preview' : 'Show source'}</button>}
    {html && !source
      ? <iframe className="dy-document-html" title={name} sandbox="" referrerPolicy="no-referrer"
          srcDoc={'<meta http-equiv="Content-Security-Policy" content="' + policy + '">' + text} />
      : <pre className="dy-artifact-preview__text" tabIndex={0}><HighlightedCode text={text} language={name} /></pre>}
  </>
}

type Preview = { type: 'image' | 'audio' | 'video'; url: string } | { type: 'pdf'; bytes: ArrayBuffer } | { type: 'text'; text: string }

async function openOnComputer(agentId: string, reference: ArtifactReference, mode: 'editor' | 'default', uploadId?: string) {
  const bridge = window.automniaDesktop?.openArtifact
  if (!bridge) throw new Error('Opening files on your computer is available in the Automnia desktop app.')
  const resolved = await apiRequest<{ path: string }>('/api/files/agent-artifact/resolve', {
    method: 'POST', body: uploadId ? { uploadId } : { agentId, path: reference.path },
  })
  if (!resolved.ok) throw new Error(apiErrorMessage(resolved.error))
  if (!resolved.data?.path || typeof resolved.data.path !== 'string') throw new Error('Could not resolve this file.')
  const result = await bridge({ path: resolved.data.path, mode, line: reference.line, column: reference.column })
  if (!result.ok) throw new Error(result.error || 'Could not open the file.')
}

export function ArtifactEditorButton({ agentId, path, line }: { agentId: string; path: string; line?: number }) {
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  if (typeof window === 'undefined' || !window.automniaDesktop?.openArtifact) return null
  const reference = artifactReference(path)
  if (!reference) return null
  return <span className="dy-artifact-editor-action" onClick={event => event.stopPropagation()}>
    <button type="button" disabled={pending} title={`Open ${artifactName(path)} in VS Code`} aria-label={`Open ${path} in VS Code`} onClick={() => {
      setError(''); setPending(true)
      void openOnComputer(agentId, { ...reference, line: reference.line || line }, 'editor').catch(reason => setError(reason instanceof Error ? reason.message : 'Could not open the file.')).finally(() => setPending(false))
    }}>VS Code</button>
    {error && <span role="alert">{error}</span>}
  </span>
}

function ArtifactContents({ agentId, reference, imageUrl, uploadId }: { agentId: string; reference: ArtifactReference; imageUrl?: string; uploadId?: string }) {
  const [preview, setPreview] = useState<Preview | null>(imageUrl ? { type: 'image', url: imageUrl } : null)
  const [error, setError] = useState('')
  const [openError, setOpenError] = useState('')
  const [opening, setOpening] = useState(false)
  const name = artifactName(reference.path)
  const [revision, retry] = useState(0)
  useEffect(() => {
    if (imageUrl) return
    setError('')
    setPreview(null)
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)])
    let url = ''
    void (async () => {
      try {
        const response = await fetchControlCenterWithAuth(apiUrl('/api/files/agent-artifact/preview'), {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(uploadId ? { uploadId } : { agentId, path: reference.path }), signal,
        })
        if (!response.ok) throw new Error(uploadId ? 'Preview unavailable. The upload may have expired or the file may require a desktop app.' : 'Preview unavailable. The file may be missing, too large, or an unsupported type.')
        const mime = response.headers.get('content-type') || ''
        let next: Preview
        const kind = mediaKind(name)
        if (kind && mime.startsWith(kind + '/')) {
          const blob = await response.blob()
          if (controller.signal.aborted) return
          url = URL.createObjectURL(blob); next = { type: kind, url }
        }
        else if (mime.startsWith('application/pdf')) next = { type: 'pdf', bytes: await response.arrayBuffer() }
        else if (mime.startsWith('text/plain') || (/\.html?$/i.test(name) && mime.startsWith('text/html'))) next = { type: 'text', text: await response.text() }
        else throw new Error('Preview unavailable for this file type.')
        if (!controller.signal.aborted) setPreview(next)
      } catch (reason) {
        if (!controller.signal.aborted) setError(signal.aborted ? 'Preview timed out.' : reason instanceof Error ? reason.message : 'Preview unavailable.')
      }
    })()
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url) }
  }, [agentId, reference.path, imageUrl, uploadId, name, revision])

  const open = (mode: 'editor' | 'default') => {
    setOpenError(''); setOpening(true)
    void openOnComputer(agentId, reference, mode, uploadId).catch(reason => setOpenError(reason instanceof Error ? reason.message : 'Could not open the file.')).finally(() => setOpening(false))
  }
  return <div className="dy-artifact-preview">
    <div className="dy-artifact-preview__toolbar">
      <span title={reference.path}>{reference.path}{reference.line ? `:${reference.line}${reference.column ? `:${reference.column}` : ''}` : ''}</span>
      {typeof window !== 'undefined' && window.automniaDesktop?.openArtifact && <>
        {!mediaKind(name) && <button type="button" disabled={opening} onClick={() => open('editor')}>Open in VS Code</button>}
        <button type="button" disabled={opening} onClick={() => open('default')}>Open on computer</button>
      </>}
    </div>
    {error && <p className="dy-artifact-preview__error" role="alert">{error} <button type="button" onClick={() => retry(i => i + 1)}>Retry preview</button></p>}
    {openError && <p className="dy-artifact-preview__error" role="alert">{openError}</p>}
    {!preview && !error && <p role="status">Loading preview…</p>}
    {preview && 'url' in preview && <MediaStage source={preview.url} name={name} kind={preview.type}/>}
    {preview?.type === 'pdf' && <Suspense fallback={<p role="status">Loading PDF viewer…</p>}><PdfPreview bytes={preview.bytes} /></Suspense>}
    {preview?.type === 'text' && <DocumentPreview text={preview.text} name={name} />}
  </div>
}

export function ArtifactLink({ path, children, agentId: explicitAgentId }: { path: string; children: ReactNode; agentId?: string }) {
  const contextAgentId = useContext(ArtifactAgentContext)
  const agentId = explicitAgentId || contextAgentId
  const [openedPath, setOpenedPath] = useState('')
  const reference = artifactReference(path)
  if (!reference || !agentId) return <>{children}</>
  const target = JSON.stringify([agentId, path])
  return <span className="dy-artifact-link-wrap" onClick={event => event.stopPropagation()}>
    <button type="button" className="dy-artifact-link" aria-haspopup="dialog" title={`Preview ${reference.path}`} onClick={() => setOpenedPath(target)}>{children}</button>
    {openedPath === target && <Dialog open onClose={() => setOpenedPath('')} title={artifactName(reference.path)} className="dy-artifact-dialog">
      <ArtifactContents agentId={agentId} reference={reference} />
    </Dialog>}
  </span>
}

export function InlineArtifactImage({ path, alt, linked = false }: { path: string; alt: string; linked?: boolean }) {
  const agentId = useContext(ArtifactAgentContext)
  // Draft previews and sent prompts must not fetch pasted image URLs.
  if (useContext(AuthoredMessage)) {
    if (linked) return null
    return /^https:\/\//i.test(path)
      ? <MediaButton source={path} name={alt || path} kind="image">{alt || 'Preview image'}</MediaButton>
      : <>{alt || path}</>
  }
  return <ArtifactImage key={JSON.stringify([agentId, path])} agentId={agentId} path={path} alt={alt} linked={linked} />
}

// Blob URLs, failures and open dialogs belong to one agent and image only.
function ArtifactImage({ path, alt, agentId, linked, uploadId }: { uploadId?: string;  path: string; alt: string; agentId?: string; linked: boolean }) {
  const reference = artifactReference(path)
  const [url, setUrl] = useState('')
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState(false)
  const remote = /^https:\/\//i.test(path) ? path : ''
  const localPath = reference?.path
  useEffect(() => {
    if (remote || (!uploadId && (!agentId || !localPath))) return
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)])
    let objectUrl = ''
    void (async () => {
      try {
        const response = await fetchControlCenterWithAuth(apiUrl('/api/files/agent-artifact/preview'), {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(uploadId ? { uploadId } : { agentId, path: localPath }), signal,
        })
        if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) throw new Error('Unavailable')
        const blob = await response.blob()
        if (controller.signal.aborted) return
        objectUrl = URL.createObjectURL(blob)
        if (!controller.signal.aborted) setUrl(objectUrl)
      } catch { if (!controller.signal.aborted) setFailed(true) }
    })()
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [agentId, localPath, remote, uploadId])
  const source = remote || url
  const label = alt || artifactName(path)
  if (linked && (!source || failed)) return null
  if (failed || (!remote && !uploadId && (!agentId || !reference))) return <span className="dy-artifact-image__status">Image unavailable · {agentId && reference ? <ArtifactLink path={path} agentId={agentId}>{label}</ArtifactLink> : label}</span>
  if (!source) return <span className="dy-artifact-image__status" role="status">Loading image · {label}…</span>
  if (uploadId) return <img className="au-sent-thumbnail" src={source} alt="" onError={() => setFailed(true)} />
  return <span className="dy-artifact-image">
    <span className="dy-chat-image-frame"><button type="button" className="dy-artifact-image__button" aria-haspopup="dialog" aria-label={`Preview image ${label}`} onClick={() => setOpen(true)}>
      <img src={source} alt={label} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
    </button><CopyChatImage source={source} /></span>
    {open && <Dialog open onClose={() => setOpen(false)} title={label} className="dy-artifact-dialog">
      {remote ? <MediaStage source={source} name={label} kind="image"/> : agentId && reference ? <ArtifactContents agentId={agentId} reference={reference} imageUrl={source} /> : null}
    </Dialog>}
  </span>
}

// Keep the file card mounted while scrolling, but release offscreen image blobs.
function SentThumbnail({ file }: { file: NonNullable<AgentResponse['files']>[number] }) {
  const target = useRef<HTMLSpanElement>(null)
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    if (!target.current || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: '100px' })
    observer.observe(target.current)
    return () => observer.disconnect()
  }, [])
  return <span ref={target} className="au-sent-thumb" aria-hidden="true">
    {visible && <ArtifactImage path={file.name} alt="" uploadId={file.id} linked/>}
  </span>
}

export function SentAttachment({ file }: { file: NonNullable<AgentResponse['files']>[number] }) {
  const [open, setOpen] = useState(false)
  const kind = mediaKind(file.name)
  return <>
    <button type="button" className="au-upload-preview" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      {kind === 'image' && file.size <= 5 * 1024 * 1024 ? <SentThumbnail file={file}/> :
      <span aria-hidden="true">{kind === 'video' || kind === 'audio' ? '▶' : '↗'}</span>}
      <span>{file.name}<small>{kind || 'File'} · {Math.ceil(file.size / 1024).toLocaleString()} KB</small></span>
    </button>
    {open && <Dialog open title={file.name} className="dy-artifact-dialog" onClose={() => setOpen(false)}>
      <ArtifactContents agentId="" reference={{ path: file.name }} uploadId={file.id}/>
    </Dialog>}
  </>
}
