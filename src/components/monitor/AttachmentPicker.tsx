import { useEffect, useState } from 'react'
import Uppy from '@uppy/core'
import Dashboard from '@uppy/react/dashboard'
import '@uppy/core/css/style.min.css'
import '@uppy/dashboard/css/style.min.css'
import { Dialog } from '../ui/Dialog'
import { Button } from '../ui/Button'
import './attachment-picker.css'

export default function AttachmentPicker({ onClose, onAdd, availableSlots, remainingBytes }: { onClose: () => void; onAdd: (files: File[]) => void; availableSlots: number; remainingBytes: number }) {
  const [uppy, setUppy] = useState<Uppy | null>(null)
  const [selection, setSelection] = useState({ count: 0, bytes: 0 })
  const [restrictionError, setRestrictionError] = useState('')
  useEffect(() => {
    if (availableSlots <= 0 || remainingBytes <= 0) return
    const instance = new Uppy({ restrictions: { maxNumberOfFiles: availableSlots, maxFileSize: 25 * 1024 * 1024, maxTotalFileSize: remainingBytes }, autoProceed: false })
    const sync = () => {
      const files = instance.getFiles()
      setSelection({ count: files.length, bytes: files.reduce((total, file) => total + (file.size || 0), 0) })
      setRestrictionError('')
    }
    instance.on('file-added', sync)
    instance.on('file-removed', sync)
    instance.on('restriction-failed', (_file, error) => setRestrictionError(error.message))
    // Construct and destroy the external instance in the same effect so Strict Mode can remount it safely.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setUppy(instance)
    // A replacement instance starts with an empty selection.
    setSelection({ count: 0, bytes: 0 })
    return () => { instance.destroy() }
  }, [availableSlots, remainingBytes])
  const atLimit = availableSlots <= 0 || remainingBytes <= 0
  return <Dialog open onClose={onClose} className="dy-attachment-picker" title="Add attachments" description="Choose or drop files. Files are added to this draft and uploaded when you send." footer={<>
    <Button variant="quiet" onClick={onClose}>Cancel</Button>
    <Button variant="primary" disabled={atLimit || !selection.count} onClick={() => { if (uppy && !atLimit) onAdd(uppy.getFiles().map((entry) => entry.data).filter((file): file is File => file instanceof File)) }}>Add {selection.count || ''} file{selection.count === 1 ? '' : 's'}</Button>
  </>}>
    <div className="dy-attachment-picker__summary" role="status" aria-live="polite">
      <div><strong>{selection.count} selected</strong><span>{(selection.bytes / (1024 * 1024)).toFixed(1)} MB ready to add</span></div>
      <div><strong>{availableSlots} file slot{availableSlots === 1 ? '' : 's'} available</strong><span>{(Math.max(0, remainingBytes) / (1024 * 1024)).toFixed(1)} MB remaining across drafts</span></div>
    </div>
    {restrictionError && <p className="dy-attachment-picker__error" role="alert">{restrictionError}</p>}
    {atLimit ? <p role="status" className="text-sm text-amber-200">Remove an attachment from a draft to add more files.</p> : uppy ? <Dashboard uppy={uppy} theme="dark" width="100%" height={240} hideUploadButton proudlyDisplayPoweredByUppy={false} /> : <p role="status">Loading file picker…</p>}
  </Dialog>
}
