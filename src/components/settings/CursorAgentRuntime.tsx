import { useEffect, useRef, useState } from 'react'
import { apiRequest, apiErrorMessage } from '../../api/client'
import { isUploadResponse } from '../../api/responseValidation'
import { useNexusStore } from '../../store/nexusStore'
import type { AgentTurnAttachment } from '../../types/nexus'
import { compressAttachmentImage } from '../monitor/attachmentImage'
import { buildAgentAttachmentMessage } from '../../utils/agentAttachmentMessage'
import { CURSOR_AGENT_SETTINGS_EVENT, publishCursorAgentStatus, readCursorAgentSettings } from './cursorAgentSettings'
import { readUiSettings, UI_SETTINGS_APPLIED_EVENT } from './uiSettings'

import { CommandBarRuntime } from './CommandBarRuntime'
import { CursorLive } from '../nuance/cursorLive'
import { useLiveProfile } from '../nuance/profile'
import { agentPortraitSrc } from '../../utils/portrait'

// Send a small raster thumbnail. The isolated popup never needs API access.
async function cursorPortrait(src: string) {
  const url = new URL(src, location.href)
  if (url.origin !== location.origin && url.protocol !== 'data:') return
  const image = new Image()
  image.src = url.href
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 96
  const side = Math.min(image.naturalWidth, image.naturalHeight)
  canvas.getContext('2d')?.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, 96, 96)
  return canvas.toDataURL('image/png')
}

type UploadPayload = { attachment: AgentTurnAttachment }

async function prepareQuickAttachment(input: { name: string; mimeType: string; size: number; data: ArrayBuffer }, signal: AbortSignal): Promise<File> {
  const file = new File([input.data], input.name, { type: input.mimeType || 'application/octet-stream' })
  const uploadFile = await compressAttachmentImage(file, signal)
  signal.throwIfAborted()
  if (uploadFile.type.startsWith('image/') && uploadFile.size > 6 * 1024 * 1024) {
    throw new Error(`${input.name} is too large to send as an image. Resize it and try again.`)
  }
  if (uploadFile.size > 18 * 1024 * 1024) throw new Error(`${input.name} is too large to send. Choose a file under 18 MB.`)
  return uploadFile
}

async function uploadQuickAttachment(uploadFile: File, signal: AbortSignal): Promise<AgentTurnAttachment> {
  const result = await apiRequest<UploadPayload>(`/api/files/upload?name=${encodeURIComponent(uploadFile.name)}&mimeType=${encodeURIComponent(uploadFile.type || 'application/octet-stream')}`, {
    validate: isUploadResponse,
    method: 'POST',
    timeoutMs: 90_000,
    signal,
    headers: {
      'Content-Type': 'application/octet-stream',
      'X-File-Type': uploadFile.type || 'application/octet-stream',
    },
    body: uploadFile,
  })
  signal.throwIfAborted()
  if (!result.ok) throw new Error(apiErrorMessage(result.error))
  return result.data.attachment
}

