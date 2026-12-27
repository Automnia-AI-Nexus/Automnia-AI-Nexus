import { useNoticeExpiry } from '../../hooks/useNoticeExpiry'
import { useState } from 'react'
import { useNexusStore } from '../../store/nexusStore'
import { Button, Dialog, Field, Textarea } from '../ui'
import { FormFeedback } from '../ui/FormFeedback'
import { copyText } from '../../utils/copyText'

export function QueuedFollowupControls({ id, position, depth, onEditOpenChange }: { id: string; position: number; depth: number; onEditOpenChange: (open: boolean) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const noticePhase = useNoticeExpiry(notice, () => setNotice(''))
  const [saveError, setSaveError] = useState(false)
  const [copyNotice, setCopyNotice] = useState('')
  const copyPhase = useNoticeExpiry(copyNotice, () => setCopyNotice(''))
  const canSave = Boolean(position && !saveError && draft?.trim())
  if (!position && draft === null) return null
  const move = (direction: -1 | 1) => {
    const changed = useNexusStore.getState().moveQueuedCommandConsoleFollowup(id, direction)
    setNotice(changed ? `Moved to queue position ${position + direction}.` : 'This follow-up already started or cannot move further.')
  }
  const close = () => {
    setDraft(null)
    onEditOpenChange(false)
  }
  const save = () => {
    if (!canSave || draft === null) return
    if (useNexusStore.getState().editQueuedCommandConsoleFollowup(id, draft)) {
      close()
      setNotice('Queued follow-up updated.')
    } else {
      setSaveError(true)
    }
  }
  return <div className="flex flex-wrap items-center gap-2 py-2">
    {!!position && <><Button size="compact" variant="quiet" onClick={() => {
      const prompt = useNexusStore.getState().queuedCommandConsolePrompt(id)
      setDraft(prompt)
      setSaveError(false)
      setCopyNotice('')
      onEditOpenChange(prompt !== null)
      setNotice(prompt === null ? 'This follow-up has already started.' : '')
    }}>Edit follow-up</Button>
    <Button size="compact" variant="quiet" disabled={position <= 1} onClick={() => move(-1)}>Move earlier</Button>
    <Button size="compact" variant="quiet" disabled={position >= depth} onClick={() => move(1)}>Move later</Button>
    {notice && draft === null && <span data-notice-phase={noticePhase} role="status" className="text-xs">{notice}</span>}</>}
    <Dialog open={draft !== null} title="Edit queued follow-up" description="Changes apply while the follow-up is waiting. Its recipient and attached files stay with this turn." onClose={close} footer={<>
      <Button variant="quiet" onClick={close}>{position && !saveError ? 'Cancel' : 'Close'}</Button>
      {position && !saveError ? <Button disabled={!canSave} onClick={save}>Save follow-up</Button> : <Button disabled={!draft?.trim()} onClick={() => {
        void copyText(draft || '').then(() => setCopyNotice('Draft copied.'), () => setCopyNotice('Select the draft text to copy it. Clipboard access was unavailable.'))
      }}>Copy draft</Button>}
    </>}>
      <Field label="Message" hint={`${(draft || '').length.toLocaleString()} / 100,000 characters · Ctrl+Enter or ⌘+Enter to save`}>
        <Textarea autoFocus value={draft || ''} maxLength={100_000} rows={8} onChange={(event) => { setDraft(event.target.value); setCopyNotice('') }} onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229 || event.key !== 'Enter' || (!event.ctrlKey && !event.metaKey)) return
          event.preventDefault()
          if (!event.repeat) save()
        }} />
      </Field>
      {(!position || saveError) && <div className="mt-3"><FormFeedback tone="info">This follow-up has left the queue. Copy your draft to reuse it.</FormFeedback></div>}
      {copyNotice && <p data-notice-phase={copyPhase} role="status" className="mt-2 text-sm">{copyNotice}</p>}
    </Dialog>
  </div>
}
