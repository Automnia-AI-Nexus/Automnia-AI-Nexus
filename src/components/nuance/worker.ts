import type { AgentResponse } from '../../types/nexus'
import { cardActivityStatus } from '../../store/agentActivitySelector'
import { commandConsoleSessionKey } from '../../store/commandConsoleState'
import { redactDiagnosticText } from '../../utils/diagnosticRedaction'

type Agent = { id: string; name: string; className: string }
type Store = {
  getState(): {
    agents: Agent[]
    agentResponses: AgentResponse[]
    sendPromptToAgent: (agent: string, prompt: string, attachments: undefined, turn: string, visible: string, admitted: () => void, signal: AbortSignal) => Promise<void>
  }
  subscribe(listener: () => void): () => void
}
export type Proposal = { id: string; name: string; task: string; resolve: (approved: boolean) => void }
export type Report = { id: string; name: string; state: string; detail?: string; result?: string }
export type WorkerView = {
  coordinator: string
  ids: string[]
  store: Store
  share: boolean
  followChat: boolean
  fullAccess: () => Promise<boolean>
  review: (proposals: Proposal[]) => void
  progress: (report: Report) => void
}

const sensitive = /\b(?:nk_|st_|sk-|ghp_|xox[baprs]-)[\w-]{8,}|\bBearer\s+\S+|-----BEGIN [^-]*PRIVATE KEY|\b(?:password|secret|api[_ -]?key)\s*[:=]/i
const normalize = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ')
// The queue briefly marks a row complete before Agent Chat starts its real
// response under the same ID. That handoff is never the worker's answer.
const released = (r: AgentResponse) => r.transport === 'command-console-queue' && r.ok && r.progressLabel === 'Released'
export function eligibleWorker(agent: Agent, coordinator: string) {
  return agent.id !== coordinator && agent.className !== 'Nuance Labs'
}

type Assignment = { turn: string; controller: AbortController; responseId?: string }
type State = Omit<Report, 'id' | 'name'>

export class WorkerTeam {
  private view: WorkerView
  private notify: (report: Report, final: boolean) => void
  private allowed: Set<string>
  private checking = new Set<string>()
  private pending = new Map<string, Proposal>()
  private jobs = new Map<string, Assignment>()
  private lastTask = new Map<string, { text: string; at: number }>()
  private reports = new Map<string, Report>()
  private watched = new Set<string>()
  private finished = new Set<string>()
  private lastActivity = new Map<string, string>()
  private lastSpoken = new Map<string, number>()
  private closed = false
  private unsubscribe?: () => void
  private startedAt = Date.now()

  constructor(view: WorkerView, notify: (report: Report, final: boolean) => void) {
    this.view = view
    this.notify = notify
    this.allowed = new Set(view.ids)
    // Capture in-flight chat turns before Nuance connects. Never replay history.
    for (const response of view.store.getState().agentResponses) {
      if ((response.streaming || released(response)) && this.chatTurn(response)) this.watched.add(response.id)
      else if (!response.streaming) this.finished.add(response.id)
    }
  }

  private roster() {
    return this.view.store.getState().agents.filter(a => this.allowed.has(a.id) && eligibleWorker(a, this.view.coordinator))
  }

  private chatTurn(r: AgentResponse) {
    return this.view.followChat && (this.allowed.has(r.agentId) || r.agentId === this.view.coordinator)
      && (r.sessionKey === commandConsoleSessionKey(r.agentId) || r.transport === 'command-console-queue')
  }

  start() {
    if (this.closed || this.unsubscribe) return
    this.unsubscribe = this.view.store.subscribe(() => this.observe())
    this.observe()
  }

  private publish(agent: Agent, data: State, final = false) {
    if (this.closed) return
    const report = { id: agent.id, name: agent.name.slice(0, 80), ...data }
    this.reports.set(agent.id, report)
    this.view.progress(report)
    if (!final && (data.state === 'Submitting' || Date.now() - (this.lastSpoken.get(agent.id) || 0) < 12000)) return
    this.lastSpoken.set(agent.id, Date.now())
    this.notify(report, final)
  }

  private observe() {
    if (this.closed) return
    const { agents, agentResponses } = this.view.store.getState()
    if (!this.view.followChat && !this.jobs.size) return
    for (const r of agentResponses) {
      if (this.finished.has(r.id)) continue
      const job = this.jobs.get(r.agentId)
      const ours = job && (job.turn === r.userTurnId || job.responseId === r.id)
      if (ours) job.responseId = r.id
      else if (!this.watched.has(r.id)) {
        if (!this.chatTurn(r) || (!r.streaming && !(Date.parse(r.timestamp) >= this.startedAt))) continue
        this.watched.add(r.id)
      }
      const agent = agents.find(a => a.id === r.agentId)
      if (!agent) continue
      if (released(r)) continue
      if (r.streaming) {
        const activity = cardActivityStatus(r)
        const state = activity.kind === 'queued' ? 'Queued' : activity.kind === 'approval' ? 'Needs approval in Automnia' : 'Working'
        const detail = state === 'Working' ? activity.label : undefined
        const key = state + detail
        if (this.lastActivity.get(r.id) === key) continue
        this.lastActivity.set(r.id, key)
        this.publish(agent, { state, detail }, activity.kind === 'approval')
        continue
      }
      this.finished.add(r.id)
      this.watched.delete(r.id)
      this.lastActivity.delete(r.id)
      if (ours) this.jobs.delete(agent.id)
      if (!r.ok) {
        this.publish(agent, { state: 'Stopped or failed', detail: 'See Agent Chat' }, true)
        continue
      }
      const answer = r.response.trim()
      const result = this.view.share && answer && !sensitive.test(answer) ? redactDiagnosticText(answer, 1200) : undefined
      this.publish(agent, { state: 'Replied', detail: result ? undefined : 'Answer kept in Agent Chat', result }, true)
    }
    for (const [id, job] of this.jobs) {
      const agent = agents.find(a => a.id === id)
      if (!agent || (job.responseId && !agentResponses.some(r => r.id === job.responseId))) {
        this.jobs.delete(id)
        if (agent) this.publish(agent, { state: 'Task no longer visible in Agent Chat' }, true)
      }
    }
  }