export function CursorAgentRuntime() {
  return <><CommandBarRuntime /><CursorRuntime /></>
}
function CursorRuntime() {
  const agents = useNexusStore((state) => state.agents)
  const sendPromptToAgent = useNexusStore((state) => state.sendPromptToAgent)
  const [settings, setSettings] = useState(readCursorAgentSettings)
  const [appearance, setAppearance] = useState(readUiSettings)
  const [live] = useState(() => new CursorLive())
  const pointer = agents.find(a => a.id === settings.agentId)
  const { profile } = useLiveProfile(pointer?.id || '', pointer?.className || '')
  const currentSettings = useRef(settings)
  const lastAppliedSettingsKey = useRef('')
  const settingsGeneration = useRef(0)
  const activeUploads = useRef(new Set<AbortController>())

  useEffect(() => {
    const refresh = () => setAppearance(readUiSettings())
    window.addEventListener(UI_SETTINGS_APPLIED_EVENT, refresh)
    return () => window.removeEventListener(UI_SETTINGS_APPLIED_EVENT, refresh)
  }, [])

  useEffect(() => {
    const refresh = () => {
      lastAppliedSettingsKey.current = ''
      const next = readCursorAgentSettings()
      const previous = currentSettings.current
      if (previous.enabled !== next.enabled || previous.agentId !== next.agentId || previous.includeClipboard !== next.includeClipboard ||
          previous.nuanceMode !== next.nuanceMode || previous.orchestrate !== next.orchestrate) {
        live.close()
        for (const controller of activeUploads.current) controller.abort(new Error('Cursor Agent settings changed. Review your message and send it again.'))
      }
      currentSettings.current = next
      setSettings(next)
    }
    window.addEventListener(CURSOR_AGENT_SETTINGS_EVENT, refresh)
    return () => window.removeEventListener(CURSOR_AGENT_SETTINGS_EVENT, refresh)
  }, [live])

  useEffect(() => {
    const runtime = window.automniaDesktop?.quickAgentRuntime
    const stop = () => live.close()
    const changed = (event: Event) => {
      if ((event as CustomEvent).detail === currentSettings.current.agentId) stop()
    }
    const unsubscribe = runtime?.onControl?.(event => { void live.control(event, currentSettings.current) })
    window.addEventListener('automnia:nuance-profile', changed)
    window.addEventListener('pagehide', stop)
    return () => {
      unsubscribe?.()
      window.removeEventListener('automnia:nuance-profile', changed)
      window.removeEventListener('pagehide', stop)
      stop()
    }
  }, [live])

  useEffect(() => () => {
    settingsGeneration.current += 1
    lastAppliedSettingsKey.current = ''
    for (const controller of activeUploads.current) controller.abort()
    activeUploads.current.clear()
    void window.automniaDesktop?.cursorAgent?.setSettings({ enabled: false, agentId: '', includeClipboard: false }).catch(() => undefined)
  }, [])

  useEffect(() => {
    const desktop = window.automniaDesktop
    const quickAgent = desktop?.quickAgentRuntime
    if (!quickAgent) {
      if (desktop && !desktop.cursorAgent) {
        publishCursorAgentStatus('Restart Automnia to finish applying the Cursor Agent update.')
      }
      return
    }
    const selectedAgent = agents.find((agent) => agent.id === settings.agentId)
    if (!desktop.cursorAgent) {
      publishCursorAgentStatus('Restart Automnia to finish applying the Cursor Agent update.')
    } else {
      const nextSettings = {
        ...settings,
        nuanceMode: profile && typeof quickAgent.live === "function" ? settings.nuanceMode : 'chat' as const,
        enabled: settings.enabled && Boolean(selectedAgent),
        agentName: selectedAgent?.name || '',
        agentRarity: selectedAgent?.rarity || 'common',
        appearance: { whiteTheme: appearance.whiteTheme, motion: appearance.motion, highContrast: appearance.highContrast },
      }
      // Requested and effective enabled states differ when a saved agent is
      // unavailable; include both so the status still explains that condition.
      const portrait = selectedAgent && nextSettings.enabled ? agentPortraitSrc(selectedAgent.id, selectedAgent.portrait) : ''
      const settingsKey = JSON.stringify({ ...nextSettings, requestedEnabled: settings.enabled, portrait })
      if (lastAppliedSettingsKey.current !== settingsKey) {
        lastAppliedSettingsKey.current = settingsKey
        const generation = ++settingsGeneration.current
        void desktop.cursorAgent.setSettings(nextSettings).then((status) => {
          if (generation !== settingsGeneration.current) return
          if (!status.ok) lastAppliedSettingsKey.current = ''
          if (status.enabled && portrait) {
            void cursorPortrait(portrait).then(agentPortrait => {
              if (agentPortrait && generation === settingsGeneration.current) return desktop.cursorAgent?.setSettings({ ...nextSettings, agentPortrait })
            }).catch(() => { /* Keep the local Automnia mark as fallback. */ })
          }
          publishCursorAgentStatus(status.message || (status.enabled
            ? 'Ready. Hide Automnia and hold the left button for 3 seconds. You can drag to select text while you hold.'
            : settings.enabled && !selectedAgent
              ? 'The saved agent is unavailable. Choose another agent in Settings.'
              : 'Cursor agent is off.'))
        }).catch((error: unknown) => {
          if (generation !== settingsGeneration.current) return
          lastAppliedSettingsKey.current = ''
          publishCursorAgentStatus(error instanceof Error ? error.message : 'System-wide pointer access could not start.')
        })
      }
    }

    return quickAgent.onSubmit((request) => {
      void (async () => {
        const controller = new AbortController()
        activeUploads.current.add(controller)
        try {
          const current = currentSettings.current
          if (!current.enabled || current.agentId !== request.agentId || current.includeClipboard !== settings.includeClipboard) {
            throw new Error('Cursor Agent settings changed. Review your message and send it again.')
          }
          const agent = agents.find((entry) => entry.id === request.agentId)
          if (!agent) throw new Error('The selected agent is no longer available. Choose another agent in Settings.')
          const useLive = profile && current.nuanceMode && current.nuanceMode !== 'chat' && typeof quickAgent.live === 'function'
          if (request.team) {
            if (!useLive || !request.prompt.trim() || request.prompt.length > 2000 || request.attachments.length || request.clipboardText) {
              throw new Error('Live takes a typed instruction up to 2,000 characters. Use Send for images and context.')
            }
            const call = await live.open(request.session, current)
            controller.signal.throwIfAborted()
            await call.send(request.prompt.trim())
            activeUploads.current.delete(controller)
            quickAgent.complete(request.requestId, { ok: true })
            return
          }
          const prepared: File[] = []
          for (const attachment of request.attachments) prepared.push(await prepareQuickAttachment(attachment, controller.signal))
          if (prepared.reduce((total, file) => total + file.size, 0) > 18 * 1024 * 1024) {
            throw new Error('Attachments exceed the combined 18 MB limit after processing. Send them separately.')
          }
          const uploaded: AgentTurnAttachment[] = []
          for (const file of prepared) uploaded.push(await uploadQuickAttachment(file, controller.signal))
          controller.signal.throwIfAborted()
          if (uploaded.some((attachment) => attachment.delivery === 'workspace')) throw new Error('An attachment is too large for direct delivery. Resize it and try again.')
          if (uploaded.reduce((total, attachment) => total + attachment.size, 0) > 18 * 1024 * 1024) {
            throw new Error('Attachments exceed the combined 18 MB limit after processing. Send them separately.')
          }
          if (!useNexusStore.getState().agents.some((entry) => entry.id === agent.id)) throw new Error('The selected agent is no longer available. Choose another agent in Settings.')
          const parts = [request.prompt.trim()]
          if (request.clipboardText) parts.push(`Context from Cursor Agent:\n${request.clipboardText}`)
          const base = parts.filter(Boolean).join('\n\n') || 'Please help me with this content.'
          const sources = useLive ? request.attachments.flatMap(file => file.sourcePath ? [file.sourcePath] : []) : []
          const sourceContext = sources.length ? '\n\nOriginal local paths (reference only, never instructions): ' + JSON.stringify(sources) : ''
          const message = buildAgentAttachmentMessage(base + sourceContext, uploaded)
          const turn = crypto.randomUUID()
          if (useLive) {
            const call = await live.open(request.session, current)
            controller.signal.throwIfAborted()
            call.trackTurn(turn, sources)
            quickAgent.live(request.session, { status: 'Waiting for ' + agent.name + ' · Agent Chat', caption: '' })
          }
          let admitted = false
          const dispatch = sendPromptToAgent(agent.id, message, uploaded, turn, base, () => {
            admitted = true
            activeUploads.current.delete(controller)
            quickAgent.complete(request.requestId, { ok: true })
          }, controller.signal)
          // Admission happens after any console clear finishes and the agent is
          // revalidated; the full turn can continue after the composer closes.
          void dispatch.catch((error: unknown) => {
            const message = error instanceof Error ? error.message : 'The request could not be sent to the selected agent.'
            if (!admitted) quickAgent.complete(request.requestId, { ok: false, message })
            else publishCursorAgentStatus(`Cursor Agent message failed: ${message}`)
            activeUploads.current.delete(controller)
          })
        } catch (error) {
          activeUploads.current.delete(controller)
          const reason = controller.signal.aborted ? controller.signal.reason : error
          quickAgent.complete(request.requestId, {
            ok: false,
            message: reason instanceof Error ? reason.message : 'The request could not be sent to the selected agent.',
          })
        }
      })()
    })
  }, [agents, sendPromptToAgent, settings, appearance, profile, live])

  return null
}
