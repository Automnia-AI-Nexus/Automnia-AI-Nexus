import { useNoticeExpiry } from '../../hooks/useNoticeExpiry'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { GearSixIcon } from '@phosphor-icons/react/dist/csr/GearSix'
import { ArrowUUpLeftIcon } from '@phosphor-icons/react/dist/csr/ArrowUUpLeft'
import { buildWorkParts } from '../monitor/agentWorkTimeline'
import { useShallow } from 'zustand/react/shallow'
import { useNexusStore } from '../../store/nexusStore'
import { applyDiagnosticRedactions } from '../../utils/diagnosticRedaction'
import type { OpenClawAgent } from '../../types/nexus'

type Props = { agent: OpenClawAgent; close: () => void; settings: () => void }

// Keep terminal escapes, keyboard input and shell output isolated from the agent transcript.
function LocalShell({ agentId, visible }: { agentId: string; visible: boolean }) {
  const host = useRef<HTMLDivElement>(null)
  const focus = useRef<() => void>(undefined)
  const [message, setMessage] = useState('Starting local shell…')
  const [generation, restart] = useState(0)
  const [ended, setEnded] = useState(false)
  useEffect(() => {
    const bridge = window.automniaDesktop?.terminal
    const el = host.current
    if (!bridge || !el) return
    const root = el.shadowRoot || el.attachShadow({ mode: 'open' })
    let disposed = false
    let dispose = () => {}
    async function start() {
      const [{ Terminal }, { FitAddon }, { default: css }] = await Promise.all([
        import('@xterm/xterm'), import('@xterm/addon-fit'), import('@xterm/xterm/css/xterm.css?inline'),
      ])
      if (disposed || !el || !bridge) return
      const style = document.createElement('style')
      style.textContent = css + '\n:host {display:block} .screen {height:100%; width:100%}'
      const screen = document.createElement('div')
      screen.className = 'screen'
      root.replaceChildren(style, screen)
      const term = new Terminal({ cursorBlink: true, fontSize: 12, fontFamily: 'Menlo, Consolas, monospace',
        scrollback: 5000, theme: { background: '#000000', foreground: '#eeeeee', cursor: '#ffffff' } })
      const fit = new FitAddon()
      term.loadAddon(fit)
      term.open(screen)
      fit.fit()
      let id = ''
      let closed = false
      const receive = ({ id: key, data, exitCode }: Packet) => {
        if (id !== key || disposed) return
        if (data) term.write(data, () => bridge.control(id, 'ack', data.length))
        if (exitCode !== undefined) {
          closed = true
          setMessage('Shell exited (' + exitCode + ')')
          setEnded(true)
        }
      }
      type Packet = Parameters<Parameters<typeof bridge.listen>[0]>[0]
      const early: Packet[] = []
      const unlisten = bridge.listen(packet => id ? receive(packet) : early.push(packet))
      const observer = new ResizeObserver(() => { if (el.clientWidth && el.clientHeight) fit.fit() })
      observer.observe(el)
      dispose = () => {
        observer.disconnect()
        unlisten()
        if (id && !closed) bridge.control(id, 'close')
        term.dispose()
        root.replaceChildren()
      }
      const session = await bridge.open(agentId, term.cols, term.rows)
      id = session.id
      if (disposed) { bridge.control(id, 'close'); return }
      setMessage(session.cwd)
      // Attach input before flushing startup output. ConPTY may request
      // the cursor position before PowerShell prints its first prompt.
      term.onData(data => {
        if (closed) return
        for (let i = 0; i < data.length; i += 65536) bridge.control(id, 'input', data.slice(i, i + 65536))
      })
      for (const packet of early) receive(packet)
      early.length = 0
      term.onResize(({ cols, rows }) => bridge.control(id, 'resize', cols, rows))
      focus.current = () => { fit.fit(); term.focus() }
      if (el.clientWidth) focus.current()
    }
    void start().catch(error => {
      if (!disposed) {
        dispose()
        dispose = () => {}
        setMessage(String(error))
        setEnded(true)
      }
    })
    return () => { disposed = true; focus.current = undefined; dispose() }
  }, [agentId, generation])
  useEffect(() => { if (visible) focus.current?.() }, [visible])
  if (!window.automniaDesktop?.terminal) return <p>Open the updated desktop app to use the local shell.</p>
  return <>
    <div className="agent-tty-status">{message} {ended && <button type="button" onClick={() => { setEnded(false); restart(n => n + 1) }}>Restart shell</button>}</div>
    <div className="agent-tty-screen" data-dialog-escape-handler ref={host} />
  </>
}

