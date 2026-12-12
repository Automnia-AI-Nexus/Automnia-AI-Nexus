import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { CopyIcon } from '@phosphor-icons/react/dist/csr/Copy'
import { CheckIcon } from '@phosphor-icons/react/dist/csr/Check'
import './chat-media.css'

async function imagePng(source: string) {
  const response = await fetch(source, { credentials: 'omit', referrerPolicy: 'no-referrer' })
  if (!response.ok) throw new Error('Image unavailable')
  const blob = await response.blob()
  if (blob.type === 'image/png') return blob
  const bitmap = await createImageBitmap(blob)
  try {
    const canvas = document.createElement('canvas')
    const scale = Math.min(1, 4096 / Math.max(bitmap.width, bitmap.height))
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Image conversion unavailable')
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(png => png ? resolve(png) : reject(new Error('Image conversion failed')), 'image/png'))
  } finally { bitmap.close() }
}

export function CopyChatImage({ source }: { source: string }) {
  const [status, setStatus] = useState('')
  const copying = useRef(false)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const copy = async (event: MouseEvent<HTMLButtonElement>) => {
    if (copying.current) return
    const img = event.currentTarget.closest('.dy-chat-image-frame')?.querySelector('img')
    copying.current = true
    window.clearTimeout(timer.current)
    try {
      if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') throw new Error('Clipboard unavailable')
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': imagePng(source) })])
      setStatus('Image copied')
    } catch {
      let copied = false
      if (img?.naturalWidth && window.automniaDesktop?.copyImageAt) {
        const bounds = img.getBoundingClientRect()
        const x = (Math.max(0, bounds.left) + Math.min(innerWidth, bounds.right)) / 2
        const y = (Math.max(0, bounds.top) + Math.min(innerHeight, bounds.bottom)) / 2
        if (document.elementFromPoint(x, y) === img) copied = await window.automniaDesktop.copyImageAt(x, y).catch(() => false)
      }
      setStatus(copied ? 'Image copied' : 'Could not copy image')
    }
    finally {
      copying.current = false
      timer.current = window.setTimeout(() => setStatus(''), 2500)
    }
  }
  return <span className="dy-chat-image-copy">
    <button type="button" aria-label="Copy image" title="Copy image" onClick={event => void copy(event)}>{status === 'Image copied' ? <CheckIcon size={15} /> : <CopyIcon size={15} />}</button>
    {status && <span role="status">{status}</span>}
  </span>
}
