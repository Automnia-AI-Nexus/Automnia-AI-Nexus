import { useState } from 'react'
import { useNexusStore } from '../../store/nexusStore'
import { Button, Dialog, Field, Textarea } from '../ui'
import { FormFeedback } from '../ui/FormFeedback'

export function QueuedFollowupControls({ id, position, depth }: { id: string; position: number; depth: number }) {
  const [draft, setDraft] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  if (!position && draft === null) return null
  const move = (direction: -1 | 1) => {
    const changed = useNexusStore.getState().moveQueuedCommandConsoleFollowup(id, direction)
    setNotice(changed ? `Moved to queue position ${position + direction}.` : 'This follow-up already started or cannot move further.')
  }
  return <div className="flex flex-wrap items-center gap-2 py-2">
    <Button size="compact" variant="quiet" onClick={() => {
      const prompt = useNexusStore.getState().queuedCommandConsolePrompt(id)
      setDraft(prompt)
      setNotice(prompt === null ? 'This follow-up has already started.' : '')
    }}>Edit follow-up</Button>
    <Button size="compact" variant="quiet" disabled={position <= 1} onClick={() => move(-1)}>Move earlier</Button>
    <Button size="compact" variant="quiet" disabled={position >= depth} onClick={() => move(1)}>Move later</Button>
    {notice && draft === null && <span role="status" className="text-xs">{notice}</span>}
    <Dialog open={draft !== null} title="Edit queued follow-up" description="Changes apply while the follow-up is waiting. Its recipient and attached files stay with this turn." onClose={() => setDraft(null)} footer={<>
      <Button variant="quiet" onClick={() => setDraft(null)}>Cancel</Button>
      <Button disabled={!draft?.trim()} onClick={() => {
        if (useNexusStore.getState().editQueuedCommandConsoleFollowup(id, draft || '')) { setDraft(null); setNotice('Queued follow-up updated.') }
        else setNotice('This follow-up has already started. Your edit remains here so you can copy it.')
      }}>Save follow-up</Button>
    </>}>
      <Field label="Message">
        <Textarea autoFocus value={draft || ''} maxLength={100_000} rows={8} onChange={(event) => setDraft(event.target.value)} />
      </Field>
      {notice && <div className="mt-3"><FormFeedback>{notice}</FormFeedback></div>}
    </Dialog>
  </div>
}
