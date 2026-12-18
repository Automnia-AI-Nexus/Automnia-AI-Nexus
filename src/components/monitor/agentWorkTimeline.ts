import type { AgentActivityEvent } from '../../types/nexus'
import { formatPublicProgress } from '../../utils/publicAgentProgress'

export type WorkOutcome = 'active' | 'done' | 'failed' | 'cancelled' | 'skipped'
export type WorkItem = { id: string; label: string; action: string; target: string; description: string; timestamp: string; finishedAt?: string; command: string; input: string; output: string; failed: boolean; finished: boolean; outcome: WorkOutcome; truncated: boolean }
export type WorkGroup = { kind: 'commands' | 'files' | 'browser' | 'approvals' | 'tools'; items: WorkItem[] }
type NarrativePart = { id: string; text: string; complete: boolean; truncated: boolean }
export type WorkPart = ({ kind: 'commentary' } & NarrativePart) | ({ kind: 'reasoning' } & NarrativePart) | { kind: 'group'; id: string; group: WorkGroup }

const WORK_EVENT_PREFIXES = ['tool.', 'command.', 'file.', 'browser.']

export function statusWithoutAgentName(status: string, agentName: string) {
  const clean = status.trim()
  const name = agentName.trim()
  if (!name || clean.slice(0, name.length).toLowerCase() !== name.toLowerCase()) return clean
  const suffix = clean.slice(name.length)
  if (!suffix) return ''
  if (!/^(?:\s|[:,]|[-–—]\s)/u.test(suffix)) return clean
  return suffix.replace(/^\s*(?:[:,]\s*|[-–—]\s+)?/u, '').trim()
}
function isWorkEvent(type: string) {
  return WORK_EVENT_PREFIXES.some((prefix) => type.startsWith(prefix))
}

function isStatusEvent(type: string) {
  return !type.startsWith('message.') && !isWorkEvent(type)
    && (type.startsWith('agent.') || type.startsWith('run.') || type.startsWith('approval.') || type.startsWith('gateway.'))
}

