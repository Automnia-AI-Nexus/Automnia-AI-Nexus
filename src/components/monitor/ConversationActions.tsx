import { useState } from 'react'
import { Popover } from '@base-ui/react/popover'
import { DotsThreeIcon } from '@phosphor-icons/react/dist/csr/DotsThree'
import { PushPinIcon } from '@phosphor-icons/react/dist/csr/PushPin'
import { PencilSimpleIcon } from '@phosphor-icons/react/dist/csr/PencilSimple'
import { ArchiveIcon } from '@phosphor-icons/react/dist/csr/Archive'
import { ArrowCounterClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowCounterClockwise'
import { DownloadSimpleIcon } from '@phosphor-icons/react/dist/csr/DownloadSimple'
import { TrashIcon } from '@phosphor-icons/react/dist/csr/Trash'
import { Button, Dialog } from '../ui'
import { displayTitle, type ThreadPatch } from '../../store/conversationDirectory'
import type { ChatThread } from '../../store/chatThreads'

export type HistoryCommand = 'rename' | 'delete' | 'archive' | 'restore' | 'export' | 'pin' | 'unpin'
export type RunHistoryCommand = (thread: ChatThread, command: HistoryCommand) => void
export type HistoryDialog = { thread: ChatThread; command: 'rename' | 'delete' }

export function ConversationActions({ thread, working, onAction }: {
  thread: ChatThread
  working: boolean
  onAction: RunHistoryCommand
}) {
  const [open, setOpen] = useState(false)
  const perform = (command: HistoryCommand) => {
    setOpen(false)
    onAction(thread, command)
  }
  return <Popover.Root open={open} onOpenChange={setOpen}>
    <Popover.Trigger type="button" className="au-history-options" data-dialog-popover-trigger
      title="Conversation options" aria-label={'Options for ' + displayTitle(thread)}>
      <DotsThreeIcon size={18} weight="bold"/>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Positioner side="bottom" align="end" sideOffset={4} collisionPadding={10} style={{ zIndex: 10004 }}>
        <Popover.Popup className="au-history-menu au-glass-menu">
          <Popover.Title className="sr-only">{displayTitle(thread)}</Popover.Title>
          <button type="button" onClick={() => perform(thread.pinned ? 'unpin' : 'pin')}>
            <PushPinIcon size={16}/>{thread.pinned ? 'Unpin' : 'Pin chat'}
          </button>
          <button type="button" onClick={() => perform('rename')}>
            <PencilSimpleIcon size={16}/>Rename
          </button>
          <button type="button" onClick={() => perform('export')}>
            <DownloadSimpleIcon size={16}/>Export as Markdown
          </button>
          <button type="button" disabled={working} onClick={() => perform(thread.archived ? 'restore' : 'archive')}>
            {thread.archived ? <ArrowCounterClockwiseIcon size={16}/> : <ArchiveIcon size={16}/>}
            {thread.archived ? 'Restore chat' : 'Archive chat'}
          </button>
          <button type="button" disabled={working} data-danger onClick={() => perform('delete')}>
            <TrashIcon size={16}/>Delete chat
          </button>
          {working && <small>Stop the active run before archiving or deleting.</small>}
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>
}

export function ConversationDialog({ action, onClose, onDelete, onPatch }: {
  action: HistoryDialog
  onClose: () => void
  onDelete: (id: string) => Promise<void>
  onPatch: (id: string, change: ThreadPatch) => Promise<void>
}) {
  const { thread, command } = action
  const deleting = command === 'delete'
  const title = displayTitle(thread)
  const [draft, change] = useState(title)
  const [automatic, setAutomatic] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const normalized = draft.replace(/\s+/g, ' ').trim()
  const submit = async () => {
    if (busy || (!deleting && !automatic && !normalized)) return
    setBusy(true)
    setMessage('')
    try {
      if (deleting) await onDelete(thread.id)
      else await onPatch(thread.id, { customTitle: automatic ? undefined : normalized })
      onClose()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not update this chat.')
      setBusy(false)
    }
  }
  return <Dialog open title={deleting ? 'Delete this chat?' : 'Rename chat'}
    className="au-conversation-dialog"
    role={deleting ? 'alertdialog' : 'dialog'} onClose={onClose} preventClose={busy}
    description={deleting
      ? 'This removes the saved conversation, draft and worked history on this device. Other chats and agent sessions stay intact.'
      : 'Choose a title or switch back to automatic titles.'}
    footer={<>
      <Button variant="quiet" onClick={onClose} disabled={busy}>Cancel</Button>
      <Button variant={deleting ? 'danger' : 'primary'} loading={busy} onClick={() => void submit()}
        disabled={!deleting && !automatic && !normalized}>
        {deleting ? 'Delete chat' : 'Save title'}
      </Button>
    </>}>
    {deleting ? <div className="au-conversation-delete">
      <strong>{title}</strong>
      <span>{thread.ids.map(id => thread.members?.[id] || id).join(', ')}</span>
      <span>This cannot be undone.</span>
    </div> : <div className="au-conversation-rename">
      <input aria-label="Chat title" autoFocus maxLength={100} value={automatic ? thread.title : draft}
        disabled={busy || automatic} onChange={event => change(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault()
            void submit()
          }
        }}/>
      <label><input type="checkbox" checked={automatic} onChange={event => setAutomatic(event.target.checked)}/>
        Use automatic title
      </label>
    </div>}
    {message && <p role="alert">{message}</p>}
  </Dialog>
}
