import { useEffect, useRef, useState } from 'react'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'

export default function PdfPreview({ bytes }: { bytes: ArrayBuffer }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [document, setDocument] = useState<PDFDocumentProxy | null>(null)
  const [page, setPage] = useState(1)
  const [error, setError] = useState('')
  useEffect(() => {
    let cancelled = false
    let destroy: (() => Promise<void>) | undefined
    void import('pdfjs-dist').then(async (pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
      const task = pdfjs.getDocument({ data: new Uint8Array(bytes.slice(0)), enableXfa: false })
      destroy = () => task.destroy()
      const loaded = await task.promise
      if (cancelled) await task.destroy()
      else setDocument(loaded)
    }).catch(() => { if (!cancelled) setError('This PDF could not be rendered.') })
    return () => { cancelled = true; if (destroy) void destroy() }
  }, [bytes])
  useEffect(() => {
    if (!document) return
    let cancelled = false
    let rendering: RenderTask | undefined
    void document.getPage(page).then(async (pdfPage) => {
      const canvas = canvasRef.current
      if (!canvas || cancelled) return
      const initial = pdfPage.getViewport({ scale: 1 })
      const scale = Math.min(1.5, 1100 / initial.width, 1800 / initial.height)
      const viewport = pdfPage.getViewport({ scale })
      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)
      const context = canvas.getContext('2d')
      if (!context) throw new Error('Canvas unavailable')
      rendering = pdfPage.render({ canvasContext: context, canvas, viewport })
      await rendering.promise
    }).catch(() => { if (!cancelled) setError('This PDF page could not be rendered.') })
    return () => { cancelled = true; rendering?.cancel() }
  }, [document, page])
  if (error) return <p role="alert">{error}</p>
  return <div className="dy-artifact-pdf">
    <div className="dy-artifact-pdf__controls">
      <button type="button" disabled={!document || page <= 1} onClick={() => setPage(value => value - 1)}>Previous</button>
      <span>{document ? `Page ${page} of ${document.numPages}` : 'Loading PDF…'}</span>
      <button type="button" disabled={!document || page >= document.numPages} onClick={() => setPage(value => value + 1)}>Next</button>
    </div>
    <canvas ref={canvasRef} aria-label={document ? `PDF page ${page} of ${document.numPages}` : 'PDF preview'} />
  </div>
}
