import { archiveWork } from './workArchive'
import type { RunStatus } from './runMetrics'
import type { AgentResponse } from '../types/nexus'
import type { TeamChoice } from './teamChat'
import { applyDiagnosticRedactions } from '../utils/diagnosticRedaction'

export type ChatThread = {
  id: string
  ids: string[]
  title: string
  updated: string
  choice?: TeamChoice | null
  customTitle?: string
  generatedTitle?: string
  unreadAgentIds?: string[]
  pinned?: boolean
  archived?: boolean
  lastRead?: string
  preview?: string
  status?: RunStatus
  replies?: number
  steps?: number
  source?: string
  members?: Record<string, string>
}

export function rosterKey(ids: string[]) {
  return JSON.stringify([...new Set(ids)].sort())
}

// The turn carries its original thread through queueing, handoffs and retries.
export function chatThreadId(turn?: string) {
  return /^chat:([0-9a-f-]{36}):/i.exec(turn || '')?.[1]
}

export function threadFor(entry: AgentResponse) {
  const recovered = entry.sessionKey?.match(/:control-center:console:([a-f0-9-]{36})(?::|$)/i)?.[1]
  return chatThreadId(entry.userTurnId) || recovered || (entry.job && entry.missionId
    ? 'mission:' + entry.missionId : 'turn:' + (entry.userTurnId || entry.id))
}

export function chatSubject(prompt: string) {
  const request = /^#*\s*my request:\s*/im.exec(prompt)
  const content = request ? prompt.slice(request.index + request[0].length) : prompt
  const text = applyDiagnosticRedactions(content.slice(0, 4000))
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/[^\s]+/gi, value => {
      try { return new URL(value).hostname } catch { return 'link' }
    })
    .replace(/^[\s#>*_-]+|[*_`]{2,}/g, '')
    .replace(/^(?:(?:hey|hello|hi|please|pls|could you|can you|would you|help me|i (?:want|need) (?:you )?to|\/new)\b[,!\s]*)+/i, '')
    .replace(/\s+/g, ' ').trim().replace(/[.?!]+$/, '')
  return text
}

export function chatTitle(prompt: string, previous?: string) {
  const text = chatSubject(prompt)
  if (!text || /^(?:ok(?:ay)?|yes|sure|thanks?(?: you)?|thank you|continue|keep going|go ahead|do it|try again|hello|helo|hi|hey)$/i.test(text)) {
    return previous || 'Quick conversation'
  }
  // Keep the subject when the next instruction only makes sense in context.
  if (previous && previous !== 'Quick conversation' && /^(?:and |also |now )?(?:make (?:it|that|this)|do (?:that|the same)|use (?:that|the other)|change (?:it|that)|go with|try (?:it|that)|add (?:it|that)|remove (?:it|that))\b/i.test(text)) return previous
  const subject = text.split(/(?<=[.?!])\s/)[0]
  const chars = Array.from(subject)
  const topic = chars.length > 68 ? chars.slice(0, 68).join('').replace(/\s+\S*$/, '') + '…' : subject
  const title = topic === topic.toUpperCase() && topic.length > 15 ? topic.toLowerCase() : topic
  return title.charAt(0).toUpperCase() + title.slice(1)
}

// Gateway recovery can supply the final answer without the original turn.
export function recoverRequest(row: AgentResponse, previous?: AgentResponse) {
  if (previous?.transport !== 'chat-checkpoint' || previous.agentId !== row.agentId) return row
  return {
    ...row, prompt: previous.prompt, userTurnId: previous.userTurnId,
    steers: row.steers ?? previous.steers, steerPoints: row.steerPoints ?? previous.steerPoints, files: row.files ?? previous.files,
  }
}

// Store only display fields. Never replay a pending queue, raw tool arguments,
// attachment bytes or in-progress execution state when restoring a transcript.
export function savedReply(entry: AgentResponse) {
  const { id, agentId, prompt, response, timestamp, ok, durationMs, userTurnId, job, missionId,
    completedAt, startedAt, queuedAt, firstTokenAt, modelId, billingRoute, tokenCountEstimate, failureKind, fallbackUsed, transport, buffered } = entry
  const activity = archiveWork(entry.activity)
  return { id, agentId, prompt, response, timestamp, ok, durationMs, userTurnId, job, missionId,
    ...(activity ? { activity } : {}),
    ...(entry.steers?.length ? { steers: entry.steers } : {}),
    ...(entry.steerPoints?.length ? { steerPoints: entry.steerPoints } : {}),
    ...(entry.files?.length ? { files: entry.files.map(({ id, name, size }) => ({ id, name, size })) } : {}),
    completedAt, startedAt, queuedAt, firstTokenAt, modelId, billingRoute, tokenCountEstimate, failureKind, fallbackUsed, transport, buffered }
}
