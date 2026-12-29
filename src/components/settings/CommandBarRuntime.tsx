import { useEffect, useState } from 'react'
import { useNexusStore } from '../../store/nexusStore'
import { barKey, readBar, barTarget, openBarChat, takeBarChat } from './commandBar'
import { readUiSettings, UI_SETTINGS_APPLIED_EVENT } from './uiSettings'
import { readSpeechSettings, SPEECH_SETTINGS_CHANGED_EVENT } from '../../speech/speechSettings'
import { cancelRecoverableAgentTurn } from '../../api/agentTurns'

export function CommandBarRuntime() {
  const [pref, setPref] = useState(readBar)
  const name = useNexusStore(s => pref.enabled ? s.agents.find(a => a.id === pref.agentId)?.name : undefined)
  useEffect(() => {
    const change = () => setPref(readBar())
    window.addEventListener(barKey, change)
    return () => window.removeEventListener(barKey, change)
  }, [])
  useEffect(() => {
    const bridge = window.automniaDesktop?.commandBar
    if (!bridge || !name || !pref.enabled) return
    const id = pref.agentId
    let disposed = false, sending = false
    let status = '', voice = '', ack: number | undefined, accepted = false
    let transcript: { text: string; target: string; id: string } | undefined
    let recording: AbortController | undefined
    let finish: (() => void) | undefined
    let settings = readUiSettings(), microphone = readSpeechSettings().microphoneEnabled !== false
    const target = () => {
      const s = useNexusStore.getState()
      return barTarget(id, s.agentResponses, s.busyAgentIds)
    }
    let previous = '', lastTarget = ''
    let lastTurn = target().row?.userTurnId
    const admission = new AbortController()
    function publish() {
      if (disposed) return
      const t = target()
      const next = { ...settings, agentId: id, name, microphone, voice, recording: !!finish, ack, accepted, transcript,
        status: t.status || status, target: t.target, blocked: t.blocked || sending }
      const key = JSON.stringify(next)
      if (previous !== key) bridge?.update(next)
      previous = key
    }
    function discard() {
      recording?.abort()
      recording = finish = undefined
      voice = ''
      publish()
    }
    function sync() {
      settings = readUiSettings()
      microphone = readSpeechSettings().microphoneEnabled !== false
      if (!microphone) discard()
      publish()
    }
    const unsubscribe = useNexusStore.subscribe((s, old) => {
      if (s.agentResponses === old.agentResponses && s.busyAgentIds === old.busyAgentIds) return
      const t = target()
      if (t.row && lastTarget !== t.target) status = ''
      else if (!t.row && lastTarget) {
        const last = s.agentResponses.find(r => r.id === lastTarget)
        status = last?.ok ? 'Done · Open Agent Chat' : 'Check Agent Chat'
      }
      if (t.row) lastTurn = t.row.userTurnId
      lastTarget = t.target
      publish()
    })
    async function submit(text: string, expected: string, serial?: number) {
      if (sending || !text || disposed) return
      sending = true
      accepted = false
      ack = undefined
      transcript = undefined
      status = 'Sending…'
      publish()
      try {
        const t = target()
        if (t.blocked || expected !== t.target) throw new Error('Task changed · Check Agent Chat before sending')
        const s = useNexusStore.getState()
        if (t.row) {
          await s.steerChat([t.row], text)
          status = 'Direction sent to ' + name
        } else {
          const turn = 'chat:' + crypto.randomUUID() + ':' + crypto.randomUUID()
          lastTurn = turn
          await new Promise<void>((resolve, reject) => {
            void s.sendPromptToAgent(id, text, undefined, turn, text, resolve, admission.signal).catch(error => {
              reject(error)
              if (!disposed) { status = 'Could not start · Check Agent Chat'; publish() }
            })
          })
          status = target().row ? '' : name + ' · Starting…'
        }
        accepted = true
      } catch (e) {
        status = e instanceof Error ? e.message : 'Check Agent Chat before retrying'
        if (!serial) transcript = { id: crypto.randomUUID(), text, target: expected }
      } finally {
        ack = serial
        sending = false
        publish()
      }
    }
    lastTarget = target().target
    const off = bridge.listen(async input => {
      if (input.kind === 'hide' || input.kind === 'discard') return discard()
      if (input.agentId !== id || disposed) return
      if (input.kind === 'open') return openBarChat(id, lastTurn)
      if (input.kind === 'stop') {
        discard()
        const t = target()
        if (!t.row || input.target !== t.target) return
        status = 'Stopping…'
        publish()
        const result = await cancelRecoverableAgentTurn(t.target)
        status = result.ok && result.data.stopped ? 'Stopped' : 'Stop unconfirmed · Check Agent Chat'
        publish()
        return
      }
      if (input.kind === 'send' && !recording) return submit(input.text?.trim() || '', input.target, input.serial)
      if (input.kind !== 'voice' || sending || !microphone) return
      if (recording) return finish?.()
      const controller = recording = new AbortController()
      status = ''
      try {
        const { commandVoice } = await import('./commandVoice')
        controller.signal.throwIfAborted()
        const text = await commandVoice(controller.signal, (label, stop) => { voice = label; finish = stop; publish() })
        controller.signal.throwIfAborted()
        if (!text) throw new Error('No speech detected · Try again')
        if (text.length > 8000) throw new Error('Voice command too long · Try a shorter command')
        voice = ''
        recording = finish = undefined
        if (pref.autoSend) await submit(text, input.target)
        else transcript = { text, target: input.target, id: crypto.randomUUID() }
      } catch (e) {
        if (!controller.signal.aborted) status = e instanceof Error ? e.message : 'Microphone unavailable'
      } finally {
        if (!controller.signal.aborted) discard()
      }
    })
    window.addEventListener(UI_SETTINGS_APPLIED_EVENT, sync)
    window.addEventListener(SPEECH_SETTINGS_CHANGED_EVENT, sync)
    publish()
    return () => {
      disposed = true
      admission.abort()
      takeBarChat()
      discard()
      unsubscribe()
      off()
      window.removeEventListener(UI_SETTINGS_APPLIED_EVENT, sync)
      window.removeEventListener(SPEECH_SETTINGS_CHANGED_EVENT, sync)
      bridge.update(null)
    }
  }, [pref, name])
  return null
}
