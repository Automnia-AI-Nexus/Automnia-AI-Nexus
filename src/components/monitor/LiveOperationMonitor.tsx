import { useRememberedState } from '../../hooks/useRememberedState'
import { GraphIcon } from '@phosphor-icons/react/dist/csr/Graph'
import { CalendarDotsIcon } from '@phosphor-icons/react/dist/csr/CalendarDots'
import { ChartBarIcon } from '@phosphor-icons/react/dist/csr/ChartBar'
import { FileTextIcon } from '@phosphor-icons/react/dist/csr/FileText'
import { PencilSimpleIcon } from '@phosphor-icons/react/dist/csr/PencilSimple'
import { PauseIcon } from '@phosphor-icons/react/dist/csr/Pause'
import { PlayIcon } from '@phosphor-icons/react/dist/csr/Play'
import { ClockIcon } from '@phosphor-icons/react/dist/csr/Clock'
import { ArrowsClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowsClockwise'
import { MagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlass'
import { XIcon } from '@phosphor-icons/react/dist/csr/X'
import { memo, useCallback, useId, useMemo, useRef, useState } from 'react'
import { useNexusStore } from '../../store/nexusStore'
import type { AgentActivityEvent, AgentOperationState, AgentResponse, MissionEvent, OpenClawAgent } from '../../types/nexus'
import { clearRuntimeMonitor, restartGatewayRuntime, runRuntimeDoctor, runRuntimeDoctorRepair, stopCronShift, runCronShift, updateCronShift, useRuntimeCronJobs } from '../../hooks/useRuntimeStatus'
import type { DoctorFinding, DoctorRun, GatewayLogEntry, RuntimeCronJob, RuntimeMonitorClearResult, RuntimeStatus } from '../../hooks/useRuntimeStatus'
import { agentPortraitSrc } from '../../utils/portrait'
import { GatewayActivityCard } from './GatewayActivityCard'
import { CronJobEditDialog } from './CronJobEditDialog'
import type { CronEditPatch } from './cronEditState'
import './gateway-workspace.css'
import { isRuntimeMonitorEntryVisible, useRuntimeMonitorClearCutoffMs } from '../../hooks/runtimeMonitorClear'
import { projectGatewayLogEntriesForSurface } from '../../utils/gatewayActivityPresentation'
import {
  formatGatewayStartupPhaseDuration,
  gatewayStartupDiagnosis,
  gatewayStartupPhaseLabel,
} from '../../utils/gatewayStartupPhasePresentation'
import { ActionStatusBanner } from '../common/ActionStatusBanner'
import { Badge, Button, IconButton, StatusChip } from '../ui'
import { MissionReportPanel } from './MissionReportPanel'
import type { BadgeTone } from '../ui'
import { canCopyDoctorDiagnosticCommand, canRunGuidedDoctorRepair, doctorRecoveryTarget, doctorRepairResultMessage, type DoctorRecoveryTarget } from '../../utils/doctorRecoveryPlaybook'

const AUTOMNIA_LOCKUP_SRC = '/brand/automnia-ai-nexus-logo-transparent-cropped.png'
const DOCTOR_PANEL_DISMISSED_RUN_KEY = 'automnia-monitor-doctor-dismissed-run'
const DOCTOR_SNAPSHOT_STALE_AFTER_MS = 24 * 60 * 60 * 1000

function doctorRunDismissKey(run: DoctorRun | null): string {
  if (!run) return ''
  return [run.id, run.endedAt, run.startedAt].filter(Boolean).join(':')
}

function isMissionEventMirroredByResponse(event: MissionEvent, responses: AgentResponse[]): boolean {
  if (event.type !== 'agent' || !event.agentId) return false
  const eventTime = Date.parse(event.timestamp)
  if (!Number.isFinite(eventTime)) return false
  return responses.some((response) => {
    if (response.agentId !== event.agentId) return false
    const completedAt = Date.parse(response.completedAt || response.timestamp)
    return Number.isFinite(completedAt) && Math.abs(completedAt - eventTime) <= 1_500
  })
}

function unmirroredMissionEvents(events: MissionEvent[], responses: AgentResponse[]): MissionEvent[] {
  return events.filter((event) => !isMissionEventMirroredByResponse(event, responses))
}

function doctorSnapshotIsStale(run: DoctorRun | null): boolean {
  const timestamp = run?.endedAt || run?.startedAt
  if (!timestamp) return false
  const completedAt = Date.parse(timestamp)
  return Number.isFinite(completedAt) && Date.now() - completedAt > DOCTOR_SNAPSHOT_STALE_AFTER_MS
}

function readDismissedDoctorRunKey(): string {
  if (typeof window === 'undefined') return ''
  try {
    return window.localStorage.getItem(DOCTOR_PANEL_DISMISSED_RUN_KEY) || ''
  } catch {
    return ''
  }
}

function rememberDismissedDoctorRunKey(key: string) {
  if (typeof window === 'undefined') return
  try {
    if (key) window.localStorage.setItem(DOCTOR_PANEL_DISMISSED_RUN_KEY, key)
    else window.localStorage.removeItem(DOCTOR_PANEL_DISMISSED_RUN_KEY)
  } catch {
    // Browser storage can be unavailable in hardened profiles.
  }
}

function formatCadence(ms: number): string {
  if (ms >= 60 * 60 * 1000 && ms % (60 * 60 * 1000) === 0) return `${ms / (60 * 60 * 1000)} hr`
  if (ms >= 60 * 1000 && ms % (60 * 1000) === 0) return `${ms / (60 * 1000)} min`
  return `${Math.max(1, Math.round(ms / 1000))} sec`
}

function formatReportMetric(value: number | null): string {
  return value === null ? 'Unavailable' : String(value)
}

function formatRuntimeTime(ts: string | null | undefined): string {
  if (!ts) return 'never'
  const date = new Date(ts)
  if (Number.isNaN(date.getTime())) return 'unknown'
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })
}

function formatCronCadence(value: string | null | undefined): string {
  const clean = value?.trim()
  if (!clean) return 'Schedule unavailable'
  const match = clean.match(/^(?:every\s+)?(\d+)\s*([smhdw])$/iu)
  if (!match) return clean
  const amount = Number(match[1])
  const unit = { s: 'second', m: 'minute', h: 'hour', d: 'day', w: 'week' }[match[2].toLowerCase() as 's' | 'm' | 'h' | 'd' | 'w']
  return `Every ${amount} ${unit}${amount === 1 ? '' : 's'}`
}

function formatCronStatus(value: string | null | undefined): string {
  const normalized = value?.trim().toLowerCase()
  if (normalized === 'active') return 'Scheduled'
  if (normalized === 'running') return 'Running'
  if (normalized === 'paused') return 'Paused'
  if (normalized === 'completed' || normalized === 'complete') return 'Complete'
  if (normalized === 'failed' || normalized === 'error') return 'Needs attention'
  return value?.trim() ? value.trim().replace(/[-_]+/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase()) : 'Running'
}

function formatCronSource(value: string | null | undefined): string {
  const normalized = value?.trim().toLowerCase()
  if (normalized === 'control-center') return 'Automnia schedule'
  if (normalized === 'openclaw') return 'OpenClaw schedule'
  if (normalized === 'system-cron') return 'System crontab'
  return value?.trim() ? value.trim().replace(/[-_]+/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase()) : 'Connected schedule'
}

function cronJobDisplayTime(job: RuntimeCronJob): string | null | undefined {
  return job.nextRunAt || (job.scheduleKind === 'at' ? job.endsAt : null)
}

function cronJobTimeLabel(): string {
  return 'Next run'
}

function compactRuntimeText(value: string, max = 110): string {
  const clean = value.replace(/\s+/g, ' ').trim()
  return clean.length > max ? `${clean.slice(0, max - 1).trim()}...` : clean
}

function limitRuntimeText(value: string, max = 1200): string {
  const clean = value
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return clean.length > max ? `${clean.slice(0, max - 3).trim()}...` : clean
}

function formatRuntimeDateTime(ts: string | null | undefined): string {
  if (!ts) return 'Not scheduled'
  const date = new Date(ts)
  if (Number.isNaN(date.getTime())) return 'Time unavailable'
  return date.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

function missionPromptField(message: string, label: string): string {
  const match = message.match(new RegExp(`^${label}:\\s*(.+)$`, 'im'))
  return match?.[1]?.trim() || ''
}

function missionPromptObjective(message: string): string {
  const match = message.match(/Mission objective:\s*([\s\S]*?)(?:\n\s*(?:Mission evidence:|Cron execution rule:|TEAM_SYNC|Execution workspace:|Doctrine workspace:)|$)/i)
  return match?.[1]?.trim() || ''
}

function cronMissionTitle(job: RuntimeCronJob): string {
  const message = job.message || ''
  const match = message.match(/(?:^|\n)\/new\s+Mission cron (?:run|pulse):\s*"([^"]+)"/i)
    || message.match(/Mission cron (?:run|pulse):\s*"([^"]+)"/i)
  return match?.[1]?.trim() || job.name
}

function cronMissionInfo(job: RuntimeCronJob, agentName: string, timingLabel: string, timing: string | null | undefined, timingValue: string) {
  const message = job.message || ''
  const title = cronMissionTitle(job)
  const objective = missionPromptObjective(message)
  const missionId = missionPromptField(message, 'Mission ID')
  const mode = missionPromptField(message, 'Mode')
  const cadence = missionPromptField(message, 'Cadence') || job.every
  const collaboration = missionPromptField(message, 'Collaboration')
  const missionType = missionPromptField(message, 'Type')
  const fallback = message || `${job.name} scheduled for ${agentName}.`
  const summaryBase = objective || fallback
  const summary = compactRuntimeText(summaryBase, 210) || 'Instructions are not available yet.'
  const fullDescription = [
    `Mission: ${title}`,
    missionId ? `Mission ID: ${missionId}` : '',
    `Agent: ${agentName}`,
    cadence ? `Cadence: ${cadence}` : '',
    timing ? `${timingLabel}: ${formatRuntimeDateTime(timing)}` : `${timingLabel}: ${timingValue}`,
    mode ? `Mode: ${mode}` : '',
    collaboration ? `Collaboration: ${collaboration}` : '',
    missionType ? `Type: ${missionType}` : '',
    job.model ? `Model: ${job.model}` : '',
    '',
    objective ? `Objective:\n${limitRuntimeText(objective, 1000)}` : `Run instructions:\n${limitRuntimeText(fallback, 1000)}`,
    job.lastError ? `\nLast error:\n${limitRuntimeText(job.lastError, 360)}` : '',
  ].filter(Boolean).join('\n')

  return { title, summary, fullDescription }
}

