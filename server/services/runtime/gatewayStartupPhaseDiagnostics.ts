export type GatewayStartupPhaseMetric = {
  phase: string
  durationMs: number
  status: 'completed' | 'failed'
  metrics: string[]
}

export type GatewayStartupPhaseDiagnostics = {
  timestamp: string
  phases: GatewayStartupPhaseMetric[]
  outcome?: 'ready' | 'health-confirmed' | 'still-starting' | 'process-exited' | 'process-error' | 'replaced'
}

type GatewayStartupLogEntry = {
  timestamp: string
  message: string
}

const SUMMARY_PREFIX = 'OpenClaw startup phase summary '
const SUMMARY_HEADER = /^OpenClaw startup phase summary \(top [1-3]; nested timings can overlap\):\s*/u
const OUTCOME_PATTERN = /;\s*outcome=(ready|health-confirmed|still-starting|process-exited|process-error|replaced)\s*$/u
const MAX_METRIC_VALUE = 10_000_000
const METRIC_NOTE_PATTERNS = [
  /^failed$/u,
  /^RSS (?:\d{1,3}(?:,\d{3})*|\d{1,7}) MiB$/u,
  /^heap (?:\d{1,3}(?:,\d{3})*|\d{1,7}) MiB$/u,
  /^\d{1,7} workers$/u,
  /^worker heap samples \d{1,7}\/\d{1,7}$/u,
  /^worker heap (?:\d{1,3}(?:,\d{3})*|\d{1,7}) MiB$/u,
  /^event-loop max \d{1,7}(?:\.\d+)?(?:ms|s)$/u,
]

function safeMetricNotes(value: string) {
  return value
    .split(' · ')
    .map((note) => note.trim())
    .filter((note) => METRIC_NOTE_PATTERNS.some((pattern) => pattern.test(note)))
    .filter((note) => (note.match(/\d[\d,]*(?:\.\d+)?/gu) || []).every((number) => Number(number.replaceAll(',', '')) <= MAX_METRIC_VALUE))
}

function parsePhaseMetric(value: string): GatewayStartupPhaseMetric | null {
  const match = value.trim().match(/^([a-z0-9._%-]{1,120})\s+(\d+(?:\.\d+)?)(ms|s)(?:\s+·\s+(.+))?$/u)
  if (!match) return null

  const magnitude = Number(match[2])
  const durationMs = Math.round(match[3] === 's' ? magnitude * 1000 : magnitude)
  if (!Number.isFinite(durationMs) || durationMs <= 0 || durationMs > 60 * 60 * 1000) return null

  const metrics = safeMetricNotes(match[4] || '')
  return {
    phase: match[1],
    durationMs,
    status: metrics.includes('failed') ? 'failed' : 'completed',
    metrics: metrics.filter((metric) => metric !== 'failed'),
  }
}

/**
 * Project the allowlisted phase summary already emitted by the lifecycle
 * collector. Raw Gateway output never enters this payload.
 */
export function gatewayStartupPhaseDiagnostics(
  entries: readonly GatewayStartupLogEntry[],
  options: {
    startupStartedAt?: string | null
    redactSensitiveText?: (value: string) => string
  } = {},
): GatewayStartupPhaseDiagnostics | null {
  const startupStartedAtMs = Date.parse(options.startupStartedAt || '')
  if (!Number.isFinite(startupStartedAtMs)) return null
  const redact = options.redactSensitiveText || ((value: string) => value)
  let selected: GatewayStartupPhaseDiagnostics | null = null
  let selectedAtMs = Number.NEGATIVE_INFINITY

  for (const entry of entries) {
    if (!entry.message.startsWith(SUMMARY_PREFIX)) continue
    const timestampMs = Date.parse(entry.timestamp)
    if (!Number.isFinite(timestampMs) || timestampMs < startupStartedAtMs) continue

    const message = redact(entry.message).slice(0, 1_600)
    const header = message.match(SUMMARY_HEADER)
    if (!header) continue

    let body = message.slice(header[0].length)
    const outcomeMatch = body.match(OUTCOME_PATTERN)
    const outcome = outcomeMatch?.[1] as GatewayStartupPhaseDiagnostics['outcome']
    if (outcomeMatch) body = body.slice(0, outcomeMatch.index).trim()

    const phases = body.split(/\s+\|\s+/u)
      .slice(0, 3)
      .map(parsePhaseMetric)
      .filter((phase): phase is GatewayStartupPhaseMetric => phase !== null)
      .sort((left, right) => right.durationMs - left.durationMs || left.phase.localeCompare(right.phase))
    if (!phases.length || timestampMs < selectedAtMs) continue

    selectedAtMs = timestampMs
    selected = {
      timestamp: entry.timestamp,
      phases,
      ...(outcome ? { outcome } : {}),
    }
  }

  return selected
}
