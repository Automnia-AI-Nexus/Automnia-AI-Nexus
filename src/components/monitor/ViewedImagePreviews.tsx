import { useEffect, useState } from 'react'
import { Dialog } from '../ui/Dialog'
import { fetchControlCenterWithAuth } from '../../api/authenticatedFetch'
import { apiUrl } from '../../utils/apiUrl'
import './viewed-image-previews.css'
import { CopyChatImage } from './CopyChatImage'

function ViewedImage({ path }: { path: string }) {
  const [url, setUrl] = useState('')
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState(false)
  const name = path.split(/[\\/]/).pop() || 'Viewed image'
  useEffect(() => {
    const controller = new AbortController()
    let objectUrl = ''
    void (async () => {
      try {
        const response = await fetchControlCenterWithAuth(apiUrl('/api/files/viewed-image'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path }), signal: controller.signal })
        if (!response.ok) throw new Error('Image unavailable')
        const blob = await response.blob()
        if (!blob.type.startsWith('image/')) throw new Error('Image unavailable')
        objectUrl = URL.createObjectURL(blob)
        if (!controller.signal.aborted) setUrl(objectUrl)
        else URL.revokeObjectURL(objectUrl)
      } catch { if (!controller.signal.aborted) setFailed(true) }
    })()
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [path])
  if (failed) return <span className="dy-viewed-image__unavailable">Preview unavailable · {name}</span>
  if (!url) return <span className="dy-viewed-image__loading">Loading image preview…</span>
  return <>
    <span className="dy-chat-image-frame"><button type="button" className="dy-viewed-image__thumbnail" aria-label={`Expand image ${name}`} onClick={() => setOpen(true)}><img src={url} alt={name} loading="lazy" onError={() => setFailed(true)} /></button><CopyChatImage source={url} /></span>
    <Dialog open={open} onClose={() => setOpen(false)} title={name} className="dy-viewed-image-dialog"><span className="dy-chat-image-frame"><img src={url} alt={name} /><CopyChatImage source={url} /></span></Dialog>
  </>
}

export function ViewedImagePreviews({ paths }: { paths: string[] }) {
  if (!paths.length) return null
  return <div className="dy-viewed-images" aria-label="Viewed images">{paths.map(path => <ViewedImage key={path} path={path} />)}</div>
}