function clampMetric(value: number) {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(100, Math.round(value)))
}

type MonitorTone = 'cyan' | 'emerald' | 'amber' | 'rose'

function statusClass(status: AgentOperationState['heartbeatStatus'] | undefined) {
  if (status === 'active') return 'dy-monitor-status-pill is-active'
  if (status === 'idle') return 'dy-monitor-status-pill is-idle'
  return 'dy-monitor-status-pill is-dormant'
}

function heartbeatStatusTone(status: AgentOperationState['heartbeatStatus'] | undefined): BadgeTone {
  if (status === 'active') return 'success'
  if (status === 'idle') return 'info'
  return 'neutral'
}

function activityStatusTone(item: Pick<ActivityItem, 'ok'>, isControlCenter: boolean): BadgeTone {
  if (isControlCenter) return 'neutral'
  return item.ok ? 'success' : 'error'
}

function extractFiles(text: string): string[] {
  const matches = text.match(/(?:[\w.-]+\/)+[\w .@()[\]-]+\.[a-z0-9]+|[\w .@()[\]-]+\.(?:tsx?|jsx?|css|json|md|html|py|txt|log)/gi) || []
  return Array.from(new Set(matches.map((match) => match.trim().replace(/[),.;:]+$/, '')))).slice(0, 4)
}

function summarizeActivity(text: string) {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (!clean) return 'No details captured.'
  const edited = clean.match(/\b(?:edited|changed|updated|created|fixed|patched|wrote)\b[^.]{0,160}/i)?.[0]
  if (edited) return edited
  return clean.length > 190 ? `${clean.slice(0, 189).trim()}...` : clean
}

function isWorkingDelegationText(text: string) {
  return /active delegations?.*agents working/i.test(text)
}

function WorkingDots() {
  return (
    <span className="inline-flex w-5 items-end gap-0.5 align-baseline">
      {[0, 1, 2].map((index) => (
        <span
          key={index}
          className="inline-block h-1 w-1 rounded-full bg-current opacity-35 animate-bounce"
          style={{ animationDelay: `${index * 140}ms`, animationDuration: '900ms' }}
        />
      ))}
    </span>
  )
}

function LiveText({ text }: { text: string }) {
  if (!isWorkingDelegationText(text)) return <>{text}</>
  return (
    <>
      {text.replace(/\.{3}\s*$/, '')}
      <WorkingDots />
    </>
  )
}

const MetricBar = memo(function MetricBar({ label, value, tone = 'cyan' }: { label: string; value: number; tone?: MonitorTone }) {
  return (
    <div className="dy-monitor-gauge" data-tone={tone}>
      <div className="mb-1 flex items-center justify-between gap-2 text-[12px] font-semibold uppercase tracking-[0.10em]">
        <span className="dy-monitor-gauge-label">{label}</span>
        <span className="dy-monitor-gauge-value tabular-nums">{value}</span>
      </div>
      <div className="dy-monitor-gauge-track h-1.5 overflow-hidden rounded-none">
        <div className="dy-monitor-gauge-fill h-full rounded-none"
          style={{ width: `${Math.min(100, Math.max(0, value))}%` }} />
      </div>
    </div>
  )
})

type AgentLiveMetrics = {
  turns: number
  failures: number
  successRate: number
  runtime: number
  stability: number
  efficiency: number
  avgDurationMs: number
  lastTurnAt?: string
}

function deriveAgentMetrics(agent: OpenClawAgent, recentResponses: AgentResponse[], op?: AgentOperationState, busy = false): AgentLiveMetrics {
  const recent = recentResponses.slice(0, 20)
  const turns = recent.length
  const failures = recent.filter((response) => !response.ok).length
  const successRate = turns ? ((turns - failures) / turns) * 100 : (busy || op?.heartbeatStatus === 'active' ? 100 : 0)
  const completed = recent.filter((response) => response.ok && response.durationMs > 0)
  const avgDurationMs = completed.length ? Math.round(completed.reduce((sum, response) => sum + response.durationMs, 0) / completed.length) : 0
  const timeoutMs = Math.max(30_000, (agent.runtimePolicy?.timeoutSeconds || 90) * 1000)
  const speedScore = avgDurationMs ? clampMetric(100 - (avgDurationMs / timeoutMs) * 65) : (turns ? 65 : 0)
  const runtime = clampMetric(turns ? speedScore : (busy ? 72 : 0))
  const retryPenalty = (op?.retryCount || 0) * 8
  const stability = clampMetric(turns ? successRate - retryPenalty : (op?.heartbeatStatus === 'active' ? 88 : 0))
  const efficiency = clampMetric(turns ? ((successRate * 0.62) + (speedScore * 0.38)) - retryPenalty : (busy ? 68 : 0))
  return { turns, failures, successRate: clampMetric(successRate), runtime, stability, efficiency, avgDurationMs, lastTurnAt: recent[0]?.timestamp }
}

type MonitorTab = 'gateway' | 'heartbeat' | 'performance' | 'logs'

const MONITOR_TAB_TITLE: Record<MonitorTab, string> = {
  gateway: 'Runtime status, scheduled runs, and live message flow',
  heartbeat: 'Heartbeat scheduler state for active party agents',
  performance: 'Live runtime, efficiency, stability, and success metrics',
  logs: 'Unified Gateway Activity for agent runs and Gateway events',
}

function MonitorTabIcon({ tab }: { tab: MonitorTab }) {
  if (tab === 'gateway') return <GraphIcon className="dy-phosphor" aria-hidden="true" />
  if (tab === 'heartbeat') return <CalendarDotsIcon className="dy-phosphor" aria-hidden="true" />
  if (tab === 'performance') return <ChartBarIcon className="dy-phosphor" aria-hidden="true" />
  return <FileTextIcon className="dy-phosphor" aria-hidden="true" />
}

type ActivityItem =
  | { kind: 'response'; id: string; agentId: string; timestamp: string; ok: boolean; title: string; detail: string; files: string[]; modelId?: string; failureKind?: string }
  | { kind: 'event'; id: string; agentId?: string; timestamp: string; ok: boolean; title: string; detail: string; files: string[]; eventType: MissionEvent['type']; failureKind?: string }
  | { kind: 'agent-activity'; id: string; agentId: string; timestamp: string; ok: boolean; title: string; detail: string; files: string[]; modelId?: string; failureKind?: string }
  | { kind: 'gateway-log'; id: string; timestamp: string; ok: boolean; title: string; detail: string; files: string[]; stream: GatewayLogEntry['stream']; level?: string; source?: string }

function compactActivityValue(value: unknown, max = 180): string {
  const text = typeof value === 'string'
    ? value
    : value && typeof value === 'object'
      ? JSON.stringify(value)
      : value === undefined || value === null
        ? ''
        : String(value)
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > max ? `${clean.slice(0, max - 1).trim()}…` : clean
}

function activityKindLabel(type: string): string {
  if (type.startsWith('command.')) return 'exec'
  if (type.startsWith('tool.')) return 'tool'
  if (type.startsWith('browser.')) return 'browser'
  if (type.startsWith('file.')) return 'file'
  if (type.startsWith('run.')) return 'run'
  if (type.startsWith('approval.')) return 'approval'
  if (type.startsWith('agent.')) return 'agent'
  return type.split('.')[0] || 'activity'
}

function activityDetail(event: AgentActivityEvent): string {
  const payload = event.payload || {}
  const toolName = compactActivityValue(payload.toolName, 96)
  const toolAction = compactActivityValue(payload.toolAction, 96)
  const command = compactActivityValue(payload.command, 180)
  const input = compactActivityValue(payload.toolInput, 180)
  const output = compactActivityValue(payload.toolOutput || payload.commandOutput, 180)
  return [
    event.label,
    toolName ? `${toolName}${toolAction ? ` · ${toolAction}` : ''}` : '',
    command ? `exec ${command}` : '',
    input ? `input ${input}` : '',
    output ? `output ${output}` : '',
  ].filter(Boolean).join(' · ')
}

function isVisibleAgentActivity(event: AgentActivityEvent): boolean {
  return !event.type.startsWith('message.') && !event.type.startsWith('gateway.')
}

function makeResponseActivity(entry: AgentResponse): ActivityItem {
  const files = extractFiles(`${entry.prompt}\n${entry.response}`)
  return { kind: 'response', id: entry.id, agentId: entry.agentId, timestamp: entry.timestamp, ok: entry.ok, title: entry.ok ? 'Completed' : 'Attention', detail: summarizeActivity(entry.response || entry.prompt), files, modelId: entry.modelId, failureKind: entry.failureKind }
}

function makeAgentActivity(entry: AgentResponse, event: AgentActivityEvent): ActivityItem {
  const detail = activityDetail(event)
  return {
    kind: 'agent-activity',
    id: `${entry.id}:${event.id}`,
    agentId: entry.agentId,
    timestamp: event.timestamp,
    ok: event.severity !== 'error',
    title: activityKindLabel(event.type),
    detail,
    files: extractFiles(detail),
    modelId: entry.modelId,
    ...(event.severity === 'error' ? { failureKind: event.type.replace(/\./g, '_') } : {}),
  }
}

function makeEventActivity(event: MissionEvent): ActivityItem {
  const completedLaneTurn = /\bcompleted\s*\(\d+s\)\s*:/i.test(event.message)
  const ok = completedLaneTurn
    ? true
    : !/\b(failed|error|err|blocked)\b/i.test(event.message)
  const title = event.type === 'coordination' ? 'Coordinating' : event.type === 'mission' ? 'Mission' : event.type === 'runtime' ? 'Runtime' : 'Agent'
  return { kind: 'event', id: event.id, agentId: event.agentId, timestamp: event.timestamp, ok, title, detail: summarizeActivity(event.message), files: extractFiles(event.message), eventType: event.type, failureKind: event.failureKind }
}

function makeGatewayLogActivity(entry: GatewayLogEntry): ActivityItem {
  const signal = `${entry.level || ''} ${entry.message}`.toLowerCase()
  const hasError = entry.stream === 'stderr' || /\b(error|failed|failure|exception|blocked|fatal)\b/.test(signal)
  const hasWarning = !hasError && /\b(warn|warning|retry|degraded|unavailable)\b/.test(signal)
  return {
    kind: 'gateway-log',
    id: `${entry.id}-${entry.timestamp}`,
    timestamp: entry.timestamp,
    ok: !hasError,
    title: hasError ? 'Gateway issue' : hasWarning ? 'Gateway warning' : 'Gateway event',
    detail: entry.message || 'Gateway event recorded without a message.',
    files: [],
    stream: entry.stream,
    level: entry.level,
    source: entry.source,
  }
}

