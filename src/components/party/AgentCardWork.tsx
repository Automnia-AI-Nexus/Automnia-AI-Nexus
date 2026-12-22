import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { ArrowUpIcon } from '@phosphor-icons/react/dist/csr/ArrowUp'
import { XIcon } from '@phosphor-icons/react/dist/csr/X'
import type { CardWork } from '../../store/agentActivitySelector'
import { useNexusStore } from '../../store/nexusStore'
import { usePacedWorkStatus } from '../monitor/chatTextMotion'

export function AgentCardWork({ work, name }: { work: CardWork; name: string }) {
  const animated = usePacedWorkStatus(work.action, true)
  const summary = [work.source + ' · ' + work.action, work.other].filter(Boolean).join('\n')
  return (
    <div className="registry-work" role="status" aria-label={name + ' · ' + summary} title={summary}>
      <span aria-hidden="true" className="registry-work-source">{work.source}</span>
      <span aria-hidden="true" className="registry-work-action">{animated.text}</span>
      {work.other && <span aria-hidden="true">+{work.other.split('\n').length}</span>}
    </div>
  )
}

export type QuickMessageProps = {
  drafts: RefObject<Map<string, string>>
  onQuickChange: (id: string | null) => void
}

export function AgentQuickMessage({ id, name, drafts, onQuickChange }: QuickMessageProps & { id: string; name: string }) {
  const send = useNexusStore(state => state.sendPromptToAgent)
  const input = useRef<HTMLInputElement>(null)
  const pending = useRef<AbortController | null>(null)
  const [sending, setSending] = useState(false)
  const [failed, setFailed] = useState(false)

  useLayoutEffect(() => {
    const field = input.current!
    field.value = drafts.current.get(id) || ''
    field.focus({ preventScroll: true })
    field.closest('form')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    return () => pending.current?.abort()
  }, [drafts, id])

  const close = () => {
    input.current?.closest<HTMLElement>('[data-agent-card]')?.focus({ preventScroll: true })
    onQuickChange(null)
  }
  return (
    <form
      className="registry-quick"
      aria-label={'Quick message to ' + name}
      onClick={event => event.stopPropagation()}
      onDoubleClick={event => event.stopPropagation()}
      onContextMenu={event => event.stopPropagation()}
      onKeyDown={event => {
        event.stopPropagation()
        if (!event.nativeEvent.isComposing && event.key === 'Escape') close()
      }}
      onSubmit={event => {
        event.preventDefault()
        const message = input.current?.value.trim()
        if (!message || pending.current) return
        const controller = new AbortController()
        pending.current = controller
        setSending(true)
        setFailed(false)
        // Admission includes a queued follow-up. The turn itself lives in Agent Chat.
        const turnId = 'chat:' + crypto.randomUUID() + ':' + crypto.randomUUID()
        void send(id, message, undefined, turnId, message, () => {
          pending.current = null
          drafts.current.delete(id)
          close()
        }, controller.signal).catch(() => {
          if (controller.signal.aborted || pending.current !== controller) return
          pending.current = null
          setSending(false)
          setFailed(true)
          input.current?.focus()
        })
      }}
    >
      <input ref={input} type="text" autoComplete="off" readOnly={sending} required pattern=".*\S.*"
        aria-label={'Message ' + name} placeholder={'Message ' + name + '…'}
        onChange={event => {
          drafts.current.set(id, event.currentTarget.value)
          setFailed(false)
        }}
      />
      <button type="button" title="Close (Esc)" aria-label="Close quick message" onClick={close}><XIcon size={14} /></button>
      <button type="submit" disabled={sending} title="Send to Agent Chat (Enter)" aria-label={'Send to ' + name}><ArrowUpIcon size={16} weight="bold" /></button>
      {failed && <span role="alert">Couldn’t send. Try again.</span>}
    </form>
  )
}
