import type { ThinkingLevel } from '../types/nexus'
import { PREFERENCE_STORAGE_STATUS_EVENT, readPreferenceValue, savePreferenceEntries } from '../components/settings/preferenceStorage'

export const CONSOLE_THINKING_LEVELS = ['auto', 'off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const
export type ConsoleThinkingLevel = 'auto' | ThinkingLevel

export const CONSOLE_THINKING_LABELS: Record<ConsoleThinkingLevel, string> = {
  auto: 'Automatic', off: 'Off', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Maximum',
}

const thinkingPreferenceKey = (agentId: string) => `automnia:console-thinking:${agentId}`

export function readConsoleThinking(agentId: string): ConsoleThinkingLevel {
  const stored = readPreferenceValue(thinkingPreferenceKey(agentId))
  return CONSOLE_THINKING_LEVELS.find((level) => level === stored) ?? 'auto'
}

export function saveConsoleThinking(agentId: string, level: ConsoleThinkingLevel) {
  savePreferenceEntries([[thinkingPreferenceKey(agentId), level]])
}

export function subscribeToConsoleThinking(listener: () => void) {
  window.addEventListener(PREFERENCE_STORAGE_STATUS_EVENT, listener)
  window.addEventListener('storage', listener)
  return () => {
    window.removeEventListener(PREFERENCE_STORAGE_STATUS_EVENT, listener)
    window.removeEventListener('storage', listener)
  }
}

export function resolveCommandConsoleThinking(agentId: string, message: string, configured?: ThinkingLevel): ThinkingLevel {
  const level = readConsoleThinking(agentId)
  return level === 'auto' ? configured ?? resolveInteractiveConsoleThinking(message) : level
}

const COMPLEX_INTERACTIVE_WORK = /\b(?:analy[sz]e|architecture|audit|benchmark|build|browse|debug|deploy|design|diagnos(?:e|is)|edit|implement|inspect|investigat(?:e|ion)|migrat(?:e|ion)|plan|profile|refactor|research|review|run|search|test|troubleshoot|update|verify|write)\b|\b(?:api|browser|code|command|config(?:uration)?|database|file|folder|log|repo(?:sitory)?|terminal|tool|workspace)\b/i

/**
 * The Command Console is an interactive surface: routine questions should
 * start responding immediately, but involved requests still receive enough
 * reasoning budget to plan and use tools safely. This controls reasoning only;
 * it never removes the OpenClaw tool set from the turn.
 */
export function resolveInteractiveConsoleThinking(message: string): ThinkingLevel {
  const text = message.trim()
  if (!text) return 'off'

  const hasCodeOrStructuredTask = /```|\n\s*(?:[-*]|\d+\.)\s+/.test(text)
  const isLongRequest = text.length >= 420
  return hasCodeOrStructuredTask || isLongRequest || COMPLEX_INTERACTIVE_WORK.test(text)
    ? 'low'
    : 'off'
}