function formatCount(value: number, singular: string, plural = `${singular}s`): string {
  return `${value} ${value === 1 ? singular : plural}`
}

function joinReadableList(parts: string[]): string {
  if (parts.length <= 1) return parts[0] || ''
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`
  return `${parts.slice(0, -1).join(', ')}, and ${parts[parts.length - 1]}`
}

function cleanSlateSummary(result: RuntimeMonitorClearResult): string {
  const cleared = [
    formatCount(result.cleared.gatewayLogs, 'gateway log entry', 'gateway log entries'),
    formatCount(result.cleared.gatewayLogTailSnapshots, 'log tail snapshot'),
    formatCount(result.cleared.recentRuns, 'completed runtime call'),
  ]
  const activeRuns = `${formatCount(result.activeRuns, 'active run')} ${result.activeRuns === 1 ? 'was' : 'were'} left running`
  const cleanup = result.sessionLockCleanup
  const cleanupSummary = cleanup
    ? ` Session lock sweep scanned ${formatCount(cleanup.scanned, 'lock')} and removed ${formatCount(cleanup.removed, 'stale lock')}${cleanup.errors ? ` with ${formatCount(cleanup.errors, 'error')}` : ''}.`
    : ''
  return `Cleared ${joinReadableList(cleared)}. ${activeRuns}.${cleanupSummary}`
}

function DoctorDismissButton({ onDismiss }: { onDismiss?: () => void }) {
  if (!onDismiss) return null
  return (
    <Button
      onClick={onDismiss}
      variant="quiet"
      size="compact"
      className="dy-doctor-report__close shrink-0"
      title="Close Doctor report"
      aria-label="Close Doctor report"
    >
      <XIcon size={14} aria-hidden="true" />
    </Button>
  )
}

function doctorFindingToneClass(finding: DoctorFinding): string {
  if (finding.severity === 'error') return 'dy-doctor-report__finding--error'
  if (finding.severity === 'warning') return 'dy-doctor-report__finding--warning'
  return 'dy-doctor-report__finding--info'
}

function doctorFindingAction(finding: DoctorFinding): string {
  const guidedAction = finding.guidedAction
  const command = guidedAction?.command?.length ? `Run: ${guidedAction.command.join(' ')}` : ''
  const doctorRepairHint = finding.fixHint
    || finding.repairAction
    || (guidedAction?.allowsDoctorRepair ? 'Run openclaw doctor --fix to quarantine invalid plugin config.' : '')
  return [
    guidedAction?.label,
    command,
    doctorRepairHint,
    guidedAction?.detail,
  ].filter(Boolean).join(' | ')
}

function DoctorPanel({
  run,
  error,
  persisted = false,
  stale = false,
  onDismiss,
  onOpenRecoveryTarget,
  onRepairCompleted,
}: {
  run: DoctorRun | null
  error: string
  persisted?: boolean
  stale?: boolean
  onDismiss?: () => void
  onOpenRecoveryTarget?: (target: DoctorRecoveryTarget) => void
  onRepairCompleted?: (run: DoctorRun) => void
}) {
  const [repairConfirmationKey, setRepairConfirmationKey] = useState('')
  const [repairBusyKey, setRepairBusyKey] = useState('')
  const [repairFeedback, setRepairFeedback] = useState<{ message: string; tone: 'success' | 'error' } | null>(null)
  const [copyFeedback, setCopyFeedback] = useState<{ key: string; message: string } | null>(null)
  const [expandedFindingChecks, setExpandedFindingChecks] = useState<string[]>([])

  const runGuidedRepair = async (finding: DoctorFinding, key: string) => {
    if (!canRunGuidedDoctorRepair(finding) || repairBusyKey) return
    setRepairBusyKey(key)
    setRepairFeedback(null)
    setRepairConfirmationKey('')
    try {
      const result = await runRuntimeDoctorRepair()
      setRepairFeedback({ message: doctorRepairResultMessage(result), tone: result.ok ? 'success' : 'error' })
      onRepairCompleted?.(result.doctor)
    } catch (repairError) {
      setRepairFeedback({
        message: repairError instanceof Error ? repairError.message : String(repairError),
        tone: 'error',
      })
    } finally {
      setRepairBusyKey('')
    }
  }

  const copyDiagnosticCommand = async (finding: DoctorFinding, key: string) => {
    const command = finding.guidedAction?.command
    if (!command?.length) return
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard access is unavailable in this window.')
      await navigator.clipboard.writeText(command.join(' '))
      setCopyFeedback({ key, message: 'Diagnostic command copied. Review it before running it in a terminal.' })
    } catch (copyError) {
      setCopyFeedback({ key, message: copyError instanceof Error ? copyError.message : 'Could not copy the diagnostic command.' })
    }
  }

  if (!run && !error) return null
  const checks = run?.checks || []
  return (
    <section className="dy-doctor-report" aria-label="Runtime Doctor report">
      {error ? (
        <div className="dy-doctor-report__error" role="alert">
          <div className="min-w-0">
            <p className="dy-doctor-report__eyebrow">Doctor could not run</p>
            <p className="dy-doctor-report__error-message">{error}</p>
          </div>
          <DoctorDismissButton onDismiss={onDismiss} />
        </div>
      ) : (
        <>
          <header className="dy-doctor-report__header">
            <div className="min-w-0">
              <p className="dy-doctor-report__eyebrow">Runtime Doctor</p>
              <p className="dy-doctor-report__title">
                {persisted && run?.endedAt ? `Last run · ${formatRuntimeDateTime(run.endedAt)}` : 'Latest run'}
              </p>
              {run?.summary && <p className="dy-doctor-report__summary" title={run.summary}>{run.summary}</p>}
              {stale && (
                <p className="dy-doctor-report__stale">This report is over 24 hours old.</p>
              )}
            </div>
            <div className="dy-doctor-report__header-actions">
              <span className="dy-doctor-report__status" data-state={stale ? 'stale' : run?.ok ? 'ok' : 'attention'}>
                {stale ? 'Stale' : run?.ok ? 'Healthy' : 'Needs attention'}
              </span>
              <DoctorDismissButton onDismiss={onDismiss} />
            </div>
          </header>
          {repairFeedback && (
            <div className="dy-doctor-report__feedback" data-tone={repairFeedback.tone} role="status" aria-live="polite">
              {compactRuntimeText(repairFeedback.message, 360)}
            </div>
          )}
          <ul className="dy-doctor-report__checks" aria-label="Doctor checks">
            {checks.map((check) => {
              const allFindings = check.findings || []
              const expanded = expandedFindingChecks.includes(check.id)
              const findings = expanded ? allFindings : allFindings.slice(0, 2)
              const extraFindings = Math.max(0, allFindings.length - findings.length)
              return (
                <li key={check.id} className="dy-doctor-report__check" data-severity={check.severity}>
                  <details>
                    <summary className="dy-doctor-report__check-summary">
                      <span className="dy-doctor-report__chevron" aria-hidden="true">›</span>
                      <span className="dy-doctor-report__check-label">{check.label}</span>
                      <span className="dy-doctor-report__check-severity" data-severity={check.severity}>{check.severity}</span>
                    </summary>
                    <div className="dy-doctor-report__check-details">
                      <p className="dy-doctor-report__evidence" title={check.evidence}>{check.evidence}</p>
                      {(check.failureKind || check.repairAction) && (
                        <p className="dy-doctor-report__repair-hint" title={check.repairAction || check.failureKind}>
                          {check.failureKind ? check.failureKind.replace(/_/g, ' ') : check.repairAction}
                        </p>
                      )}
                      {findings.length > 0 && (
                        <ul className="dy-doctor-report__finding-list">
                          {findings.map((finding) => {
                            const action = doctorFindingAction(finding)
                            const location = finding.ocPath || finding.path || ''
                            const findingKey = `${check.id}:${finding.checkId}:${finding.path || finding.ocPath || finding.message}`
                            const recoveryTarget = doctorRecoveryTarget(finding)
                            const repairAllowed = canRunGuidedDoctorRepair(finding)
                            const confirmingRepair = repairConfirmationKey === findingKey
                            const repairing = repairBusyKey === findingKey
                            return (
                              <li key={`${finding.checkId}-${finding.path || finding.ocPath || finding.message}`} className={`dy-doctor-report__finding ${doctorFindingToneClass(finding)}`}>
                                <div className="dy-doctor-report__finding-meta">
                                  <span>{finding.category}</span>
                                  <span title={finding.checkId}>{finding.checkId}</span>
                                </div>
                                <p className="dy-doctor-report__finding-message" title={finding.message}>{finding.message}</p>
                                {location && <p className="dy-doctor-report__location" title={location}>{location}</p>}
                                {action && <p className="dy-doctor-report__repair-hint" title={action}>{compactRuntimeText(action, 220)}</p>}
                                {(recoveryTarget || canCopyDoctorDiagnosticCommand(finding) || repairAllowed) && (
                                  <div className="dy-doctor-report__actions">
                                    {recoveryTarget && onOpenRecoveryTarget && (
                                      <Button size="compact" variant="quiet" onClick={() => onOpenRecoveryTarget(recoveryTarget)}>
                                        {recoveryTarget.label}
                                      </Button>
                                    )}
                                    {canCopyDoctorDiagnosticCommand(finding) ? (
                                      <Button size="compact" variant="quiet" onClick={() => void copyDiagnosticCommand(finding, findingKey)}>
                                        Copy command
                                      </Button>
                                    ) : null}
                                    {repairAllowed && !confirmingRepair && (
                                      <Button size="compact" variant="quiet" disabled={Boolean(repairBusyKey)} onClick={() => { setRepairFeedback(null); setRepairConfirmationKey(findingKey) }}>
                                        Review repair
                                      </Button>
                                    )}
                                    {repairing && <span role="status" className="dy-doctor-report__repair-running">Repair running…</span>}
                                  </div>
                                )}
                                {confirmingRepair && (
                                  <div className="dy-doctor-report__confirm" role="group" aria-label="Confirm Doctor repair">
                                    <p>This runs OpenClaw Doctor --fix and may change OpenClaw configuration. Review the finding before continuing.</p>
                                    <div className="dy-doctor-report__actions">
                                      <Button size="compact" variant="quiet" onClick={() => setRepairConfirmationKey('')}>Cancel</Button>
                                      <Button size="compact" variant="secondary" disabled={Boolean(repairBusyKey)} onClick={() => void runGuidedRepair(finding, findingKey)}>
                                        Run repair
                                      </Button>
                                    </div>
                                  </div>
                                )}
                                {copyFeedback?.key === findingKey && (
                                  <p className="dy-doctor-report__feedback" role="status" aria-live="polite">{copyFeedback.message}</p>
                                )}
                              </li>
                            )
                          })}
                          {extraFindings > 0 && (
                            <li>
                              <Button
                                size="compact"
                                variant="quiet"
                                className="dy-doctor-report__more"
                                aria-expanded={expanded}
                                onClick={() => setExpandedFindingChecks((current) => current.includes(check.id) ? current.filter((id) => id !== check.id) : [...current, check.id])}
                              >
                                Show {extraFindings} more finding{extraFindings === 1 ? '' : 's'}
                              </Button>
                            </li>
                          )}
                          {expanded && allFindings.length > 2 && (
                            <li>
                              <Button
                                size="compact"
                                variant="quiet"
                                className="dy-doctor-report__more"
                                onClick={() => setExpandedFindingChecks((current) => current.filter((id) => id !== check.id))}
                              >
                                Show fewer
                              </Button>
                            </li>
                          )}
                        </ul>
                      )}
                    </div>
                  </details>
                </li>
              )
            })}
          </ul>
        </>
      )}
    </section>
  )
}

const GATEWAY_CRON_PAGE_SIZE = 8

const CronJobCard = memo(function CronJobCard({ job, agentById, onPause, onEdit, onRun, busy, running }: {
  job: RuntimeCronJob
  agentById: Map<string, OpenClawAgent>
  onPause: (job: RuntimeCronJob) => void
  onEdit: (job: RuntimeCronJob) => void
  onRun: (job: RuntimeCronJob) => void
  busy: boolean
  running: boolean
}) {
  const agentName = agentById.get(job.agent)?.name || job.agent
  const timing = cronJobDisplayTime(job)
  const timingLabel = cronJobTimeLabel()
  const timingValue = timing ? formatRuntimeDateTime(timing) : 'Awaiting scheduler'
  const missionInfo = cronMissionInfo(job, agentName, timingLabel, timing, timingValue)
  const status = running ? 'running' : job.status || 'active'
  const manageable = job.source !== 'system-cron'
  return (
    <article className="gw-job" data-cron-job data-state={status}>
      <div className="gw-job__header">
        <div className="gw-job__heading"><span className="gw-job__glyph"><ClockIcon size={17} aria-hidden="true" /></span><div><h4 title={missionInfo.title}>{missionInfo.title}</h4><p>{agentName}<span aria-hidden="true"> · </span>{formatCronSource(job.source)}</p></div></div>
        <span className="gw-job__status" data-state={status === 'running' ? 'running' : job.lastError ? 'error' : status}>{job.lastError && status !== 'running' ? 'Needs attention' : formatCronStatus(status)}</span>
      </div>
      <p className="gw-job__summary">{missionInfo.summary}</p>
      <div className="gw-job__timing"><span><ClockIcon size={13} aria-hidden="true" />{job.scheduleKind === 'at' ? 'One time' : formatCronCadence(job.every)}</span><span title={timing ? new Date(timing).toLocaleString() : undefined}>{timingLabel}<strong>{timingValue}</strong></span></div>
      <div className="gw-job__footer">
        <details className="gw-job__details"><summary>Run details</summary><dl><div><dt>Schedule</dt><dd>{job.scheduleLabel || job.every}{job.timezone ? ` · ${job.timezone}` : ''}</dd></div><div><dt>Model</dt><dd>{job.model || 'Default model'}</dd></div>{job.source === 'control-center' && job.endsAt && <div><dt>Shift ends</dt><dd>{formatRuntimeDateTime(job.endsAt)}</dd></div>}<div><dt>Run ID</dt><dd>{job.cronId}</dd></div></dl><pre>{job.message || missionInfo.fullDescription}</pre>{job.lastError && <p className="gw-job__error">{job.lastError}</p>}</details>
        {manageable ? <div className="gw-job__actions"><IconButton onClick={() => onRun(job)} disabled={busy || status === 'running'} aria-label={`Run ${job.name} now`} title={`Run ${job.name} now`} size="compact" variant="quiet" className="gw-job-action" icon={<PlayIcon size={14} aria-hidden="true" />} /><IconButton onClick={() => onEdit(job)} disabled={busy} aria-label={`Edit schedule for ${job.name}`} title={`Edit schedule for ${job.name}`} size="compact" variant="quiet" className="gw-job-action" icon={<PencilSimpleIcon size={14} aria-hidden="true" />} /><IconButton onClick={() => onPause(job)} disabled={busy} aria-label={`Pause scheduled run ${job.name}`} title={`Pause ${job.name}`} size="compact" variant="quiet" className="gw-job-action" icon={<PauseIcon size={14} aria-hidden="true" />} /></div> : <span className="gw-readonly">Managed by your system</span>}
      </div>
    </article>
  )
})

const RuntimeGatewayPanel = memo(function RuntimeGatewayPanel({
  status,
  error,
  agentById,
  onRefresh,
}: {
  status: RuntimeStatus | null
  error: string
  agentById: Map<string, OpenClawAgent>
  onRefresh: () => void
}) {
  const gateway = status?.gateway
  const { jobs: listedCronJobs, error: listedCronError, ready: listedCronReady, loading: cronLoading, refresh: refreshCronJobs } = useRuntimeCronJobs(8_000)
  const activeCronJobs = useMemo(() => {
    const seen = new Set<string>()
    const sourceJobs = listedCronReady && (!listedCronError || listedCronJobs.length) ? listedCronJobs : status?.shifts?.active || []
    return sourceJobs.filter((job) => {
      // Keep system-owned scheduler entries out of the user-facing schedule list.
      if (job.systemOwned === true) return false
      const key = job.cronId || job.id
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }, [listedCronError, listedCronJobs, listedCronReady, status?.shifts?.active])
  const cronSyncError = listedCronError || (!listedCronReady ? status?.shifts?.error : '')
  const activeCronCount = listedCronReady && !listedCronError ? activeCronJobs.length : status?.shifts?.activeCount ?? activeCronJobs.length
  const manageableCronJobs = useMemo(() => activeCronJobs.filter((job) => job.source !== 'system-cron'), [activeCronJobs])
  const cronListTruncated = activeCronCount > activeCronJobs.length
  const [cronSearch, setCronSearch] = useState('')
  const [cronSource, setCronSource] = useState('')
  const filteredCronJobs = useMemo(() => activeCronJobs.filter(job => (!cronSource || job.source === cronSource) && `${job.name} ${job.agent} ${agentById.get(job.agent)?.name || ''} ${job.message} ${job.every}`.toLowerCase().includes(cronSearch.trim().toLowerCase())), [activeCronJobs, cronSearch, cronSource, agentById])
  const [cronPage, setCronPage] = useRememberedState('monitor-cron-page', 0)
  const cronPageCount = Math.max(1, Math.ceil(filteredCronJobs.length / GATEWAY_CRON_PAGE_SIZE))
  const visibleCronPage = Math.max(0, Math.min(cronPage, cronPageCount - 1))
  const visibleCronStart = visibleCronPage * GATEWAY_CRON_PAGE_SIZE
  const visibleCronJobs = useMemo(
    () => filteredCronJobs.slice(visibleCronStart, visibleCronStart + GATEWAY_CRON_PAGE_SIZE),
    [filteredCronJobs, visibleCronStart],
  )
  const activity = gateway?.activity
  const startupPhaseDiagnostics = gateway?.startup?.phaseDiagnostics
  const startupPhaseDiagnosis = gatewayStartupDiagnosis(startupPhaseDiagnostics)
  const [cronCancelKey, setCronCancelKey] = useState('')
  const [cronCancelConfirm, setCronCancelConfirm] = useState(false)
  const [cronEditJob, setCronEditJob] = useState<RuntimeCronJob | null>(null)
  const [cronEditKey, setCronEditKey] = useState('')
  const [cronRunKey, setCronRunKey] = useState('')
  const cronActionLock = useRef(false)
  const cronBusy = Boolean(cronCancelKey || cronEditKey || cronRunKey)
  const [actionError, setActionError] = useState('')
  const [runtimeNotice, setRuntimeNotice] = useState('')
  const localSessionNeedsReconnect = /\bauth(?:entication)?(?:\s+required)?\b|\bauth_required\b|\blocal runtime session needs to reconnect\b/i.test(error)
  const cronCancelPreview = useMemo(() => {
    return manageableCronJobs.slice(0, 3).map((job) => `${job.name} (${job.agent})`).join(', ')
  }, [manageableCronJobs])
  const pauseCronJob = useCallback(async (job: RuntimeCronJob) => {
    if (cronActionLock.current) return
    if (job.source === 'system-cron') {
      setRuntimeNotice('System crontab jobs must be managed outside OpenClaw.')
      return
    }
    cronActionLock.current = true
    setCronCancelConfirm(false)
    setCronCancelKey(job.id)
    setActionError('')
    setRuntimeNotice('')
    try {
      await stopCronShift(job.id)
      setRuntimeNotice(`Paused scheduled run ${job.name}.`)
      onRefresh()
      await refreshCronJobs()
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'The scheduled run could not be paused.')
    } finally {
      setCronCancelKey('')
      cronActionLock.current = false
    }
  }, [onRefresh, refreshCronJobs])
  const pauseAllCronJobs = async (jobs = manageableCronJobs) => {
    if (!jobs.length || cronActionLock.current) return
    cronActionLock.current = true
    setCronCancelConfirm(false)
    setCronCancelKey('__all__')
    setActionError('')
    setRuntimeNotice('')
    let paused = 0
    const failures: string[] = []
    try {
      for (const job of jobs) {
        try {
          await stopCronShift(job.id)
          paused++
        } catch (error) {
          failures.push(`${job.name}: ${error instanceof Error ? error.message : 'Could not pause this run.'}`)
        }
      }
      if (paused) setRuntimeNotice(`Paused ${paused} scheduled run${paused === 1 ? '' : 's'}.`)
      if (failures.length) setActionError(`${failures.length} scheduled run${failures.length === 1 ? '' : 's'} could not be paused. ${failures.join(' ')}`)
    } finally {
      // Refresh partial successes too, so already-paused jobs do not look active.
      onRefresh()
      await refreshCronJobs()
      setCronCancelKey('')
      cronActionLock.current = false
    }
  }
  const requestCancelAllCronJobs = () => {
    if (!manageableCronJobs.length || cronActionLock.current) return
    setActionError('')
    setRuntimeNotice('')
    if (manageableCronJobs.length > 1) {
      setCronCancelConfirm(true)
      return
    }
    void pauseAllCronJobs(manageableCronJobs)
  }
  const keepCronJobsScheduled = () => {
    setCronCancelConfirm(false)
    setRuntimeNotice('Scheduled runs remain active.')
  }
  const editCronJob = useCallback((job: RuntimeCronJob) => {
    if (cronActionLock.current) return
    setCronCancelConfirm(false)
    setCronEditJob(job)
    setActionError('')
    setRuntimeNotice('')
  }, [])
  const saveCronJobEdit = async (
    job: RuntimeCronJob,
    payload: CronEditPatch,
  ) => {
    if (cronActionLock.current) throw new Error('Wait for the current scheduled run action to finish.')
    cronActionLock.current = true
    setCronEditKey(job.id)
    setActionError('')
    setRuntimeNotice('')
    try {
      await updateCronShift({ shiftId: job.id, ...payload })
      setRuntimeNotice(`Updated scheduled run ${payload.name || job.name}.`)
      setCronEditJob(null)
      onRefresh()
      await refreshCronJobs()
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'The scheduled run could not be updated.')
      throw error
    } finally {
      setCronEditKey('')
      cronActionLock.current = false
    }
  }
  const triggerCronJob = useCallback(async (job: RuntimeCronJob) => {
    if (cronActionLock.current) return
    cronActionLock.current = true
    setCronRunKey(job.id)
    setActionError('')
    setRuntimeNotice(`Running ${job.name}…`)
    try {
      await runCronShift(job.id)
      setRuntimeNotice(`Finished scheduled run ${job.name}.`)
    } catch (runError) {
      setRuntimeNotice('')
      setActionError(runError instanceof Error ? runError.message : 'The scheduled run could not be started.')
    } finally {
      onRefresh()
      await refreshCronJobs()
      setCronRunKey('')
      cronActionLock.current = false
    }
  }, [onRefresh, refreshCronJobs])
  const refreshAll = useCallback(() => {
    onRefresh()
    void refreshCronJobs()
  }, [onRefresh, refreshCronJobs])
  return (
    <div className="dy-gateway-panel gw-gateway-panel grid gap-3">
      {error && (
        <div
          className="dy-monitor-alert rounded-none border border-rose-400/15 bg-rose-400/[0.04] px-4 py-3 text-[11px] leading-relaxed text-rose-200/90"
          data-tone="rose"
          role="alert"
        >
          {localSessionNeedsReconnect ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>Local runtime session expired while the control service restarted. Reconnecting now should restore status without signing in again.</span>
              <button
                type="button"
                onClick={onRefresh}
                className="rounded border border-rose-200/30 bg-rose-100/10 px-2.5 py-1 text-[11px] font-semibold text-rose-100 hover:bg-rose-100/20"
              >
                Reconnect runtime
              </button>
            </div>
          ) : (
            <>Runtime status unavailable: {error}</>
          )}
        </div>
      )}
      {actionError && (
        <div
          className="gw-action-notice"
          data-tone="error"
          role="alert"
        >
          <span>Scheduled run action failed: {actionError}</span>
          <button type="button" className="gw-icon-button" aria-label="Dismiss schedule error" onClick={() => setActionError('')}><XIcon size={14} aria-hidden="true" /></button>
        </div>
      )}
      {runtimeNotice && (
        <div
          className="gw-action-notice"
          role="status"
          aria-live="polite"
        >
          <span>{runtimeNotice}</span>
          <button type="button" className="gw-icon-button" aria-label="Dismiss schedule notice" onClick={() => setRuntimeNotice('')}><XIcon size={14} aria-hidden="true" /></button>
        </div>
      )}
      {cronCancelConfirm && manageableCronJobs.length > 0 && (
        <ActionStatusBanner
          className="dy-monitor-alert px-4 text-[11px] leading-relaxed"
          rounded="none"
          buttonRounded="none"
          actionTextClassName="text-[12px]"
          message={`Pause ${cronListTruncated ? 'the loaded' : 'all'} ${manageableCronJobs.length} scheduled run${manageableCronJobs.length === 1 ? '' : 's'}?`}
          detail={cronCancelPreview ? (
            <>
              {cronCancelPreview}
              {manageableCronJobs.length > 3 ? ` +${manageableCronJobs.length - 3} more` : ''}
            </>
          ) : undefined}
          detailTitle={manageableCronJobs.map((job) => `${job.name} (${job.agent})`).join(', ')}
          confirmLabel="Pause jobs"
          confirmAriaLabel={`Pause ${manageableCronJobs.length} scheduled run${manageableCronJobs.length === 1 ? '' : 's'}`}
          cancelAriaLabel="Keep scheduled runs active"
          busy={cronCancelKey === '__all__'}
          onConfirm={() => void pauseAllCronJobs(manageableCronJobs)}
          onCancel={keepCronJobsScheduled}
        />
      )}
      {cronEditJob && (
        <CronJobEditDialog
          job={cronEditJob}
          agentById={agentById}
          saving={cronEditKey === cronEditJob.id}
          onClose={() => {
            if (!cronEditKey) setCronEditJob(null)
          }}
          onSave={saveCronJobEdit}
        />
      )}

      {startupPhaseDiagnostics && startupPhaseDiagnosis && (
        <section
          className="dy-monitor-card rounded-none border border-cyan-300/10 bg-cyan-300/[0.025] px-4 py-3"
          aria-label="Gateway startup phase diagnosis"
          data-gateway-startup-phase-diagnostics="true"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-cyan-100/60">Gateway startup diagnosis</div>
              <p className="mt-1 text-[12px] leading-relaxed text-slate-100">{startupPhaseDiagnosis}</p>
            </div>
            <span className="shrink-0 text-[11px] tabular-nums text-slate-400">{formatRuntimeTime(startupPhaseDiagnostics.timestamp)}</span>
          </div>
          <details className="mt-2 border-t border-white/[0.06] pt-2 text-[11px] text-slate-300">
            <summary className="w-fit cursor-pointer select-none text-cyan-100/75 hover:text-cyan-50">Show redacted phase evidence</summary>
            <ol className="mt-2 grid gap-1.5">
              {startupPhaseDiagnostics.phases.map((phase, index) => (
                <li key={`${phase.phase}-${phase.durationMs}`} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="text-slate-400">{index + 1}.</span>
                  <strong className={phase.status === 'failed' ? 'text-amber-100' : 'text-slate-100'}>{gatewayStartupPhaseLabel(phase.phase)}</strong>
                  <span className="tabular-nums">{formatGatewayStartupPhaseDuration(phase.durationMs)}</span>
                  {phase.status === 'failed' && <span className="text-amber-200/75">failed</span>}
                  {phase.metrics.length > 0 && <span className="text-slate-400">{phase.metrics.join(' · ')}</span>}
                </li>
              ))}
            </ol>
            <p className="mt-2 text-[11px] text-slate-400">The panel contains allowlisted timing and resource metrics only. Nested phase timings can overlap.</p>
          </details>
        </section>
      )}

      <div className="gw-layout">
        <GatewayActivityCard activity={activity} />
        <section className="gw-surface gw-schedules" aria-labelledby="gateway-schedules-title">
          <header className="gw-section-head">
            <div className="gw-section-title"><span className="gw-section-icon"><CalendarDotsIcon size={19} aria-hidden="true" /></span><div><h3 id="gateway-schedules-title">Scheduled runs</h3><p>{activeCronCount} {activeCronCount === 1 ? 'schedule' : 'schedules'} · {activeCronJobs.filter(job => job.status === 'running').length} running now</p></div></div>
            <div className="gw-heading-actions"><button type="button" className="gw-icon-button" onClick={refreshAll} disabled={cronLoading || cronBusy} aria-label="Refresh scheduled runs" title="Refresh scheduled runs"><ArrowsClockwiseIcon size={16} className={cronLoading ? 'gw-spin' : ''} aria-hidden="true" /></button>{manageableCronJobs.length > 0 && <button type="button" className="gw-text-button" disabled={cronBusy} onClick={requestCancelAllCronJobs}>{cronCancelKey === '__all__' ? 'Pausing…' : cronListTruncated ? 'Pause loaded' : 'Pause all'}</button>}</div>
          </header>
          <div className="gw-schedules__tools"><label className="gw-search"><MagnifyingGlassIcon size={16} aria-hidden="true" /><span className="sr-only">Search scheduled runs</span><input type="search" placeholder="Find a schedule…" value={cronSearch} maxLength={200} onChange={event => { setCronSearch(event.target.value); setCronPage(0) }} /></label><select aria-label="Filter schedule source" value={cronSource} onChange={event => { setCronSource(event.target.value); setCronPage(0) }}><option value="">All sources</option><option value="control-center">Automnia</option><option value="openclaw">OpenClaw</option><option value="system-cron">System</option></select></div>
          {cronSyncError && <div className="gw-inline-notice" role="status">Schedule sync is unavailable.{activeCronJobs.length > 0 ? ' Showing the last available schedules.' : ''}<button type="button" onClick={refreshAll}>Retry</button></div>}
          <div className="gw-job-list" aria-busy={cronLoading && !listedCronReady}>
            {visibleCronJobs.map(job => <CronJobCard key={job.id} job={job} agentById={agentById} onPause={pauseCronJob} onEdit={editCronJob} onRun={triggerCronJob} busy={cronBusy} running={cronRunKey === job.id} />)}
            {!filteredCronJobs.length && <div className="gw-empty"><CalendarDotsIcon size={28} aria-hidden="true" /><strong>{!listedCronReady && cronLoading ? 'Loading schedules…' : cronSearch || cronSource ? 'No matching schedules' : cronSyncError ? 'Schedules are unavailable' : 'Nothing scheduled yet'}</strong><p>{cronSearch || cronSource ? 'Try a different search or source.' : cronSyncError ? 'Retry when your gateway is connected.' : 'Create a recurring task from an agent to see its schedule here.'}</p>{(cronSearch || cronSource) ? <button type="button" className="gw-text-button" onClick={() => { setCronSearch(''); setCronSource(''); setCronPage(0) }}>Clear filters</button> : !cronSyncError && listedCronReady ? <button type="button" className="gw-text-button" onClick={() => window.dispatchEvent(new CustomEvent('automnia:navigate', { detail: 'agents' }))}>Open agents</button> : null}</div>}
          </div>
          <footer className="gw-list-footer"><span>{filteredCronJobs.length ? `${visibleCronStart + 1}–${Math.min(visibleCronStart + GATEWAY_CRON_PAGE_SIZE, filteredCronJobs.length)} of ${filteredCronJobs.length}` : '0 schedules'}</span><div role="group" aria-label="Scheduled run pages"><button type="button" className="gw-page-button" disabled={visibleCronPage === 0} onClick={() => setCronPage(Math.max(0, visibleCronPage - 1))} aria-label="Previous scheduled runs">‹</button><span className="gw-page-indicator" aria-live="polite">Page {visibleCronPage + 1} of {cronPageCount}</span><button type="button" className="gw-page-button" disabled={visibleCronPage >= cronPageCount - 1} onClick={() => setCronPage(visibleCronPage + 1)} aria-label="Next scheduled runs">›</button></div></footer>
        </section>
      </div>
    </div>
  )
})

const MonitorHeartbeatPanel = memo(function MonitorHeartbeatPanel({ visibleAgents }: { visibleAgents: OpenClawAgent[] }) {
  const operationStates = useNexusStore((state) => state.operationStates)

  return (
    <div className="grid gap-3 md:grid-cols-2">
      {!visibleAgents.length && (
        <div className="col-span-full flex flex-col items-center">
          <div className="dy-monitor-empty dy-session-empty-state py-8 text-center" role="status" aria-live="polite">
            <strong>No active agents to monitor.</strong>
            <span>Add agents to the active party to view heartbeat cadence, retries, and recovery state.</span>
          </div>
          <Button onClick={() => window.dispatchEvent(new CustomEvent('automnia:navigate', { detail: 'agents' }))} variant="secondary" size="compact" className="mt-3">Open Agents</Button>
        </div>
      )}
      {visibleAgents.map((agent) => {
        const op = operationStates[agent.id]
        return (
          <div key={agent.id} className="rounded-xl border border-white/[0.04] bg-white/[0.015] p-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-[13px] font-bold text-slate-100">{agent.name}</p>
              <StatusChip
                label="Heartbeat"
                value={op?.heartbeatStatus ?? 'dormant'}
                state={op?.heartbeatStatus ?? 'dormant'}
                tone={heartbeatStatusTone(op?.heartbeatStatus)}
                className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.10em] ${statusClass(op?.heartbeatStatus)}`}
              />
            </div>
            <div className="mt-3.5 grid gap-2 sm:grid-cols-2">
              <div className="rounded-md border border-white/[0.04] bg-white/[0.015] px-2.5 py-1.5">
                <span className="text-[12px] text-slate-400">Cron Cadence</span>
                <p className="font-semibold text-slate-200 text-[11px]">{formatCadence(agent.heartbeat.tickIntervalMs)}</p>
              </div>
              <div className="rounded-md border border-white/[0.04] bg-white/[0.015] px-2.5 py-1.5">
                <span className="text-[12px] text-slate-400">Retry</span>
                <p className="font-semibold text-slate-200 text-[11px]">{op?.retryCount ?? 0} / interval {formatCadence(agent.heartbeat.idleTimeoutMs)}</p>
              </div>
              <div className="rounded-md border border-white/[0.04] bg-white/[0.015] px-2.5 py-1.5">
                <span className="text-[12px] text-slate-400">Loop Flag</span>
                <p className="font-semibold text-slate-200 text-[11px]">{agent.heartbeat.continuous ? 'on' : 'off'}</p>
              </div>
              <div className="rounded-md border border-white/[0.04] bg-white/[0.015] px-2.5 py-1.5">
                <span className="text-[12px] text-slate-400">Recovery</span>
                <p className="font-semibold text-slate-200 text-[11px]">{agent.heartbeat.recoveryMode ? 'on' : 'off'}</p>
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
})

