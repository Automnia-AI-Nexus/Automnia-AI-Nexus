import type { AgentResponse } from '../../types/nexus'
import { cardActivityStatus } from '../../store/agentActivitySelector'
import { redactDiagnosticText } from '../../utils/diagnosticRedaction'

type Store = {
  getState(): {
    agents: { id: string; className: string }[]
    agentResponses: AgentResponse[]
    sendPromptToAgent: (agent: string, prompt: string, attachments: undefined, turn: string, visible: string, admitted: () => void, signal: AbortSignal) => Promise<void>
  }
  subscribe(listener: () => void): () => void
}
export type Proposal = { task: string; resolve: (approved: boolean) => void }
export type WorkerView = {
  id: string
  followId?: string
  store: Store
  share: boolean
  review: (proposal: Proposal | null) => void
  progress: (text: string) => void
}

type Report = { state: string; detail?: string; result?: string }
const sensitive = /\b(?:nk_|st_|sk-|ghp_|xox[baprs]-)[\w-]{8,}|\bBearer\s+\S+|-----BEGIN [^-]*PRIVATE KEY|\b(?:password|secret|api[_ -]?key)\s*[:=]/i

// Scope each subscription to a single assigned or explicitly selected turn.
export class WorkerLink {
  private view: WorkerView
  private notify: (report: Report) => void
  private turn = ''
  private existingId = ''
  private lastAssignment = ''
  private lastAssignedAt = 0
  private report: Report = { state: 'No tasks assigned during this call' }
  private unsubscribe?: () => void
  private pending?: Proposal
  private admission?: AbortController
  private lastSpoken = 0
  private closed = false
  private busy = false

  constructor(view: WorkerView, notify: (report: Report) => void) {
    this.view = view
    this.notify = notify
  }

  followSelected() {
    if (!this.view.followId || this.closed || this.busy) return
    this.existingId = this.view.followId
    this.busy = true
    this.unsubscribe = this.view.store.subscribe(() => this.observe())
    this.observe()
  }

  private update(report: Report, priority = false) {
    if (this.closed || (report.state === this.report.state && report.detail === this.report.detail && !priority)) return
    this.report = report
    this.view.progress([report.state, report.detail].filter(Boolean).join(' · '))
    if (!priority && Date.now() - this.lastSpoken < 12000) return
    this.lastSpoken = Date.now()
    this.notify(report)
  }

  private finish(report: Report) {
    this.unsubscribe?.()
    this.unsubscribe = undefined
    this.busy = false
    this.update(report, true)
  }

  private observe() {
    if (this.closed || !this.busy) return
    const { agentResponses, agents } = this.view.store.getState()
    const response = agentResponses.find(r => r.agentId === this.view.id &&
      (this.existingId ? r.id === this.existingId : r.userTurnId === this.turn))
    if (!response) {
      if (this.existingId || !agents.some(agent => agent.id === this.view.id)) this.finish({ state: 'Task no longer visible in Agent Chat' })
      return
    }
    if (response.streaming) {
      const activity = cardActivityStatus(response)
      const state = activity.kind === 'queued' ? 'Queued' : activity.kind === 'approval' ? 'Needs approval in Automnia' : 'Working'
      const detail = activity.kind === 'working' || activity.kind === 'reply' ? activity.label : undefined
      this.update({ state, detail }, activity.kind === 'approval' && state !== this.report.state)
      return
    }
    if (!response.ok) {
      this.finish({ state: 'Stopped or failed. See Agent Chat.' })
      return
    }
    const answer = response.response.trim()
    const result = this.view.share && answer && !sensitive.test(answer)
      ? redactDiagnosticText(answer, 850) : undefined
    this.finish({ state: 'Worker replied', detail: result ? 'Review the full answer in Agent Chat' : 'Answer kept in Agent Chat', result })
  }

  private review(task: string) {
    return new Promise<boolean>(resolve => {
      const proposal: Proposal = { task, resolve: approved => {
        if (this.pending !== proposal) return
        clearTimeout(timer)
        this.pending = undefined
        this.view.review(null)
        resolve(approved)
      } }
      const timer = window.setTimeout(() => proposal.resolve(false), 45000)
      this.pending = proposal
      this.view.review(proposal)
    })
  }

  async run(name: string, json: string): Promise<Report> {
    if (this.closed) return { state: 'Disconnected' }
    if (name === 'get_task_status') return this.pending ? { state: 'Waiting for local confirmation' } : this.report
    if (name !== 'delegate_task') return { state: 'Unknown tool' }
    if (this.pending || this.busy) return { state: 'Assignment in progress. Wait for updates, do not resubmit.' }
    let task = ''
    try {
      const args = JSON.parse(json)
      if (typeof args.task === 'string' && Object.keys(args).length === 1) task = args.task.trim()
    } catch { /* invalid tool input */ }
    if (!task || task.length > 1500 || sensitive.test(task) || task.startsWith('/') || /[\u0000-\u0008\u202a-\u202e\u2066-\u2069]/.test(task)) {
      return { state: 'Rejected. Ask for a shorter, clear task without commands or secrets.' }
    }
    const normalized = task.toLowerCase().replace(/\s+/g, ' ')
    if (normalized === this.lastAssignment && Date.now() - this.lastAssignedAt < 30000) return this.report
    if (!await this.review(task) || this.closed) return { state: 'Not approved. Do not retry.' }
    const store = this.view.store
    const worker = store.getState().agents.find(a => a.id === this.view.id)
    if (!worker || worker.className === 'Nuance Labs') return { state: 'Worker unavailable' }
    const turn = this.turn = crypto.randomUUID()
    this.existingId = ''
    this.lastAssignment = normalized
    this.lastAssignedAt = Date.now()
    this.busy = true
    this.lastSpoken = Date.now()
    this.report = { state: 'Submitting' }
    this.view.progress('Submitting')
    const ctrl = this.admission = new AbortController()
    this.unsubscribe = store.subscribe(() => this.observe())
    return new Promise(resolve => {
      let accepted = false
      const timer = window.setTimeout(() => { ctrl.abort(); fail() }, 15000)
      const fail = () => {
        if (this.closed || this.turn !== turn || !this.busy) return
        clearTimeout(timer)
        this.finish({ state: 'Could not complete the worker request. Check Agent Chat.' })
        resolve(this.report)
      }
      const admit = () => {
        clearTimeout(timer)
        accepted = true
        if (this.busy && !this.closed && this.turn === turn) {
          if (this.report.state === 'Submitting') this.update({ state: 'Accepted' })
          this.observe()
        }
        resolve(this.report)
      }
      ctrl.signal.addEventListener('abort', () => {
        clearTimeout(timer)
        resolve({ state: 'Admission cancelled' })
      }, { once: true })
      void store.getState().sendPromptToAgent(worker.id, task, undefined, turn, task, admit, ctrl.signal)
        .then(() => { if (!accepted) fail(); else if (this.turn === turn) this.observe() }, fail)
    })
  }

  close() {
    this.closed = true
    this.pending?.resolve(false)
    this.unsubscribe?.()
    this.admission?.abort()
  }
}
