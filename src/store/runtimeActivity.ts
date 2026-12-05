import { redactDiagnosticText, safeDiagnosticPayload } from '../utils/diagnosticRedaction'
import type { AgentActivitySeverity, AgentActivitySurface, AgentActivityType } from '../types/nexus'

/** Suppress short bursts of duplicate activity without retaining keys forever. */
export function acceptActivityEvent(recent: Map<string, number>, key: string, nowMs: number, maxEntries: number): boolean {
  const previousAt = recent.get(key)
  if (previousAt !== undefined && nowMs >= previousAt && nowMs - previousAt < 1500) return false
  recent.delete(key)
  recent.set(key, nowMs)
  if (recent.size > maxEntries) {
    const oldest = recent.keys().next().value
    if (oldest !== undefined) recent.delete(oldest)
  }
  return true
}

/**
 * Tool payloads can contain up to several KB of redacted input/output. Keep
 * the activity dedupe map keyed by a stable invocation ID (or a short label
 * fallback), rather than retaining that diagnostic body a second time.
 */
export function activityDedupeKey(type: string, label: string, payload?: Record<string, unknown>): string {
  const toolId = [payload?.toolId, payload?.toolCallId]
    .find((value): value is string => typeof value === 'string' && value.trim().length > 0)
    ?.trim()
    .slice(0, 200)
  if (toolId) return `${type}:tool:${toolId}`
  return `${type}:label:${compactLine(label, 160)}`
}

export function progressTextFromFrame(data: Record<string, unknown>, fallback = ''): string {
  const text = typeof data.text === 'string' ? data.text : typeof data.message === 'string' ? data.message : fallback
  return text.trim()
}

export function compactLine(value: string, max = 140): string {
  const clean = value.replace(/\s+/g, ' ').trim()
  return clean.length > max ? clean.slice(0, max - 1).trim() + '...' : clean
}

export function redactActivityText(value: string, max = 500): string {
  return redactDiagnosticText(value, max)
}

export function safeActivityPayload(raw: Record<string, unknown> = {}): Record<string, unknown> | undefined {
  return safeDiagnosticPayload(raw)
}

export function activityTypeForOperationalText(rawText: string, eventName = 'progress'): AgentActivityType {
  const text = rawText.toLowerCase()
  if (eventName === 'error') return 'run.failed'
  if (eventName === 'final') return 'run.finished'
  if (/\b(pending approval|approval (?:required|pending)|blocked by approval|(?:waiting|awaiting) (?:for |on )?approval)\b/.test(text)) return 'approval.pending'
  if (/\b(compact|compaction|context.*overflow|context.*prun)\b/.test(text)) return 'run.compacting_context'
  if (/\b(retry|retrying|fallback|recover)\b/.test(text)) return 'run.retrying'
  if (/\b(browser).*\b(fail|error|unreachable|disconnect|timeout|conflict)\b/.test(text)) return 'browser.error'
  if (/\b(browser|chrome|tab|page)\b.*\b(navigate|visit|load|open)\b|\b(navigate|visit|load|open)\b.*\b(browser|chrome|tab|page|url)\b/.test(text)) return 'browser.navigating'
  if (/\b(browser|snapshot|page)\b.*\b(read|inspect|extract|snapshot)\b|\b(read|inspect|extract|snapshot)\b.*\b(page|browser)\b/.test(text)) return 'browser.reading'
  if (/\b(click|press button|select)\b/.test(text)) return 'browser.clicking'
  if (/\b(type|fill|input)\b/.test(text)) return 'browser.typing'
  if (/\b(download)\b/.test(text)) return 'browser.downloading'
  if (/\b(browser|chrome|relay|cdp)\b/.test(text)) return 'browser.opening'
  if (/\b(tool).*\b(fail|error|blocked|refusal|denied)\b/.test(text)) return 'tool.error'
  if (/\b(tool).*\b(done|complete|finished)\b/.test(text)) return 'tool.finished'
  if (/\b(tool|mcp|plugin)\b/.test(text)) return 'tool.progress'
  if (/\b(command|shell|exec|child process|openclaw process)\b.*\b(fail|error|exit code [1-9])\b/.test(text)) return 'command.failed'
  if (/\b(command|shell|exec|child process|openclaw process)\b/.test(text)) return 'command.started'
  if (/\b(reading|searching|inspecting|scanning)\b.*\b(file|project|workspace|repo)\b|\b(file|project|workspace|repo)\b.*\b(reading|searching|inspecting|scanning)\b/.test(text)) return 'file.reading'
  if (/\b(writing|patching|editing|applying patch)\b/.test(text)) return text.includes('patch') ? 'file.patching' : 'file.writing'
  if (/\b(final|finalizing|preparing final|returned a final)\b/.test(text)) return 'agent.finalizing'
  if (/\b(started|handoff|accepted|selected)\b/.test(text)) return 'run.started'
  if (/\b(waiting)\b/.test(text)) return 'agent.waiting'
  return 'agent.working'
}

export function activityTypeFromGatewayFrame(
  data: Record<string, unknown>,
  fallbackText: string,
  fallbackEvent: string,
): AgentActivityType {
  if (typeof data.activityType === 'string' && data.activityType.trim()) return data.activityType.trim() as AgentActivityType
  if (typeof data.toolName === 'string' && data.toolName.trim()) {
    const state = [data.state, data.status, data.phase]
      .find((value): value is string => typeof value === 'string' && value.trim().length > 0)
      ?.toLowerCase() || ''
    if (/\b(error|failed|failure|blocked|denied)\b/.test(state)) return 'tool.error'
    if (/\b(done|complete|completed|finished|success|successful|succeeded|ok|result|end|allowed)\b/.test(state)) return 'tool.finished'
    if (/\b(start|started|begin|running|pending|call)\b/.test(state)) return 'tool.started'
    return 'tool.progress'
  }
  return activityTypeForOperationalText(fallbackText, fallbackEvent)
}

export function severityForActivity(type: string, payload?: Record<string, unknown>): AgentActivitySeverity {
  if (type.endsWith('.error') || type.endsWith('.failed') || payload?.ok === false) return 'error'
  if (type.endsWith('.warning') || type.endsWith('.blocked') || type === 'approval.pending') return 'warning'
  if (type.endsWith('.finished') || type.endsWith('.final') || type === 'gateway.health.ok') return 'success'
  return 'info'
}

export function surfaceForActivity(type: string): AgentActivitySurface {
  if (type.startsWith('message.')) return 'activity'
  if (type.startsWith('tool.') || type.startsWith('browser.') || type.startsWith('command.') || type.startsWith('approval.')) return 'both'
  return 'activity'
}
