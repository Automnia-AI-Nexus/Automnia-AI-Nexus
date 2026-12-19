import { useEffect, useState } from 'react'

export type LiveProfile = {
  personaId: string
  style: 'custom' | 'assistant' | 'creative' | 'practice'
  expressiveness: number
  prompt: string
  microphone: boolean
  camera: boolean
}
export type LiveSetup = LiveProfile & { apiKey: string }
export type NuanceDesktop = {
  profile(id: string): Promise<LiveProfile | null>
  save(id: string, options: LiveSetup): Promise<LiveProfile>
  forget(id: string): Promise<void>
  start(id: string, name: string, delegate: boolean | 'solo'): Promise<LiveProfile & { token: string; ticket: string }>
  end(ticket: string): Promise<void>
  target?(ticket: string, target: string): Promise<boolean>
  camera(ticket: string): Promise<boolean>
  open(page: 'keys' | 'emma'): Promise<void>
}
export const blankSetup = (): LiveSetup => ({
  personaId: 'mira', style: 'custom', expressiveness: 1,
  apiKey: '', microphone: false, camera: false,
  prompt: 'Help me research, plan and complete tasks. Use the tools connected to this call. Ask only for missing essentials. Give me the takeaway when results are ready, and leave room for me to speak.',
})

export function characterLabel(id = 'mira') {
  return id === 'mira' ? 'Mira' : id || 'Nuance character'
}

export function liveError(error: unknown) {
  return error instanceof Error ? error.message.replace(/^.*?Error: /, '').replace(/nk_\S+|st_\S+/g, '[hidden]') : 'Nuance Labs is unavailable.'
}

export function updateProfile(id: string) {
  window.dispatchEvent(new CustomEvent('automnia:nuance-profile', { detail: id }))
}

export function useLiveProfile(id: string, className: string) {
  const [result, set] = useState<{ id: string; profile?: LiveProfile | null; error?: string }>()
  useEffect(() => {
    const service = window.automniaDesktop?.nuance
    if (!service || !id) return
    let revision = 0
    function load(event?: Event) {
      if (event && (event as CustomEvent).detail !== id) return
      const current = ++revision
      void service!.profile(id).then(profile => {
        if (revision === current) set({ id, profile })
      }, error => {
        if (revision === current) set({ id, error: liveError(error) })
      })
    }
    load()
    window.addEventListener('automnia:nuance-profile', load)
    return () => { revision++; window.removeEventListener('automnia:nuance-profile', load) }
  }, [id])
  const data = result?.id === id ? result : undefined
  return { enabled: className === 'Nuance Labs' || Boolean(data?.profile), ...data }
}
