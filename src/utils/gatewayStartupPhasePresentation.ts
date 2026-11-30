import type { GatewayStartupPhaseDiagnostics } from '../hooks/useRuntimeStatus'

export function formatGatewayStartupPhaseDuration(durationMs: number) {
  const safeDurationMs = Number.isFinite(durationMs) ? Math.max(0, durationMs) : 0
  if (safeDurationMs < 1_000) return `${Math.round(safeDurationMs)} ms`

  const totalSeconds = Math.round(safeDurationMs / 1_000)
  if (totalSeconds < 60) return `${totalSeconds} sec`

  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return seconds ? `${minutes} min ${seconds} sec` : `${minutes} min`
}

export function gatewayStartupPhaseLabel(phase: string) {
  const normalized = phase.replace(/[._%-]+/gu, ' ').replace(/\s+/gu, ' ').trim()
  return normalized ? normalized.replace(/\b[a-z]/gu, (letter) => letter.toUpperCase()) : 'Unknown phase'
}

export function gatewayStartupDiagnosis(diagnostics?: GatewayStartupPhaseDiagnostics) {
  const phases = diagnostics?.phases || []
  if (!phases.length) return null

  const [longest, ...remaining] = phases
  const primary = `Longest phase: ${gatewayStartupPhaseLabel(longest.phase)} (${formatGatewayStartupPhaseDuration(longest.durationMs)}).`
  if (!remaining.length) return primary
  const next = remaining.map((phase) => `${gatewayStartupPhaseLabel(phase.phase)} (${formatGatewayStartupPhaseDuration(phase.durationMs)})`)
  return `${primary} Next: ${next.join(', ')}.`
}