export default function AgentTerminal({ agent, close, settings }: Props) {
  const input = useRef<HTMLTextAreaElement>(null)
  const output = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const [tab, switchTab] = useState<'Agent' | 'Shell' | 'Tools'>('Agent')
  const [shell, setShell] = useState(false)
  const [notice, setNotice] = useState('')
  const noticePhase = useNoticeExpiry(notice, () => setNotice(''))
  const [sending, setSending] = useState(false)
  const responses = useNexusStore(useShallow(s => tab === 'Shell' ? [] : s.agentResponses.filter(row => row.agentId === agent.id).slice(0, 60)))
  const busy = useNexusStore(s => s.busyAgentIds.includes(agent.id))
  const history = responses.slice().reverse().map(row => ({
    row, tools: buildWorkParts(row.activity || []).flatMap(part => part.kind === 'group' ? part.group.items : []),
  })).filter(entry => tab === 'Agent' || entry.tools.length)
  const thread = useRef(crypto.randomUUID())
  useEffect(() => {
    follow.current = true
    if (tab === 'Agent') input.current?.focus({ preventScroll: true })
  }, [tab])
  useEffect(() => {
    if (follow.current && output.current) output.current.scrollTop = output.current.scrollHeight
  }, [responses, tab])
  async function submit(event: FormEvent) {
    event.preventDefault()
    const field = input.current
    const text = field?.value.trim()
    if (!field || !text || sending) return
    setSending(true)
    setNotice('')
    try {
      await useNexusStore.getState().sendPromptToAgent(agent.id, text, undefined, 'chat:' + thread.current + ':' + crypto.randomUUID(), text, () => {
        field.value = ''
        follow.current = true
        setSending(false)
      })
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Unable to send request') }
    finally { setSending(false) }
  }
  return (
    <section className="agent-tty" role="region" aria-label={agent.name + ' terminal'}
      onKeyDown={event => {
        event.stopPropagation()
        if (event.key === 'Escape' && tab !== 'Shell') close()
      }}>
      <header>
        <strong title={agent.name}>{agent.name}</strong>
        {(['Agent','Shell','Tools'] as const).map(name => <button type="button" key={name} aria-pressed={tab === name}
          onClick={() => { switchTab(name); if (name === 'Shell') setShell(true) }}>{name}</button>)}
        <button type="button" onClick={settings} title="Agent settings" aria-label="Agent settings"><GearSixIcon size={15} /></button>
        <button type="button" onClick={close} title="End the shell and flip back" aria-label="Flip back"><ArrowUUpLeftIcon size={15} /></button>
      </header>
      <div className="agent-tty-pane" hidden={tab === 'Shell'}>
        <div className="agent-tty-status">{agent.workspace || 'Agent workspace'} · {agent.effectiveModel?.primary || agent.model?.primary || 'Default model'}</div>
        <div className="agent-tty-history" ref={output} tabIndex={0} onScroll={e => {
          const el = e.currentTarget
          follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 36
        }}>
          {!history.length && <p>{tab === 'Tools' ? 'No recorded calls yet.' : 'Ready for a task.'}</p>}
          {history.map(({ row, tools }) => <article key={row.id}>
              <strong>{'> '}{row.prompt}</strong>
              {tools.map(step => <details className="agent-tty-event" key={step.id}>
                <summary>{step.outcome} · {applyDiagnosticRedactions(step.command || step.target || step.action)}</summary>
                {applyDiagnosticRedactions([new Date(step.timestamp).toLocaleTimeString(), step.label, step.input, step.output].filter(Boolean).join('\n'))}
                {step.truncated && ' …'}
              </details>)}
              {tab === 'Agent' && <p>{row.response}{row.streaming ? ' ▌' : ''}</p>}
            </article>)}
        </div>
        {notice && <p data-notice-phase={noticePhase} role="alert">{notice}</p>}
        {tab === 'Agent' && <form onSubmit={submit}><span>›</span>
          <textarea ref={input} rows={1} aria-label={'Task for ' + agent.name} placeholder="Ask the agent…" readOnly={sending}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form?.requestSubmit() } }} />
          {busy && <button type="button" onClick={() => useNexusStore.getState().stopActiveAgentRuns([agent.id])}>Stop</button>}
          <button type="submit" disabled={sending}>{busy ? 'Queue' : 'Send'}</button>
        </form>}
      </div>
      <div className="agent-tty-pane" hidden={tab !== 'Shell'}>{shell && <LocalShell agentId={agent.id} visible={tab === 'Shell'} />}</div>
    </section>
  )
}
