import type { AgentActivityEvent } from '../../types/nexus'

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
  return /^(?:sending request to automnia control center|opening openclaw session|provider lane lacked tools; retrying through openclaw runtime|connecting gateway chat client|gateway accepted the live chat run|preparing gateway chat message|preparing the request|starting the request|agent started working|tool work started)\.?$/i.test(value)
    || /\bdispatch(?:ing|ed)\b.{0,100}\b(?:directly )?through (?:the )?(?:gateway|automnia control center)\b/i.test(value)
    || /^(?:i(?:'ll| will) (?:get started|take a look|look into that|begin|start working)|let me (?:get started|take a look|look into that|begin|start))\.?$/i.test(value)
    || /\b(?:connecting gateway chat client|gateway accepted the live chat run|sending a message through gateway chat|gateway (?:turn )?admission|preparing (?:the )?(?:agent )?workspace|preparing (?:the )?gateway runtime|gateway.{0,80}(?:startup|turn admission|admission|initiali[sz](?:e|ing|ation)|preparing))\b/i.test(value)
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
    : events.filter((event) => isStatusEvent(event.type.toLowerCase())).map((event) => event.label.trim()).filter(Boolean)
  const updates = source.filter((line) => !isSetupStatus(line) && !isToolNarration(line))
  return updates.filter((line, index) => index === 0 || line !== updates[index - 1]).slice(-12)
}

export function latestWorkStatus(events: AgentActivityEvent[], progressLines: string[]): string {
  return statusUpdatesForWork(events, progressLines).at(-1) || 'The agent is working on your request.'
}

function value(payload: Record<string, unknown>, ...keys: string[]) {
  for (const key of keys) if (typeof payload[key] === 'string' && (payload[key] as string).trim()) return (payload[key] as string).trim()
  return ''
}

export function workEventOutcome(event: AgentActivityEvent): WorkOutcome {
  const type = event.type.toLowerCase()
  const state = value(event.payload || {}, 'state', 'status', 'phase').toLowerCase()
  const exitCode = event.payload?.exitCode ?? event.payload?.exit_code
  if (event.severity === 'error' || event.payload?.ok === false || (typeof exitCode === 'number' && exitCode !== 0) || /\.(?:error|fail|failed|failure|blocked|denied)$/.test(type) || /^(?:error|fail|failed|failure|blocked|denied)$/.test(state)) return 'failed'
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
export function buildWorkParts(events: AgentActivityEvent[]): WorkPart[] {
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
      const text = event.label.trim()
      const authored = event.rawSource === 'gateway.agent.preamble' || event.payload?.narrativeKind === 'commentary'
      if (text && (authored || type === 'message.reasoning' || !isSetupStatus(text))) parts.push({ kind: type === 'message.reasoning' ? 'reasoning' : 'commentary', id: event.id, text, complete: event.payload?.phase === 'complete', truncated: event.payload?.truncated === true })
      continue
    }
    if (!/^(tool|command|file|browser|approval)\./.test(type)) continue
    const payload = event.payload || {}
    const name = value(payload, 'toolName', 'tool', 'name')
    const input = detailValue(payload, 'toolInput', 'args', 'arguments', 'input', 'params')
    const command = value(payload, 'command', 'cmd', 'commandLine', 'shellCommand') || inputCommand(input)
    const kind: WorkGroup['kind'] = command || type.startsWith('command.') || /(^|[._-])(exec|shell|command)($|[._-])/i.test(name)
      ? 'commands' : type.startsWith('file.') || /^(read|write|edit|apply_patch)$/i.test(name) ? 'files' : type.startsWith('browser.') || /browser/i.test(name) ? 'browser' : type.startsWith('approval.') ? 'approvals' : 'tools'
    // parentId identifies the containing activity, not this tool invocation.
    // Using it as a fallback merges unrelated calls from the same parent.
    const toolId = value(payload, 'toolId', 'toolCallId')
    const existing = toolId ? byId.get(toolId) : undefined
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
    if (toolId) byId.set(toolId, item)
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
