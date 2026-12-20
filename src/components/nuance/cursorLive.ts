import { readAgentFullAccess } from '../../api/agentToolAccess'
import { useNexusStore } from '../../store/nexusStore'
import type { CursorAgentSettings } from '../settings/cursorAgentSettings'
import type { NuanceCall } from './live'
import { scheduleTask } from './schedule'
import type { Proposal } from './worker'

type Control = { session: number; action: string; key?: string }

// Media, credentials and model access stay in the trusted renderer. The isolated
// pointer window only receives a thumbnail, captions and review controls.
export class CursorLive {
  private session = -1
  private closedThrough = -1
  private call?: NuanceCall
  private connecting?: Promise<NuanceCall>
  private reviews = new Map<string, Proposal>()
  private frames?: number
  private cancel?: () => void

  private update = (data: Record<string, unknown>) => {
    window.automniaDesktop?.quickAgentRuntime?.live(this.session, data)
  }

  close() {
    this.closedThrough = Math.max(this.closedThrough, this.session)
    this.reset()
  }

  private reset() {
    clearInterval(this.frames)
    this.frames = undefined
    this.reviews.clear()
    this.cancel?.()
    this.cancel = undefined
    this.connecting = undefined
    const call = this.call
    this.call = undefined
    call?.close()
  }

  async control({ session, action, key }: Control, settings: CursorAgentSettings) {
    if (action === 'close') {
      this.closedThrough = Math.max(this.closedThrough, session)
      if (this.session === session) this.close()
      return
    }
    try {
      if (action === 'start') { await this.open(session, settings); return }
      if (session !== this.session || !this.call) return
      if (action === 'mic') await this.call.toggle('microphone')
      if (action === 'sound') await this.call.enableSound()
      if (action === 'interrupt') await this.call.interrupt()
      if (key && (action === 'approve' || action === 'decline')) {
        const proposal = this.reviews.get(key)
        this.reviews.delete(key)
        proposal?.resolve(action === 'approve')
      }
    } catch {
      if (session === this.session && action !== 'start') this.update({ status: 'Check audio permissions and Nuance microphone settings.' })
    }
  }

  open(session: number, settings: CursorAgentSettings): Promise<NuanceCall> {
    if (session < this.session || session <= this.closedThrough || !settings.enabled || !settings.nuanceMode || settings.nuanceMode === 'chat') {
      return Promise.reject(new Error('Reopen Cursor Agent to start Nuance.'))
    }
    if (this.session === session && this.connecting) return this.connecting
    // A failed or ended call can be restarted in the same open popup.
    // Only a different popup or an explicit close retires the session.
    if (session !== this.session) this.close()
    this.session = session
    this.update({ status: 'Connecting to Nuance…', connecting: true })
    const attempt = this.connect(session, settings)
    this.connecting = attempt
    void attempt.catch(() => {
      if (this.connecting === attempt) {
        this.reset()
        this.update({ ended: true, status: 'Nuance unavailable. Check Agent settings.' })
      }
    })
    return attempt
  }

  private async connect(session: number, settings: CursorAgentSettings) {
    const { NuanceCall } = await import('./live')
    const desktop = window.automniaDesktop?.nuance
    const { agents } = useNexusStore.getState()
    const agent = agents.find(a => a.id === settings.agentId)
    if (session !== this.session || session <= this.closedThrough || !desktop || !agent) throw new Error('Nuance unavailable.')
    const video = document.createElement('video')
    video.muted = video.autoplay = video.playsInline = true
    const audio = new Audio()
    audio.autoplay = true
    const voiceOnly = settings.nuanceMode === 'voice'
    return new Promise<NuanceCall>((resolve, reject) => {
      this.cancel = () => reject(new Error('Call ended.'))
      const update = (data: Record<string, unknown>) => { if (this.call === call) this.update(data) }
      const call: NuanceCall = new NuanceCall(desktop, {
        video, audio, voiceOnly,
        worker: {
          coordinator: agent.id, store: useNexusStore, modelTools: true,
          ids: [], allWorkers: settings.orchestrate,
          schedule: settings.orchestrate ? scheduleTask : undefined,
          share: true, followChat: false, fullAccess: () => readAgentFullAccess(agent.id),
          progress: row => update({ status: row.name + ' · ' + (row.detail || row.state), answer: row.result }),
          review: proposals => {
            if (this.call !== call) return
            const previous = new Map([...this.reviews].map(([key, proposal]) => [proposal, key]))
            this.reviews.clear()
            update({ reviews: proposals.map(p => {
              const key = previous.get(p) || crypto.randomUUID()
              this.reviews.set(key, p)
              return { key, name: p.name, id: p.id, task: p.task }
            }) })
          },
        },
        status: status => update({ status }), caption: caption => update({ caption }),
        hardware: mic => update({ mic }), soundBlocked: blocked => update({ blocked }),
        ready: () => {
          if (this.call !== call) return
          update({ ready: true, status: 'Live · Automnia Nuance' })
          if (!voiceOnly && this.frames === undefined) {
            let lastTime = -1
            const canvas = document.createElement('canvas')
            canvas.width = canvas.height = 200
            const ctx = canvas.getContext('2d')
            this.frames = window.setInterval(() => {
              const side = Math.min(video.videoWidth, video.videoHeight)
              if (this.call !== call || !side || !ctx || video.readyState < 2 || video.currentTime === lastTime) return
              lastTime = video.currentTime
              ctx.drawImage(video, (video.videoWidth - side) / 2, (video.videoHeight - side) / 2, side, side, 0, 0, 200, 200)
              update({ frame: canvas.toDataURL('image/jpeg', 0.78) })
            }, 83)
          }
          resolve(call)
        },
        ended: status => {
          if (this.call !== call) return
          update({ ended: true, status })
          this.call = undefined
          this.cancel = undefined
          this.connecting = undefined
          clearInterval(this.frames)
          this.frames = undefined
          this.reviews.clear()
          reject(new Error(status))
        },
      })
      this.call = call
      void call.start(agent.id, agent.name).catch(reject)
    })
  }
}