const MonitorPerformancePanel = memo(function MonitorPerformancePanel({ visibleAgents }: { visibleAgents: OpenClawAgent[] }) {
  const [reportsOpen, setReportsOpen] = useState(false)
  const reportsId = useId()
  const operationStates = useNexusStore((state) => state.operationStates)
  const agentResponses = useNexusStore((state) => state.agentResponses)
  const latestReport = useNexusStore((state) => state.missionReports[0])
  const busyAgentIds = useNexusStore((state) => state.busyAgentIds)
  const visibleAgentIds = useMemo(() => new Set(visibleAgents.map((agent) => agent.id)), [visibleAgents])
  const busyAgentIdSet = useMemo(() => new Set(busyAgentIds), [busyAgentIds])
  const recentResponsesByAgent = useMemo(() => {
    const grouped = new Map<string, AgentResponse[]>()
    for (const response of agentResponses.slice(0, 80)) {
      if (!visibleAgentIds.has(response.agentId)) continue
      const bucket = grouped.get(response.agentId)
      if (bucket) {
        if (bucket.length < 20) bucket.push(response)
      } else {
        grouped.set(response.agentId, [response])
      }
    }
    return grouped
  }, [agentResponses, visibleAgentIds])
  const liveMetricsByAgent = useMemo(() => {
    const metrics = new Map<string, AgentLiveMetrics>()
    for (const agent of visibleAgents) {
      metrics.set(agent.id, deriveAgentMetrics(agent, recentResponsesByAgent.get(agent.id) || [], operationStates[agent.id], busyAgentIdSet.has(agent.id)))
    }
    return metrics
  }, [busyAgentIdSet, operationStates, recentResponsesByAgent, visibleAgents])

  return (
    <div className="grid gap-3">
      {!visibleAgents.length && (
        <div className="flex flex-col items-center">
          <div className="dy-monitor-empty dy-session-empty-state py-8 text-center" role="status" aria-live="polite">
            <strong>No active agents to measure.</strong>
            <span>Performance metrics appear here after agents join the active party and complete work.</span>
          </div>
          <Button onClick={() => window.dispatchEvent(new CustomEvent('automnia:navigate', { detail: 'agents' }))} variant="secondary" size="compact" className="mt-3">Open Agents</Button>
        </div>
      )}
      {visibleAgents.map((agent) => (
        <div key={agent.id} className="rounded-xl border border-white/[0.04] bg-white/[0.015] p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-[13px] font-bold text-slate-100">{agent.name}</p>
            <span className="rounded-full border border-cyan-400/15 bg-cyan-400/[0.04] px-2.5 py-1 text-[12px] font-semibold text-cyan-100/90">
              {(liveMetricsByAgent.get(agent.id)?.turns || 0)} turns · {liveMetricsByAgent.get(agent.id)?.lastTurnAt ? new Date(liveMetricsByAgent.get(agent.id)!.lastTurnAt!).toLocaleTimeString() : 'no runs'}
            </span>
          </div>
          <div className="grid gap-3 md:grid-cols-4">
            <MetricBar label="Efficiency" value={liveMetricsByAgent.get(agent.id)?.efficiency || 0} />
            <MetricBar label="Runtime" value={liveMetricsByAgent.get(agent.id)?.runtime || 0} />
            <MetricBar label="Stability" value={liveMetricsByAgent.get(agent.id)?.stability || 0} />
            <MetricBar label="Success" value={liveMetricsByAgent.get(agent.id)?.successRate || 0} />
          </div>
        </div>
      ))}
      {latestReport && (
        <div className="rounded-xl border border-cyan-400/15 bg-cyan-400/[0.04] p-3.5">
          <p className="text-[11px] text-cyan-200/90 leading-relaxed">
            Last report: efficiency {formatReportMetric(latestReport.efficiencyRating)}, drift {formatReportMetric(latestReport.soulDrift)}, errors {formatReportMetric(latestReport.errors)}, XP {formatReportMetric(latestReport.xpGained)}
          </p>
        </div>
      )}
      <div>
        <Button variant="secondary" size="compact" aria-expanded={reportsOpen} aria-controls={reportsOpen ? reportsId : undefined} onClick={() => setReportsOpen((open) => !open)}>
          {reportsOpen ? 'Hide mission reports' : 'View mission reports'}
        </Button>
      </div>
      {reportsOpen && <div id={reportsId}><MissionReportPanel /></div>}
    </div>
  )
})