function isSetupStatus(value: string) {
  return isInternalWorkStatus(value) || /^(?:sending request to automnia control center|opening openclaw session|provider lane lacked tools; retrying through openclaw runtime|connecting gateway chat client|gateway accepted the live chat run|preparing gateway chat message|preparing the request|starting the request|agent session is preparing|agent started working|tool work started)\.?$/i.test(value)
    || /\bdispatch(?:ing|ed)\b.{0,100}\b(?:directly )?through (?:the )?(?:gateway|automnia control center)\b/i.test(value)
    || /^(?:i(?:'ll| will) (?:get started|take a look|look into that|begin|start working)|let me (?:get started|take a look|look into that|begin|start))\.?$/i.test(value)
    || /\b(?:connecting gateway chat client|gateway accepted the live chat run|sending a message through gateway chat|gateway (?:turn )?admission|preparing (?:the )?(?:agent )?workspace|preparing (?:the )?gateway runtime|gateway.{0,80}(?:startup|turn admission|admission|initiali[sz](?:e|ing|ation)|preparing))\b/i.test(value)
}

function isInternalWorkStatus(text: string) {
  return /\b(?:run_status|(?:is )?working in (?:usage|assistant|item|lifecycle|heartbeat))\b/i.test(text)
    || /^(?:.+? is |is )?working in (?:the |your )?workspace[.…]*$/i.test(text)
    || isWorkspaceNotice(text)
}

function isWorkspaceNotice(text: string) {
  return /^(?:agent is |is )?(?:(?:using|checking) the current workspace context|using workspace tools for this request)[.…]*$/i.test(text)
}

// Match whole progress frames only. Preserve discussion of workspace issues and code samples.
export function withoutChatTelemetry(text: string, agentName = '') {
  let fence = ''
  const prefix = agentName.toLowerCase() + ' is '
  return text.split('\n').filter(line => {
    const value = line.trim()
    const marker = /^(`{3,}|~{3,})/.exec(value)?.[1]
    if (fence) {
      if (marker?.startsWith(fence) && value === marker) fence = ''
      return true
    }
    if (marker) { fence = marker; return true }
    if (/^(?: {4}|\t)/.test(line)) return true
    const message = agentName && value.toLowerCase().startsWith(prefix) ? value.slice(prefix.length) : value
    return !isWorkspaceNotice(message) && !/^(?:working in (?:usage|assistant|item|lifecycle|heartbeat|run_status|(?:the |your )?workspace)|preparing (?:the |your )?(?:agent )?workspace|run_status)[.…]*$/i.test(message)
  }).join('\n').trim()
}

function isTelemetryEvent(event: AgentActivityEvent) {
  const stream = event.payload?.stream
  return typeof stream === 'string' && ['usage', 'run_status', 'assistant', 'item', 'lifecycle', 'heartbeat'].includes(stream.toLowerCase())
}

function isToolNarration(value: string) {
  return /\b(?:is using\s+|just finished using\b|working with\s+|is executing:\s*|is executing a command\b|just finished executing\b|just received command output\b|could not complete (?:the command\b|[\w.-]+\b))/i.test(value)
}

/** Keep transport setup out of the live narration while retaining real tool work. */
export function statusUpdatesForWork(events: AgentActivityEvent[], progressLines: string[]): string[] {
  const workLabels = new Set(events.filter((event) => isWorkEvent(event.type.toLowerCase())).map((event) => event.label.trim()))
  const progress = progressLines.map((line) => line.trim()).filter((line) => line && !/\brun_status\b/i.test(line) && !workLabels.has(line) && !isToolNarration(line))
  const meaningfulProgress = progress.filter((line) => !isSetupStatus(line))
  const source = meaningfulProgress.length
    ? meaningfulProgress
    : events.filter((event) => isStatusEvent(event.type.toLowerCase()) && !isTelemetryEvent(event)).map((event) => event.label.trim()).filter(Boolean)
  const updates = source.filter((line) => !isSetupStatus(line) && !isToolNarration(line))
  return updates.filter((line, index) => index === 0 || line !== updates[index - 1]).slice(-12)
}

export function latestWorkStatus(events: AgentActivityEvent[], progressLines: string[]): string {
  return statusUpdatesForWork(events, progressLines).at(-1) || 'The agent is working on your request.'
}

function compactStatus(text: string, limit = 500) {
  const plain = text.replace(/`([^`\n]+)`/g, '$1').replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/\[([^\]\n]+)\]\([^\s)]+\)/g, '$1').replace(/\s+/g, ' ').trim()
  return plain.length > limit ? `${plain.slice(0, limit - 1).trimEnd()}…` : plain
}

/** The live heading describes public intent; protocol telemetry never becomes narration. */
export function currentWorkStatus(parts: WorkPart[], updates: string[], writing: boolean, agentName: string, liveLabel = '') {
  const commentary = parts.slice().reverse().find(part => part.kind === 'commentary')
  let pending: { item: WorkItem; kind: WorkGroup['kind'] } | undefined
  let approval: typeof pending
  for (const part of parts) {
    if (part.kind !== 'group') continue
    for (const item of part.group.items) {
      if (item.finished) continue
      pending = { item, kind: part.group.kind }
      if (part.group.kind === 'approvals') approval = pending
    }
  }
  const work = approval || pending
  const phase = work?.kind || (writing ? 'writing' : 'thinking')
  if (approval) return { text: 'Waiting for approval', kind: 'approval', phase }
  if (writing) return { text: 'Writing response', kind: 'writing', phase }
  if (commentary?.kind === 'commentary') return { text: compactStatus(formatPublicProgress(commentary.text)), kind: 'commentary', phase, narrativeId: commentary.id }
  if (work) {
    const subject = work.item.command || work.item.target
    return { text: compactStatus(`${work.item.action}${subject ? ` · ${subject}` : ''}`, 180), kind: 'work', phase }
  }
  const status = statusWithoutAgentName(updates.at(-1) || liveLabel, agentName)
  if (status && !isSetupStatus(status)) return { text: compactStatus(formatPublicProgress(status)), kind: 'status', phase }
  return { text: parts.length ? 'Working' : 'Thinking', kind: 'thinking', phase }
}

function value(payload: Record<string, unknown>, ...keys: string[]) {
  for (const key of keys) if (typeof payload[key] === 'string' && (payload[key] as string).trim()) return (payload[key] as string).trim()
  return ''
}

export function workEventOutcome(event: AgentActivityEvent): WorkOutcome {
  const type = event.type.toLowerCase()
  const state = value(event.payload || {}, 'state', 'status', 'phase').toLowerCase()
  const exitCode = event.payload?.exitCode ?? event.payload?.exit_code
  if (event.severity === 'error' || event.payload?.ok === false || event.payload?.isError === true || (typeof exitCode === 'number' && exitCode !== 0) || /\.(?:error|fail|failed|failure|blocked|denied)$/.test(type) || /^(?:error|fail|failed|failure|blocked|denied)$/.test(state)) return 'failed'
  if (/\.(?:cancelled|canceled|aborted)$/.test(type) || /^(?:cancelled|canceled|aborted)$/.test(state)) return 'cancelled'
  if (/\.skipped$/.test(type) || state === 'skipped') return 'skipped'
  if (/\.(?:finished|complete|completed|done|succeeded|success|allowed)$/.test(type) || /^(?:done|complete|completed|finished|success|successful|succeeded|ok|result|end|allowed)$/.test(state)) return 'done'
  return 'active'
}

/** Preserve structured tool payloads, including false/zero results, in disclosures. */
function detailValue(payload: Record<string, unknown>, ...keys: string[]) {
  for (const key of keys) {
    const candidate = payload[key]
    if (candidate === undefined || candidate === null || candidate === '') continue
    if (typeof candidate === 'string') return candidate.trim()
    try { return JSON.stringify(candidate, null, 2) } catch { /* Try another field. */ }
  }
  return ''
}

function inputCommand(input: string) {
  try {
    const parsed: unknown = JSON.parse(input)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? value(parsed as Record<string, unknown>, 'command', 'cmd', 'commandLine', 'shellCommand') : ''
  } catch { return '' }
}

function inputTarget(input: string) {
  if (!input) return ''
  try {
    const parsed: unknown = JSON.parse(input)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return ''
    const source = parsed as Record<string, unknown>
    const path = value(source, 'path', 'filePath', 'filepath', 'file_path', 'target', 'uri', 'url', 'filename')
    const patch = value(source, 'patch', 'diff', 'input')
    return path || (/^(?:\*\*\* (?:Update|Add|Delete) File: |\+\+\+ b\/)(.+)$/m.exec(patch)?.[1] || '')
  } catch {
    return ''
  }
}

function workKind(type: string, name: string, command: string): WorkGroup['kind'] {
  if (type.startsWith('approval.')) return 'approvals'
  if (command || type.startsWith('command.') || /(^|[._-])(exec|shell|command)($|[._-])/i.test(name)) return 'commands'
  if (type.startsWith('file.') || /^(read|write|edit|apply_patch)$/i.test(name)) return 'files'
  return type.startsWith('browser.') || /browser/i.test(name) ? 'browser' : 'tools'
}

/** Share the chat action verb without exposing a command, target or message. */
export function compactWorkAction(type: string, payload: Record<string, unknown> = {}) {
  const raw = value(payload, 'toolName', 'tool', 'name')
  const name = /^[a-z0-9_.:-]{1,65}$/i.test(raw) ? raw : ''
  const kind = workKind(type, name, value(payload, 'command', 'cmd', 'commandLine', 'shellCommand'))
  return workAction(kind, type, name, value(payload, 'toolAction', 'action', 'operation', 'verb'))
}

function workAction(kind: WorkGroup['kind'], type: string, name: string, action: string) {
  const operation = `${action} ${type.split('.').at(-1) || ''} ${name}`.toLowerCase()
  if (kind === 'commands') return 'Executing command'
  if (kind === 'approvals') return 'Waiting for approval'
  if (kind === 'files') {
    if (/\b(read|reading|open|opening)\b/.test(operation)) return 'Reading file'
    if (/\b(write|writing|create|creating)\b/.test(operation)) return 'Writing file'
    if (/\b(edit|editing|patch|patching|apply_patch)\b/.test(operation)) return 'Editing file'
    if (/\b(delete|deleting|remove|removing)\b/.test(operation)) return 'Removing file'
    return 'Working on file'
  }
  if (kind === 'browser') {
    if (/\b(navigate|navigating|open|opening)\b/.test(operation)) return 'Navigating browser'
    if (/\b(read|reading|snapshot|inspect)\b/.test(operation)) return 'Reading page'
    if (/\b(click|clicking|press|select)\b/.test(operation)) return 'Interacting with browser'
    return 'Using browser'
  }
  return name ? `Using ${name}` : 'Working with a tool'
}

/** Preserve event order and combine lifecycle frames only when they share a tool-call ID. */
export function buildWorkParts(events: AgentActivityEvent[], agentName = ''): WorkPart[] {
  const parts: WorkPart[] = []
  const byId = new Map<string, WorkItem>()
  // Gateway reconnect/replay can deliver an already-seen frame again. Keep
  // rendering idempotent while preserving the first occurrence's position.
  const seenEventIds = new Set<string>()
  for (const event of events) {
    if (event.id && seenEventIds.has(event.id)) continue
    if (event.id) seenEventIds.add(event.id)
    const type = event.type.toLowerCase()
    if (type === 'message.block' || type === 'message.preview' || type === 'message.reasoning') {
      const text = withoutChatTelemetry(event.label, agentName)
      const authored = event.rawSource === 'gateway.agent.preamble' || event.payload?.narrativeKind === 'commentary'
      if (text && (authored || type === 'message.reasoning' || !isSetupStatus(text))) parts.push({ kind: type === 'message.reasoning' ? 'reasoning' : 'commentary', id: event.id, text, complete: event.payload?.phase === 'complete', truncated: event.payload?.truncated === true })
      continue
    }
    if (!/^(tool|command|file|browser|approval)\./.test(type)) continue
    const payload = event.payload || {}
    const name = value(payload, 'toolName', 'tool', 'name')
    const input = detailValue(payload, 'toolInput', 'args', 'arguments', 'input', 'params')
    const command = value(payload, 'command', 'cmd', 'commandLine', 'shellCommand') || inputCommand(input)
    const kind = workKind(type, name, command)
    // parentId identifies the containing activity, not this tool invocation.
    // Using it as a fallback merges unrelated calls from the same parent.
    const toolId = value(payload, 'toolId', 'toolCallId')
    // Approval settlement is separate from command completion, even when both
    // refer to the same tool call. Granting approval must not finish the tool.
    const identity = kind === 'approvals' ? value(payload, 'approvalId', 'requestId') || toolId : toolId
    const itemKey = identity ? `${kind === 'approvals' ? 'approval' : 'tool'}:${identity}` : ''
    const existing = itemKey ? byId.get(itemKey) : undefined
    const outcome = workEventOutcome(event)
    const failed = outcome === 'failed'
    const finished = outcome !== 'active'
    if (existing) {
      existing.description ||= event.label.trim()
      if (!existing.timestamp || Date.parse(event.timestamp) < Date.parse(existing.timestamp)) existing.timestamp = event.timestamp
      existing.command ||= command
      existing.input ||= input
      existing.target ||= value(payload, 'path', 'filePath', 'filepath', 'file_path', 'target', 'uri', 'url', 'filename') || inputTarget(existing.input)
      // Late start/replay frames must not replace a terminal result with stale output.
      if (!existing.finished || finished) existing.output = detailValue(payload, 'toolOutput', 'commandOutput', 'output', 'result') || existing.output
      existing.failed ||= failed
      if (failed || (!existing.finished && finished)) existing.outcome = outcome
      existing.finished ||= finished
      if (finished) existing.finishedAt ||= event.timestamp
      existing.truncated ||= payload.toolInputTruncated === true || payload.toolOutputTruncated === true || payload.commandOutputTruncated === true || payload.commandTruncated === true
      continue
    }
    const action = value(payload, 'toolAction', 'action', 'operation', 'verb')
    const item: WorkItem = {
      id: event.id, label: [name, action && action !== name ? action : ''].filter(Boolean).join(' · ') || event.label.trim(),
      action: workAction(kind, type, name, action),
      target: value(payload, 'path', 'filePath', 'filepath', 'file_path', 'target', 'uri', 'url', 'filename') || inputTarget(input),
      description: event.label.trim(), timestamp: event.timestamp, finishedAt: finished ? event.timestamp : undefined, command,
      input,
      output: detailValue(payload, 'toolOutput', 'commandOutput', 'output', 'result'), failed, finished, outcome,
      truncated: payload.toolInputTruncated === true || payload.toolOutputTruncated === true || payload.commandOutputTruncated === true || payload.commandTruncated === true,
    }
    if (itemKey) byId.set(itemKey, item)
    const previous = parts.at(-1)
    if (previous?.kind === 'group' && previous.group.kind === kind) previous.group.items.push(item)
    else parts.push({ kind: 'group', id: event.id, group: { kind, items: [item] } })
  }
  return parts
}

/** Show failed work without mutating the full history or changing lifecycle identities. */
export function filterWorkParts(parts: WorkPart[], failuresOnly: boolean): WorkPart[] {
  if (!failuresOnly) return parts
  return parts.flatMap((part): WorkPart[] => {
    if (part.kind !== 'group') return []
    const items = part.group.items.filter((item) => item.failed)
    return items.length ? [{ ...part, group: { ...part.group, items } }] : []
  })
}


export function workDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return ''
  if (ms < 1000) return `${Math.round(ms)}ms`
  const seconds = Math.max(1, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  const remainder = seconds % 60
  return `${minutes}m${remainder ? ` ${remainder}s` : ''}`
}