  private review(agent: Agent, task: string) {
    return new Promise<boolean>(resolve => {
      const proposal: Proposal = { id: agent.id, name: agent.name, task, resolve: approved => {
        if (this.pending.get(agent.id) !== proposal) return
        clearTimeout(timer)
        this.pending.delete(agent.id)
        this.view.review([...this.pending.values()])
        resolve(approved)
      } }
      const timer = setTimeout(() => proposal.resolve(false), 45000)
      this.pending.set(agent.id, proposal)
      this.view.review([...this.pending.values()])
    })
  }

  async run(name: string, json: string) {
    if (this.closed) return { state: 'Disconnected' }
    const roster = this.roster()
    if (name === 'list_workers') return { workers: roster.map(({ id, name }) => ({ id, name })) }
    if (name !== 'delegate_task' && name !== 'get_task_status') return { state: 'Unknown tool' }
    let target = '', task = ''
    try {
      const args = JSON.parse(json)
      if (!args || Array.isArray(args) || typeof args !== 'object' ||
          Object.keys(args).some(k => k !== 'agent' && k !== 'task') ||
          (args.agent !== undefined && typeof args.agent !== 'string')) throw new Error()
      target = normalize(args.agent || '')
      if (typeof args.task === 'string') task = args.task.trim()
    } catch { return { state: 'Invalid assignment arguments' } }
    if (name === 'get_task_status' && !target) {
      return { updates: [...this.reports.values()].map(({ id, name, state, detail }) => ({ id, name, state, detail })), awaitingApproval: [...this.pending.keys()] }
    }
    const byId = roster.find(a => normalize(a.id) === target)
    const exact = byId ? [byId] : roster.filter(a => normalize(a.name) === target)
    const matches = !target ? roster : exact.length ? exact : roster.filter(a => normalize(a.name).split(' ')[0] === target)
    if (matches.length !== 1) return { state: 'Specify a unique worker ID from list_workers. Ask if unclear.' }
    const agent = matches[0]
    const id = agent.id
    if (name === 'get_task_status') return this.pending.has(id) ? { state: 'Waiting for confirmation' } : this.reports.get(id) || { state: 'No current assignment' }
    if (!task || task.length > 1500 || sensitive.test(task) || task.startsWith('/') || /[\u0000-\u0008\u202a-\u202e\u2066-\u2069]/.test(task)) {
      return { state: 'Rejected. Ask for a clear task without commands or secrets.' }
    }
    if (this.checking.has(id) || this.jobs.has(id)) return { id, state: 'Already assigned. Do not resubmit.' }
    const previous = this.lastTask.get(id)
    if (previous?.text === normalize(task) && Date.now() - previous.at < 30000) return this.reports.get(id) || { state: 'Already assigned' }
    this.checking.add(id)
    try {
      // Recheck the coordinator's persisted mode for every handoff. This grants
      // no new permissions to the worker, whose normal Agent Chat policy applies.
      const automatic = await this.view.fullAccess().catch(() => false)
      if (this.closed) return { state: 'Disconnected' }
      if (!automatic && !await this.review(agent, task)) return { id, state: 'Not approved. Do not retry.' }
      if (this.closed || !this.roster().some(a => a.id === id)) return { state: 'Worker unavailable' }
      return await this.dispatch(agent, task)
    } finally { this.checking.delete(id) }
  }

  private dispatch(agent: Agent, task: string) {
    const id = agent.id
    const job = { turn: crypto.randomUUID(), controller: new AbortController() }
    this.jobs.set(id, job)
    this.lastTask.set(id, { text: normalize(task), at: Date.now() })
    this.lastSpoken.set(id, Date.now())
    this.publish(agent, { state: 'Submitting' })
    return new Promise<State & { id: string }>(resolve => {
      let admitted = false
      const signal = job.controller.signal
      const fail = () => {
        clearTimeout(timer)
        if (this.jobs.get(id) !== job) return
        this.jobs.delete(id)
        this.lastTask.delete(id)
        const failure = { id, state: 'Worker request failed. Check Agent Chat.' }
        this.publish(agent, failure, true)
        resolve(failure)
      }
      const timer = setTimeout(() => { fail(); job.controller.abort() }, 15000)
      signal.addEventListener('abort', () => {
        clearTimeout(timer)
        resolve({ id, state: 'Admission cancelled' })
      }, { once: true })
      const admit = () => {
        clearTimeout(timer)
        admitted = true
        if (this.jobs.get(id) === job && this.reports.get(id)?.state === 'Submitting') this.publish(agent, { state: 'Accepted' })
        this.observe()
        resolve({ id, state: 'Accepted. Updates will arrive automatically.' })
      }
      void this.view.store.getState().sendPromptToAgent(id, task, undefined, job.turn, task, admit, signal)
        .then(() => { if (!admitted) fail(); else this.observe() }, fail)
    })
  }

  close() {
    this.closed = true
    this.unsubscribe?.()
    for (const proposal of this.pending.values()) proposal.resolve(false)
    for (const job of this.jobs.values()) job.controller.abort()
    this.jobs.clear()
  }
}