const GatewayActivityPanel = memo(function GatewayActivityPanel({ agentById, gatewayLogs }: { agentById: Map<string, OpenClawAgent>; gatewayLogs: GatewayLogEntry[] }) {
  const agentResponses = useNexusStore((state) => state.agentResponses)
  const missionFeed = useNexusStore((state) => state.missionFeed)
  const clearCutoffMs = useRuntimeMonitorClearCutoffMs()
  const [failedPortraitKeys, setFailedPortraitKeys] = useState<Set<string>>(() => new Set())
  const activity = useMemo(() => {
    const visibleAgentResponses = agentResponses.filter((entry) => isRuntimeMonitorEntryVisible(entry.timestamp, clearCutoffMs))
    const visibleMissionFeed = unmirroredMissionEvents(
      missionFeed.filter((event) => isRuntimeMonitorEntryVisible(event.timestamp, clearCutoffMs)),
      agentResponses,
    )
    const visibleGatewayLogs = gatewayLogs.filter((entry) => isRuntimeMonitorEntryVisible(entry.timestamp, clearCutoffMs))
    const activeAgentStartedAt = visibleAgentResponses
      .filter((entry) => entry.streaming && entry.agentId)
      .map((entry) => Date.parse(entry.startedAt || entry.timestamp))
      .filter(Number.isFinite)
      .sort((left, right) => left - right)[0]
    const agentActivityItems = visibleAgentResponses.slice(0, 24).flatMap((entry) => {
      const events = (entry.activity || []).filter(isVisibleAgentActivity)
      const responseItem = !entry.streaming || events.length === 0 ? [{ item: makeResponseActivity(entry), timestampMs: Date.parse(entry.timestamp) }] : []
      return [
        ...responseItem,
        ...events.map((event) => ({ item: makeAgentActivity(entry, event), timestampMs: Date.parse(event.timestamp) })),
      ]
    })
    // Keep the Gateway feed useful when the workspace is idle. The runtime
    // status can have a populated log tail even when there is no currently
    // streaming agent; filtering to an active run in that state made the
    // header count entries while the activity list rendered the empty state.
    const activeGatewayLogs = Number.isFinite(activeAgentStartedAt)
      ? visibleGatewayLogs.filter((entry) => {
        const timestampMs = Date.parse(entry.timestamp)
        return Number.isFinite(timestampMs) && timestampMs >= activeAgentStartedAt
      })
      : visibleGatewayLogs
    const items = [
      ...agentActivityItems,
      ...visibleMissionFeed.slice(0, 24).filter((event) => event.agentId).map((event) => ({ item: makeEventActivity(event), timestampMs: Date.parse(event.timestamp) })),
      ...activeGatewayLogs.slice(0, 48).map((entry) => ({ item: makeGatewayLogActivity(entry), timestampMs: Date.parse(entry.timestamp) })),
    ]
    return items
      .sort((a, b) => (Number.isFinite(b.timestampMs) ? b.timestampMs : 0) - (Number.isFinite(a.timestampMs) ? a.timestampMs : 0))
      .slice(0, 48)
      .map((entry) => entry.item)
  }, [agentResponses, clearCutoffMs, gatewayLogs, missionFeed])

  return (
    <div className="dy-gateway-activity-list grid gap-3" role="log" aria-live="polite" aria-label="Gateway activity">
      {activity.map((item) => {
        const agentId = item.kind === 'response' || item.kind === 'event' || item.kind === 'agent-activity' ? item.agentId : undefined
        const agent = agentId ? agentById.get(agentId) : undefined
        const modelId = item.kind === 'response' || item.kind === 'agent-activity'
          ? item.modelId || agent?.effectiveModel?.primary || agent?.model?.primary
          : undefined
        const modelSource = item.kind === 'response' || item.kind === 'agent-activity'
          ? item.modelId ? 'Model used for this run' : 'Configured model for this agent'
          : ''
        const isGatewayLog = item.kind === 'gateway-log'
        const isControlCenter = isGatewayLog || (item.kind === 'event' && !item.agentId)
        const portraitSrc = agent ? agentPortraitSrc(agent.id, agent.portrait) : ''
        const portraitKey = agent && portraitSrc ? `${agent.id}::${portraitSrc}` : ''
        const portraitFailed = portraitKey ? failedPortraitKeys.has(portraitKey) : false
        return (
          <div key={`${item.kind}-${item.id}`} className={`dy-gateway-activity-entry relative overflow-hidden rounded-xl border p-3.5 ${
            isControlCenter
              ? 'border-white/[0.045] bg-zinc-950/35'
              : item.ok
                ? 'border-white/[0.04] bg-white/[0.015]'
                : 'border-rose-400/15 bg-rose-400/[0.03]'
          }`} data-activity-kind={item.kind} data-tone={item.ok ? 'ok' : 'error'}>
            <div className={`pointer-events-none absolute inset-y-0 left-0 w-0.5 ${isGatewayLog ? 'dy-gateway-activity-rail' : isControlCenter ? 'bg-slate-600/45' : 'dy-activity-rail'}`} />
            <div className="flex gap-3 pl-2">
              <div className={`relative h-12 w-12 shrink-0 overflow-hidden rounded-xl ring-1 ${isControlCenter ? 'bg-zinc-950/60 ring-white/[0.06]' : 'ring-white/10'}`}>
                {isControlCenter ? (
                  <img src={AUTOMNIA_LOCKUP_SRC} alt="" className="dy-monitor-automnia-avatar h-full w-full object-cover opacity-90" />
                ) : portraitSrc && !portraitFailed ? (
                  <img
                    src={portraitSrc}
                    alt=""
                    className="h-full w-full object-cover"
                    onError={() => setFailedPortraitKeys((current) => new Set(current).add(portraitKey))}
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center bg-white/[0.02] text-sm font-bold text-slate-600">{agent?.name?.charAt(0) || 'A'}</div>
                )}
                {item.ok && !isControlCenter && <span className="dy-activity-dot absolute right-0.5 top-0.5 h-2 w-2 rounded-full" data-tone="emerald" />}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className={`truncate text-[12px] font-bold ${isControlCenter ? 'text-slate-300' : 'text-slate-100'}`}>{isGatewayLog || isControlCenter ? 'Automnia' : agent?.name || agentId || 'Agent'}</p>
                  {isGatewayLog && <span className="dy-gateway-activity-announcer">Internal diagnostic</span>}
                  <Badge className="dy-activity-status rounded-full border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-[0.08em]" data-status={isControlCenter ? 'control' : item.ok ? 'ok' : 'blocked'} tone={activityStatusTone(item, isControlCenter)} size="micro">{isGatewayLog ? 'Gateway' : item.ok ? item.title : 'Blocked'}</Badge>
                  {item.kind !== 'gateway-log' && item.failureKind && (
                    <Badge className="rounded-full border border-amber-300/15 bg-amber-300/[0.04] px-2 py-0.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-amber-100" tone="warning" size="micro">
                      {item.failureKind.replace(/_/g, ' ')}
                    </Badge>
                  )}
                  <span className="font-mono text-[12px] text-slate-400">{formatRuntimeTime(item.timestamp)}</span>
                  {modelId && <span className="dy-gateway-activity-model" title={`${modelSource}: ${modelId}`}>Model: {compactActivityValue(modelId, 72)}</span>}
                </div>
                <p className={`mt-1.5 text-[12px] leading-relaxed ${isControlCenter ? 'text-slate-400' : 'text-slate-300/90'} ${isGatewayLog ? 'dy-gateway-activity-message' : ''}`}>{isGatewayLog ? item.detail : <LiveText text={item.detail} />}</p>
                {isGatewayLog && (
                  <div className="dy-gateway-activity-meta mt-2 flex flex-wrap gap-1.5">
                    <span className="dy-gateway-activity-stream" data-stream={item.stream}>{item.stream}</span>
                    {item.level && <span>{item.level}</span>}
                    {item.source && <span>{item.source}</span>}
                  </div>
                )}
                {item.files.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {item.files.map((file) => <span key={file} className="max-w-[240px] truncate rounded-md border border-amber-300/15 bg-amber-300/[0.04] px-2 py-1 font-mono text-[12px] text-amber-100">{file}</span>)}
                  </div>
                )}
              </div>
            </div>
          </div>
        )
      })}
      {!activity.length && <div className="rounded-xl border border-dashed border-white/[0.06] py-10 text-center text-[12px] font-medium text-slate-400">No Gateway activity recorded yet.</div>}
    </div>
  )
})

