import { lazy, Suspense, useContext, useEffect, useState, type ReactNode } from 'react'
import { apiRequest, apiErrorMessage } from '../../api/client'
import { fetchControlCenterWithAuth } from '../../api/authenticatedFetch'
import { apiUrl } from '../../utils/apiUrl'
import { Dialog } from '../ui/Dialog'
import { artifactName, artifactReference, type ArtifactReference } from './artifactReference'
import { HighlightedCode } from './HighlightedCode'
import { ArtifactAgentContext } from './artifactContext'
import { CopyChatImage } from './CopyChatImage'
import './artifact-preview.css'

const PdfPreview = lazy(() => import('./PdfPreview'))
type Preview = { type: 'image'; url: string } | { type: 'pdf'; bytes: ArrayBuffer } | { type: 'text'; text: string }

async function openOnComputer(agentId: string, reference: ArtifactReference, mode: 'editor' | 'default') {
  const bridge = window.automniaDesktop?.openArtifact
  if (!bridge) throw new Error('Opening files on your computer is available in the Automnia desktop app.')
  const resolved = await apiRequest<{ path: string }>('/api/files/agent-artifact/resolve', {
    method: 'POST', body: { agentId, path: reference.path },
  })
  if (!resolved.ok) throw new Error(apiErrorMessage(resolved.error))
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

function ArtifactContents({ agentId, reference }: { agentId: string; reference: ArtifactReference }) {
  const [preview, setPreview] = useState<Preview | null>(null)
  const [error, setError] = useState('')
  const [opening, setOpening] = useState(false)
  const name = artifactName(reference.path)
  useEffect(() => {
    const controller = new AbortController()
    let url = ''
    void (async () => {
      try {
        const response = await fetchControlCenterWithAuth(apiUrl('/api/files/agent-artifact/preview'), {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ agentId, path: reference.path }), signal: controller.signal,
        })
        if (!response.ok) throw new Error('Preview unavailable. The file may be missing, too large, or an unsupported type.')
        const mime = response.headers.get('content-type') || ''
        let next: Preview
        if (mime.startsWith('image/')) {
          const blob = await response.blob()
          if (controller.signal.aborted) return
          url = URL.createObjectURL(blob); next = { type: 'image', url }
        }
        else if (mime.startsWith('application/pdf')) next = { type: 'pdf', bytes: await response.arrayBuffer() }
        else if (mime.startsWith('text/plain')) next = { type: 'text', text: await response.text() }
        else throw new Error('Preview unavailable for this file type.')
        if (!controller.signal.aborted) setPreview(next)
      } catch (reason) {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Preview unavailable.')
      }
    })()
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url) }
  }, [agentId, reference.path])

  const open = (mode: 'editor' | 'default') => {
    setError(''); setOpening(true)
    void openOnComputer(agentId, reference, mode).catch(reason => setError(reason instanceof Error ? reason.message : 'Could not open the file.')).finally(() => setOpening(false))
  }
  return <div className="dy-artifact-preview">
    <div className="dy-artifact-preview__toolbar">
      <span title={reference.path}>{reference.path}{reference.line ? `:${reference.line}${reference.column ? `:${reference.column}` : ''}` : ''}</span>
      {typeof window !== 'undefined' && window.automniaDesktop?.openArtifact && <>
        <button type="button" disabled={opening} onClick={() => open('editor')}>Open in VS Code</button>
        <button type="button" disabled={opening} onClick={() => open('default')}>Open on computer</button>
      </>}
    </div>
    {error && <p className="dy-artifact-preview__error" role="alert">{error}</p>}
    {!preview && !error && <p role="status">Loading preview…</p>}
    {preview?.type === 'image' && <span className="dy-chat-image-frame"><img className="dy-artifact-preview__image" src={preview.url} alt={name} /><CopyChatImage source={preview.url} /></span>}
    {preview?.type === 'pdf' && <Suspense fallback={<p role="status">Loading PDF viewer…</p>}><PdfPreview bytes={preview.bytes} /></Suspense>}
    {preview?.type === 'text' && <pre className="dy-artifact-preview__text" tabIndex={0}><HighlightedCode text={preview.text} language={name} /></pre>}
  </div>
}

export function ArtifactLink({ path, children, agentId: explicitAgentId }: { path: string; children: ReactNode; agentId?: string }) {
  const contextAgentId = useContext(ArtifactAgentContext)
  const agentId = explicitAgentId || contextAgentId
  const [open, setOpen] = useState(false)
  const reference = artifactReference(path)
  if (!reference || !agentId) return <>{children}</>
  return <span className="dy-artifact-link-wrap" onClick={event => event.stopPropagation()}>
    <button type="button" className="dy-artifact-link" title={`Preview ${reference.path}`} onClick={() => setOpen(true)}>{children}</button>
    <Dialog open={open} onClose={() => setOpen(false)} title={artifactName(reference.path)} className="dy-artifact-dialog">
      <ArtifactContents agentId={agentId} reference={reference} />
    </Dialog>
  </span>
}

export function InlineArtifactImage({ path, alt }: { path: string; alt: string }) {
  const agentId = useContext(ArtifactAgentContext)
  const reference = artifactReference(path)
  const [url, setUrl] = useState('')
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState(false)
  const remote = /^https:\/\//i.test(path) ? path : ''
  const localPath = reference?.path
  useEffect(() => {
    if (remote || !agentId || !localPath) return
    const controller = new AbortController()
    let objectUrl = ''
    void (async () => {
      try {
        const response = await fetchControlCenterWithAuth(apiUrl('/api/files/agent-artifact/preview'), {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ agentId, path: localPath }), signal: controller.signal,
        })
        if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) throw new Error('Unavailable')
        const blob = await response.blob()
        if (controller.signal.aborted) return
        objectUrl = URL.createObjectURL(blob)
        if (!controller.signal.aborted) setUrl(objectUrl)
      } catch { if (!controller.signal.aborted) setFailed(true) }
    })()
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [agentId, localPath, remote])
  const source = remote || url
  const label = alt || artifactName(path)
  if (failed || (!remote && (!agentId || !reference))) return <span className="dy-artifact-image__status">Image unavailable · {agentId && reference ? <ArtifactLink path={path} agentId={agentId}>{label}</ArtifactLink> : label}</span>
  if (!source) return <span className="dy-artifact-image__status" role="status">Loading image · {label}…</span>
  return <span className="dy-artifact-image">
    <span className="dy-chat-image-frame"><button type="button" className="dy-artifact-image__button" aria-label={`Preview image ${label}`} onClick={() => setOpen(true)}>
      <img src={source} alt={label} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
    </button><CopyChatImage source={source} /></span>
    <Dialog open={open} onClose={() => setOpen(false)} title={label} className="dy-artifact-dialog">
      {remote ? <span className="dy-chat-image-frame"><img className="dy-artifact-preview__image" src={source} alt={label} referrerPolicy="no-referrer" /><CopyChatImage source={source} /></span> : agentId && reference ? <ArtifactContents agentId={agentId} reference={reference} /> : null}
    </Dialog>
  </span>
}
