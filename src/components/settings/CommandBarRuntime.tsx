import { recordDirection, steerPoint } from '../../store/chatDirections'
import { useEffect, useState } from 'react'
import { useNexusStore } from '../../store/nexusStore'
import { barKey, readBar, saveBar, barTarget, openBarChat, takeBarChat } from './commandBar'
import { readUiSettings, UI_SETTINGS_APPLIED_EVENT } from './uiSettings'
import { readSpeechSettings, SPEECH_SETTINGS_CHANGED_EVENT } from '../../speech/speechSettings'
import { cancelRecoverableAgentTurn } from '../../api/agentTurns'
import { apiRequest } from '../../api/client'

type Question = { id: string; expiresAtMs: number; items: { key: string; text: string; multiple: boolean; custom: boolean; options: { label: string; description?: string }[] }[] }
const questionUrl = (target: string) => '/api/openclaw/agent-turn/' + encodeURIComponent(target) + '/question'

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
    let transcript: { text: string; target: string; id: string; questionId?: string } | undefined
    let recording: AbortController | undefined
    let finish: (() => void) | undefined
    let settings = readUiSettings(), microphone = readSpeechSettings().microphoneEnabled !== false
    const target = () => {
      const s = useNexusStore.getState()
      return barTarget(id, s.agentResponses, s.busyAgentIds)
    }
    let previous = '', lastTarget = ''
    let visible = false
    let question: Question | null = null
    let confirmation: number | undefined
    let poll: number | undefined
    let check: AbortController | undefined
    function stopChecking() {
      window.clearTimeout(poll)
      check?.abort()
      check = undefined
    }
    async function checkQuestion() {
      stopChecking()
      const t = target()
      if (!visible || disposed || !t.target || t.blocked || sending) return
      const controller = check = new AbortController()
      const result = await apiRequest<{ question: Question | null }>(questionUrl(t.target), {
        method: 'POST', body: {}, signal: controller.signal, timeoutMs: 8000,
      })
      if (controller.signal.aborted || disposed || target().target !== t.target) return
      if (result.ok) question = result.data.question
      if (question && question.expiresAtMs <= Date.now()) question = null
      publish()
      poll = window.setTimeout(checkQuestion, result.ok ? 1800 : 5000)
    }
    let lastTurn = target().row?.userTurnId
    const admission = new AbortController()
    function publish() {
      if (disposed) return
      const t = target()
      const next = { ...settings, agentId: id, name, microphone, voice, recording: !!finish, ack, accepted, transcript, question,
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
      if (lastTarget !== t.target) question = null
      if (visible && (lastTarget !== t.target || (t.row?.gatewayRunId && !check))) void checkQuestion()
      if (t.row && lastTarget !== t.target) status = ''
      else if (!t.row && lastTarget) {
        const last = s.agentResponses.find(r => r.id === lastTarget)
        status = last?.ok ? 'Done · Open Agent Chat' : 'Check Agent Chat'
      }
      if (t.row) lastTurn = t.row.userTurnId
      lastTarget = t.target
      publish()
    })
    async function submit(text: string, expected: string, serial?: number, answer?: { id: string; values: string[][] }) {
      if (sending || !text || disposed) return
      stopChecking()
      window.clearTimeout(confirmation)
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
        if (answer) {
          if (!t.row || question?.id !== answer.id) throw new Error('Question changed · Check Agent Chat')
          const point = steerPoint(t.row, answer.id, new Date().toISOString())
          const result = await apiRequest<{ accepted: boolean }>(questionUrl(t.target), {
            method: 'POST', body: { answer }, timeoutMs: 18000,
          })
          if (!result.ok || !result.data.accepted) throw new Error('Answer unconfirmed · Check Agent Chat')
          question = null
          const reply = answer.values.map(values => values.join(', ')).join('\n')
          useNexusStore.setState(state => ({ agentResponses: recordDirection(state.agentResponses, t.target, reply, point) }))
          status = 'Answer sent'
        } else if (question) {
          throw new Error('Question changed · Review before sending')
        } else if (t.row) {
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
        const sent = status
        confirmation = window.setTimeout(() => {
          if (status === sent) { status = ''; publish() }
        }, 2400)
      } catch (e) {
        status = e instanceof Error ? e.message : 'Check Agent Chat before retrying'
        if (!serial) transcript = { id: crypto.randomUUID(), text, target: expected }
      } finally {
        ack = serial
        sending = false
        publish()
        void checkQuestion()
      }
    }
    lastTarget = target().target
    const off = bridge.listen(async input => {
      if (input.kind === 'hide') {
        visible = false
        stopChecking()
        question = null
        return discard()
      }
      if (input.kind === 'discard') return discard()
      if (input.agentId !== id || disposed) return
      if (input.kind === 'show') {
        visible = true
        return checkQuestion()
      }
      if (input.kind === 'disable') return saveBar({ ...readBar(), enabled: false })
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
      if (input.kind === 'send' && !recording) return submit(input.text?.trim() || '', input.target, input.serial, input.answer)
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
        if (pref.autoSend && !question && !input.questionId) await submit(text, input.target)
        else transcript = { text, target: input.target, questionId: input.questionId, id: crypto.randomUUID() }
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
      window.clearTimeout(confirmation)
      stopChecking()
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