const GatewayActivityWorkspace = memo(function GatewayActivityWorkspace({
  agentById,
  gatewayLogs,
}: {
  agentById: Map<string, OpenClawAgent>
  gatewayLogs: GatewayLogEntry[]
}) {
  const agentResponses = useNexusStore((state) => state.agentResponses)
  const missionFeed = useNexusStore((state) => state.missionFeed)
  const clearCutoffMs = useRuntimeMonitorClearCutoffMs()
  const [showInternalDiagnostics, setShowInternalDiagnostics] = useState(false)
  const visibleAgentResponseCount = agentResponses.filter((entry) => isRuntimeMonitorEntryVisible(entry.timestamp, clearCutoffMs)).length
  const visibleMissionEventCount = unmirroredMissionEvents(
    missionFeed.filter((event) => isRuntimeMonitorEntryVisible(event.timestamp, clearCutoffMs)),
    agentResponses,
  ).length
  const visibleGatewayLogCount = showInternalDiagnostics
    ? gatewayLogs.filter((entry) => isRuntimeMonitorEntryVisible(entry.timestamp, clearCutoffMs)).length
    : 0
  const visibleActivityCount = Math.min(48, visibleAgentResponseCount + visibleMissionEventCount + visibleGatewayLogCount)
  const projectedGatewayLogs = useMemo(
    () => projectGatewayLogEntriesForSurface(
      gatewayLogs.filter((entry) => isRuntimeMonitorEntryVisible(entry.timestamp, clearCutoffMs)),
      showInternalDiagnostics ? 'operator' : 'user',
    ),
    [clearCutoffMs, gatewayLogs, showInternalDiagnostics],
  )

  return (
    <div className="dy-monitor-logs-workspace" data-log-workspace="true">
      <header className="dy-monitor-logs-hero">
        <div className="dy-monitor-logs-hero__brand"><img src={AUTOMNIA_LOCKUP_SRC} alt="Automnia AI Nexus" draggable={false} /></div>
        <div className="dy-monitor-logs-hero__stats" aria-label="Gateway activity summary">
          <div><strong>{visibleAgentResponseCount + visibleMissionEventCount}</strong><span>agent runs</span></div>
          <div><strong>{visibleGatewayLogCount}</strong><span>Gateway logs</span></div>
          <div><strong>{visibleActivityCount}</strong><span>showing</span></div>
        </div>
      </header>

      <section className="dy-monitor-log-surface" aria-labelledby="gateway-activity-title">
        <div className="dy-monitor-log-surface__head">
          <div>
            <span>Agent feed</span>
            <h3 id="gateway-activity-title">Agent Activity</h3>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <span>{visibleActivityCount} recent</span>
            <button
              type="button"
              className="dy-monitor-tool-button"
              onClick={() => setShowInternalDiagnostics((current) => !current)}
              aria-pressed={showInternalDiagnostics}
              title={showInternalDiagnostics ? 'Hide raw Gateway diagnostics from this activity view.' : 'Show raw Gateway diagnostics for operator troubleshooting.'}
            >
              {showInternalDiagnostics ? 'Hide internal diagnostics' : 'Show internal diagnostics'}
            </button>
          </div>
        </div>
        <GatewayActivityPanel agentById={agentById} gatewayLogs={projectedGatewayLogs} />
      </section>
    </div>
  )
})

export const LiveOperationMonitor = memo(function LiveOperationMonitor({
  status: runtimeStatus,
  error: runtimeError,
  onRefresh: refreshRuntimeStatus,
}: {
  status: RuntimeStatus | null
  error: string
  onRefresh: () => void
}) {
  const activePartyIds = useNexusStore((state) => state.activePartyIds)
  const agents = useNexusStore((state) => state.agents)
  const resetSimulation = useNexusStore((state) => state.resetSimulation)
  const [tab, setTab] = useRememberedState<MonitorTab>('monitor-tab', 'gateway')
  const [doctorRun, setDoctorRun] = useState<DoctorRun | null>(null)
  const [doctorError, setDoctorError] = useState('')
  const [doctorBusy, setDoctorBusy] = useState(false)
  const [doctorReportOpen, setDoctorReportOpen] = useState(false)
  const [gatewayRestartBusy, setGatewayRestartBusy] = useState(false)
  const [gatewayRestartError, setGatewayRestartError] = useState('')
  const [dismissedDoctorRunKey, setDismissedDoctorRunKey] = useState(readDismissedDoctorRunKey)
  const [cleanSlateBusy, setCleanSlateBusy] = useState(false)
  const [cleanSlateError, setCleanSlateError] = useState('')
  const [cleanSlateResult, setCleanSlateResult] = useState<RuntimeMonitorClearResult | null>(null)

  const activePartyIdSet = useMemo(() => new Set(activePartyIds), [activePartyIds])
  const visibleAgents = useMemo(() => agents.filter((agent) => activePartyIdSet.has(agent.id)), [agents, activePartyIdSet])
  const agentById = useMemo(() => new Map(agents.map((agent) => [agent.id, agent])), [agents])
  const persistedDoctorRun = runtimeStatus?.diagnostics?.doctor?.lastRun || null
  const rawDisplayedDoctorRun = doctorRun || (doctorError ? null : persistedDoctorRun)
  const rawDisplayedDoctorRunKey = doctorRunDismissKey(rawDisplayedDoctorRun)
  const doctorPanelDismissed = !doctorError && Boolean(rawDisplayedDoctorRunKey) && rawDisplayedDoctorRunKey === dismissedDoctorRunKey
  const displayedDoctorRun = doctorPanelDismissed ? null : rawDisplayedDoctorRun
  const displayedDoctorRunPersisted = !doctorRun && !doctorError && Boolean(persistedDoctorRun) && !doctorPanelDismissed
  const displayedDoctorRunStale = displayedDoctorRunPersisted && doctorSnapshotIsStale(displayedDoctorRun)
  const doctorReportAvailable = Boolean(doctorError || (rawDisplayedDoctorRun && !doctorPanelDismissed))
  const doctorPanelId = useId()

  const runDoctor = async () => {
    setDoctorBusy(true)
    setDoctorReportOpen(false)
    setDoctorError('')
    try {
      const result = await runRuntimeDoctor()
      setDismissedDoctorRunKey('')
      rememberDismissedDoctorRunKey('')
      setDoctorRun(result)
      refreshRuntimeStatus()
    } catch (error) {
      setDoctorError(error instanceof Error ? error.message : String(error))
    } finally {
      setDoctorBusy(false)
    }
  }

  const openDoctorRecoveryTarget = (target: DoctorRecoveryTarget) => {
    if (target.kind === 'monitor') {
      setTab(target.target)
      return
    }
    window.dispatchEvent(new CustomEvent('automnia:navigate', { detail: target.target }))
  }

  const acceptDoctorRepairResult = (result: DoctorRun) => {
    setDoctorRun(result)
    setDoctorError('')
    setDismissedDoctorRunKey('')
    rememberDismissedDoctorRunKey('')
    refreshRuntimeStatus()
  }

  const restartGateway = async () => {
    setGatewayRestartBusy(true)
    setGatewayRestartError('')
    try {
      await restartGatewayRuntime()
      refreshRuntimeStatus()
    } catch (error) {
      setGatewayRestartError(error instanceof Error ? error.message : String(error))
    } finally {
      setGatewayRestartBusy(false)
    }
  }

  const cleanSlate = async () => {
    setCleanSlateBusy(true)
    setCleanSlateError('')
    setCleanSlateResult(null)
    resetSimulation()
    setDoctorRun(null)
    setDoctorError('')
    setDismissedDoctorRunKey('')
    rememberDismissedDoctorRunKey('')
    setDoctorReportOpen(false)
    try {
      const result = await clearRuntimeMonitor()
      setCleanSlateResult(result)
    } catch (error) {
      setCleanSlateError(error instanceof Error ? error.message : String(error))
      refreshRuntimeStatus()
    } finally {
      setCleanSlateBusy(false)
    }
  }

  const dismissDoctorPanel = () => {
    const key = doctorRunDismissKey(rawDisplayedDoctorRun)
    if (key) {
      setDismissedDoctorRunKey(key)
      rememberDismissedDoctorRunKey(key)
    }
    setDoctorRun(null)
    setDoctorError('')
    setDoctorReportOpen(false)
  }

  return (
    <section data-dui-panel="monitor" data-monitor-active-tab={tab} className="dy-monitor-shell overflow-hidden rounded-none border border-white/[0.06] bg-[linear-gradient(180deg,#101112,#080909)] shadow-2xl shadow-black/40">
      {doctorReportOpen && (
        <div id={doctorPanelId}>
          <DoctorPanel
            run={displayedDoctorRun}
            error={doctorError}
            persisted={displayedDoctorRunPersisted}
            stale={displayedDoctorRunStale}
            onDismiss={dismissDoctorPanel}
            onOpenRecoveryTarget={openDoctorRecoveryTarget}
            onRepairCompleted={acceptDoctorRepairResult}
          />
        </div>
      )}
      {gatewayRestartError && (
        <div className="border-b border-white/[0.04] bg-black/20 px-5 py-3">
          <div
            className="rounded-xl border border-rose-400/15 bg-rose-400/[0.04] px-4 py-3 text-[11px] leading-relaxed text-rose-200/90"
            role="alert"
          >
            Restart Gateway failed: {gatewayRestartError}
          </div>
        </div>
      )}
      {cleanSlateResult && !cleanSlateError && (
        <div className="border-b border-white/[0.04] bg-black/20 px-5 py-3">
          <div
            className="dy-clean-slate-notice"
            role="status"
            aria-live="polite"
          >
            <div className="dy-clean-slate-heading">
              <span className="dy-clean-slate-check" aria-hidden="true">✓</span>
              <div>
                <p className="dy-clean-slate-eyebrow">Monitor maintenance</p>
                <strong className="dy-clean-slate-title">Clean Slate complete.</strong>
                <p className="dy-clean-slate-subtitle">The local runtime view is fresh and active work was left untouched.</p>
              </div>
            </div>

            <div className="dy-clean-slate-metrics" aria-hidden="true">
              <div className="dy-clean-slate-metric">
                <strong>{cleanSlateResult.cleared.gatewayLogs}</strong>
                <span>gateway logs</span>
              </div>
              <div className="dy-clean-slate-metric">
                <strong>{cleanSlateResult.cleared.gatewayLogTailSnapshots}</strong>
                <span>log snapshots</span>
              </div>
              <div className="dy-clean-slate-metric">
                <strong>{cleanSlateResult.cleared.recentRuns}</strong>
                <span>runtime calls</span>
              </div>
              <div className="dy-clean-slate-metric dy-clean-slate-metric--quiet">
                <strong>{cleanSlateResult.activeRuns}</strong>
                <span>active runs left running</span>
              </div>
            </div>

            {cleanSlateResult.sessionLockCleanup && (
              <p className="dy-clean-slate-locks" aria-hidden="true">
                <span>Session lock sweep</span>
                <span>{cleanSlateResult.sessionLockCleanup.scanned} scanned</span>
                <span>{cleanSlateResult.sessionLockCleanup.removed} stale removed</span>
                {cleanSlateResult.sessionLockCleanup.errors > 0 && <span>{cleanSlateResult.sessionLockCleanup.errors} errors</span>}
              </p>
            )}

            <p className="dy-clean-slate-preserved">
              <span>Preserved</span>
              <span>Durable OpenClaw transcripts</span>
              <span>Active Gateway work</span>
            </p>

            <span className="sr-only">{cleanSlateSummary(cleanSlateResult)} Monitor cache was cleared; durable OpenClaw transcripts and active Gateway work were preserved.</span>
          </div>
        </div>
      )}
      {cleanSlateError && (
        <div className="border-b border-white/[0.04] bg-black/20 px-5 py-3">
          <div
            className="rounded-xl border border-rose-400/15 bg-rose-400/[0.04] px-4 py-3 text-[11px] leading-relaxed text-rose-200/90"
            role="alert"
          >
            Clean Slate failed: {cleanSlateError}
          </div>
        </div>
      )}

      {/* Tabs */}
      <div className="dy-monitor-tabs border-b border-white/[0.04] px-5 py-3">
        <div className="dy-monitor-tabbar">
          <div
            className="dy-monitor-tab-list flex gap-1 rounded-none border border-white/[0.05] bg-white/[0.015] p-1"
            role="tablist"
            aria-label="Monitor views"
          >
          {(['gateway', 'heartbeat', 'performance', 'logs'] as MonitorTab[]).map((item) => (
            <Button key={item} id={`monitor-tab-${item}`} data-monitor-tab={item} role="tab" onClick={() => setTab(item)} data-active={tab === item ? 'true' : 'false'} aria-selected={tab === item} aria-controls={`monitor-panel-${item}`} title={MONITOR_TAB_TITLE[item]}
              variant={tab === item ? 'primary' : 'quiet'}
              size="compact"
              leadingIcon={<MonitorTabIcon tab={item} />}
              className={`flex-1 rounded-none px-3 py-2 text-[12px] font-semibold uppercase tracking-[0.14em] transition-all ${tab === item ? 'bg-white/[0.065] text-slate-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]' : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.02]'}`}>
              {item === 'heartbeat' ? 'schedule' : item}
            </Button>
          ))}
          </div>
          <div className="dy-monitor-tools">
            <Button disabled={doctorBusy} onClick={runDoctor} className="dy-monitor-tool-button dy-monitor-doctor-button" title="Run runtime doctor" size="compact" variant="secondary" loading={doctorBusy}>
              {doctorBusy ? 'Doctor running' : 'Doctor'}
            </Button>
            {doctorReportAvailable && (
              <Button
                onClick={() => setDoctorReportOpen((open) => !open)}
                aria-expanded={doctorReportOpen}
                aria-controls={doctorReportOpen ? doctorPanelId : undefined}
                className="dy-monitor-tool-button dy-doctor-report-toggle"
                title={doctorReportOpen ? 'Hide the last Doctor report' : 'View the last Doctor report'}
                size="compact"
                variant="quiet"
              >
                {doctorReportOpen ? 'Close' : 'Report'}
              </Button>
            )}
            <Button
              disabled={gatewayRestartBusy}
              onClick={() => void restartGateway()}
              size="compact"
              variant="secondary"
              loading={gatewayRestartBusy}
              className="dy-monitor-tool-button dy-gateway-restart-button"
              title="Restart the OpenClaw Gateway and refresh runtime status."
            >
              {gatewayRestartBusy ? 'Restarting' : 'Restart Gateway'}
            </Button>
            <Button
              disabled={cleanSlateBusy}
              onClick={() => void cleanSlate()}
              size="compact"
              variant="secondary"
              loading={cleanSlateBusy}
              className="dy-monitor-tool-button dy-monitor-clean-slate-button"
              title="Clear local monitor cache, log tail snapshots, recent runtime calls, and stale session locks without stopping active Gateway runs."
            >
              {cleanSlateBusy ? 'Cleaning' : 'Clean Slate'}
            </Button>
          </div>
        </div>
      </div>

      <div
        id={`monitor-panel-${tab}`}
        className="dy-monitor-body p-5"
        role="tabpanel"
        aria-labelledby={`monitor-tab-${tab}`}
      >
        {tab === 'heartbeat' && <MonitorHeartbeatPanel visibleAgents={visibleAgents} />}

        {tab === 'performance' && <MonitorPerformancePanel visibleAgents={visibleAgents} />}

        {tab === 'logs' && <GatewayActivityWorkspace agentById={agentById} gatewayLogs={runtimeStatus?.gateway.logs || []} />}

        {tab === 'gateway' && (
          <RuntimeGatewayPanel status={runtimeStatus} error={runtimeError} agentById={agentById} onRefresh={refreshRuntimeStatus} />
        )}
      </div>
    </section>
  )
})
