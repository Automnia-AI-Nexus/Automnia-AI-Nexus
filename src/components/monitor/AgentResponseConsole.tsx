import { PluginRequests } from './PluginInstallCard'
import { conversationParts } from '../../store/chatDirections'
import { useNoticeExpiry } from '../../hooks/useNoticeExpiry'
import { ListMagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/ListMagnifyingGlass'
import { CaretDownIcon } from '@phosphor-icons/react/dist/csr/CaretDown'
import { runtimeDisplayText } from '../../utils/runtimeDisplayText'
import { LinkSimpleIcon } from '@phosphor-icons/react/dist/csr/LinkSimple'
import type { ChatThread } from '../../store/chatThreads'
import { latestUnreadByAgent } from '../../store/conversationDirectory'
import { ConversationDialog, type HistoryDialog, type RunHistoryCommand } from './ConversationActions'
import { measuredRuntime } from '../../store/runMetrics'
import { removeChatActivity } from '../../store/chatActivityHistory'
import { createResponseLifecycleSelector } from '../../store/responseSubscriptions'
import { useChatHistory } from './useChatHistory'
import { ChatSidebar } from './ChatSidebar'
import { ChatTeamControl } from './ChatTeamControl'
import { ClockIcon } from '@phosphor-icons/react/dist/csr/Clock'
import { cardActivityStatus } from '../../store/agentActivitySelector'
import { teamMembers, teamReadiness, type TeamChoice } from '../../store/teamChat'
import { withoutChatTelemetry } from './agentWorkTimeline'
import { useAgentVoiceStore } from '../../speech/agentVoiceStore'
import { XIcon } from '@phosphor-icons/react/dist/csr/X'
import { GearSixIcon } from '@phosphor-icons/react/dist/csr/GearSix'
import { MagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlass'
import { CornersOutIcon } from '@phosphor-icons/react/dist/csr/CornersOut'
import { CornersInIcon } from '@phosphor-icons/react/dist/csr/CornersIn'
import { CopyIcon } from '@phosphor-icons/react/dist/csr/Copy'
import { CheckIcon } from '@phosphor-icons/react/dist/csr/Check'
import { PencilSimpleIcon } from '@phosphor-icons/react/dist/csr/PencilSimple'
import { CaretRightIcon } from '@phosphor-icons/react/dist/csr/CaretRight'
import { UsersThreeIcon } from '@phosphor-icons/react/dist/csr/UsersThree'
import { MicrophoneIcon } from '@phosphor-icons/react/dist/csr/Microphone'
import { FileIcon } from '@phosphor-icons/react/dist/csr/File'
import { PlusIcon } from '@phosphor-icons/react/dist/csr/Plus'
import { ListIcon } from '@phosphor-icons/react/dist/csr/List'
import { ClockCounterClockwiseIcon } from '@phosphor-icons/react/dist/csr/ClockCounterClockwise'
import { useCompactChatLayout } from '../../hooks/useCompactChatLayout'
import { CaretLeftIcon } from '@phosphor-icons/react/dist/csr/CaretLeft'
import { DotsThreeIcon } from '@phosphor-icons/react/dist/csr/DotsThree'
import { NotePencilIcon } from '@phosphor-icons/react/dist/csr/NotePencil'
import { ArrowUpIcon } from '@phosphor-icons/react/dist/csr/ArrowUp'
import { GatewayStartupIndicator } from '../layout/GatewayStartupIndicator'
import { AvatarFallback } from '../ui/AvatarFallback'
import { useRememberedState } from '../../hooks/useRememberedState'
import { Fragment, memo, useCallback, useDeferredValue, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type MouseEvent as ReactMouseEvent, type WheelEvent } from 'react'
import { createPortal } from 'react-dom'
import { useFilter } from '@react-aria/i18n'
import { Dialog, useDialogFocus } from '../ui/Dialog'
import { filterConversationHistory, type HistoryFilter, indexResponseActivity, selectResponseHistory, selectTargetAgentRuns } from '../../store/responseHistoryIndex'
import { readTeams, watchTeams } from '../../store/savedTeams'
import { rosterKey } from '../../store/chatThreads'
import { FormattedPrompt } from './ComposerFormatting'
import { applyFormat, type Format } from './chatFormatting'
import { followsAfterScroll } from './chatScroll'
import { StreamedResponseMarkdown } from './ResponseMarkdown'
import { AgentConversationWork } from './AgentConversationWork'
import { DraftMedia } from './MediaPreview'
import { SentAttachment } from './ArtifactPreview'
import { mediaKind } from '../../utils/chatMedia'
import { readChatActivity } from '../../store/chatActivityHistory'
import { withoutPublicProgress } from '../../utils/publicAgentProgress'
import { AgentResponseCodeChanges } from './AgentResponseCodeChanges'
import { AgentResponseModelDetails } from './AgentResponseModelDetails'
import { QueuedFollowupControls } from './QueuedFollowupControls'
import { takeBarChat } from '../settings/commandBar'
import { cancelRecoverableAgentTurn } from '../../api/agentTurns'
import { apiErrorMessage, apiRequest } from '../../api/client'
import { isUploadResponse } from '../../api/responseValidation'
import { compressAttachmentImage } from './attachmentImage'
import { abortRuntimeRun, restartGatewayRuntime, useRuntimeSummaryStatus } from '../../hooks/useRuntimeStatus'
import type { GatewayStabilityStatus, RuntimeRun } from '../../hooks/useRuntimeStatus'
import {
  commandConsoleQueueAgeMs,
  isCommandConsoleQueueStale,
  makeCommandConsoleDraftStorageKey,
  removeCommandConsoleDraft,
  removeCommandConsoleQueueReceipts,
  readCommandConsoleDraft,
  STALE_COMMAND_CONSOLE_QUEUE_AGE_MS,
  writeCommandConsoleDraft,
  PROMPT_HISTORY_STORAGE_KEY,
  type CommandConsoleDraft,
} from '../../store/commandConsoleState'
import { useNexusStore } from '../../store/nexusStore'
import type { AgentResponse, AgentTurnAttachment, OpenClawAgent } from '../../types/nexus'
import { apiUrl } from '../../utils/apiUrl'
import { fetchControlCenterWithAuth } from '../../api/authenticatedFetch'
import { parseShortcut, runShortcut, shortcuts } from './chatCommands'
import { useLicense } from '../../context/useLicense'
import { useAuth } from '../../context/useAuth'
import { useUserProfileAvatar } from '../../hooks/useUserProfileAvatar'
import { redactDiagnosticText } from '../../utils/diagnosticRedaction'
import { copyText } from '../../utils/copyText'
import { buildAgentAttachmentMessage } from '../../utils/agentAttachmentMessage'
import { resolveUserProfileIdentity } from '../../utils/userProfileAvatar'
import { agentPortraitSrc } from '../../utils/portrait'
import { describeAgentModel } from '../../utils/agentModelDisplay'
import { runOutcomeLabel, stoppedReplyText } from '../../utils/runOutcome'
import { failureRecoveryForKind, type FailureRecovery, type FailureRecoveryAction } from '../../utils/failureRecovery'
import { createSseFrameParser } from '../../utils/sseStream'
import { releaseStreamReader } from '../../utils/releaseStreamReader'
import { automniaRelayModelLabel, resolveLicenseEntitlement } from '../../utils/licenseEntitlement'
import { formatAutomniaCredits } from '../../utils/creditDisplay'
import { buildGatewayStartupNotice } from '../../utils/gatewayStartupNotice'
import {
  decodeAudioToMono16Khz,
  friendlyMicrophoneError,
  observeAudioTrackEnd,
  preferredRecordingMimeType,
  requestSpeechMicrophone,
  voiceRecordingFileName,
} from '../../speech/audioCapture'
import {
  prepareLocalSpeechModel,
  transcribeAudioLocally,
  type LocalSpeechProgress,
} from '../../speech/localSpeechClient'
import {
  SPEECH_SETTINGS_CHANGED_EVENT,
  readSpeechSettings,
  type SpeechSettings,
  type SpeechTranscriptionMode,
} from '../../speech/speechSettings'
import { encodeSpeechWav, prepareAudioForSpeechRecognition } from '../../speech/audioProcessing'
import { openMicrophoneSettings } from '../../speech/microphonePermissions'
import { startDictationPreview } from '../../speech/dictationPreview'
import { useStreamedReplyText } from './chatTextMotion'
import { monitorVoiceActivity } from '../../speech/voiceActivity'
import { Badge, Button, IconButton } from '../ui'
import type { BadgeTone } from '../ui'
import { ProjectFolderControl } from '../workspace/ProjectFolderControl'
import { ChatModelMenu } from './ChatModelMenu'
import { CONSOLE_THINKING_LABELS, readConsoleThinking, saveConsoleThinking, subscribeToConsoleThinking, type ConsoleThinkingLevel } from '../../store/commandConsoleRuntimePolicy'
import { BookmarkButton, Bookmarks } from '../bookmarks/Bookmarks'
import { ChatJumpToLatest } from './ChatNavigationControls'
import './command-console-jump-latest.css'
import './agent-chat-refinements.css'
import './compact-conversation.css'
import './attachment-tray.css'
import './composer-voice.css'
const RARITY_RING: Record<string, string> = {
  legendary: 'ring-[#f2cc62]/55',
  epic: 'ring-[#b895d6]/45',
  rare: 'ring-[#78e7f5]/40',
  common: 'ring-white/12',
}

const AUTOMNIA_RUNTIME_MARK_SRC = '/brand/automnia-ai-nexus-logo-transparent-cropped.png'
const MESSAGE_RENDER_LIMIT = 60
const MAX_PROMPT_HISTORY = 36
const DRAFTS_DISPOSED = 'console-drafts-disposed'
const LANE_DIAGNOSTIC_WARN_MS = 10 * 60 * 1000
const LANE_DIAGNOSTIC_STALLED_MS = 30 * 60 * 1000
const LANE_DIAGNOSTIC_TICK_MS = 30 * 1000
const VOICE_WAVEFORM_PROFILE = [0.46, 0.7, 0.94, 1, 0.86, 0.64, 0.42]
const COMMAND_CONSOLE_ACCEPTED_FILE_TYPES = [
  'image/*', 'audio/*', 'video/*',
  '.pdf', '.doc', '.docx', '.docm', '.odt', '.rtf', '.ppt', '.pptx', '.pptm', '.odp', '.xls', '.xlsx', '.xlsm', '.ods', '.epub',
  '.txt', '.md', '.markdown', '.json', '.jsonl', '.csv', '.tsv', '.log', '.xml', '.yaml', '.yml',
  '.html', '.htm', '.css', '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs',
  '.py', '.ipynb', '.java', '.go', '.rs', '.c', '.cc', '.cpp', '.h', '.hpp', '.cs',
  '.php', '.rb', '.sh', '.bash', '.zsh', '.ps1', '.sql', '.toml', '.ini', '.env',
  '.mp3', '.wav', '.m4a', '.aac', '.ogg', '.oga', '.flac', '.opus', '.aiff', '.aif', '.amr', '.caf',
  '.mp4', '.m4v', '.mov', '.webm', '.mpeg', '.mpg', '.mpegps', '.avi', '.mkv', '.3gp', '.wmv', '.flv',
].join(',')

function readPromptHistory(): string[] {
  if (typeof window === 'undefined') return []
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(PROMPT_HISTORY_STORAGE_KEY) || '[]')
    if (!Array.isArray(parsed)) return []
    const history = parsed
      .filter((entry): entry is string => typeof entry === 'string' && Boolean(entry.trim()))
      .slice(0, MAX_PROMPT_HISTORY)
    if (history.length < parsed.length) {
      try {
        window.localStorage.setItem(PROMPT_HISTORY_STORAGE_KEY, JSON.stringify(history))
      } catch {
        // Keep the in-memory limit even when local storage is unavailable.
      }
    }
    return history
  } catch {
    return []
  }
}

function writePromptHistory(history: string[]): void {
  try {
    window.localStorage.setItem(PROMPT_HISTORY_STORAGE_KEY, JSON.stringify(history.slice(0, MAX_PROMPT_HISTORY)))
  } catch {
    // Prompt history is a convenience; sending must not depend on storage.
  }
}

type PendingAttachmentKind = 'image' | 'audio' | 'video' | 'document' | 'spreadsheet' | 'presentation' | 'code' | 'data' | 'file'

type PendingAttachment = {
  id: string
  uploaded?: AgentTurnAttachment
  error?: string
  file: File
  kind: PendingAttachmentKind
}

type CommandConsoleUploadPayload = {
  attachment?: AgentTurnAttachment
}

type AgentMessageMeta = {
  name: string
  role: string
  rarity: string
  portrait: string
  model?: OpenClawAgent['model']
}

type ConsoleStreamState = 'connecting' | 'live' | 'reconnecting' | 'offline'

type ConsoleStreamHealth = {
  state: ConsoleStreamState
  detail: string
  retries: number
}

type VoiceInputPhase = 'idle' | 'requesting' | 'recording' | 'processing'
type VoiceDeliveryTarget =
  | { kind: 'draft'; route?: string }
  | { kind: 'agent' | 'party'; agentIds: string[] }
type ProfileVoiceHold = { pointerId: number; timer: number; held: boolean; started: boolean }

const PROFILE_VOICE_HOLD_DELAY_MS = 180

type OnlineSpeechTranscriptionPayload = {
  text: string
  model: string
  provider: 'openai' | 'google'
}

function messageClock(ts: string) {
  const date = new Date(ts)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

function messageTimestampTitle(ts: string) {
  const date = new Date(ts)
  if (Number.isNaN(date.getTime())) return ts
  return date.toLocaleString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  })
}

function compactModelLabel(modelId?: string) {
  const cleaned = modelId?.trim()
  if (!cleaned) return ''
  if (cleaned.toLowerCase().startsWith('automnia-cloud/')) return automniaRelayModelLabel(cleaned)
  const parts = cleaned.split('/').filter(Boolean)
  return parts.at(-1) || cleaned
}

function billingRouteLabel(entry: AgentResponse, hostedCreditsFirst = false): { label: string; title: string; tone: BadgeTone } | null {
  const modelId = entry.modelId?.trim().toLowerCase() || ''
  const transport = entry.transport?.trim().toLowerCase() || ''
  const selectedRoute = entry.billingRoute || (
    entry.usagePriority === 'automnia_only' || entry.usagePriority === 'automnia_first'
      ? 'automnia-only'
      : entry.usagePriority === 'automnia_first_with_provider_fallback'
        ? 'automnia-first'
      : entry.usagePriority === 'provider_first'
        ? 'provider-first'
        : entry.usagePriority === 'byok_only'
          ? 'provider-only'
          : ''
  )
  const balance = typeof entry.remainingCredits === 'number' && Number.isFinite(entry.remainingCredits)
    ? `${formatAutomniaCredits(entry.remainingCredits)} remaining`
    : 'Balance will refresh after the Automnia Cloud response is confirmed.'
  if (selectedRoute === 'automnia-only') {
    return { label: 'Automnia credits', title: `Automnia credits only. ${balance}`, tone: 'success' }
  }
  if (selectedRoute === 'automnia-first') {
    return { label: 'Automnia → provider', title: `Automnia credits first, with your provider as fallback. ${balance}`, tone: 'success' }
  }
  if (selectedRoute === 'provider-first') {
    return {
      label: 'Provider → Automnia',
      title: 'Your connected provider is tried first. Automnia hosted credits are used only if the Gateway falls back.',
      tone: 'info',
    }
  }
  if (selectedRoute === 'provider-only') {
    return { label: 'Provider only', title: 'Provider-only route. Automnia hosted credits are bypassed for this request.', tone: 'info' }
  }
  const hostedCredits = hostedCreditsFirst || modelId.startsWith('automnia-cloud/') || transport === 'automnia-cloud-relay'
  if (hostedCredits) {
    return { label: 'Automnia credits', title: `Automnia credits only. ${balance}`, tone: 'success' }
  }
  if (modelId || transport.includes('gateway') || transport.includes('openclaw')) {
    return { label: 'Your provider', title: 'BYOK or /runtime route. The configured provider account bills this request, not Automnia hosted credits.', tone: 'info' }
  }
  return null
}

function paintVoiceWaveform(element: HTMLSpanElement | null, level: number) {
  if (!element) return
  const normalized = Math.max(0, Math.min(1, level))
  for (const [index, bar] of Array.from(element.children).entries()) {
    const profile = VOICE_WAVEFORM_PROFILE[index] || 0.7
    const shapedLevel = Math.max(0.12, Math.min(1, normalized * profile + (index % 2 ? 0.08 : 0.03)))
    const target = bar as HTMLElement
    target.style.height = `${Math.round(3 + shapedLevel * 15)}px`
    target.style.opacity = `${0.48 + shapedLevel * 0.52}`
  }
}

function paintProfileVoiceWaveforms(level: number) {
  if (typeof document === 'undefined') return
  for (const waveform of document.querySelectorAll<HTMLSpanElement>('.dy-chat-profile__voice-waveform')) {
    paintVoiceWaveform(waveform, level)
  }
}

function formatMs(value?: number) {
  if (!value || value < 0) return ''
  if (value < 1000) return `${Math.round(value)}ms`
  return `${(value / 1000).toFixed(1)}s`
}

function formatShortElapsed(ms: number) {
  if (!Number.isFinite(ms) || ms <= 0) return ''
  if (ms < 1000) return `${Math.round(ms)}ms`
  if (ms < 60_000) return `${Math.round(ms / 1000)}s`
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)}m`
  return `${Math.round(ms / 3_600_000)}h`
}

function runtimeRunDisplayLabel(run: RuntimeRun) {
  if (run.agentId) return run.agentId
  if (run.command.toLowerCase().includes('gateway chat')) return 'Thinking…'
  return 'Runtime task'
}

function isInternalGatewayStartupRun(run: RuntimeRun) {
  return !run.agentId && /\bopenclaw\s+plugins\s+registry\s+--refresh\b/i.test(run.command)
}

function runtimeRunCommandPreview(command: string) {
  const compact = command.replace(/\s+/g, ' ').trim()
  if (compact.length <= 180) return compact
  return `${compact.slice(0, 177).trim()}...`
}

function runtimeActionErrorMessage(error: unknown) {
  return error instanceof Error && error.message ? error.message : String(error)
}

function formatFileSize(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB'
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`
}

function fileExtension(fileName: string) {
  const match = fileName.toLowerCase().match(/\.([a-z0-9]+)$/)
  return match?.[1] || ''
}

function pendingAttachmentKind(file: File): PendingAttachmentKind {
  const mime = file.type.toLowerCase()
  const ext = fileExtension(file.name)
  const media = mediaKind(file.name)
  if (media) return media
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('audio/')) return 'audio'
  if (mime.startsWith('video/')) return 'video'
  if (['pdf', 'doc', 'docx', 'rtf'].includes(ext)) return 'document'
  if (['xls', 'xlsx', 'csv', 'tsv'].includes(ext)) return 'spreadsheet'
  if (['ppt', 'pptx'].includes(ext)) return 'presentation'
  if (['json', 'jsonl', 'xml', 'yaml', 'yml', 'toml', 'ini', 'env'].includes(ext)) return 'data'
  if (['html', 'htm', 'css', 'js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'py', 'ipynb', 'java', 'go', 'rs', 'c', 'cc', 'cpp', 'h', 'hpp', 'cs', 'php', 'rb', 'sh', 'bash', 'zsh', 'ps1', 'sql'].includes(ext)) return 'code'
  if (['txt', 'md', 'markdown', 'log'].includes(ext) || mime.startsWith('text/')) return 'document'
  return 'file'
}

function attachmentKindLabel(kind: PendingAttachmentKind, file: File) {
  const ext = fileExtension(file.name)
  if (ext) return ext.toUpperCase()
  return kind.toUpperCase()
}

function timestampDeltaMs(start?: string, end?: string) {
  if (!start || !end) return 0
  const startMs = new Date(start).getTime()
  const endMs = new Date(end).getTime()
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return 0
  return Math.max(0, endMs - startMs)
}

function timestampMs(value?: string) {
  if (!value) return 0
  const parsed = new Date(value).getTime()
  return Number.isFinite(parsed) ? parsed : 0
}

function latestRunActivityMs(entry: AgentResponse) {
  const activityMs = (entry.activity || []).reduce((latest, event) => Math.max(latest, timestampMs(event.timestamp)), 0)
  return Math.max(
    activityMs,
    timestampMs(entry.progressUpdatedAt),
    timestampMs(entry.firstTokenAt),
    timestampMs(entry.startedAt),
    timestampMs(entry.timestamp),
  )
}

function transportLabel(value?: string, buffered?: boolean) {
  const clean = value?.trim()
  if (!clean) return buffered ? 'buffered' : ''
  if (clean.toLowerCase() === 'command-console-queue') return 'Queued'
  return clean
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase())
    .replace(/\b(Api|Http|Https|Json|Sse|Ws)\b/g, (match) => match.toUpperCase())
}

function metricLabel(label: string, value?: number | null) {
  return typeof value === 'number' && Number.isFinite(value)
    ? `${label} ${Math.max(0, Math.round(value))}`
    : ''
}

function gatewayStabilityWorkloadLabel(stability?: GatewayStabilityStatus | null) {
  if (!stability?.available) return ''
  const parts = [
    metricLabel('active', stability.summary.active),
    metricLabel('waiting', stability.summary.waiting),
    metricLabel('queued', stability.summary.queued),
  ].filter(Boolean)
  if (parts.length) return parts.join(' / ')
  return metricLabel('max queue', stability.summary.maxQueueDepth)
}

function gatewayStabilityTitle(stability?: GatewayStabilityStatus | null) {
  if (!stability) return 'Gateway diagnostics have not loaded yet.'
  if (!stability.available) {
    return stability.error
      ? `Gateway diagnostics unavailable: ${redactDiagnosticText(stability.error, 120)}`
      : 'Gateway diagnostics waiting for the backend gateway-client connection.'
  }
  const workload = gatewayStabilityWorkloadLabel(stability)
  const latest = stability.summary.latestEventType
    ? `Last event: ${redactDiagnosticText(stability.summary.latestEventType, 80)}${stability.summary.latestEventAt ? ` at ${messageClock(stability.summary.latestEventAt)}` : ''}.`
    : ''
  const warnings = stability.summary.recentWarnings.length
    ? `Warnings: ${stability.summary.recentWarnings.map((warning) => redactDiagnosticText(warning, 96)).join('; ')}.`
    : ''
  return [
    `Gateway diagnostics from ${stability.source}.`,
    workload ? `Workload: ${workload}.` : '',
    `Events: ${stability.count}${stability.dropped ? `, dropped ${stability.dropped}` : ''}.`,
    latest,
    warnings,
  ].filter(Boolean).join(' ')
}

function isRuntimeNoticeTransport(value?: string) {
  const clean = value?.trim().toLowerCase()
  return clean === 'buffered-openclaw' ||
    clean === 'gateway-chat-agent' ||
    clean === 'gateway-agent' ||
    clean === 'local-agent' ||
    clean === 'gateway-chat' ||
    clean === 'gateway' ||
    clean === 'local'
}

const gatewayStartupNarrativePattern = /(?:\bdispatch(?:ing|ed)\b.{0,100}\b(?:directly )?through (?:the )?(?:gateway|automnia control center)\b|\b(?:opening|dispatching|preparing|resolving|starting|setting up|creating|waiting for|connecting to|checking|initiali[sz]ing|retrying)\b.{0,100}\b(?:gateway|agent workspace|workspace|runtime session|provider route|agent session)\b|\b(?:gateway|runtime session)\b.{0,100}\b(?:runtime|initiali[sz]ation|startup|turn admission|admission|before connecting|setup)\b|\b(?:runtime ready|provider route confirmed|gateway route ready|preparing agent workspace|gateway admission)\b.{0,100}\b(?:dispatching|agent turn|provider|credits|workspace|session)?\b)/i

function withoutGatewayStartupNarrative(text: string) {
  const lines = text.trim().split('\n')
  const first = lines.findIndex((line) => line.trim() && !gatewayStartupNarrativePattern.test(line.trim()))
  return first < 0 ? '' : lines.slice(first).join('\n')
}

type ResponseCta = Omit<FailureRecovery, 'action'> & { action?: FailureRecoveryAction | 'cancel-queued' }

function responseCta(entry: AgentResponse, staleQueueAgeMs: number | null = null): ResponseCta | null {
  if (entry.streaming && entry.transport === 'command-console-queue') {
    const stale = staleQueueAgeMs !== null && staleQueueAgeMs >= STALE_COMMAND_CONSOLE_QUEUE_AGE_MS
    const queueDetail = entry.queuePosition && entry.queueDepth
      ? `Position ${entry.queuePosition} of ${entry.queueDepth}.`
      : 'Waiting for the active lane to finish.'
    return {
      label: stale ? 'Stale queued turn' : 'Queued',
      detail: stale
        ? `Waiting ${formatShortElapsed(staleQueueAgeMs)}. This turn has not started; cancel it if it is no longer needed.`
        : `${queueDetail} Starts automatically when the lane is free.`,
      action: 'cancel-queued',
    }
  }
  if (entry.streaming && (entry.runtimeNoticeActive || isRuntimeNoticeTransport(entry.transport))) return null
  if (entry.streaming) return null
  if (!entry.ok && entry.failureKind === 'team_blocked') {
    return { label: 'Command stopped', detail: 'This step was blocked or unconfirmed. Check the result before retrying.' }
  }
  if (!entry.ok) {
    const recovery = failureRecoveryForKind(entry.failureKind, entry.response)
    if (recovery) return recovery
  }
  return null
}



function portraitSrcForAgent(agent: Pick<OpenClawAgent, 'id' | 'portrait'>) {
  return agentPortraitSrc(agent.id, agent.portrait)
}

function portraitFailureKey(agentId: string, src: string) {
  return `${agentId}::${src}`
}

const ResponseMessage = memo(function ResponseMessage({
  past,
  entry,
  index,
  meta,
  avatarFailed,
  onPortraitFailed,
  onRetry,
  onRestartGateway,
  onCancelQueuedTurn,
  actionBusy,
  hostedCreditsFirst,
}: {
  entry: AgentResponse
  past: boolean
  index: number
  meta?: AgentMessageMeta
  avatarFailed: boolean
  onPortraitFailed: (agentId: string, src: string) => void
  onRetry: (prompt: string, ids: string[]) => boolean
  onRestartGateway: (entryId: string) => void
  onCancelQueuedTurn: (entryId: string) => void
  actionBusy: boolean
  hostedCreditsFirst: boolean
}) {
  const runtimeNoticeActive = Boolean(entry.streaming && (entry.runtimeNoticeActive || isRuntimeNoticeTransport(entry.transport)))
  const avatar = meta?.portrait || ''
  const name = meta?.name || entry.agentId
  const [queueClockMs, setQueueClockMs] = useState(() => Date.now())
  const [queueEditorOpen, setQueueEditorOpen] = useState(false)
  useEffect(() => {
    if (!entry.streaming || entry.transport !== 'command-console-queue') return
    const initialTick = window.setTimeout(() => setQueueClockMs(Date.now()), 0)
    const interval = window.setInterval(() => setQueueClockMs(Date.now()), 30_000)
    return () => {
      window.clearTimeout(initialTick)
      window.clearInterval(interval)
    }
  }, [entry.id, entry.streaming, entry.transport])
  const queueAgeMs = entry.transport === 'command-console-queue'
    ? commandConsoleQueueAgeMs(entry.queuedAt || entry.timestamp, queueClockMs)
    : null
  const staleQueued = entry.streaming
    && entry.transport === 'command-console-queue'
    && isCommandConsoleQueueStale(entry.queuedAt || entry.timestamp, queueClockMs)
  const role = meta?.role || ''
  // Runtime transport describes how the agent is executing; it does not make
  // the response a standalone Automnia message. Keep the real agent identity
  // visible so tool activity streams under the agent that owns the run.
  const displayName = name
  const displayRole = entry.job?.role ? entry.job.role[0].toUpperCase() + entry.job.role.slice(1) : role
  const displayAvatar = avatar
  const rarity = meta?.rarity || 'common'
  const avatarRing = RARITY_RING[rarity] ?? RARITY_RING.common
  const restoredActivity = useMemo(() => past || entry.steerPoints?.length ? [] : readChatActivity(entry.id, entry.agentId), [entry.id, entry.agentId, entry.steerPoints, past])
  const activity = entry.activity?.length ? entry.activity : restoredActivity
  const replyText = useMemo(() => withoutPublicProgress(entry.response, activity
    .filter((event) => event.type === 'message.block' || event.type === 'message.preview')
    // The live activity buffer retains 80 events, so long runs can lose an intro.
    .map((event) => event.label), { recoverMissingPrefix: activity.length >= 80 }), [entry.response, activity])
  const statusText = runOutcomeLabel(entry)
  const stopped = statusText === 'Cancelled'
  const filteredReply = useMemo(() => {
    const text = withoutChatTelemetry(stopped ? stoppedReplyText(replyText) : replyText, name)
    return !entry.ok && !entry.streaming && !stopped ? runtimeDisplayText(text) : text
  }, [replyText, name, stopped, entry.ok, entry.streaming])
  const hasContent = !!filteredReply
  const billingRoute = billingRouteLabel(entry, hostedCreditsFirst)
  const firstTokenMs = timestampDeltaMs(entry.queuedAt || entry.startedAt || entry.timestamp, entry.firstTokenAt)
  const firstTokenLabel = formatMs(firstTokenMs)
  const workedMs = measuredRuntime(entry) ?? 0
  const transport = transportLabel(entry.transport, entry.buffered)
  const queuePositionLabel = entry.transport === 'command-console-queue' && entry.queuePosition && entry.queueDepth
    ? `${entry.queuePosition}/${entry.queueDepth}`
    : ''
  const status = entry.streaming ? 'streaming' : stopped ? 'stopped' : entry.ok ? 'complete' : 'blocked'
  const replyTime = entry.completedAt || entry.timestamp
  const cta = stopped ? null : responseCta(entry, staleQueued ? queueAgeMs : null) || (!entry.ok && !entry.streaming
    ? { label: 'Recovery options', detail: 'Review the error before retrying.', action: undefined } : null)
  const [retried, setRetried] = useState(false)
  const hasActivity = activity.some((event) => event.type !== 'message.partial' && event.type !== 'message.final')
  const responseDetailsTitle = [
    firstTokenLabel ? `First output: ${firstTokenLabel}` : '',
    entry.tokenCountEstimate && entry.tokenCountEstimate > 0 ? 'Usage metered in Automnia credits' : '',
    transport ? `Transport: ${transport}` : '',
  ].filter(Boolean).join(' / ')
  const visibleReplyText = entry.streaming ? withoutGatewayStartupNarrative(filteredReply) : filteredReply
  const startupStatusOnly = !!replyText.trim() && !visibleReplyText
  const showAcceptedWork = entry.streaming && (startupStatusOnly || Boolean(entry.runtimeNoticeActive && !entry.firstTokenAt))
  const displayText = showAcceptedWork ? '' : hasContent ? visibleReplyText : entry.streaming || stopped || past ? '' : entry.ok ? (activity.some(event => event.type === 'message.block') ? '' : 'No output') : 'Couldn’t complete this request.'
  const showInlineThinking = showAcceptedWork || (entry.streaming && entry.transport === 'command-console-queue' && !hasContent && !hasActivity && !entry.progressLines?.length)
  const bodyState = showInlineThinking ? 'thinking' : hasContent ? 'response' : entry.ok ? 'empty' : 'blocked'
  // eslint-disable-next-line react-hooks/purity -- Limit entrance motion to newly arrived messages.
  const renderNow = Date.now()
  const cascadeIndex = Math.min(index, 5)

  const responseDetails = entry.streaming || past ? null : (
    <div className="dy-chat-response-details" role="group" aria-label="Response details">
      {meta?.model && <AgentResponseModelDetails model={meta.model} />}
      <div className="dy-command-message-meta">
        {firstTokenLabel && (
          <div className="dy-command-message-meta-group dy-command-message-meta-group--performance" aria-label="Response timing">
            <Badge className="dy-command-message-chip dy-command-message-chip--metric is-info" title="Time to first visible output" tone="info" size="micro">
              <span className="dy-command-message-chip-label">First</span>
              <strong className="dy-command-message-chip-value">{firstTokenLabel}</strong>
            </Badge>
          </div>
        )}

        {(transport || billingRoute) && (
          <div className="dy-command-message-meta-group dy-command-message-meta-group--routing" aria-label="Routing">
            {transport && (
              <Badge className="dy-command-message-chip dy-command-message-chip--route is-transport" title={responseDetailsTitle || `Transport: ${transport}`} tone="info" size="micro">
                <span className="dy-command-message-chip-label">Route</span>
                <strong className="dy-command-message-chip-value">{transport}</strong>
              </Badge>
            )}
            {billingRoute && (
              <Badge className="dy-command-message-chip dy-command-message-chip--route is-billing" title={billingRoute.title} tone={billingRoute.tone} size="micro">
                <span className="dy-command-message-chip-label">Billing</span>
                <strong className="dy-command-message-chip-value">{billingRoute.label}</strong>
              </Badge>
            )}
          </div>
        )}

        {hasContent && <div className="dy-response-bookmark">
          <BookmarkButton kind="response" sourceId={entry.id} title={displayName} text={filteredReply} />
        </div>}
        {entry.runtimeFallback && (
          <div className="dy-command-message-meta-group dy-command-message-meta-group--auxiliary" aria-label="Runtime fallback">
            <Badge
              className="dy-command-message-chip is-warning"
              title={`${entry.runtimeFallback.trigger.replace(/-/g, ' ')}: ${entry.runtimeFallback.detail}`}
              tone="warning"
              size="micro"
            >
              Fallback: {entry.runtimeFallback.source === 'gateway-chat' ? 'Gateway chat' : 'Gateway'} → {entry.runtimeFallback.destination === 'local' ? 'Local runtime' : 'Gateway'} · {entry.runtimeFallback.trigger.replace(/-/g, ' ')}
            </Badge>
          </div>
        )}

        {(queuePositionLabel || staleQueued) && (
          <div className="dy-command-message-meta-group dy-command-message-meta-group--auxiliary" aria-label="Additional response details">
            {staleQueued && (
              <Badge
                className="dy-command-message-chip is-warning"
                aria-label={`Stale queued turn after ${formatShortElapsed(queueAgeMs || 0)}. Cancel it if it is no longer needed.`}
                title={`This queued turn has not started after ${formatShortElapsed(queueAgeMs || 0)}.`}
                tone="warning"
                size="micro"
              >
                Stale queue · {formatShortElapsed(queueAgeMs || 0)}
              </Badge>
            )}
            {queuePositionLabel && (
              <Badge
                className="dy-command-message-chip is-queue"
                title={`Queue position ${entry.queuePosition} of ${entry.queueDepth}`}
                tone="warning"
                size="micro"
              >
                queue {queuePositionLabel}
              </Badge>
            )}
          </div>
        )}
      </div>
    </div>
  )

  return (
    <div
      key={entry.id}
      data-agent-rarity={rarity}
      data-message-state={status}
      data-failure-kind={entry.failureKind || undefined}
      data-agent-active={entry.streaming && !queuePositionLabel ? 'true' : undefined}
      data-message-transport={entry.transport || ''}
      data-cascade-enter={renderNow - timestampMs(entry.timestamp) < 2500 ? 'true' : 'false'}
      data-queue-stale={staleQueued ? 'true' : 'false'}
      data-runtime-notice={runtimeNoticeActive ? 'true' : 'false'}
      style={{ '--response-cascade-index': cascadeIndex, animationDelay: `${cascadeIndex * 36}ms` } as CSSProperties}
      className="dy-command-message group/message relative overflow-hidden border border-white/[0.055] p-4 transition-colors duration-150 border-l-[3px]"
    >
      <div className="dy-command-message-header mb-2">
        <div className={`dy-command-message-avatar relative h-10 w-10 shrink-0 overflow-hidden rounded-xl ring-1 shadow-lg ring-offset-1 ring-offset-slate-950 ${avatarRing}`}>
          {displayAvatar && !avatarFailed ? (
            <img
              src={displayAvatar}
              alt=""
              className="h-full w-full object-cover"
              onError={() => {
                if (avatar) onPortraitFailed(entry.agentId, avatar)
              }}
            />
          ) : (
            <AvatarFallback name={displayName} />
          )}
        </div>
        <div className="dy-command-message-identity">
          <div className="dy-command-message-title-row">
            <span className="dy-command-agent-name" title={displayName}>{displayName}</span>
            {entry.transport === 'command-console-queue' && !entry.streaming && (
              <span className="dy-command-agent-role">System queue notice</span>
            )}
          </div>
          {displayRole && (
            <p className="dy-command-agent-context">
              <span className="dy-command-agent-role" title={displayRole}>{displayRole}</span>
            </p>
          )}
        </div>
        <div className="dy-command-message-runtime">
          <time className="dy-chat-reply-time" dateTime={replyTime} title={messageTimestampTitle(replyTime)}>{messageClock(replyTime)}</time>
        </div>
      </div>

      {activity.length ? <AgentResponseCodeChanges events={activity} streaming={entry.streaming === true} agentId={entry.agentId} /> : null}
      <AgentConversationWork
        details={responseDetails}
        responseId={past ? undefined : entry.id}
        agentId={entry.agentId}
        events={entry.activity}
        restoredEvents={restoredActivity}
        progressLines={entry.progressLines}
        streaming={entry.streaming === true}
        writing={Boolean(entry.streaming && displayText)}
        elapsed={past ? 0 : workedMs}
        agentName={displayName}
      />

      {displayText ? (
        <div className="dy-command-message-body-wrap relative">
          <div className="dy-command-message-body-content" data-body-state={bodyState}>
            <div
              className="dy-command-message-body whitespace-pre-wrap break-words border border-white/[0.04] bg-slate-950/30 px-3 py-2.5 text-[14px] leading-relaxed text-slate-300/95"
              data-body-state={bodyState}
              aria-live="off"
            >
              <StreamedResponseMarkdown text={displayText} streaming={entry.streaming === true && hasContent} agentId={entry.agentId} />
            </div>
          </div>
        </div>
      ) : stopped ? (
        <span className="dy-chat-stopped">{entry.transport === 'command-console-queue' ? 'Cancelled' : 'Stopped'}</span>
      ) : !entry.streaming && !entry.ok && (
        <div className="flex items-center gap-2 text-[11px] text-slate-500 italic">
          <span className="h-1 w-1 rounded-full bg-slate-600" />
          Couldn’t complete this request.
        </div>
      )}

      {!entry.streaming && entry.ok && <PluginRequests entry={entry} />}
      {!entry.streaming && <span className="sr-only" role="status">{name}: {statusText}.</span>}
      {(queueEditorOpen || queuePositionLabel) && <QueuedFollowupControls
        id={entry.id}
        position={entry.streaming && queuePositionLabel ? entry.queuePosition || 0 : 0}
        depth={entry.queueDepth || 0}
        onEditOpenChange={setQueueEditorOpen}
      />}

      {!past && cta && (
        <div className={entry.streaming ? 'dy-command-response-cta' : 'dy-command-response-cta au-recovery'}>
          {entry.streaming ? <div className="min-w-0"><p>{cta.label}</p><span>{cta.detail}</span></div>
            : <details><summary>{cta.label}</summary>{cta.detail}</details>}
          {entry.retryableText && !entry.streaming && !entry.ok && !/may still be running|already accepted|cancelled by user|stopped by user/i.test(entry.response) && <Button size="compact" variant="quiet"
            disabled={retried} title={'Resend only to ' + name}
            onClick={() => { if (!retried && onRetry(entry.prompt, [entry.agentId])) setRetried(true) }}>
            {retried ? 'Retried' : 'Retry'}
          </Button>}
          {cta.action === 'open-codex-plugin' && (
            <Button
              onClick={() => window.dispatchEvent(new CustomEvent('automnia:navigate', { detail: 'plugins-codex' }))}
              size="compact"
              variant="secondary"
            >
              Open Codex plugin
            </Button>
          )}
          {cta.action === 'restart-gateway' && (
            <Button
              disabled={actionBusy}
              onClick={() => onRestartGateway(entry.id)}
              title="Restart the Automnia gateway"
              size="compact"
              variant="secondary"
              loading={actionBusy}
            >
              {actionBusy ? 'Restarting' : 'Restart gateway'}
            </Button>
          )}
          {cta.action === 'cancel-queued' && (
            <Button
              disabled={actionBusy}
              onClick={() => onCancelQueuedTurn(entry.id)}
              title={staleQueued ? 'Cancel this stale queued Command Console turn' : 'Cancel this queued Command Console turn'}
              size="compact"
              variant="danger"
              loading={actionBusy}
            >
              {actionBusy ? 'Canceling' : staleQueued ? 'Cancel stale turn' : 'Cancel'}
            </Button>
          )}
          {cta.action === 'open-settings' && (
            <Button
              onClick={() => window.dispatchEvent(new CustomEvent('automnia:navigate', { detail: 'settings-account' }))}
              title="Open Settings at Account"
              size="compact"
              variant="secondary"
            >
              Open Account
            </Button>
          )}
        </div>
      )}
    </div>
  )
})

const UserPromptMessage = memo(function UserPromptMessage({
  prompt,
  job,
  files = [],
  targetIds,
  timestamp,
  avatarSrc,
  avatarName,
  onResend,
}: {
  prompt: string
  job?: AgentResponse['job']
  files?: AgentResponse['files']
  targetIds: string[]
  timestamp: string
  avatarSrc: string
  avatarName: string
  onResend: (prompt: string, targets: string[]) => boolean
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(prompt)
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'error'>('idle')
  const [failedAvatarSrc, setFailedAvatarSrc] = useState('')
  const avatarFailed = failedAvatarSrc === avatarSrc
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const editButtonRef = useRef<HTMLButtonElement | null>(null)
  const resendSubmittedRef = useRef(false)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => () => { if (copyTimerRef.current) clearTimeout(copyTimerRef.current) }, [])

  const copyMessage = async () => {
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    try {
      await copyText(prompt)
      setCopyStatus('copied')
    } catch {
      setCopyStatus('error')
    }
    copyTimerRef.current = setTimeout(() => setCopyStatus('idle'), 2500)
  }

  const cancelEdit = () => {
    setDraft(prompt)
    setEditing(false)
    requestAnimationFrame(() => editButtonRef.current?.focus({ preventScroll: true }))
  }
  const resend = () => {
    const clean = draft.trim()
    if (!clean || resendSubmittedRef.current) return
    if (!onResend(clean, targetIds)) return
    resendSubmittedRef.current = true
    setEditing(false)
  }

  return (
    <article className="dy-chat-user-message" data-editing={editing ? 'true' : 'false'}>
      <div className="dy-chat-user-main">
        <div className="dy-chat-user-bubble" data-editing={editing ? 'true' : 'false'}>
          {editing ? (
            <textarea
              ref={textareaRef}
              autoFocus
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return
                if (event.key === 'Escape') { event.preventDefault(); cancelEdit() }
                if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); event.stopPropagation(); if (!event.repeat) resend() }
              }}
              aria-label="Edit your message"
              rows={Math.min(10, Math.max(3, draft.split('\n').length))}
              className="dy-chat-user-editor"
            />
          ) : (
            <>
              {job && <div className="dy-chat-job-source">
                {job.source === 'Teamwork' ? <UsersThreeIcon size={14} /> : <ClockIcon size={13} />}
                <span>{job.source}{job.round ? ' · Round ' + job.round : job.name && job.name !== prompt ? ' · ' + job.name : ''}</span>
              </div>}
              <div className="dy-chat-user-text"><FormattedPrompt text={prompt}/></div>
              {files.length > 0 && <div className="dy-chat-user-attachments" aria-label="Attached files">
                {files.map(file => <SentAttachment key={file.id} file={file}/>)}
              </div>}
            </>
          )}
        </div>
        <div className="dy-chat-user-actions" data-editing={editing ? 'true' : 'false'}>
          {editing ? (
            <>
              <button type="button" className="dy-chat-user-action" title="Cancel editing" onClick={cancelEdit}>Cancel</button>
              <button type="button" className="dy-chat-user-action is-primary" title="Send the edited message" onClick={resend} disabled={!draft.trim()}>Resend</button>
            </>
          ) : (
            <>
              <button type="button" className="dy-chat-user-icon" data-moment-copy={copyStatus} aria-label={copyStatus === 'copied' ? 'Message copied' : 'Copy message'} title={copyStatus === 'copied' ? 'Copied' : 'Copy message'} onClick={copyMessage}>
                {copyStatus === 'copied'
                  ? <CheckIcon className="dy-phosphor" weight="bold" aria-hidden="true" />
                  : <CopyIcon className="dy-phosphor" aria-hidden="true" />}
              </button>
              <button
                ref={editButtonRef}
                type="button"
                className="dy-chat-user-icon"
                aria-label="Edit and send your message"
                title="Edit and send"
                onClick={() => { resendSubmittedRef.current = false; setDraft(prompt); setEditing(true); requestAnimationFrame(() => textareaRef.current?.focus()) }}
              >
                <PencilSimpleIcon className="dy-phosphor" aria-hidden="true" />
              </button>
            </>
          )}
        </div>
        <span className="dy-chat-user-copy-status" role="status">{copyStatus === 'copied' ? 'Copied' : copyStatus === 'error' ? 'Could not copy message' : ''}</span>
      </div>
      <div className="dy-chat-user-avatar" role="img" aria-label="Your profile picture">
        {avatarSrc && !avatarFailed
          ? <img src={avatarSrc} alt="" onError={() => setFailedAvatarSrc(avatarSrc)} />
          : <span aria-hidden="true">{avatarName || 'U'}</span>}
      </div>
      <time className="dy-chat-user-time" dateTime={timestamp} title={messageTimestampTitle(timestamp)}>{messageClock(timestamp)}</time>
    </article>
  )
})

const ResponseMessages = memo(function ResponseMessages({
  visibleDisplayedResponses, agentMetaById, failedPortraitKeys, markPortraitFailed,
  restartGatewayFromMessage, cancelQueuedTurnFromMessage, messageActionId, hostedCreditsFirst, onResendPrompt, userAvatar, userAvatarName,
}: {
  visibleDisplayedResponses: AgentResponse[]
  agentMetaById: Map<string, AgentMessageMeta>
  failedPortraitKeys: Set<string>
  markPortraitFailed: (agentId: string, src: string) => void
  restartGatewayFromMessage: (entryId: string) => void
  cancelQueuedTurnFromMessage: (entryId: string) => void
  messageActionId: string
  hostedCreditsFirst: boolean
  onResendPrompt: (prompt: string, targets: string[]) => boolean
  userAvatar: string
  userAvatarName: string
}) {
  const turns = new Map<string, { id: string; prompt: string; timestamp: string; entries: Array<{ entry: AgentResponse; index: number }> }>()
  visibleDisplayedResponses.forEach((entry, index) => {
    const id = entry.userTurnId || `response:${entry.id}`
    const existing = turns.get(id)
    if (existing) existing.entries.push({ entry, index })
    else turns.set(id, { id, prompt: entry.prompt, timestamp: entry.timestamp, entries: [{ entry, index }] })
  })

  return <>{[...turns.values()].map((turn, index, orderedTurns) => {
    const turnDate = new Date(turn.timestamp)
    const startsDay = !Number.isNaN(turnDate.getTime()) && (index === 0 || turnDate.toDateString() !== new Date(orderedTurns[index - 1].timestamp).toDateString())
    const targetIds = [...new Set(turn.entries.map(({ entry }) => entry.agentId))]
    const orderedEntries = [...turn.entries].sort((left, right) => {
      const leftHasOutput = Boolean(left.entry.response.trim())
      const rightHasOutput = Boolean(right.entry.response.trim())
      if (leftHasOutput !== rightHasOutput) return leftHasOutput ? 1 : -1
      const outputVisibleAt = (entry: AgentResponse) => {
        if (entry.firstTokenAt) return timestampMs(entry.firstTokenAt)
        if (entry.response.trim() && !entry.streaming && entry.completedAt) return timestampMs(entry.completedAt)
        return timestampMs(entry.startedAt || entry.timestamp)
      }
      return outputVisibleAt(left.entry) - outputVisibleAt(right.entry) || left.index - right.index
    })
    return (
      <Fragment key={turn.id}>
      {startsDay && <div className="dy-chat-day"><time dateTime={turn.timestamp}>{turnDate.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}</time></div>}
      <div className="dy-chat-turn">
        {turn.prompt.trim() && <UserPromptMessage prompt={turn.prompt} job={turn.entries[0].entry.job} files={turn.entries.find(({ entry }) => entry.files?.length)?.entry.files} timestamp={turn.timestamp} targetIds={targetIds} avatarSrc={userAvatar} avatarName={userAvatarName} onResend={onResendPrompt} />}
        {conversationParts(orderedEntries).map(part => {
          if (part.kind === 'user') return <UserPromptMessage key={'direction:' + part.id} prompt={part.text}
            timestamp={part.timestamp} targetIds={part.targets} avatarSrc={userAvatar} avatarName={userAvatarName} onResend={onResendPrompt} />
          const { entry, index } = part.row
          const meta = agentMetaById.get(entry.agentId)
          const avatar = meta?.portrait || ''
          const avatarFailed = avatar ? failedPortraitKeys.has(portraitFailureKey(entry.agentId, avatar)) : false
          return (
            <ResponseMessage
              past={part.past}
              key={entry.id}
              entry={entry}
              index={index}
              meta={meta}
              avatarFailed={avatarFailed}
              onPortraitFailed={markPortraitFailed}
              onRetry={onResendPrompt}
              onRestartGateway={restartGatewayFromMessage}
              onCancelQueuedTurn={cancelQueuedTurnFromMessage}
              actionBusy={messageActionId === entry.id}
              hostedCreditsFirst={hostedCreditsFirst}
            />
          )
        })}
      </div>
      </Fragment>
    )
  })}</>
})

interface AgentResponseConsoleProps {
  onUnreadChange?: (actions: ReadonlyMap<string, () => void>) => void
  helperDraft?: string
  onDraftConsumed?: (value: string) => void
  onOpenNavigation?: () => void
  navigationOpen?: boolean
  gatewayStarting?: boolean
  quickLinksOpen: boolean
  onToggleQuickLinks: () => void
  isActive: boolean
}

function VoiceNotice({ message, onDismiss, onOpenPermissions, onRetry, onDiscard }: {
  message: string
  onDismiss: (message: string) => void
  onOpenPermissions: () => void
  onRetry?: () => void
  onDiscard: () => void
}) {
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const needsPermission = /microphone.*(blocked|access)|permission/i.test(message)
  const canRetry = Boolean(onRetry)

  useEffect(() => {
    if (!message || canRetry || hovered || focused) return
    const timeout = window.setTimeout(() => onDismiss(message), message.length > 80 ? 10000 : 5000)
    return () => window.clearTimeout(timeout)
  }, [message, canRetry, hovered, focused, onDismiss])

  return (
    <div className="dy-voice-notice"
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
    >
      <MicrophoneIcon size={16} aria-hidden="true" />
      <span role={message ? 'alert' : 'status'}>{message || 'Transcription canceled'}</span>
      <div className="dy-voice-notice__actions">
        {needsPermission && <button type="button" onClick={onOpenPermissions}>Permissions</button>}
        {onRetry ? <>
          <button type="button" aria-label="Retry recording" onClick={onRetry}>Retry</button>
          <button type="button" aria-label="Discard recording" onClick={onDiscard}>Discard</button>
        </> : (
          <button type="button" aria-label="Dismiss microphone notice" onClick={() => onDismiss(message)}>
            <XIcon size={14} weight="bold" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  )
}


const scrollbarTimers = new WeakMap<HTMLElement, number>()

function revealChatScrollbar({ target }: { target: EventTarget }) {
  if (!(target instanceof HTMLElement) || !target.matches('.au-history-list, .dy-chat-profiles, .dy-command-messages')) return
  window.clearTimeout(scrollbarTimers.get(target))
  if (!target.hasAttribute('data-scrolling')) target.setAttribute('data-scrolling', '')
  scrollbarTimers.set(target, window.setTimeout(() => {
    target.removeAttribute('data-scrolling')
    scrollbarTimers.delete(target)
  }, 650))
}

function updateHistoryEdges(list: HTMLElement) {
  const remaining = list.scrollHeight - list.clientHeight - list.scrollTop
  list.toggleAttribute('data-fade-start', list.scrollTop > 1)
  list.toggleAttribute('data-fade-end', remaining > 1)
}

function ChatGreeting({ text }: { text: string }) {
  const visible = useStreamedReplyText(text, true)
  return <span aria-label={text}><span aria-hidden="true">{visible || '\u00a0'}</span></span>
}

function LiveDictation({ text }: { text: string }) {
  const visible = useStreamedReplyText(text, true)
  return <div className="au-live-dictation" aria-label="Live dictation preview" dir="auto">{visible}</div>
}

export function AgentResponseConsole({ onUnreadChange, helperDraft, onDraftConsumed, quickLinksOpen, onToggleQuickLinks, isActive, onOpenNavigation, navigationOpen, gatewayStarting = false }: AgentResponseConsoleProps) {
  const { contains: containsHistoryText } = useFilter({ sensitivity: 'base' })
  useEffect(() => { window.dispatchEvent(new Event('automnia:console-ready')) }, [])
  const [responseQuery, setResponseQuery] = useState('')
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>('all')
  const [confirmReset, setConfirmReset] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [historySearchOpen, setHistorySearchOpen] = useState(false)
  const [isFullScreen, setIsFullScreen] = useState(false)
  const compactChat = useCompactChatLayout()
  const [compactPanel, setCompactPanel] = useState<'agents' | 'tools' | null>(null)
  const compactToggleRef = useRef<HTMLButtonElement | null>(null)
  useEffect(() => {
    if (!compactChat || !isActive) setCompactPanel(null)
  }, [compactChat, isActive])
  const [modelSelectorAgentId, setModelSelectorAgentId] = useState('')
  const modelSelectorAnchorRef = useRef<HTMLButtonElement | null>(null)
  const modelSelectorId = useId()
  const closeModelSelector = useCallback(() => setModelSelectorAgentId(''), [])
  useEffect(() => {
    if (!isActive) closeModelSelector()
  }, [isActive, closeModelSelector])
  const [responseLimit, setResponseLimit] = useState(MESSAGE_RENDER_LIMIT)
  const [followingLatest, setFollowingLatest] = useState(true)
  const historySearchInputRef = useRef<HTMLInputElement | null>(null)
  const fullScreenReturnFocusRef = useRef<HTMLElement | null>(null)
  const lastReadResponseId = useRef<string | undefined>(undefined)
  const olderResponseAnchor = useRef<{ height: number; top: number } | null>(null)
  useLayoutEffect(() => {
    if (historySearchOpen) historySearchInputRef.current?.focus({ preventScroll: true })
  }, [historySearchOpen])
  const { license } = useLicense()
  const { account } = useAuth()
  const userProfileIdentity = resolveUserProfileIdentity(account, license?.email)
  const [userAvatar] = useUserProfileAvatar(userProfileIdentity)
  const userAvatarName = account?.email?.trim().charAt(0).toUpperCase() || license?.email?.trim().charAt(0).toUpperCase() || 'U'
  const agents = useNexusStore((s) => s.agents)
  const updateAgentModel = useNexusStore((s) => s.updateAgentModel)
  const selectedAgentIds = useNexusStore((s) => s.selectedAgentIds)
  const activePartyIds = useNexusStore((s) => s.activePartyIds)
  const confirmedPartyIds = useNexusStore((s) => s.confirmedPartyIds)
  const responses = useNexusStore(useMemo(createResponseLifecycleSelector, []))
  const busyAgentIds = useNexusStore((s) => s.busyAgentIds)
  const sendPromptToAgent = useNexusStore((s) => s.sendPromptToAgent)
  const sendPromptToSelectedAgents = useNexusStore((s) => s.sendPromptToSelectedAgents)
  const sendPromptToActiveParty = useNexusStore((s) => s.sendPromptToActiveParty)
  const stopActiveAgentRuns = useNexusStore((s) => s.stopActiveAgentRuns)
  const cancelQueuedCommandConsoleFollowup = useNexusStore((s) => s.cancelQueuedCommandConsoleFollowup)
  const ingestClawTalkConsoleEvent = useNexusStore((s) => s.ingestClawTalkConsoleEvent)
  const removeAgentFromSelection = useNexusStore((s) => s.removeAgentFromSelection)
  const selectChatRecipients = useNexusStore(s => s.selectChatRecipients)
  const selectAgent = useNexusStore((s) => s.selectAgent)
  const clearSelectedAgents = useNexusStore((s) => s.clearSelectedAgents)
  const openAgentEditor = useNexusStore((s) => s.openEditor)
  const clearAgentResponses = useNexusStore((s) => s.clearAgentResponses)
  const missionRunning = useNexusStore((s) => s.activeMission?.status === 'running')
  const hostedCreditsFirst = resolveLicenseEntitlement(license).isHosted
    && license?.usagePriority !== 'provider_first'
    && license?.usagePriority !== 'byok_only'

  const [attachmentDrafts, setAttachmentDrafts] = useRememberedState<Record<string, PendingAttachment[]>>('console-attachment-drafts', {})
  const uploadController = useRef<AbortController | null>(null)
  useEffect(() => {
    const clear = () => { uploadController.current?.abort(DRAFTS_DISPOSED); setAttachmentDrafts({}) }
    window.addEventListener('automnia:console-drafts-cleared', clear)
    return () => { uploadController.current?.abort(DRAFTS_DISPOSED); window.removeEventListener('automnia:console-drafts-cleared', clear) }
  }, [setAttachmentDrafts])
  const [uploadError, setUploadError] = useState('')
  const [isUploading, setIsUploading] = useState(false)
  const [fileDragActive, setFileDragActive] = useState(false)
  const fileDragDepth = useRef(0)
  const [messageActionId, setMessageActionId] = useState('')
  const [messageActionError, setMessageActionError] = useState('')
  const [activeRunActionId, setActiveRunActionId] = useState('')
  const [speechSettings, setSpeechSettings] = useState<SpeechSettings>(() => readSpeechSettings())
  const microphoneEnabledRef = useRef(speechSettings.microphoneEnabled !== false)
  const speechMode = speechSettings.mode
  const [voicePhase, setVoicePhaseState] = useState<VoiceInputPhase>('idle')
  const setVoicePhase = useCallback((phase: VoiceInputPhase) => {
    useAgentVoiceStore.setState({ phase })
    setVoicePhaseState(phase)
  }, [])
  const [interim, setInterim] = useState<{ route: string; text: string }>()
  const stopPreview = useRef<(() => void) | null>(null)
  const [voiceStatus, setVoiceStatus] = useState('')
  const [voiceError, setVoiceError] = useState('')
  const dismissVoiceError = useCallback((message: string) => setVoiceError(current => current === message ? '' : current), [])
  const voiceCaptureRequestRef = useRef<AbortController | null>(null)
  const voiceRequestRef = useRef<AbortController | null>(null)
  const [retryRecording, setRetryRecording] = useState<{ blob: Blob; mode: SpeechTranscriptionMode; target: VoiceDeliveryTarget } | null>(null)
  const [profileVoiceTarget, setProfileVoiceTarget] = useState<VoiceDeliveryTarget | null>(null)
  const [speechProgress, setSpeechProgress] = useState<number | 'loading'>()
  const [recordingSeconds, setRecordingSeconds] = useState(0)
  const [chatRemovedPartyIds, setChatRemovedPartyIds] = useState<string[]>([])
  const [laneDiagnosticNow, setLaneDiagnosticNow] = useState(() => Date.now())
  const [clawTalkStreamHealth, setClawTalkStreamHealth] = useState<ConsoleStreamHealth>(() => ({
    state: 'connecting',
    detail: 'Restoring conversation and live agent activity.',
    retries: 0,
  }))
  const [failedPortraitKeys, setFailedPortraitKeys] = useState<Set<string>>(() => new Set())
  const listRef = useRef<HTMLDivElement | null>(null)
  const consoleRootRef = useRef<HTMLElement | null>(null)
  const stickToBottomRef = useRef(true)
  const lastMessageScrollTopRef = useRef<number | null>(null)
  const smoothFollowFrameRef = useRef<number | null>(null)
  const programmaticScrollTopRef = useRef<number | null>(null)
  const userScrollActiveRef = useRef(false)
  const userScrollIdleTimerRef = useRef<number | null>(null)
  const scrollbarDragActiveRef = useRef(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const promptRef = useRef('')
  const inputResizeFrame = useRef<number | undefined>(undefined)
  const lastSendAttemptRef = useRef('')
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const mediaStreamRef = useRef<MediaStream | null>(null)
  const microphoneTrackEndCleanupRef = useRef<(() => void) | null>(null)
  const recordingChunksRef = useRef<Blob[]>([])
  const recordingStartedAtRef = useRef(0)
  const recordingTickRef = useRef<number | null>(null)
  const recordingLimitRef = useRef<number | null>(null)
  const voiceActivityCleanupRef = useRef<(() => void) | null>(null)
  const voiceWaveformRef = useRef<HTMLSpanElement | null>(null)
  const profileVoiceHoldRef = useRef<ProfileVoiceHold | null>(null)
  const recordingDiscardReasonRef = useRef('')
  const voiceStatusClearRef = useRef<number | null>(null)
  const voiceMountedRef = useRef(true)
  const localSpeechPreparationRef = useRef<AbortController | null>(null)
  const openAttachmentPicker = () => {
    if (!isUploading) fileInputRef.current?.click()
  }
  useDialogFocus({
    open: isFullScreen,
    rootRef: consoleRootRef,
    panelRef: consoleRootRef,
    onClose: () => setIsFullScreen(false),
  })
  useLayoutEffect(() => {
    if (!isFullScreen) return
    const root = consoleRootRef.current
    root?.style.setProperty('position', 'fixed', 'important')
    root?.style.setProperty('inset', 'var(--caption-height, 0px) 0 0', 'important')
    root?.style.setProperty('z-index', '49', 'important')
    root?.style.setProperty('display', 'grid', 'important')
    root?.style.setProperty('width', '100vw', 'important')
    root?.style.setProperty('height', 'var(--window-content, 100dvh)', 'important')
    textareaRef.current?.focus({ preventScroll: true })
    const focusFrame = window.requestAnimationFrame(() => textareaRef.current?.focus({ preventScroll: true }))
    return () => {
      window.cancelAnimationFrame(focusFrame)
      root?.style.removeProperty('position')
      root?.style.removeProperty('inset')
      root?.style.removeProperty('z-index')
      root?.style.removeProperty('display')
      root?.style.removeProperty('width')
      root?.style.removeProperty('height')
      window.requestAnimationFrame(() => {
        const previousFocus = fullScreenReturnFocusRef.current
        const focusTarget = previousFocus?.isConnected
          ? previousFocus
          : document.querySelector<HTMLElement>('.app-bg button[aria-label="Open full-screen chat"]')
        const visibleTarget = focusTarget && focusTarget !== document.body && focusTarget.getClientRects().length ? focusTarget
          : document.querySelector<HTMLElement>('.dy-command-console[data-compact-panel] [aria-controls="chat-tools"]')
        visibleTarget?.focus({ preventScroll: true })
        fullScreenReturnFocusRef.current = null
      })
    }
  }, [isFullScreen])
  // Keep the authoritative server run projection hot even after the renderer
  // has reloaded or lost an SSE stream. Renderer-local busy state is not a
  // sufficient monitor for Gateway work.
  // The chat workspace stays mounted under hidden tabs to preserve its local
  // conversation state, so only poll the fast Gateway summary while Chat is visible.
  const { status: runtimeSummaryStatus, refresh: refreshRuntimeSummary } = useRuntimeSummaryStatus(isActive ? 5_000 : 0)
  const gatewayStability = runtimeSummaryStatus?.gateway.stability ?? null
  const rawGatewayStartupNotice = useMemo(
    () => {
      const notice = buildGatewayStartupNotice(runtimeSummaryStatus)
      return runtimeSummaryStatus?.gateway.state === 'starting' && notice?.state === 'working' ? null : notice
    },
    [runtimeSummaryStatus],
  )
  const gatewayReadiness = runtimeSummaryStatus?.gateway.readiness
  const readinessNoticeKey = rawGatewayStartupNotice?.phase === 'readiness'
    ? [
      runtimeSummaryStatus?.gateway.startup?.startedAt || runtimeSummaryStatus?.gateway.lastStartedAt || '',
      gatewayReadiness?.reachable ? 'reachable' : 'unreachable',
      gatewayReadiness?.ready ? 'ready' : 'not-ready',
      gatewayReadiness?.degraded ? 'degraded' : 'healthy',
      gatewayReadiness?.failing?.slice().sort().join(',') || '',
    ].join('|')
    : ''
  const [dismissedReadinessNoticeKey, setDismissedReadinessNoticeKey] = useState('')
  useEffect(() => {
    if (!readinessNoticeKey) {
      setDismissedReadinessNoticeKey('')
      return
    }

    const timer = window.setTimeout(() => {
      setDismissedReadinessNoticeKey(readinessNoticeKey)
    }, 20_000)
    return () => window.clearTimeout(timer)
  }, [readinessNoticeKey])
  const gatewayStartupNotice = readinessNoticeKey && readinessNoticeKey === dismissedReadinessNoticeKey
    ? null
    : rawGatewayStartupNotice
  const gatewayStabilityTitleText = useMemo(() => gatewayStabilityTitle(gatewayStability), [gatewayStability])
  const agentById = useMemo(() => new Map(agents.map((agent) => [agent.id, agent])), [agents])
  const agentMetaById = useMemo(() => new Map(agents.map((agent) => [agent.id, {
    name: agent.name,
    role: agent.role,
    rarity: agent.rarity ?? 'common',
    portrait: portraitSrcForAgent(agent),
    model: agent.model,
  } satisfies AgentMessageMeta])), [agents])

  const selectedTargets = useMemo(
    () => selectedAgentIds.map((id) => agentById.get(id)).filter((a): a is OpenClawAgent => Boolean(a)),
    [agentById, selectedAgentIds],
  )
  const [teams, setTeams] = useState(readTeams)
  useEffect(() => watchTeams(() => setTeams(readTeams())), [])
  const [partyChoices, setPartyChoices] = useState<string[] | null>(null)
  const [preferredTeam, setPreferredTeam] = useState('')
  const basePartyTargetIds = confirmedPartyIds.length ? confirmedPartyIds : activePartyIds
  const partyTargetIds = useMemo(
    () => basePartyTargetIds.filter((id) => agentById.has(id) && !chatRemovedPartyIds.includes(id)),
    [agentById, basePartyTargetIds, chatRemovedPartyIds],
  )
  const armedTargets = useMemo(
    () => selectedTargets.length
      ? selectedTargets
      : partyTargetIds.map((id) => agentById.get(id)).filter((agent): agent is OpenClawAgent => Boolean(agent)),
    [agentById, partyTargetIds, selectedTargets],
  )
  const teamKey = JSON.stringify(armedTargets.map(a => a.id))
  const namedTeam = useMemo(() => {
    const roster = rosterKey(armedTargets.map(agent => agent.id))
    const matching = teams.filter(team => (team.agentIds.length > 1 || team.id === preferredTeam) && rosterKey(team.agentIds) === roster)
    return matching.find(team => team.id === preferredTeam) ?? matching[0]
  }, [armedTargets, teams, preferredTeam])
  const chatHistory = useChatHistory(
    account?.accountId || account?.email.toLowerCase() || license?.email?.toLowerCase() || '',
    armedTargets.map(a => a.id), responses, isActive, followingLatest && !historySearchOpen,
  )
  const { active: activeThread, view: threadResponses, begin: beginChatTurn, open: openThread, choice: savedChoice } = chatHistory
  const [historyDialog, setHistoryDialog] = useState<HistoryDialog>()
  const [historyNotice, setHistoryNotice] = useState<{ text: string; undoId?: string }>()
  const historyPhase = useNoticeExpiry(historyNotice, () => setHistoryNotice(undefined))
  const [teamSelection, setTeamSelection] = useState<{ key: string; choice: TeamChoice | null }>()
  const teamChoice = armedTargets.length < 2 ? null : teamSelection?.key === teamKey ? teamSelection.choice : savedChoice ?? null
  const resendEditedPrompt = useCallback((editedPrompt: string, targetIds: string[]) => {
    const cleanPrompt = editedPrompt.trim()
    const recipients = [...new Set(targetIds)].filter((id) => agentById.has(id))
    if (!cleanPrompt || !recipients.length) {
      setMessageActionError('This message no longer has an available agent recipient.')
      return false
    }
    setMessageActionError('')
    if (teamChoice && recipients.length > 1) {
      const members = teamMembers(armedTargets, teamChoice)
      if (members.length !== recipients.length || members.some(a => !recipients.includes(a.id))) {
        setMessageActionError('The team has changed. Select the original recipients before resending.')
        return false
      }
      const userTurnId = beginChatTurn(recipients, teamChoice, cleanPrompt)
      void useNexusStore.getState().sendTeamChat(armedTargets.map(a => a.id), teamChoice, cleanPrompt, [], userTurnId, cleanPrompt)
        .catch(error => setMessageActionError(String(error)))
      return true
    }
    const userTurnId = beginChatTurn(recipients, teamChoice, cleanPrompt)
    for (const agentId of recipients) {
      void sendPromptToAgent(agentId, cleanPrompt, undefined, userTurnId).catch((error: unknown) => {
        setMessageActionError(String(error))
      })
    }
    return true
  }, [agentById, armedTargets, beginChatTurn, sendPromptToAgent, teamChoice])
  const conversationTargetIds = useMemo(() => new Set(armedTargets.map((agent) => agent.id)), [armedTargets])

  useEffect(() => {
    setChatRemovedPartyIds((current) => {
      const activeRemovals = current.filter((id) => basePartyTargetIds.includes(id))
      return activeRemovals.length === current.length ? current : activeRemovals
    })
  }, [basePartyTargetIds])

  const draftRouteKey = useMemo(() => {
    if (activeThread) return `thread:${activeThread}`
    if (selectedTargets.length === 1) return `direct:${selectedTargets[0].id}`
    if (selectedTargets.length > 1) return `selected:${selectedTargets.map((agent) => agent.id).sort().join(',')}`
    return `party:${[...partyTargetIds].sort().join(',')}`
  }, [activeThread, partyTargetIds, selectedTargets])
  const uploadedAttachments = attachmentDrafts[draftRouteKey] || []
  const activeDraftRoute = useRef(draftRouteKey)
  activeDraftRoute.current = draftRouteKey
  const setUploadedAttachments = (update: PendingAttachment[] | ((current: PendingAttachment[]) => PendingAttachment[])) => {
    setAttachmentDrafts((current) => ({ ...current, [draftRouteKey]: typeof update === 'function' ? update(current[draftRouteKey] || []) : update }))
  }
  const draftStorageKey = makeCommandConsoleDraftStorageKey(draftRouteKey)
  const [promptDraft, setPromptDraft] = useState<CommandConsoleDraft>(() => ({
    storageKey: draftStorageKey,
    value: readCommandConsoleDraft(draftStorageKey),
  }))
  const storedPromptDraft = useMemo(() => readCommandConsoleDraft(draftStorageKey), [draftStorageKey])
  const prompt = promptDraft.storageKey === draftStorageKey ? promptDraft.value : storedPromptDraft
  const [commandNote, setCommandNote] = useState<{ route: string; text: string }>()
  const [storedPromptHistory, setStoredPromptHistory] = useState<string[]>(readPromptHistory)
  useEffect(() => {
    const cleared = (event: Event) => {
      if (!(event as CustomEvent).detail?.ok) return
      promptHistoryRef.current = null
      setStoredPromptHistory([])
      setHistoryFilter('all')
      setResponseQuery('')
      setHistorySearchOpen(false)
    }
    window.addEventListener('automnia:console-clear-result', cleared)
    return () => window.removeEventListener('automnia:console-clear-result', cleared)
  }, [])
  const promptHistory = useMemo(() => {
    const seen = new Set<string>()
    const history: string[] = []
    for (const value of [...storedPromptHistory, ...responses.filter(entry => !entry.job).map(entry => entry.prompt)]) {
      const trimmed = value.trim()
      if (!trimmed || seen.has(trimmed)) continue
      seen.add(trimmed)
      history.push(trimmed)
      if (history.length === MAX_PROMPT_HISTORY) break
    }
    return history
  }, [responses, storedPromptHistory])
  const composerHintId = useId()
  const promptHistoryRef = useRef<{ index: number; draft: string; entries: string[] } | null>(null)
  const pendingPromptCaret = useRef<number | null>(null)
  const pendingDraftWrite = useRef<{ key: string; value: string } | null>(null)
  const draftWriteTimer = useRef<number | undefined>(undefined)
  const flushDraftWrite = useCallback(() => {
    window.clearTimeout(draftWriteTimer.current)
    draftWriteTimer.current = undefined
    const pending = pendingDraftWrite.current
    pendingDraftWrite.current = null
    if (pending) writeCommandConsoleDraft(pending.key, pending.value)
  }, [])
  useEffect(() => {
    window.addEventListener('pagehide', flushDraftWrite)
    window.addEventListener('beforeunload', flushDraftWrite)
    return () => {
      flushDraftWrite()
      window.removeEventListener('pagehide', flushDraftWrite)
      window.removeEventListener('beforeunload', flushDraftWrite)
    }
  }, [draftStorageKey, flushDraftWrite])
  // Restore only on a conversation change. Full-screen portals remount the
  // textarea, so copy the live draft there without waiting for storage.
  useLayoutEffect(() => {
    promptRef.current = storedPromptDraft
    setPromptDraft({ storageKey: draftStorageKey, value: storedPromptDraft })
  }, [draftStorageKey, storedPromptDraft])
  useLayoutEffect(() => {
    const field = textareaRef.current
    if (field && field.value !== promptRef.current) field.value = promptRef.current
  }, [draftStorageKey, isFullScreen])
  const setPrompt = useCallback((value: string) => {
    promptRef.current = value
    if (textareaRef.current && textareaRef.current.value !== value) textareaRef.current.value = value
    setPromptDraft({ storageKey: draftStorageKey, value })
    if (pendingDraftWrite.current?.key !== draftStorageKey) flushDraftWrite()
    pendingDraftWrite.current = { key: draftStorageKey, value }
    if (!value.trim()) flushDraftWrite()
    else if (draftWriteTimer.current === undefined) draftWriteTimer.current = window.setTimeout(flushDraftWrite, 160)
  }, [draftStorageKey, flushDraftWrite])
  function formatMessage(action: Format) {
    if (!textareaRef.current) return
    promptHistoryRef.current = null
    pendingPromptCaret.current = null
    applyFormat(textareaRef.current, action, setPrompt)
  }
  useEffect(() => {
    promptHistoryRef.current = null
    pendingPromptCaret.current = null
  }, [draftStorageKey])
  useLayoutEffect(() => {
    const textarea = textareaRef.current
    const caret = pendingPromptCaret.current
    if (!textarea || caret === null) return
    pendingPromptCaret.current = null
    textarea.focus({ preventScroll: true })
    textarea.setSelectionRange(caret, caret)
  }, [prompt])
  useLayoutEffect(() => {
    if (!isActive || !helperDraft) return
    const value = promptRef.current.trim() ? [promptRef.current, helperDraft].join('\n\n') : helperDraft
    promptHistoryRef.current = null
    pendingPromptCaret.current = value.length
    setPrompt(value)
    onDraftConsumed?.('')
  }, [helperDraft, isActive, onDraftConsumed, setPrompt])
  const restorePromptHistoryEntry = (value: string) => {
    pendingPromptCaret.current = value.length
    setPrompt(value)
  }
  const navigatePromptHistory = (direction: -1 | 1) => {
    const history = promptHistoryRef.current || { index: -1, draft: promptRef.current, entries: promptHistory }
    const index = Math.max(-1, Math.min(history.index + direction, history.entries.length - 1))
    if (index === history.index) return
    promptHistoryRef.current = index < 0 ? null : { ...history, index }
    restorePromptHistoryEntry(index < 0 ? history.draft : history.entries[index])
  }
  const rememberPrompt = (value: string) => {
    const trimmed = value.trim()
    if (!trimmed) return
    setStoredPromptHistory((current) => {
      const next = [trimmed, ...current.filter((entry) => entry !== trimmed)].slice(0, MAX_PROMPT_HISTORY)
      writePromptHistory(next)
      return next
    })
  }
  useEffect(() => {
    const clear = () => {
      window.clearTimeout(draftWriteTimer.current)
      draftWriteTimer.current = undefined
      pendingDraftWrite.current = null
      promptRef.current = ''
      if (textareaRef.current) textareaRef.current.value = ''
      setPromptDraft({ storageKey: draftStorageKey, value: '' })
    }
    window.addEventListener('automnia:console-drafts-cleared', clear)
    return () => window.removeEventListener('automnia:console-drafts-cleared', clear)
  }, [draftStorageKey])
  useEffect(() => () => {
    if (inputResizeFrame.current !== undefined) window.cancelAnimationFrame(inputResizeFrame.current)
  }, [])

  const busyAgents = useMemo(
    () => [...new Set([
      ...busyAgentIds,
      ...responses.filter((entry) => entry.streaming && !entry.job && entry.transport !== 'command-console-queue').map((entry) => entry.agentId),
      ...(runtimeSummaryStatus?.activeRuns || []).filter((run) => run.status === 'running').flatMap((run) => run.agentId ? [run.agentId] : []),
    ])].map((id) => agentById.get(id)).filter((a): a is OpenClawAgent => Boolean(a)),
    [agentById, busyAgentIds, responses, runtimeSummaryStatus],
  )
  const liveChatRows = useMemo(() => threadResponses.filter(row => row.streaming && !row.job
    && row.transport !== 'command-console-queue' && conversationTargetIds.has(row.agentId)), [threadResponses, conversationTargetIds])
  const chatBusyAgents = useMemo(
    () => armedTargets.filter(agent => liveChatRows.some(row => row.agentId === agent.id)),
    [armedTargets, liveChatRows],
  )
  const activeRuntimeRuns = useMemo(
    () => (runtimeSummaryStatus?.activeRuns || [])
      .filter((run) => run.status === 'running')
      .sort((left, right) => timestampMs(left.startedAt) - timestampMs(right.startedAt)),
    [runtimeSummaryStatus],
  )
  const chatActiveRuntimeRuns = useMemo(
    () => selectTargetAgentRuns(activeRuntimeRuns, conversationTargetIds)
      .filter(run => liveChatRows.some(row => row.gatewayRunId === run.id)),
    [activeRuntimeRuns, conversationTargetIds, liveChatRows],
  )
  const gatewayStartupRun = useMemo(
    () => activeRuntimeRuns.find(isInternalGatewayStartupRun),
    [activeRuntimeRuns],
  )
  const standaloneRuntimeRuns = useMemo(
    () => activeRuntimeRuns.filter((run) => !run.agentId && !isInternalGatewayStartupRun(run)),
    [activeRuntimeRuns],
  )
  const { queuedResponsesByAgent, queuedResponseCount, activeResponseByAgent } = useMemo(() => indexResponseActivity(threadResponses), [threadResponses])
  const laneDiagnosticsByAgent = useMemo(() => {
    const diagnostics = new Map<string, {
      severity: 'quiet' | 'stalled'
      quietLabel: string
      title: string
    }>()
    for (const agent of busyAgents) {
      const queuedCount = queuedResponsesByAgent.get(agent.id) || 0
      if (!queuedCount) continue
      const activeResponse = activeResponseByAgent.get(agent.id)
      if (!activeResponse) continue
      const lastActivityMs = latestRunActivityMs(activeResponse)
      if (!lastActivityMs) continue
      const quietMs = Math.max(0, laneDiagnosticNow - lastActivityMs)
      if (quietMs < LANE_DIAGNOSTIC_WARN_MS) continue
      const severity = quietMs >= LANE_DIAGNOSTIC_STALLED_MS ? 'stalled' : 'quiet'
      const quietLabel = formatShortElapsed(quietMs)
      diagnostics.set(agent.id, {
        severity,
        quietLabel,
        title: `${agent.name} has been ${severity === 'stalled' ? 'stalled' : 'quiet'} for ${quietLabel} with ${queuedCount} queued follow-up${queuedCount === 1 ? '' : 's'} waiting. ${gatewayStabilityTitleText}`,
      })
    }
    return diagnostics
  }, [activeResponseByAgent, busyAgents, gatewayStabilityTitleText, laneDiagnosticNow, queuedResponsesByAgent])
  const monitoredAgentIds = new Set(chatActiveRuntimeRuns.map(run => run.agentId))
  const runningSurfaceCount = chatActiveRuntimeRuns.length + chatBusyAgents.filter(agent => !monitoredAgentIds.has(agent.id)).length
  const stopRunAriaLabel = chatActiveRuntimeRuns.length
    ? `Stop ${runningSurfaceCount} monitored running Command Console ${runningSurfaceCount === 1 ? 'run' : 'runs'}`
    : `Stop ${chatBusyAgents.length} running Command Console ${chatBusyAgents.length === 1 ? 'run' : 'runs'}`
  const deferredResponseQuery = useDeferredValue(responseQuery)
  const chatHistoryResponses = useMemo(() => filterConversationHistory(
    threadResponses, new Set(selectedTargets.map(agent => agent.id)), historyFilter,
  ), [threadResponses, selectedTargets, historyFilter])
  const responseHistory = useMemo(() => selectResponseHistory(
    chatHistoryResponses,
    deferredResponseQuery,
    (agentId) => agentById.get(agentId)?.name || agentId,
    responseLimit,
    containsHistoryText,
  ), [chatHistoryResponses, deferredResponseQuery, responseLimit, agentById, containsHistoryText])
  const visibleDisplayedResponses = responseHistory.entries
  const latestVisibleId = useRef<string | undefined>(undefined)
  const hasVisibleMessages = visibleDisplayedResponses.length > 0
  const historyScope = JSON.stringify([activeThread, selectedAgentIds, historyFilter, deferredResponseQuery.trim()])
  useLayoutEffect(() => {
    olderResponseAnchor.current = null
    stickToBottomRef.current = true
    setFollowingLatest(true)
    setResponseLimit(MESSAGE_RENDER_LIMIT)
  }, [historyScope])
  // Open a restored conversation at its most recent turn before first paint.
  // Only new content in the same conversation needs smooth following.
  useLayoutEffect(() => {
    const list = listRef.current
    if (!isActive || !list || !hasVisibleMessages || !stickToBottomRef.current) return
    list.scrollTop = list.scrollHeight
    programmaticScrollTopRef.current = lastMessageScrollTopRef.current = list.scrollTop
    updateHistoryEdges(list)
  }, [historyScope, hasVisibleMessages, isActive, isFullScreen])
  useLayoutEffect(() => {
    latestVisibleId.current = visibleDisplayedResponses.at(-1)?.id
    if (stickToBottomRef.current) lastReadResponseId.current = latestVisibleId.current
  }, [visibleDisplayedResponses, historyScope])
  const readIndex = visibleDisplayedResponses.findIndex(entry => entry.id === lastReadResponseId.current)
  const unreadResponseCount = readIndex < 0 ? 0 : visibleDisplayedResponses.length - 1 - readIndex
  const hiddenResponseCount = responseHistory.total - visibleDisplayedResponses.length
  const historySearchPending = responseQuery !== deferredResponseQuery
  const agentReplyInFlight = chatBusyAgents.length > 0 || visibleDisplayedResponses.some((entry) => entry.streaming)
  const replyingAgentNames = useMemo(() => {
    const names = new Set<string>()
    for (const entry of chatHistoryResponses) {
      if (!entry.streaming || entry.transport === 'command-console-queue') continue
      names.add(agentById.get(entry.agentId)?.name || entry.agentId)
    }
    return [...names].filter(Boolean)
  }, [agentById, chatHistoryResponses])
  const replyBelowLabel = replyingAgentNames.length === 1
    ? `${replyingAgentNames[0]} · New activity below`
    : replyingAgentNames.length === 2
      ? `${replyingAgentNames[0]} and ${replyingAgentNames[1]} · New activity below`
      : `${replyingAgentNames.length} agents · New activity below`
  const followToLatest = useCallback(() => {
    const list = listRef.current
    if (!list || !stickToBottomRef.current || userScrollActiveRef.current || scrollbarDragActiveRef.current || smoothFollowFrameRef.current !== null) return

    let previousFrameAt = 0
    const followFrame = (now: number) => {
      const currentList = listRef.current
      if (!currentList || !stickToBottomRef.current || userScrollActiveRef.current || scrollbarDragActiveRef.current) {
        smoothFollowFrameRef.current = null
        return
      }

      const target = Math.max(0, currentList.scrollHeight - currentList.clientHeight)
      const distance = target - currentList.scrollTop
      // During streaming, never chase a moving bottom with a second animation.
      // The text renderer already paces the stream. Pin once per frame instead.
      if (currentList.dataset.liveTurn === 'true' || document.documentElement.dataset.duiMotion === 'reduced' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        if (distance <= 1) {
          smoothFollowFrameRef.current = null
          return
        }
        programmaticScrollTopRef.current = target
        currentList.scrollTop = target
        lastMessageScrollTopRef.current = currentList.scrollTop
        smoothFollowFrameRef.current = null
        lastReadResponseId.current = latestVisibleId.current
        setFollowingLatest(true)
        return
      }
      if (distance <= 1) {
        // Never correct upward during streaming. Markdown can briefly contract
        // while it is reparsed; following that negative delta makes the list
        // bounce when the next text chunk expands it again.
        if (distance >= 0.5) {
          programmaticScrollTopRef.current = target
          currentList.scrollTop = target
        }
        lastMessageScrollTopRef.current = currentList.scrollTop
        smoothFollowFrameRef.current = null
        lastReadResponseId.current = latestVisibleId.current
        setFollowingLatest(true)
        return
      }

      const elapsed = previousFrameAt === 0 ? 16 : Math.min(40, now - previousFrameAt)
      previousFrameAt = now
      const easedDistance = distance * (1 - Math.exp(-elapsed / 80))
      const nextScrollTop = Math.min(target, currentList.scrollTop + Math.max(0.75, easedDistance))
      currentList.scrollTop = nextScrollTop
      programmaticScrollTopRef.current = lastMessageScrollTopRef.current = currentList.scrollTop
      smoothFollowFrameRef.current = window.requestAnimationFrame(followFrame)
    }

    smoothFollowFrameRef.current = window.requestAnimationFrame(followFrame)
  }, [])
  const scrollToLatest = useCallback(() => {
    if (userScrollIdleTimerRef.current !== null) {
      window.clearTimeout(userScrollIdleTimerRef.current)
      userScrollIdleTimerRef.current = null
    }
    userScrollActiveRef.current = false
    const list = listRef.current
    if (!list) return
    stickToBottomRef.current = true
    setFollowingLatest(true)
    followToLatest()
    lastReadResponseId.current = latestVisibleId.current
  }, [followToLatest])
  const noteUserScrollActivity = useCallback((movingUp = false) => {
    userScrollActiveRef.current = true
    programmaticScrollTopRef.current = null
    if (smoothFollowFrameRef.current !== null) {
      window.cancelAnimationFrame(smoothFollowFrameRef.current)
      smoothFollowFrameRef.current = null
    }
    if (movingUp) {
      stickToBottomRef.current = false
      setFollowingLatest(false)
    }
    if (userScrollIdleTimerRef.current !== null) window.clearTimeout(userScrollIdleTimerRef.current)
    if (scrollbarDragActiveRef.current) return
    userScrollIdleTimerRef.current = window.setTimeout(() => {
      userScrollIdleTimerRef.current = null
      userScrollActiveRef.current = false
      if (scrollbarDragActiveRef.current || !stickToBottomRef.current) return
      followToLatest()
    }, 900)
  }, [followToLatest])
  // Keep the recipient list available for switching conversations and hold-to-talk.
  useEffect(() => {
    if (compactPanel !== 'agents') { setPartyChoices(null); return }
    const dismiss = (event: Event) => {
      if (event.target instanceof Element && event.target.closest('#chat-agent-profiles, [aria-controls="chat-agent-profiles"]')) return
      setCompactPanel(null)
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('focusin', dismiss)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('focusin', dismiss)
    }
  }, [compactPanel])

  const chatSettingsAgent = selectedTargets.length === 1
    ? selectedTargets[0]
    : armedTargets.length === 1 ? armedTargets[0] : null
  const targetCount = armedTargets.length
  const hardBlockedSendReason = useMemo(() => {
    if (chatHistory.loading) return 'Loading conversation…'
    return targetCount === 0
      ? 'Select a recipient.'
      : ''
  }, [targetCount, chatHistory.loading])
  const steeringHint = chatBusyAgents.length
    ? 'Steer ' + chatBusyAgents.map(agent => agent.name).join(', ') + '…'
    : ''
  const voiceBusy = voicePhase !== 'idle'
  const hasDraft = Boolean(prompt.trim() || uploadedAttachments.length)
  const suggestedCommands = /^\/[a-z]*$/i.test(prompt) && !parseShortcut(prompt)
    ? Object.entries(shortcuts).filter(([name]) => name.startsWith(prompt.slice(1).toLowerCase())) : []
  const canSend = hasDraft && !isUploading && !voiceBusy && !hardBlockedSendReason
  const composerPlaceholder = hardBlockedSendReason || steeringHint || 'Message your agent or type / for commands…'
  const composerModelAgent = armedTargets.length === 1 ? armedTargets[0] : null
  const modelSelectorOpen = Boolean(composerModelAgent && modelSelectorAgentId === composerModelAgent.id)
  const activeModelId = composerModelAgent?.effectiveModel?.primary || composerModelAgent?.model?.primary
  const activeModelLabel = activeModelId ? describeAgentModel(activeModelId).modelLabel : 'Default model'
  const activeThinkingLevel = useSyncExternalStore<ConsoleThinkingLevel>(subscribeToConsoleThinking, () => composerModelAgent ? readConsoleThinking(composerModelAgent.id) : 'auto', () => 'auto')
  const saveComposerModel = async (primary: string) => {
    if (!composerModelAgent) throw new Error('Select one agent to configure its model.')
    const fallbacks = (composerModelAgent.model?.fallbacks || []).filter((id) => id !== primary)
    const result = await apiRequest<{ model?: { primary?: string; fallbacks?: string[] } }>(
      `/api/party/agent/${encodeURIComponent(composerModelAgent.id)}/model`,
      { method: 'POST', timeoutMs: 60_000, body: { primary, fallbacks } },
    )
    if (!result.ok) throw new Error(apiErrorMessage(result.error))
    updateAgentModel(composerModelAgent.id, result.data.model || { primary, fallbacks })
    void useNexusStore.getState().syncPartyOverview()
  }
  const streamLabel: Record<ConsoleStreamState, string> = {
    connecting: 'Connecting',
    live: 'Live',
    reconnecting: 'Reconnecting',
    offline: 'Stream offline',
  }
  const streamTitle = [
    clawTalkStreamHealth.detail,
    clawTalkStreamHealth.retries > 0 ? `Reconnect attempts: ${clawTalkStreamHealth.retries}` : '',
  ].filter(Boolean).join(' ')
  const markPortraitFailed = useCallback((agentId: string, src: string) => {
    if (!src) return
    const key = portraitFailureKey(agentId, src)
    setFailedPortraitKeys((current) => {
      if (current.has(key)) return current
      const next = new Set(current)
      next.add(key)
      return next
    })
  }, [])

  useEffect(() => {
    if (!isActive || (!busyAgentIds.length && queuedResponseCount === 0)) return
    const timer = window.setInterval(() => setLaneDiagnosticNow(Date.now()), LANE_DIAGNOSTIC_TICK_MS)
    return () => window.clearInterval(timer)
  }, [isActive, busyAgentIds.length, queuedResponseCount])

  useEffect(() => {
    let disposed = false
    let lastStreamEventAt = 0
    let lastClawTalkCursor = ''
    let retryTimer: number | null = null
    let resolveRetry: (() => void) | null = null
    const controller = new AbortController()

    const finishRetryWait = () => {
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer)
        retryTimer = null
      }
      const resolve = resolveRetry
      resolveRetry = null
      resolve?.()
    }

    const waitForRetry = (delayMs: number) => new Promise<void>((resolve) => {
      resolveRetry = resolve
      retryTimer = window.setTimeout(() => {
        retryTimer = null
        resolveRetry = null
        resolve()
      }, delayMs)
    })

    const handleFrame = (data: string) => {
      lastStreamEventAt = Date.now()
      setClawTalkStreamHealth((current) => (
        current.state === 'live'
          ? current
          : {
              state: 'live',
              detail: 'Receiving ClawTalk console events.',
              retries: 0,
            }
      ))
      try {
        const payload = JSON.parse(data)
        if (payload.event === 'replay-gap') {
          setMessageActionError('The live connection recovered, but some earlier events expired. Check Monitor for retained run details.')
          return
        }
        ingestClawTalkConsoleEvent(payload)
        if ((payload.source === 'clawtalk' || payload.source === 'agent-job') && typeof payload.id === 'string') lastClawTalkCursor = payload.id
      } catch {
        // The console stream is best-effort; malformed frames should not break chat.
      }
    }

    const connect = async () => {
      let retries = 0
      while (!disposed) {
        const streamController = new AbortController()
        let stallTimer: number | undefined
        const connectedAt = Date.now()
        const abortStream = () => streamController.abort(controller.signal.reason)
        controller.signal.addEventListener('abort', abortStream, { once: true })
        try {
          const response = await fetchControlCenterWithAuth(apiUrl('/api/openclaw/clawtalk-console/stream'), {
            cache: 'no-store',
            headers: { Accept: 'text/event-stream', ...(lastClawTalkCursor ? { 'Last-Event-ID': lastClawTalkCursor } : {}) },
            signal: streamController.signal,
          })
          if (!response.ok) throw new Error(`HTTP ${response.status}`)
          if (!response.body) throw new Error('Stream response did not include a readable body.')

          setClawTalkStreamHealth({
            state: 'live',
            detail: 'Conversation synced. Live agent activity connected.',
            retries,
          })

          const reader = response.body.getReader()
          let lastByteAt = Date.now()
          stallTimer = window.setInterval(() => {
            if (Date.now() - lastByteAt > 45_000) streamController.abort(new DOMException('Event stream heartbeat timed out', 'TimeoutError'))
          }, 5_000)
          const decoder = new TextDecoder()
          const parser = createSseFrameParser()
          const processFrames = (chunk: string) => {
            for (const frame of parser.push(chunk)) handleFrame(frame.data)
          }

          try {
            while (!disposed) {
              const { done, value } = await reader.read()
              if (done) break
              lastByteAt = Date.now()
              if (lastByteAt - connectedAt >= 30_000) retries = 0
              processFrames(decoder.decode(value, { stream: true }))
            }
            processFrames(decoder.decode())
            for (const frame of parser.flush()) handleFrame(frame.data)
          } finally {
            releaseStreamReader(reader)
          }

          if (!disposed) throw new Error('ClawTalk console stream ended.')
        } catch (error) {
          if (disposed || controller.signal.aborted) return
          retries += 1
          const lastSeen = lastStreamEventAt ? formatShortElapsed(Date.now() - lastStreamEventAt) : ''
          const detail = error instanceof Error ? redactDiagnosticText(error.message, 120) : redactDiagnosticText(String(error), 120)
          setClawTalkStreamHealth({
            state: retries >= 5 ? 'offline' : 'reconnecting',
            detail: lastSeen
              ? `ClawTalk console stream interrupted (${detail}); last event ${lastSeen} ago. Reconnecting automatically.`
              : `ClawTalk console stream interrupted before the first event (${detail}). Reconnecting automatically.`,
            retries,
          })
          await waitForRetry(Math.min(30_000, 1000 * (2 ** Math.min(5, retries - 1)) * (0.8 + Math.random() * 0.4)))
        } finally {
          window.clearInterval(stallTimer)
          controller.signal.removeEventListener('abort', abortStream)
          streamController.abort()
        }
      }
    }

    void connect()

    return () => {
      disposed = true
      controller.abort()
      finishRetryWait()
    }
  }, [ingestClawTalkConsoleEvent])

  const restartGatewayFromMessage = useCallback((entryId: string) => {
    setMessageActionId(entryId)
    setMessageActionError('')
    void restartGatewayRuntime()
      .catch((error) => setMessageActionError(error instanceof Error ? error.message : String(error)))
      .finally(() => setMessageActionId(''))
  }, [])

  const cancelQueuedTurnFromMessage = useCallback((entryId: string) => {
    setMessageActionId(entryId)
    setMessageActionError('')
    const cancelled = cancelQueuedCommandConsoleFollowup(entryId)
    if (!cancelled) {
      setMessageActionError('Queued turn already started or is no longer cancellable.')
    }
    window.setTimeout(() => setMessageActionId((current) => current === entryId ? '' : current), 250)
  }, [cancelQueuedCommandConsoleFollowup])

  useLayoutEffect(() => {
    const list = listRef.current
    if (!isActive || !list) return
    if (lastMessageScrollTopRef.current === null) lastMessageScrollTopRef.current = list.scrollTop
    if (olderResponseAnchor.current) {
      const anchor = olderResponseAnchor.current
      list.scrollTop = anchor.top + list.scrollHeight - anchor.height
      lastMessageScrollTopRef.current = list.scrollTop
      olderResponseAnchor.current = null
      return
    }
    if (!stickToBottomRef.current) return
    followToLatest()
  }, [isActive, followToLatest, visibleDisplayedResponses])

  // Follow height changes caused by expanding activity and loading attachments.
  useLayoutEffect(() => {
    const list = listRef.current
    if (!isActive || !list || typeof ResizeObserver === 'undefined') return

    const followRenderedContent = () => {
      // ResizeObserver runs before paint. Settle live growth before computing
      // edge fades, so a single new line cannot blink the bottom mask on/off.
      if (list.dataset.liveTurn === 'true' && stickToBottomRef.current &&
          !userScrollActiveRef.current && !scrollbarDragActiveRef.current) {
        if (list.scrollHeight - list.clientHeight - list.scrollTop > 1) {
          list.scrollTop = list.scrollHeight
          programmaticScrollTopRef.current = lastMessageScrollTopRef.current = list.scrollTop
        }
        updateHistoryEdges(list)
        return
      }
      updateHistoryEdges(list)
      followToLatest()
    }
    const resizeObserver = new ResizeObserver(followRenderedContent)
    resizeObserver.observe(list)
    for (const child of Array.from(list.children)) resizeObserver.observe(child)

    const mutationObserver = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of Array.from(record.removedNodes)) {
          if (node instanceof Element) resizeObserver.unobserve(node)
        }
        for (const node of Array.from(record.addedNodes)) {
          if (node instanceof Element) resizeObserver.observe(node)
        }
      }
      followRenderedContent()
    })
    mutationObserver.observe(list, { childList: true })
    followRenderedContent()

    return () => {
      mutationObserver.disconnect()
      resizeObserver.disconnect()
    }
  }, [isActive, followToLatest, isFullScreen])

  useEffect(() => () => {
    if (userScrollIdleTimerRef.current !== null) window.clearTimeout(userScrollIdleTimerRef.current)
    if (smoothFollowFrameRef.current !== null) window.cancelAnimationFrame(smoothFollowFrameRef.current)
    smoothFollowFrameRef.current = null
  }, [])

  const handleMessageScroll = useCallback(() => {
    const list = listRef.current
    if (!list) return
    updateHistoryEdges(list)
    const distanceFromBottom = list.scrollHeight - list.scrollTop - list.clientHeight
    const expectedProgrammaticTop = programmaticScrollTopRef.current
    if (expectedProgrammaticTop !== null && Math.abs(list.scrollTop - expectedProgrammaticTop) <= 1) {
      programmaticScrollTopRef.current = null
      lastMessageScrollTopRef.current = list.scrollTop
      if (distanceFromBottom < 64) lastReadResponseId.current = latestVisibleId.current
      return
    }
    // Content shrinking at the bottom can make the browser clamp scrollTop.
    // That is part of following the stream, not an upward gesture from the user.
    if (stickToBottomRef.current && !scrollbarDragActiveRef.current && distanceFromBottom <= 1) {
      lastMessageScrollTopRef.current = list.scrollTop
      lastReadResponseId.current = latestVisibleId.current
      setFollowingLatest(true)
      return
    }
    const previousScrollTop = lastMessageScrollTopRef.current
    const movingUp = previousScrollTop !== null && list.scrollTop < previousScrollTop - 1
    const moved = previousScrollTop !== null && Math.abs(list.scrollTop - previousScrollTop) > 1
    lastMessageScrollTopRef.current = list.scrollTop
    if (!moved && !(previousScrollTop !== null && list.scrollTop > previousScrollTop && distanceFromBottom <= 1)) return
    noteUserScrollActivity(movingUp)
    stickToBottomRef.current = followsAfterScroll(movingUp, distanceFromBottom)
    setFollowingLatest(stickToBottomRef.current)
    if (stickToBottomRef.current) {
      lastReadResponseId.current = latestVisibleId.current
    }
  }, [noteUserScrollActivity])

  const handleMessageWheel = useCallback((event: WheelEvent<HTMLDivElement>) => {
    if (event.deltaY !== 0) noteUserScrollActivity(event.deltaY < 0)
  }, [noteUserScrollActivity])

  const handleMessagePointerDown = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
    const list = event.currentTarget
    const bounds = list.getBoundingClientRect()
    const scrollbarGutter = list.offsetWidth - list.clientWidth
    const scrollbarEdge = bounds.right - Math.max(18, scrollbarGutter + 2)
    if (scrollbarDragActiveRef.current || event.button !== 0 || event.clientX < scrollbarEdge) return

    // A held native scrollbar thumb can keep moving while streamed content
    // changes the scroll range. Pause bottom-follow until the drag ends.
    scrollbarDragActiveRef.current = true
    noteUserScrollActivity(false)
  }, [noteUserScrollActivity])

  useEffect(() => {
    const finishScrollbarDrag = () => {
      if (!scrollbarDragActiveRef.current) return
      scrollbarDragActiveRef.current = false
      noteUserScrollActivity(false)
    }
    window.addEventListener('pointerup', finishScrollbarDrag)
    window.addEventListener('pointercancel', finishScrollbarDrag)
    window.addEventListener('mouseup', finishScrollbarDrag)
    window.addEventListener('blur', finishScrollbarDrag)
    return () => {
      window.removeEventListener('pointerup', finishScrollbarDrag)
      window.removeEventListener('pointercancel', finishScrollbarDrag)
      window.removeEventListener('mouseup', finishScrollbarDrag)
      window.removeEventListener('blur', finishScrollbarDrag)
    }
  }, [noteUserScrollActivity])

  const handleConsoleWheel = useCallback((event: WheelEvent<HTMLElement>) => {
    const list = listRef.current
    if (!list || event.deltaY === 0) return

    const target = event.target
    if (!(target instanceof Element)) return

    if (target.closest('.dy-chat-profiles')) return
    // Scrolling an independent panel must not move the transcript behind it.
    if (target.closest('.dy-command-messages,.au-history') || !event.currentTarget.contains(target)) return
    const rail = target.closest<HTMLElement>('.dy-command-targets')
    if (rail) {
      if (!event.ctrlKey && !event.shiftKey && !event.deltaX && rail.scrollWidth > rail.clientWidth) {
        event.preventDefault()
        rail.scrollLeft += event.deltaY * (event.deltaMode === 1 ? 16 : 1)
      }
      return
    }

    // A long composer or an open menu may have its own scroll range. Let it
    // consume wheel input while it can move in the requested direction.
    for (let element: Element | null = target; element && element !== event.currentTarget; element = element.parentElement) {
      if (!(element instanceof HTMLElement)) continue
      const overflow = window.getComputedStyle(element).overflowY
      if (!/^(auto|scroll|overlay)$/.test(overflow) || element.scrollHeight <= element.clientHeight) continue
      if ((event.deltaY < 0 && element.scrollTop > 0) || (event.deltaY > 0 && element.scrollTop < element.scrollHeight - element.clientHeight - 1)) return
    }

    // The console header, target bar, status/error rows, and composer are
    // siblings of the message list. Forward their wheel input to that list so
    // every part of the console has the same "read the next response" affordance.
    if (list.scrollHeight <= list.clientHeight) return
    event.preventDefault()
    noteUserScrollActivity(event.deltaY < 0)
    list.scrollTop += event.deltaY
  }, [noteUserScrollActivity])

  const resizeComposerTextarea = useCallback(() => {
    const textarea = textareaRef.current
    if (!textarea || CSS.supports('field-sizing', 'content')) return

    const scrollTop = textarea.scrollTop
    textarea.style.overflowY = 'hidden'
    textarea.style.height = 'auto'
    textarea.style.height = `${textarea.scrollHeight}px`
    if (textarea.scrollHeight > textarea.clientHeight) textarea.style.overflowY = 'auto'
    textarea.scrollTop = scrollTop
  }, [])

  useLayoutEffect(() => {
    resizeComposerTextarea()
  }, [prompt, composerPlaceholder, isActive, isFullScreen, compactChat, compactPanel, resizeComposerTextarea])

  useEffect(() => {
    const viewport = window.visualViewport
    window.addEventListener('resize', resizeComposerTextarea)
    viewport?.addEventListener('resize', resizeComposerTextarea)
    return () => {
      window.removeEventListener('resize', resizeComposerTextarea)
      viewport?.removeEventListener('resize', resizeComposerTextarea)
    }
  }, [resizeComposerTextarea])

  useEffect(() => {
    const syncSpeechSettings = () => {
      const next = readSpeechSettings()
      microphoneEnabledRef.current = next.microphoneEnabled !== false
      setSpeechSettings(next)
    }
    window.addEventListener(SPEECH_SETTINGS_CHANGED_EVENT, syncSpeechSettings)
    window.addEventListener('storage', syncSpeechSettings)
    return () => {
      window.removeEventListener(SPEECH_SETTINGS_CHANGED_EVENT, syncSpeechSettings)
      window.removeEventListener('storage', syncSpeechSettings)
    }
  }, [])

  useEffect(() => {
    if (voicePhase === 'idle') setProfileVoiceTarget(null)
  }, [voicePhase])

  const clearVoiceTimers = useCallback(() => {
    if (recordingTickRef.current !== null) window.clearInterval(recordingTickRef.current)
    if (recordingLimitRef.current !== null) window.clearTimeout(recordingLimitRef.current)
    stopPreview.current?.()
    stopPreview.current = null
    voiceActivityCleanupRef.current?.()
    recordingTickRef.current = null
    recordingLimitRef.current = null
    voiceActivityCleanupRef.current = null
    paintVoiceWaveform(voiceWaveformRef.current, 0)
    paintProfileVoiceWaveforms(0)
  }, [])

  const stopMicrophoneTracks = useCallback(() => {
    for (const track of mediaStreamRef.current?.getTracks() || []) track.stop()
    mediaStreamRef.current = null
  }, [])

  useEffect(() => {
    voiceMountedRef.current = true
    return () => {
      voiceMountedRef.current = false
      voiceCaptureRequestRef.current?.abort()
      voiceCaptureRequestRef.current = null
      voiceRequestRef.current?.abort()
      localSpeechPreparationRef.current?.abort()
      localSpeechPreparationRef.current = null
      clearVoiceTimers()
      if (voiceStatusClearRef.current !== null) window.clearTimeout(voiceStatusClearRef.current)
      const recorder = mediaRecorderRef.current
      if (recorder?.state === 'recording') recorder.stop()
      microphoneTrackEndCleanupRef.current?.()
      microphoneTrackEndCleanupRef.current = null
      stopMicrophoneTracks()
      if (profileVoiceHoldRef.current) window.clearTimeout(profileVoiceHoldRef.current.timer)
      profileVoiceHoldRef.current = null
    }
  }, [clearVoiceTimers, stopMicrophoneTracks])

  const localSpeechProgress = useCallback((progress: LocalSpeechProgress) => {
    if (!voiceMountedRef.current) return
    // The worker reports download progress only, never transcription progress.
    if (progress.phase !== 'loading') setSpeechProgress(undefined)
    else if (progress.progress !== undefined) setSpeechProgress(Math.round(progress.progress))
    else setSpeechProgress(current => current ?? 'loading')
  }, [])

  const appendVoiceTranscript = useCallback((transcript: string) => {
    const cleanTranscript = transcript.trim()
    if (!cleanTranscript) throw new Error('No speech was recognized. Try again a little closer to the microphone.')
    const current = promptRef.current
    const separator = current && !/\s$/.test(current) ? ' ' : ''
    setPrompt(`${current}${separator}${cleanTranscript}`)
    window.requestAnimationFrame(() => textareaRef.current?.focus())
  }, [setPrompt])

  const settleVoiceStatus = useCallback((status: string) => {
    setVoiceStatus(status)
    if (voiceStatusClearRef.current !== null) window.clearTimeout(voiceStatusClearRef.current)
    voiceStatusClearRef.current = window.setTimeout(() => {
      if (voiceMountedRef.current && mediaRecorderRef.current?.state !== 'recording') setVoiceStatus('')
      voiceStatusClearRef.current = null
    }, 2_500)
  }, [])

  const deliverVoiceTranscript = useCallback((transcript: string, target: VoiceDeliveryTarget) => {
    if (target.kind === 'draft') {
      if (target.route && activeDraftRoute.current !== target.route) {
        throw new Error('Chat changed during dictation. Return to the original chat and retry the recording.')
      }
      appendVoiceTranscript(transcript)
      return
    }
    const text = transcript.trim()
    if (!text) throw new Error('No speech was recognized. Please try again.')
    const availableAgentIds = new Set(useNexusStore.getState().agents.map((agent) => agent.id))
    const recipientIds = [...new Set(target.agentIds)].filter((id) => availableAgentIds.has(id))
    if (!recipientIds.length) {
      throw new Error('This agent is no longer available. Your recording is saved for retry.')
    }
    const userTurnId = beginChatTurn(recipientIds, teamChoice, text)
    const reportSendError = (error: unknown) => {
      if (voiceMountedRef.current) setVoiceError(`Could not send voice message: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (teamChoice && JSON.stringify(target.agentIds) === teamKey) {
      void useNexusStore.getState().sendTeamChat(target.agentIds, teamChoice, text, [], userTurnId, text).catch(reportSendError)
    } else if (target.kind === 'party') {
      void sendPromptToActiveParty(text, undefined, userTurnId, recipientIds).catch(reportSendError)
    } else {
      for (const recipientId of recipientIds) {
        void sendPromptToAgent(recipientId, text, undefined, userTurnId).catch(reportSendError)
      }
    }
  }, [appendVoiceTranscript, beginChatTurn, sendPromptToActiveParty, sendPromptToAgent, teamChoice, teamKey])

  const transcribeVoiceBlob = useCallback(async (blob: Blob, mode: SpeechTranscriptionMode, target: VoiceDeliveryTarget) => {
    if (!voiceMountedRef.current) return
    if (!microphoneEnabledRef.current) {
      setRetryRecording(null)
      setVoiceError('Microphone use is off in Voice settings. Turn it on before retrying this dictation.')
      return
    }
    voiceRequestRef.current?.abort()
    const controller = new AbortController()
    voiceRequestRef.current = controller
    setRetryRecording({ blob, mode, target })
    useAgentVoiceStore.setState({ agentId: target.kind === 'agent' ? target.agentIds[0] ?? null : null })
    setVoicePhase('processing')
    setVoiceError('')
    setVoiceStatus('Transcribing')
    try {
      const audio = await decodeAudioToMono16Khz(blob)
      if (controller.signal.aborted) return
      if (mode === 'local') {
        const result = await transcribeAudioLocally(audio, localSpeechProgress, { signal: controller.signal, language: speechSettings.language })
        if (!voiceMountedRef.current || controller.signal.aborted) return
        deliverVoiceTranscript(result.text, target)
      } else {
        const upload = encodeSpeechWav(prepareAudioForSpeechRecognition(audio).audio)
        const result = await apiRequest<OnlineSpeechTranscriptionPayload>(
          `/api/speech/transcribe?filename=${encodeURIComponent(voiceRecordingFileName(upload.type))}`,
          {
            method: 'POST',
            timeoutMs: 600_000,
            signal: controller.signal,
            headers: {
              'Content-Type': upload.type,
              'X-Speech-Language': speechSettings.language || '',
              'X-Speech-Vocabulary': encodeURIComponent(speechSettings.vocabulary || ''),
              'X-Speech-Provider': 'google',
              'X-Speech-Location': speechSettings.googleLocation || 'us',
            },
            body: upload,
          },
        )
        if (!result.ok) throw new Error(apiErrorMessage(result.error))
        if (!voiceMountedRef.current || controller.signal.aborted) return
        deliverVoiceTranscript(result.data.text, target)
      }
      setRetryRecording(null)
      settleVoiceStatus(target.kind === 'draft' ? 'Transcript added' : target.kind === 'party' ? 'Sent to party' : 'Sent to agent')
    } catch (error) {
      if (!voiceMountedRef.current || controller.signal.aborted) return
      const message = error instanceof Error ? error.message : String(error)
      const localSetupHint = mode === 'local' && /fetch|network|load|download/i.test(message)
        ? ' Connect to the internet once to download the speech model.'
        : ''
      setVoiceError(`${message}${localSetupHint}`)
      setVoiceStatus('')
    } finally {
      if (voiceMountedRef.current && voiceRequestRef.current === controller) {
        voiceRequestRef.current = null
        setVoicePhase('idle')
        setSpeechProgress(undefined)
        setProfileVoiceTarget(null)
      }
    }
  }, [deliverVoiceTranscript, localSpeechProgress, settleVoiceStatus, speechSettings.language, speechSettings.vocabulary, speechSettings.googleLocation, setVoicePhase])

  const cancelTranscription = () => {
    voiceRequestRef.current?.abort()
    voiceRequestRef.current = null
    localSpeechPreparationRef.current?.abort()
    setVoiceError('')
    setSpeechProgress(undefined)
    setVoiceStatus('')
    setVoicePhase('idle')
  }

  const stopVoiceRecording = useCallback(() => {
    const recorder = mediaRecorderRef.current
    if (!recorder || recorder.state !== 'recording') return
    clearVoiceTimers()
    setVoiceStatus('Finishing voice input')
    recorder.stop()
    stopMicrophoneTracks()
  }, [clearVoiceTimers, stopMicrophoneTracks])

  useEffect(() => {
    if (speechSettings.microphoneEnabled !== false) return
    const disabledMessage = 'Microphone use was turned off in Voice settings.'
    localSpeechPreparationRef.current?.abort()
    localSpeechPreparationRef.current = null
    if (voicePhase === 'recording' && mediaRecorderRef.current?.state === 'recording') {
      recordingDiscardReasonRef.current = `${disabledMessage} This recording was discarded.`
      setRetryRecording(null)
      stopVoiceRecording()
      stopMicrophoneTracks()
      return
    }
    if (voicePhase === 'processing') {
      voiceRequestRef.current?.abort()
      setRetryRecording(null)
      setVoiceError(`${disabledMessage} Current dictation was cancelled.`)
      setVoiceStatus('')
      return
    }
    if (voicePhase === 'requesting') {
      voiceCaptureRequestRef.current?.abort()
      setVoiceStatus(`${disabledMessage} Any open system permission prompt must finish; no recording will start.`)
      return
    }
    useAgentVoiceStore.getState().reset()
  }, [speechSettings.microphoneEnabled, voicePhase, stopMicrophoneTracks, stopVoiceRecording])

  const startVoiceRecording = useCallback(async (target: VoiceDeliveryTarget = { kind: 'draft' }, pushToTalk = false) => {
    if (voicePhase !== 'idle' || voiceCaptureRequestRef.current || mediaRecorderRef.current) return
    if (!microphoneEnabledRef.current) {
      useAgentVoiceStore.getState().reset()
      setVoiceError('Turn on the microphone in Voice settings to record.')
      setVoiceStatus('')
      setProfileVoiceTarget(null)
      return
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      useAgentVoiceStore.getState().reset()
      setVoiceError('Voice input is not supported by this browser or desktop runtime.')
      return
    }

    if (voiceStatusClearRef.current !== null) window.clearTimeout(voiceStatusClearRef.current)
    voiceStatusClearRef.current = null
    setVoiceError('')
    setSpeechProgress(undefined)
    setRetryRecording(null)
    useAgentVoiceStore.setState({ agentId: target.kind === 'agent' ? target.agentIds[0] ?? null : null })
    setProfileVoiceTarget(target.kind === 'draft' ? null : target)
    setVoiceStatus('Connecting mic')
    setVoicePhase('requesting')
    if (target.kind === 'draft') target = { kind: 'draft', route: activeDraftRoute.current }
    const captureController = new AbortController()
    voiceCaptureRequestRef.current = captureController
    setInterim(undefined)
    // Overlap model initialization with OS permission and device setup.
    const preparation = new AbortController()
    let modelReady = false
    if (speechMode === 'local') {
      localSpeechPreparationRef.current = preparation
      void prepareLocalSpeechModel(localSpeechProgress, { signal: preparation.signal }).then(() => {
        modelReady = true
      }).catch(() => {
        // The final transcription has its own loading and retry path.
      }).finally(() => {
        if (localSpeechPreparationRef.current === preparation) localSpeechPreparationRef.current = null
      })
    }

    try {
      const { stream, usedFallback } = await requestSpeechMicrophone(speechSettings, navigator.mediaDevices, captureController.signal)
      if (voiceCaptureRequestRef.current === captureController) voiceCaptureRequestRef.current = null
      if (!voiceMountedRef.current || !microphoneEnabledRef.current) {
        for (const track of stream.getTracks()) track.stop()
        if (voiceMountedRef.current) {
          useAgentVoiceStore.getState().reset()
          setVoiceError('Microphone use is off in Voice settings. No recording was started.')
          setVoiceStatus('')
          setProfileVoiceTarget(null)
          setVoicePhase('idle')
        }
        return
      }

      mediaStreamRef.current = stream
      if (usedFallback) setVoiceError('Selected mic unavailable. Using your default mic.')
      recordingChunksRef.current = []
      recordingDiscardReasonRef.current = ''
      const mimeType = preferredRecordingMimeType()
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 128_000 } : undefined)
      mediaRecorderRef.current = recorder
      const recordingMode = speechMode
      const recordingSettings = speechSettings

      recorder.addEventListener('dataavailable', (event) => {
        if (event.data.size > 0) recordingChunksRef.current.push(event.data)
      })
      recorder.addEventListener('error', (event) => {
        if (!voiceMountedRef.current) return
        localSpeechPreparationRef.current?.abort()
        localSpeechPreparationRef.current = null
        const message = friendlyMicrophoneError((event as ErrorEvent).error)
        recordingDiscardReasonRef.current = `The voice recording failed and was discarded. ${message}`
        setRetryRecording(null)
        setVoiceError(recordingDiscardReasonRef.current)
        setVoiceStatus('')
        setVoicePhase('idle')
        clearVoiceTimers()
        microphoneTrackEndCleanupRef.current?.()
        microphoneTrackEndCleanupRef.current = null
        stopMicrophoneTracks()
      })
      const removeTrackEndListener = observeAudioTrackEnd(stream, () => {
        if (!voiceMountedRef.current || mediaRecorderRef.current !== recorder) return
        localSpeechPreparationRef.current?.abort()
        localSpeechPreparationRef.current = null
        const message = 'The microphone was disconnected during recording. The partial recording was discarded.'
        recordingDiscardReasonRef.current = message
        setRetryRecording(null)
        setVoiceError(message)
        clearVoiceTimers()
        if (recorder.state === 'recording') recorder.stop()
      })
      microphoneTrackEndCleanupRef.current = removeTrackEndListener
      recorder.addEventListener('stop', () => {
        removeTrackEndListener()
        if (microphoneTrackEndCleanupRef.current === removeTrackEndListener) microphoneTrackEndCleanupRef.current = null
        clearVoiceTimers()
        stopMicrophoneTracks()
        mediaRecorderRef.current = null
        const durationMs = Math.max(0, Date.now() - recordingStartedAtRef.current)
        const blob = new Blob(recordingChunksRef.current, { type: recorder.mimeType || mimeType || 'audio/webm' })
        recordingChunksRef.current = []
        const discardReason = recordingDiscardReasonRef.current
        recordingDiscardReasonRef.current = ''
        if (!voiceMountedRef.current) return
        if (discardReason) {
          setVoiceError(discardReason)
          setVoiceStatus('')
          setVoicePhase('idle')
          return
        }
        if (durationMs < 350 || !blob.size) {
          setVoiceError('Recording too short. Speak a little longer and try again.')
          setVoiceStatus('')
          setVoicePhase('idle')
          return
        }
        void transcribeVoiceBlob(blob, recordingMode, target)
      }, { once: true })

      recorder.start(250)
      if (recordingMode === 'local' && target.kind === 'draft') {
        const route = target.route || activeDraftRoute.current
        stopPreview.current = startDictationPreview(stream, recordingSettings.language, () => modelReady, text => setInterim({ route, text }))
      }
      recordingStartedAtRef.current = Date.now()
      setRecordingSeconds(0)
      setVoicePhase('recording')
      setVoiceStatus(recordingMode === 'local' ? 'Listening · audio stays on device' : 'Listening · Online mode')
      recordingTickRef.current = window.setInterval(() => {
        setRecordingSeconds(Math.floor((Date.now() - recordingStartedAtRef.current) / 1000))
      }, 1_000)
      recordingLimitRef.current = window.setTimeout(() => stopVoiceRecording(), recordingSettings.maxRecordingSeconds * 1_000)

      try {
        voiceActivityCleanupRef.current = monitorVoiceActivity(stream, {
          onLevel: (level) => {
            paintVoiceWaveform(voiceWaveformRef.current, level)
            paintProfileVoiceWaveforms(level)
          },
          onSpeechStart: () => {
            if (!voiceMountedRef.current || recorder.state !== 'recording') return
            setVoiceStatus(recordingMode === 'local'
              ? 'Voice detected · pause to transcribe locally'
              : 'Voice detected · pause to transcribe online')
          },
          onSilence: () => {
            if (!voiceMountedRef.current || recorder.state !== 'recording') return
            setVoiceStatus('Pause detected · transcribing')
            stopVoiceRecording()
          },
          onNoSpeech: () => {
            if (!voiceMountedRef.current || recorder.state !== 'recording') return
            if (target.kind !== 'draft') recordingDiscardReasonRef.current = 'No speech detected. Hold an agent or Party profile to try again.'
            setVoiceStatus('Checking the recording for quiet speech')
            stopVoiceRecording()
          },
        }, {
          autoStop: pushToTalk ? false : target.kind !== 'draft' ? true : recordingSettings.autoStop,
          pauseDurationMs: recordingSettings.pauseDurationMs,
        })
      } catch {
        setVoiceStatus(`${recordingMode === 'local' ? 'Listening locally' : 'Listening online'} · tap stop when finished`)
      }

      // The pointer can be released while the operating system microphone
      // prompt is open. Finish as soon as recording starts in that case.
      if (pushToTalk && !profileVoiceHoldRef.current?.held) window.setTimeout(stopVoiceRecording, 0)
    } catch (error) {
      preparation.abort()
      clearVoiceTimers()
      if (voiceCaptureRequestRef.current === captureController) voiceCaptureRequestRef.current = null
      stopMicrophoneTracks()
      if (!voiceMountedRef.current) return
      if (captureController.signal.aborted) {
        useAgentVoiceStore.getState().reset()
        setVoiceError(microphoneEnabledRef.current ? 'Microphone request canceled.' : 'Microphone use is off in Voice settings. No recording was started.')
        setVoiceStatus('')
        setProfileVoiceTarget(null)
        setVoicePhase('idle')
        return
      }
      if (!microphoneEnabledRef.current) {
        useAgentVoiceStore.getState().reset()
        setVoiceError('Microphone use is off in Voice settings. No recording was started.')
        setVoiceStatus('')
        setProfileVoiceTarget(null)
        setVoicePhase('idle')
        return
      }
      setVoiceError(friendlyMicrophoneError(error))
      setVoiceStatus('')
      setVoicePhase('idle')
    }
  }, [clearVoiceTimers, localSpeechProgress, speechMode, speechSettings, stopMicrophoneTracks, stopVoiceRecording, transcribeVoiceBlob, voicePhase, setVoicePhase])

  const pendingVoiceAgentId = useAgentVoiceStore((s) => s.pendingAgentId)
  const voiceStopRequested = useAgentVoiceStore((s) => s.stopRequested)
  useEffect(() => {
    if (!pendingVoiceAgentId || voicePhase !== 'idle' || useAgentVoiceStore.getState().pendingAgentId !== pendingVoiceAgentId) return
    useAgentVoiceStore.setState({ pendingAgentId: null })
    void startVoiceRecording({ kind: 'agent', agentIds: [pendingVoiceAgentId] })
  }, [pendingVoiceAgentId, startVoiceRecording, voicePhase])

  useEffect(() => {
    if (!voiceStopRequested) return
    useAgentVoiceStore.setState({ stopRequested: false })
    stopVoiceRecording()
  }, [voiceStopRequested, stopVoiceRecording])

  const beginProfileVoiceHold = useCallback((event: React.PointerEvent<HTMLButtonElement>, target: VoiceDeliveryTarget) => {
    if (event.button !== 0 || event.isPrimary === false || voicePhase !== 'idle' || isUploading) return
    // Keep the press active if the pointer is dragged away from the profile.
    // Without capture, leaving the button ends push-to-talk before pointerup.
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // The pointer may already have been canceled by the browser.
    }
    const hold: ProfileVoiceHold = {
      pointerId: event.pointerId,
      held: true,
      started: false,
      timer: window.setTimeout(() => {
        if (profileVoiceHoldRef.current !== hold || !hold.held) return
        if (voicePhase !== 'idle' || useAgentVoiceStore.getState().phase !== 'idle') return
        if (target.kind !== 'draft' && !target.agentIds.length) {
          setVoiceError('Add an agent to the party to send a voice message.')
          return
        }
        hold.started = true
        if (target.kind === 'agent') selectAgent(target.agentIds[0])
        else clearSelectedAgents()
        void startVoiceRecording(target, true)
      }, PROFILE_VOICE_HOLD_DELAY_MS),
    }
    profileVoiceHoldRef.current = hold
  }, [clearSelectedAgents, isUploading, selectAgent, startVoiceRecording, voicePhase])

  const endProfileVoiceHold = useCallback((pointerId: number) => {
    const hold = profileVoiceHoldRef.current
    if (!hold || hold.pointerId !== pointerId) return
    window.clearTimeout(hold.timer)
    hold.held = false
    profileVoiceHoldRef.current = null
    if (hold.started) stopVoiceRecording()
  }, [stopVoiceRecording])

  const cancelProfileVoiceHold = useCallback((pointerId: number) => {
    endProfileVoiceHold(pointerId)
  }, [endProfileVoiceHold])

  useEffect(() => () => useAgentVoiceStore.getState().reset(), [])

  const buildMessage = (draftPrompt: string, attachments: AgentTurnAttachment[]): string =>
    buildAgentAttachmentMessage(draftPrompt, attachments)

  const clearInput = () => {
    promptHistoryRef.current = null
    setPrompt('')
    setUploadedAttachments([])
    setUploadError('')
  }

  const uploadAttachment = async (file: File, signal: AbortSignal): Promise<AgentTurnAttachment> => {
    const uploadFile = await compressAttachmentImage(file, signal)
    signal.throwIfAborted()
    const result = await apiRequest<CommandConsoleUploadPayload>(`/api/files/upload?name=${encodeURIComponent(uploadFile.name)}&mimeType=${encodeURIComponent(uploadFile.type || 'application/octet-stream')}`, {
      validate: isUploadResponse,
      method: 'POST',
      timeoutMs: 90_000,
      signal,
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-File-Type': uploadFile.type || 'application/octet-stream',
      },
      body: uploadFile,
    })
    signal.throwIfAborted()
    if (!result.ok) throw new Error(apiErrorMessage(result.error))
    if (!result.data.attachment) throw new Error('Upload finished without an attachment record.')
    return result.data.attachment
  }

  const handleSend = async () => {
    const draftPrompt = promptRef.current
    if (!draftPrompt.trim() && !uploadedAttachments.length) return
    if (uploadController.current) return
    setUploadError('')
    setMessageActionError('')
    if (voiceBusy) {
      setVoiceError('Finish voice input before sending.')
      return
    }
    if (hardBlockedSendReason) {
      setMessageActionError(hardBlockedSendReason)
      return
    }

    setCommandNote(undefined)
    const shortcut = parseShortcut(draftPrompt === '/' ? '/help' : draftPrompt)
    if (shortcut) {
      if (uploadedAttachments.length) {
        setMessageActionError('Remove attachments before running a local command.')
        return
      }
      const route = draftRouteKey
      try {
        const text = await runShortcut(shortcut, {
          agents: armedTargets, active: activeThread || '', thread: chatHistory.selected, rows: threadResponses,
          threads: chatHistory.threads, focus: thread => {
            if (!thread.ids.length || thread.ids.some(id => !agentById.has(id))) throw new Error('An agent in that chat is no longer available.')
            setPrompt('')
            openConversation(thread.ids, thread)
          },
          runs: [...runtimeSummaryStatus?.activeRuns ?? [], ...runtimeSummaryStatus?.recentRuns ?? []],
          lastExitCode: runtimeSummaryStatus?.gateway.autoRestartPaused ? runtimeSummaryStatus.gateway.lastExitCode : null,
          gateway: runtimeSummaryStatus?.gateway.state, running: runningSurfaceCount, queued: queuedResponseCount,
          account: account?.accountId ?? undefined, stop: handleStopRunning, openModel: setModelSelectorAgentId,
          rename: (id, customTitle) => chatHistory.patch(id, { customTitle }),
          fresh: () => { setPrompt(''); openThread(armedTargets.map(agent => agent.id)) },
          download: (content, extension) => {
            const link = document.createElement('a')
            link.href = URL.createObjectURL(new Blob([content], { type: extension === 'html' ? 'text/html;charset=utf-8' : 'application/x-ndjson' }))
            link.download = 'automnia-' + new Date().toISOString().replace(/[:.]/g, '-') + '.' + extension
            link.click()
            window.setTimeout(() => URL.revokeObjectURL(link.href), 5000)
          },
        })
        if (activeDraftRoute.current !== route) return
        if (promptRef.current === draftPrompt) setPrompt('')
        promptHistoryRef.current = null
        if (text) setCommandNote({ route, text })
      } catch (error) {
        if (activeDraftRoute.current === route) setMessageActionError(error instanceof Error ? error.message : 'Command failed.')
      }
      return
    }

    const steering = liveChatRows.length > 0 && !/^\s*\/new\b/i.test(draftPrompt)
    if (teamChoice && !steering) {
      const issue = teamReadiness(armedTargets, teamChoice, [])
      if (issue) { setMessageActionError(issue); return }
    }
    const attachmentFingerprint = uploadedAttachments.map((entry) => entry.id).join(',')
    const sendFingerprint = `${draftRouteKey}\u0000${draftPrompt}\u0000${attachmentFingerprint}`
    if (lastSendAttemptRef.current === sendFingerprint) return
    lastSendAttemptRef.current = sendFingerprint
    window.setTimeout(() => {
      if (lastSendAttemptRef.current === sendFingerprint) lastSendAttemptRef.current = ''
    }, 1_500)

    const controller = new AbortController()
    uploadController.current = controller
    setIsUploading(true)
    const attachments: AgentTurnAttachment[] = []
    try {
      for (const entry of uploadedAttachments) {
        try {
          controller.signal.throwIfAborted()
          const uploaded = entry.uploaded || await uploadAttachment(entry.file, controller.signal)
          attachments.push(uploaded)
          setUploadedAttachments((current) => current.map((item) => item.id === entry.id ? { ...item, uploaded, error: undefined } : item))
        } catch (error) {
          if (!controller.signal.aborted) setUploadedAttachments((current) => current.map((item) => item.id === entry.id ? { ...item, error: String(error) } : item))
          throw error
        }
      }
      if (activeDraftRoute.current !== draftRouteKey) {
        setUploadError('Recipients changed during upload. Your files are saved with the original draft; return to that conversation to send them.')
        if (lastSendAttemptRef.current === sendFingerprint) lastSendAttemptRef.current = ''
        return
      }
      if (promptRef.current !== draftPrompt) {
        setUploadError('Your message changed during upload. Review it and send when ready.')
        if (lastSendAttemptRef.current === sendFingerprint) lastSendAttemptRef.current = ''
        return
      }
      if (steering) {
        await useNexusStore.getState().steerChat(liveChatRows, buildMessage(draftPrompt, attachments), attachments, draftPrompt.trim())
        if (activeDraftRoute.current === draftRouteKey && promptRef.current === draftPrompt) {
          rememberPrompt(draftPrompt)
          clearInput()
          stickToBottomRef.current = true
        }
        return
      }
    } catch (error) {
      if (controller.signal.reason !== DRAFTS_DISPOSED) setUploadError(controller.signal.aborted ? 'Upload canceled. Your draft is still available.' : String(error))
      if (lastSendAttemptRef.current === sendFingerprint) lastSendAttemptRef.current = ''
      return
    } finally {
      if (uploadController.current === controller) uploadController.current = null
      setIsUploading(false)
    }
    const msg = buildMessage(draftPrompt, attachments)
    const userTurnId = beginChatTurn(armedTargets.map(a => a.id), teamChoice, draftPrompt)
    stickToBottomRef.current = true
    if (selectedTargets.length || partyTargetIds.length) rememberPrompt(draftPrompt)
    if (teamChoice) {
      const start = useNexusStore.getState().sendTeamChat(armedTargets.map(a => a.id), teamChoice, msg, attachments,
        userTurnId, draftPrompt.trim() || 'Review the attached files.', clearInput)
      try { await start }
      catch (error) { setMessageActionError(error instanceof Error ? error.message : 'Team run interrupted. Check the replies before retrying.') }
      return
    }
    if (selectedTargets.length === 1) {
      clearInput()
      await sendPromptToAgent(selectedTargets[0].id, msg, attachments, userTurnId, draftPrompt.trim() || 'Inspect the attached file and answer based on its contents.')
    } else if (selectedTargets.length > 1) {
      clearInput()
      await sendPromptToSelectedAgents(msg, attachments, userTurnId, draftPrompt.trim() || 'Inspect the attached file and answer based on its contents.')
    } else {
      if (!partyTargetIds.length) return
      const trimmed = draftPrompt.trim().toLowerCase()

      const multi = draftPrompt.match(/(?:^|\n)\s*(?:\d+|#\d+|slot\s*\d+|agent\s*\d+|@[a-z0-9_-]+)\s*[:-]\s+/gim)
      if (multi && multi.length > 1) {
        clearInput()
        await sendPromptToActiveParty(msg, attachments, userTurnId, partyTargetIds, draftPrompt.trim() || 'Inspect the attached file and answer based on its contents.')
        return
      }

      const slotMatch = trimmed.match(/(?:^|\b)(?:slot\s*|agent\s*|#)\s*(\d+)/i)
        || trimmed.match(/^\s*(\d+)\s*[:-]/)
      if (slotMatch) {
        const idx = Number(slotMatch[1]) - 1
        if (idx >= 0 && idx < partyTargetIds.length) {
          clearInput()
          await sendPromptToAgent(partyTargetIds[idx], msg, attachments, userTurnId, draftPrompt.trim() || 'Inspect the attached file and answer based on its contents.')
          return
        }
      }

      const party = partyTargetIds.map((id) => agentById.get(id)).filter(Boolean) as OpenClawAgent[]
      for (const agent of party) {
        const names = [agent.name.toLowerCase(), agent.id.toLowerCase(), agent.id.replace(/^hn-/, '').toLowerCase()]
        if (names.some(n => n && [n + ':', '@' + n + ' ', '@' + n + ':', n + ','].some(prefix => trimmed.startsWith(prefix)))) {
          clearInput()
          await sendPromptToAgent(agent.id, msg, attachments, userTurnId, draftPrompt.trim() || 'Inspect the attached file and answer based on its contents.')
          return
        }
      }

      clearInput()
      await sendPromptToActiveParty(msg, attachments, userTurnId, partyTargetIds, draftPrompt.trim() || 'Inspect the attached file and answer based on its contents.')
    }
  }

  const addAttachments = (files: File[]) => {
    if (isUploading) return
    setUploadError('')
    let totalBytes = Object.values(attachmentDrafts).flat().reduce((total, entry) => total + entry.file.size, 0)
    const accepted = [...uploadedAttachments]
    for (const file of files) {
      if (accepted.some((entry) => entry.file.name === file.name && entry.file.size === file.size && entry.file.lastModified === file.lastModified)) continue
      if (accepted.length >= 8) { setUploadError('Attach up to 8 files per message.'); break }
      if (file.size > 25 * 1024 * 1024 || totalBytes + file.size > 100 * 1024 * 1024) {
        setUploadError('Each draft file can be up to 25 MB. Keep all attached drafts under 100 MB.')
        continue
      }
      totalBytes += file.size
      const kind = pendingAttachmentKind(file)
      accepted.push({ id: crypto.randomUUID(), file, kind })
    }
    setUploadedAttachments(accepted)
  }

  const handleAttachmentUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    addAttachments(Array.from(event.target.files || []))
    event.target.value = ''
  }

  const removeAttachment = (id: string) => {
    setUploadedAttachments((current) => current.filter((entry) => entry.id !== id))
    setUploadError('')
  }

  const removeAllAttachments = () => {
    setUploadedAttachments([])
    setUploadError('')
  }

  const retryAttachment = async (entry: PendingAttachment) => {
    if (uploadController.current) return
    const controller = new AbortController()
    uploadController.current = controller
    setIsUploading(true)
    try {
      const uploaded = await uploadAttachment(entry.file, controller.signal)
      setUploadedAttachments((current) => current.map((item) => item.id === entry.id ? { ...item, uploaded, error: undefined } : item))
      setUploadError('')
    } catch (error) {
      if (controller.signal.reason === DRAFTS_DISPOSED) return
      if (controller.signal.aborted) setUploadError('Upload canceled. Your draft is still available.')
      else setUploadedAttachments((current) => current.map((item) => item.id === entry.id ? { ...item, error: String(error) } : item))
    } finally {
      if (uploadController.current === controller) uploadController.current = null
      setIsUploading(false)
    }
  }

  const stopAuthoritativeRuntimeRun = useCallback(async (runId: string) => {
    setMessageActionError('')
    setActiveRunActionId(runId)
    try {
      const result = await abortRuntimeRun(runId)
      if (!result.stopped && result.found) {
        setMessageActionError(result.detail || `Could not stop runtime run ${runId}.`)
      }
      refreshRuntimeSummary()
    } catch (error) {
      setMessageActionError(runtimeActionErrorMessage(error))
    } finally {
      setActiveRunActionId((current) => current === runId ? '' : current)
    }
  }, [refreshRuntimeSummary])

  const handleStopRunning = useCallback(() => {
    setMessageActionError('')
    const localStopped = activeThread ? stopActiveAgentRuns(chatBusyAgents.map((agent) => agent.id), activeThread) : 0
    const remoteRunIds = [...new Set(chatActiveRuntimeRuns.map((run) => run.id))]
    if (remoteRunIds.length) {
      setActiveRunActionId('__all__')
      void Promise.allSettled(remoteRunIds.map((runId) => abortRuntimeRun(runId)))
        .then((results) => {
          const failures = results.flatMap((result, index) => {
            if (result.status === 'rejected') return [`${remoteRunIds[index]}: ${runtimeActionErrorMessage(result.reason)}`]
            if (!result.value.stopped && result.value.found) return [`${remoteRunIds[index]}: ${result.value.detail || 'Run is still active.'}`]
            return []
          })
          if (failures.length) setMessageActionError(`${failures.length} of ${remoteRunIds.length} runs could not be stopped. ${failures.join(' ')}`)
          refreshRuntimeSummary()
        })
        .finally(() => setActiveRunActionId((current) => current === '__all__' ? '' : current))
    }
    if (localStopped === 0 && remoteRunIds.length === 0) {
      void Promise.allSettled(liveChatRows.map(row => cancelRecoverableAgentTurn(row.id))).then(results => {
        if (results.some(result => result.status === 'rejected' || !result.value.ok || !result.value.data.stopped)) setMessageActionError('Some runs were already finished or unavailable to stop.')
        refreshRuntimeSummary()
      })
    }
  }, [activeThread, chatActiveRuntimeRuns, chatBusyAgents, liveChatRows, refreshRuntimeSummary, stopActiveAgentRuns])

  const hidePartyTargetFromChat = (agentId: string) => {
    setChatRemovedPartyIds((current) => {
      const activeRemovals = current.filter((id) => basePartyTargetIds.includes(id))
      return activeRemovals.includes(agentId) ? activeRemovals : [...activeRemovals, agentId]
    })
  }

  const removeAgentFromChat = (agentId: string) => {
    if (selectedAgentIds.includes(agentId)) {
      removeAgentFromSelection(agentId)
      return
    }
    hidePartyTargetFromChat(agentId)
  }

  const closeHistorySearch = useCallback((restoreFocus = false) => {
    setHistorySearchOpen(false)
    setHistoryFilter('all')
    setResponseQuery('')
    setResponseLimit(MESSAGE_RENDER_LIMIT)
    if (restoreFocus) window.requestAnimationFrame(() => document.getElementById('agent-chat-history-search-trigger')?.focus())
  }, [])

  const toggleHistorySearch = () => {
    if (historySearchOpen) {
      closeHistorySearch()
      return
    }
    setHistorySearchOpen(true)
  }

  const exportVisibleConversation = () => {
    const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), responses: visibleDisplayedResponses }, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `automnia-conversation-${new Date().toISOString().slice(0, 10)}.json`
    anchor.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const handleHistoryCommand: RunHistoryCommand = (thread, command) => {
    if (command === 'rename' || command === 'delete') {
      setHistoryDialog({ thread, command })
      return
    }
    const change = async () => {
      if (command === 'export') {
        await chatHistory.exportChat(thread)
        return
      }
      if (command === 'archive' || command === 'restore') {
        await chatHistory.patch(thread.id, { archived: command === 'archive' })
        if (command === 'archive') {
          if (activeThread === thread.id) setTeamSelection(undefined)
          chatHistory.forgetSelection(thread.id)
          setHistoryNotice({ text: 'Chat archived', undoId: thread.id })
        } else setHistoryNotice({ text: 'Chat restored' })
        return
      }
      await chatHistory.patch(thread.id, { pinned: command === 'pin' })
    }
    void change().catch(error => setMessageActionError(error instanceof Error ? error.message : String(error)))
  }

  const removeConversation = async (id: string) => {
    const route = 'thread:' + id
    if (isUploading && activeDraftRoute.current === route) throw new Error('Wait for the attachment upload to finish.')
    const rows = await chatHistory.remove(id)
    const responseIds = new Set(rows.map(row => row.id))
    const deletedPrompts = new Set(rows.map(row => row.prompt.trim()))
    removeChatActivity(responseIds)
    removeCommandConsoleQueueReceipts(responseIds)
    const key = makeCommandConsoleDraftStorageKey(route)
    if (pendingDraftWrite.current?.key === key) pendingDraftWrite.current = null
    removeCommandConsoleDraft(key)
    setAttachmentDrafts(current => {
      const next = { ...current }
      delete next[route]
      return next
    })
    promptHistoryRef.current = null
    const next = storedPromptHistory.filter(prompt => !deletedPrompts.has(prompt.trim()))
    writePromptHistory(next)
    setStoredPromptHistory(next)
    if (id === activeThread) {
      setTeamSelection(undefined)
      closeHistorySearch()
    }
    setHistoryNotice({ text: 'Chat deleted from this device' })
  }

  const clearConversation = async () => {
    if (resetting) return
    setResetting(true)
    try {
      const outcome = await clearAgentResponses()
      if (outcome.ok) {
        closeHistorySearch()
        setTeamSelection(undefined)
        setHistoryNotice(undefined)
      } else setMessageActionError(outcome.message)
    } finally {
      setResetting(false)
      setConfirmReset(false)
    }
  }

  const fullScreenPortalRoot = isFullScreen && typeof document !== 'undefined'
    ? document.body
    : null
  const chooseRecipients = (ids: string[], teamId = '') => {
    if (!ids.length || ids.some(id => !agentById.has(id))) return
    closeHistorySearch()
    setPreferredTeam(teamId)
    if (!teamId && rosterKey(ids) === rosterKey(basePartyTargetIds)) {
      clearSelectedAgents()
      setChatRemovedPartyIds([])
    } else {
      selectChatRecipients(ids)
    }
    setCompactPanel(null)
    requestAnimationFrame(() => textareaRef.current?.focus({ preventScroll: true }))
  }
  const mobileTitle = namedTeam?.name || chatSettingsAgent?.name || (targetCount ? `${selectedTargets.length ? 'Group' : 'Active party'} · ${targetCount}` : 'Agent Chat')
  const openComposer = () => {
    setCompactPanel(null)
    textareaRef.current?.focus({ preventScroll: true })
  }
  const toggleCompactPanel = (panel: 'agents' | 'tools', trigger: HTMLButtonElement) => {
    compactToggleRef.current = trigger
    setCompactPanel(current => current === panel ? null : panel)
  }
  const stopInComposer = runningSurfaceCount > 0 && !hasDraft && !isUploading
  const stopControl = runningSurfaceCount > 0 && (
    <span className="dy-command-busy ml-auto inline-flex items-center gap-1.5">
      <span
        className="dy-command-busy-status sr-only"
        role="status"
        aria-live="polite"
        aria-label={`${runningSurfaceCount} Command Console run${runningSurfaceCount === 1 ? '' : 's'} running`}
      >
        {runningSurfaceCount} active {runningSurfaceCount === 1 ? 'run' : 'runs'}
      </span>
      <Button
        className="dy-command-stop-run"
        onClick={handleStopRunning}
        aria-label={activeRunActionId === '__all__' ? 'Stopping runs' : stopRunAriaLabel}
        title={activeRunActionId === '__all__' ? 'Stopping…' : runningSurfaceCount === 1 ? 'Stop run' : 'Stop runs'}
        variant="quiet"
        size="compact"
        loading={activeRunActionId === '__all__'}
        disabled={Boolean(activeRunActionId)}
      >
        {activeRunActionId === '__all__' ? 'Stopping' : 'Stop'}
      </Button>
    </span>
  )
  const voiceRetry = voicePhase === 'idle' ? retryRecording : null
  const loadingModel = voicePhase === 'processing' && retryRecording?.mode === 'local' && speechProgress !== undefined
  const modelProgress = loadingModel && typeof speechProgress === 'number' ? speechProgress : undefined
  const micLabel = {
    idle: 'Start voice dictation',
    requesting: 'Requesting microphone access',
    recording: 'Stop recording and transcribe',
    processing: 'Cancel transcription',
  }[voicePhase]
  const openConversation = useCallback((ids: string[], thread?: ChatThread) => {
    closeHistorySearch()
    selectChatRecipients(ids)
    openThread(ids, thread?.id)
    setTeamSelection({ key: JSON.stringify(ids), choice: thread?.choice ?? null })
    setMessageActionError('')
    setUploadError('')
    setCompactPanel(null)
    requestAnimationFrame(() => textareaRef.current?.focus({ preventScroll: true }))
  }, [closeHistorySearch, openThread, selectChatRecipients])
  useEffect(() => {
    const reveal = () => {
      const target = takeBarChat()
      if (!target || !agentById.has(target.agentId)) return
      const thread = chatHistory.threads.find(t => t.id === target.threadId)
      if (thread) openConversation(thread.ids, thread)
      else {
        selectChatRecipients([target.agentId])
        openThread([target.agentId], target.threadId)
      }
    }
    reveal()
    window.addEventListener('automnia:bar-chat', reveal)
    return () => window.removeEventListener('automnia:bar-chat', reveal)
  }, [agentById, chatHistory.threads, openConversation, openThread, selectChatRecipients])
  const unreadByAgent = useMemo(() => latestUnreadByAgent(chatHistory.threads), [chatHistory.threads])
  useEffect(() => {
    if (!onUnreadChange) return
    const actions = new Map<string, () => void>()
    for (const [id, thread] of unreadByAgent) {
      if (thread.ids.every(member => agentById.has(member))) {
        actions.set(id, () => openConversation(thread.ids, thread))
      }
    }
    onUnreadChange(actions)
  }, [agentById, onUnreadChange, openConversation, unreadByAgent])
  const fullscreenAction = (
    <IconButton
      onClick={() => {
        if (!isFullScreen) {
          fullScreenReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
        }
        setCompactPanel(null)
        setIsFullScreen((current) => !current)
      }}
      className="dy-command-console__action dy-command-console__fullscreen"
      title={isFullScreen ? 'Exit full-screen chat (Escape)' : 'Open full-screen chat'}
      aria-label={isFullScreen ? 'Exit full-screen chat' : 'Open full-screen chat'}
      aria-pressed={isFullScreen}
      variant="quiet"
      size="compact"
      icon={isFullScreen ? <CornersInIcon className="dy-phosphor" aria-hidden="true" /> : <CornersOutIcon className="dy-phosphor" aria-hidden="true" />}
    />
  )
  const modelActions = (
    <div className="au-model-actions" role="group" aria-label="Current conversation">
      <IconButton
        onClick={() => { if (chatSettingsAgent) openAgentEditor(chatSettingsAgent.id) }}
        data-agent-editor-trigger="true"
        className="dy-command-console__action dy-command-console__agent-settings"
        title={chatSettingsAgent ? `Edit ${chatSettingsAgent.name} settings` : 'Select one agent to edit its settings'}
        aria-label={chatSettingsAgent ? `Edit ${chatSettingsAgent.name} settings` : 'Select one agent to edit its settings'}
        disabled={!chatSettingsAgent}
        variant="quiet"
        size="compact"
        icon={<GearSixIcon className="dy-phosphor" aria-hidden="true" />}
      />
    </div>
  )
  const conversationTools = <>
    <IconButton id="agent-chat-quick-links-trigger" data-quick-links-root
      variant="quiet" size="compact" onClick={onToggleQuickLinks}
      aria-haspopup="dialog" aria-expanded={quickLinksOpen}
      aria-controls={quickLinksOpen ? 'quick-links-menu' : undefined}
      aria-keyshortcuts="Control+k Meta+k" aria-label="Quick links" title="Quick links (Ctrl/⌘ K)"
      icon={<LinkSimpleIcon aria-hidden="true" />} />
    <IconButton
      disabled={!threadResponses.length}
      id="agent-chat-history-search-trigger"
      onClick={toggleHistorySearch}
      className="dy-command-console__action"
      title={historySearchOpen ? 'Close conversation search' : 'Search conversation (Ctrl+F or ⌘F)'}
      aria-label={historySearchOpen ? 'Close conversation search' : 'Search conversation'}
      aria-keyshortcuts="Control+F Meta+F"
      aria-controls="agent-chat-history-search"
      aria-expanded={historySearchOpen}
      data-active={historySearchOpen ? 'true' : 'false'}
      variant="quiet"
      size="compact"
      icon={<MagnifyingGlassIcon className="dy-phosphor" aria-hidden="true" />}
    />
  </>
  const chatActions = <Bookmarks iconOnly />
  const inlineTools = compactChat && compactPanel === 'tools'
  const consolePanel = (
    <section
      ref={consoleRootRef}
      onScrollCapture={revealChatScrollbar}
      data-dui-panel="command-console"
      data-chat-panel="true"
      data-chat-design="modern"
      data-compact-panel={compactChat ? compactPanel || 'closed' : undefined}
      data-chat-fullscreen={isFullScreen ? 'true' : 'false'}
      role={isFullScreen ? 'dialog' : undefined}
      aria-modal={isFullScreen || undefined}
      aria-label={isFullScreen ? 'Full-screen Agent Chat' : undefined}
      tabIndex={-1}
      style={isFullScreen ? {
        position: 'fixed',
        inset: 'var(--caption-height, 0px) 0 0',
        zIndex: 49,
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1fr)',
        width: '100vw',
        height: 'var(--window-content, 100dvh)',
      } : undefined}
      className={`dy-command-console flex min-h-0 flex-col overflow-hidden${isFullScreen ? ' dy-command-console--fullscreen' : ''}`}
      onWheel={handleConsoleWheel}
      onKeyDown={(event) => {
        // Portaled project and history menus handle Escape independently.
        if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) return
        if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return
        if (event.target instanceof Element && event.target.closest('.au-team-menu')) return
        if (event.key === 'Escape' && compactPanel && !historySearchOpen && !modelSelectorOpen) {
          event.preventDefault()
          event.stopPropagation()
          setCompactPanel(null)
          compactToggleRef.current?.focus({ preventScroll: true })
          return
        }
        if (!threadResponses.length) return
        if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f') {
          event.preventDefault()
          if (historySearchOpen) historySearchInputRef.current?.focus({ preventScroll: true })
          else setHistorySearchOpen(true)
        }
      }}
    >
      <div className="dy-command-console__fullscreen-main flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      {compactChat && <div className="dy-command-console__header relative shrink-0 overflow-hidden">
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-px" />
        <div className="dy-command-console__header-inner">
          <div className="dy-command-console__title-row min-w-0">
            {isFullScreen && <button type="button" aria-label="Exit full-screen chat" onClick={() => setIsFullScreen(false)}>
              <CaretLeftIcon size={21} weight="bold" />
            </button>}
            {onOpenNavigation && !isFullScreen && <IconButton
              className="dy-command-console__navigation-toggle"
              onClick={onOpenNavigation}
              aria-label="Open navigation"
              aria-controls="nexus-navigation"
              aria-expanded={navigationOpen || false}
              aria-haspopup="dialog"
              variant="quiet"
              size="compact"
              icon={<ListIcon size={22} aria-hidden="true" />}
            />}
            <GatewayStartupIndicator active={gatewayStarting} inline />
            <button type="button" className="dy-compact-recipient" aria-expanded={compactPanel === 'agents'}
              aria-controls="chat-agent-profiles" onClick={event => toggleCompactPanel('agents', event.currentTarget)}>
              <strong>{mobileTitle}</strong>
              <span title={streamTitle}>
                <i data-state={clawTalkStreamHealth.state} />
                {clawTalkStreamHealth.state === 'live' && composerModelAgent ? activeModelLabel : streamLabel[clawTalkStreamHealth.state]}
              </span>
            </button>
            <button type="button" className="au-history-phone" aria-label="Open chat history" aria-haspopup="dialog"
              onClick={() => { setCompactPanel(null); window.dispatchEvent(new Event('automnia:open-chat-history')) }}>
              <ClockCounterClockwiseIcon size={22} weight="bold"/>
            </button>
            <button type="button" aria-label="Compose message" title="Compose message" onClick={openComposer}><NotePencilIcon size={21} weight="bold" /></button>
            <button type="button" aria-label="Chat options" title="Chat options" aria-controls="chat-tools" aria-expanded={compactPanel === 'tools'}
              onClick={event => toggleCompactPanel('tools', event.currentTarget)}><DotsThreeIcon size={25} weight="bold" /></button>
          </div>
          {inlineTools && <div id="chat-tools" className="au-chat-inline-tools">
            <div className="au-chat-actions">
              {chatActions}
              <IconButton aria-label="Find chats" title="Find chats" size="compact" variant="quiet"
                icon={<ListMagnifyingGlassIcon size={16} />} onClick={() => {
                  setCompactPanel(null)
                  window.dispatchEvent(new Event('automnia:find-chats'))
                }} />
              {fullscreenAction}
            </div>
          </div>}
        </div>
      </div>}
      <div className="au-chat-body">
        <ChatSidebar agents={agents} history={chatHistory} visible={!!isActive}
          actions={inlineTools ? null : chatActions} fullscreen={inlineTools ? null : fullscreenAction}
          onAction={handleHistoryCommand} onClearAll={() => setConfirmReset(true)}
          currentIds={armedTargets.map(a => a.id)} responses={responses}
          onOpen={openConversation} />
        <div className="au-chat-page">
        <div className={`dy-command-target-bar shrink-0 ${selectedTargets.length ? 'is-selected-mode' : 'is-party-mode'}`}>
          <button type="button" className="au-recipient-toggle" aria-controls="chat-agent-profiles"
            aria-expanded={compactPanel === 'agents'} title="Choose recipients" aria-label="Choose recipients"
            onClick={event => toggleCompactPanel('agents', event.currentTarget)}>
            To <CaretDownIcon size={12} aria-hidden="true" />
          </button>
          <nav id="chat-agent-profiles" className="dy-chat-profiles" hidden={compactPanel !== 'agents'} aria-label="Choose a conversation">
            <button
              type="button"
              className="dy-chat-profile dy-chat-profile--party"
              aria-expanded={partyChoices !== null}
              aria-controls="chat-party-choices"
              aria-label={`Active party, ${partyTargetIds.length} agents. Choose members or a saved team. Hold to speak.`}
              title="Party · press and hold to speak to the active party"
              data-voice-phase={profileVoiceTarget?.kind === 'party' ? voicePhase : 'idle'}
              onPointerDown={(event) => beginProfileVoiceHold(event, { kind: 'party', agentIds: [...partyTargetIds] })}
              onPointerUp={(event) => endProfileVoiceHold(event.pointerId)}
              onPointerCancel={(event) => cancelProfileVoiceHold(event.pointerId)}
              onLostPointerCapture={(event) => cancelProfileVoiceHold(event.pointerId)}
              onDragStart={(event) => event.preventDefault()}
              onClick={() => setPartyChoices(current => current ? null : [...partyTargetIds])}
            >
              <span className="dy-chat-profile__avatar dy-chat-profile__party-icon" aria-hidden="true">
                <UsersThreeIcon size={20} weight="fill" className="dy-phosphor" />
                {profileVoiceTarget?.kind === 'party' && voicePhase === 'recording' && <span className="dy-chat-profile__voice-waveform"><i /><i /><i /><i /><i /></span>}
              </span>
              <span className="dy-chat-profile__name">Active party <CaretDownIcon size={13} aria-hidden="true" /></span>
              <span className="dy-chat-profile__role">Choose members or a saved team</span>
            </button>
            {partyChoices && <div id="chat-party-choices" className="au-party-choices">
              <strong>Active members</strong>
              {basePartyTargetIds.map(id => {
                const member = agentById.get(id)
                return member && <label key={id}>
                  <input type="checkbox" checked={partyChoices.includes(id)} onChange={() =>
                    setPartyChoices(partyChoices.includes(id) ? partyChoices.filter(key => key !== id) : [...partyChoices, id])}/>
                  {member.name}
                </label>
              })}
              {basePartyTargetIds.length ? <button type="button" disabled={!partyChoices.length || partyChoices.some(id => !basePartyTargetIds.includes(id))}
                onClick={() => chooseRecipients(partyChoices)}>Chat with selected ({partyChoices.length})</button> : <span>No active members</span>}
              <strong>Saved teams</strong>
              {teams.length === 0 && <span>No saved teams yet</span>}
              {teams.map(team => {
                const available = team.agentIds.length > 0 && team.agentIds.every(id => agentById.has(id))
                return <button key={team.id} type="button" disabled={!available} aria-pressed={namedTeam?.id === team.id}
                  title={team.agentIds.map(id => agentById.get(id)?.name ?? 'Missing member').join(', ')}
                  onClick={() => chooseRecipients(team.agentIds, team.id)}>
                  {team.name}<small>{available ? team.agentIds.length : 'Missing member'}</small>
                </button>
              })}
            </div>}
            {agents.map((agent) => {
              const hasUnread = unreadByAgent.has(agent.id)
              const role = agent.role?.trim() || agent.className?.trim() || 'Agent'
              const selected = selectedTargets.length === 1 && selectedTargets[0].id === agent.id
              const busy = busyAgentIds.includes(agent.id) || activeResponseByAgent.has(agent.id)
              const portraitSrc = portraitSrcForAgent(agent)
              const portraitFailed = portraitSrc ? failedPortraitKeys.has(portraitFailureKey(agent.id, portraitSrc)) : false
              return (
                <button
                  type="button"
                  key={agent.id}
                  className="dy-chat-profile"
                  data-agent-id={agent.id}
                  data-unread={hasUnread}
                  aria-pressed={selected}
                  aria-label={`Chat with ${agent.name} · ${role}${hasUnread ? ' · Unread reply' : ''}${busy ? ', working' : ''}. Press and hold to speak to this agent.`}
                  title={`${agent.name} · ${role}${hasUnread ? ' · Unread reply' : ''}${busy ? ' · Working' : ''} · Press and hold to speak`}
                  data-voice-phase={profileVoiceTarget?.kind === 'agent' && profileVoiceTarget.agentIds.includes(agent.id) ? voicePhase : 'idle'}
                  onPointerDown={(event) => beginProfileVoiceHold(event, { kind: 'agent', agentIds: [agent.id] })}
                  onPointerUp={(event) => endProfileVoiceHold(event.pointerId)}
                  onPointerCancel={(event) => cancelProfileVoiceHold(event.pointerId)}
                  onLostPointerCapture={(event) => cancelProfileVoiceHold(event.pointerId)}
                  onDragStart={(event) => event.preventDefault()}
                  onClick={() => { closeHistorySearch(); setPreferredTeam(''); selectAgent(agent.id); setCompactPanel(null) }}
                >
                  <span className="dy-chat-profile__avatar" aria-hidden="true">
                    {portraitSrc && !portraitFailed
                      ? <img src={portraitSrc} alt="" draggable={false} onError={() => markPortraitFailed(agent.id, portraitSrc)} />
                      : <AvatarFallback name={agent.name} />}
                    {busy && <i className="dy-chat-profile__busy" />}
                    {profileVoiceTarget?.kind === 'agent' && profileVoiceTarget.agentIds.includes(agent.id) && voicePhase === 'recording' && <span className="dy-chat-profile__voice-waveform"><i /><i /><i /><i /><i /></span>}
                  </span>
                  <span className="dy-chat-profile__name">{agent.name}</span>
                  <span className="dy-chat-profile__role">{role}</span>
                </button>
              )
            })}
          </nav>
          <div className="dy-command-targets">
            {!armedTargets.length && <button type="button" className="au-recipient-empty" aria-controls="chat-agent-profiles"
              aria-expanded={compactPanel === 'agents'} onClick={event => toggleCompactPanel('agents', event.currentTarget)}>Choose an agent</button>}
            {armedTargets.map((agent) => {
              const inParty = activePartyIds.includes(agent.id)
              const rarity = agent.rarity ?? 'common'
              const ringColor = rarity === 'legendary'
                ? 'ring-amber-400/60'
                : rarity === 'epic'
                  ? 'ring-[#9475ae]/50'
                  : rarity === 'rare'
                    ? 'ring-[#7097aa]/45'
                    : 'ring-white/15'
              const portraitSrc = portraitSrcForAgent(agent)
              const portraitFailed = portraitSrc ? failedPortraitKeys.has(portraitFailureKey(agent.id, portraitSrc)) : false
              const queuedForAgent = queuedResponsesByAgent.get(agent.id) || 0
              const working = activeResponseByAgent.get(agent.id)
              const activity = working && cardActivityStatus(working)
              const laneDiagnostic = laneDiagnosticsByAgent.get(agent.id)
              return (
                <span
                  key={agent.id}
                  draggable={!missionRunning}
                  onDragStart={(e) => {
                    e.dataTransfer.setData('text/agent-id', agent.id)
                    e.dataTransfer.effectAllowed = 'copyMove'
                  }}
                  title={`${laneDiagnostic ? `${laneDiagnostic.title} ` : ''}${queuedForAgent ? `${queuedForAgent} queued Command Console follow-up${queuedForAgent === 1 ? '' : 's'}. ` : ''}${selectedTargets.length ? 'Selected chat target.' : 'Party chat target.'}`}
                  data-lane-diagnostic={laneDiagnostic?.severity || undefined}
                  data-agent-rarity={rarity}
                  data-target-mode={selectedTargets.length ? 'selected' : inParty ? 'party' : 'armed'}
                  className={`dy-command-target-chip group/chip inline-flex items-center gap-1.5 ${
                    selectedTargets.length
                      ? 'is-selected border-cyan-400/20 bg-cyan-400/[0.04] text-white/95 hover:border-cyan-300/40 hover:bg-cyan-300/[0.09]'
                      : inParty
                      ? 'is-party border-slate-400/20 bg-white/[0.04] text-slate-200/90 hover:border-slate-300/35 hover:bg-white/[0.07]'
                      : 'is-armed border-cyan-400/20 bg-cyan-400/[0.04] text-cyan-200/90 hover:border-cyan-400/40 hover:bg-cyan-400/[0.10]'
                  }`}
                >
                  <div className={`dy-command-target-avatar h-5 w-5 shrink-0 overflow-hidden ring-1 ${ringColor}`}>
                    {portraitSrc && !portraitFailed ? (
                      <img
                        src={portraitSrc}
                        alt=""
                        className="h-full w-full object-cover"
                        onError={() => markPortraitFailed(agent.id, portraitSrc)}
                      />
                    ) : (
                      <span className="flex h-full w-full items-center justify-center bg-slate-800 text-[11px] font-bold text-slate-300">
                        <AvatarFallback name={agent.name} />
                      </span>
                    )}
                  </div>
                  <span className="dy-command-target-identity">
                    <strong title={agent.name}>{agent.name}</strong>
                    <small title={activity?.detail || `Model: ${agent.model?.primary || 'Default model'}`}>
                      {activity ? [activity.source, activity.label].filter(Boolean).join(' · ') : compactModelLabel(agent.model?.primary) || 'Default model'}
                    </small>
                  </span>
                  {queuedForAgent > 0 && (
                    <span
                      className="dy-command-target-queue"
                      aria-label={`${queuedForAgent} queued Command Console follow-up${queuedForAgent === 1 ? '' : 's'} for ${agent.name}`}
                      title={`${queuedForAgent} queued Command Console follow-up${queuedForAgent === 1 ? '' : 's'} for ${agent.name}`}
                    >
                      {queuedForAgent}
                    </span>
                  )}
                  {laneDiagnostic && (
                    <span
                      className="dy-command-target-stale"
                      data-severity={laneDiagnostic.severity}
                      aria-label={laneDiagnostic.title}
                      title={laneDiagnostic.title}
                    >
                      {laneDiagnostic.severity === 'stalled' ? 'stalled' : 'quiet'} {laneDiagnostic.quietLabel}
                    </span>
                  )}
                  <button
                    type="button"
                    className="dy-command-target-remove group-hover/chip:opacity-100"
                    onClick={(event) => {
                      event.stopPropagation()
                      removeAgentFromChat(agent.id)
                    }}
                    title={`Remove ${agent.name} from chat`}
                    aria-label={`Remove ${agent.name} from chat`}
                  >
                      <XIcon size={12} weight="bold" aria-hidden="true" />
                  </button>
                </span>
              )
            })}
            {!stopInComposer && stopControl}
          </div>
          {!compactChat && clawTalkStreamHealth.state !== 'live' &&
            <span className="au-stream-notice" role="status" title={streamTitle}>{streamLabel[clawTalkStreamHealth.state]}</span>}
          <div className="au-conversation-tools">
          <ChatTeamControl agents={armedTargets} choice={teamChoice} getPrompt={() => promptRef.current} files={!!uploadedAttachments.length}
            partySize={partyTargetIds.length} useParty={clearSelectedAgents}
            viewTeam={(ids, missionId) => {
              closeHistorySearch()
              openThread(ids, 'mission:' + missionId)
              selectChatRecipients(ids.filter(id => agentById.has(id)))
              setCompactPanel(null)
            }}
            change={choice => { setTeamSelection({ key: teamKey, choice }); setCompactPanel(null) }} />
          {conversationTools}
          </div>
        </div>

      {(gatewayStartupNotice || standaloneRuntimeRuns.length > 0) && (
        <div
          className="dy-command-active-runs dy-automnia-runtime-notifications shrink-0 border-b border-white/[0.08] bg-black/10 px-3 py-2"
          role="status"
          aria-live="polite"
          aria-label={gatewayStartupNotice
            ? `Automnia Gateway startup status: ${gatewayStartupNotice.message}`
            : `${standaloneRuntimeRuns.length} standalone Automnia runtime ${standaloneRuntimeRuns.length === 1 ? 'task' : 'tasks'} running`}
          data-active-runtime-runs={standaloneRuntimeRuns.length}
          data-gateway-startup-notice={gatewayStartupNotice ? 'true' : 'false'}
          data-agent-reply-in-flight={agentReplyInFlight ? 'true' : 'false'}
        >
          <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] uppercase tracking-[0.16em] text-white/55">
            <span>Automnia runtime</span>
            <span>{gatewayStartupNotice
              ? `Gateway ${gatewayStartupNotice.state === 'ready' ? 'ready' : gatewayStartupNotice.state === 'attention' ? 'attention' : 'starting'}`
              : `${standaloneRuntimeRuns.length} live`}</span>
          </div>
          <div className="space-y-0">
            {gatewayStartupNotice && (
              <div className="dy-automnia-runtime-notice" data-gateway-startup-phase={gatewayStartupNotice.phase} data-runtime-notification-id="gateway-startup">
                <div className="dy-automnia-runtime-avatar" aria-hidden="true">
                  <img src="/brand/automnia-ai-nexus-emblem-v2.png" alt="" draggable={false} />
                  <span />
                </div>
                <div className="dy-automnia-runtime-copy">
                  <div className="dy-automnia-runtime-head">
                    <strong>Automnia</strong>
                    <span>Gateway lifecycle</span>
                  </div>
                  <p>{gatewayStartupNotice.message}</p>
                  <div className="dy-automnia-runtime-meta">
                    <span>{formatShortElapsed(gatewayStartupNotice.elapsedMs) || 'starting'} elapsed</span>
                    <span>{gatewayStartupNotice.phase}</span>
                  </div>
                  {standaloneRuntimeRuns.length > 0 && (
                    <div className="dy-automnia-runtime-tasks" aria-label="Gateway runtime tasks">
                      <div className="dy-automnia-runtime-tasks-heading">Runtime tasks</div>
                      {standaloneRuntimeRuns.slice(0, 12).map((run) => {
                        const elapsedMs = Math.max(
                          run.elapsedMs || 0,
                          timestampMs(run.startedAt) ? Date.now() - timestampMs(run.startedAt) : 0,
                        )
                        const stopping = activeRunActionId === run.id || activeRunActionId === '__all__'
                        return (
                          <div key={run.id} className="dy-automnia-runtime-task" data-active-runtime-run-id={run.id}>
                            <div className="dy-automnia-runtime-task-copy">
                              <strong>Automnia runtime task</strong>
                              <p title={run.command}>{runtimeRunCommandPreview(run.command)}</p>
                              <div className="dy-automnia-runtime-meta">
                                <span>{formatShortElapsed(elapsedMs) || 'starting'} elapsed</span>
                              </div>
                            </div>
                            <Button
                              className="dy-automnia-runtime-stop"
                              disabled={Boolean(activeRunActionId)}
                              loading={stopping}
                              onClick={() => void stopAuthoritativeRuntimeRun(run.id)}
                              title={`Stop ${runtimeRunDisplayLabel(run)} runtime run`}
                              aria-label={`Stop ${runtimeRunDisplayLabel(run)} runtime run`}
                              variant="danger"
                              size="compact"
                            >
                              {stopping ? 'Stopping' : 'Stop'}
                            </Button>
                          </div>
                        )
                      })}
                      {standaloneRuntimeRuns.length > 12 && (
                        <div className="dy-automnia-runtime-tasks-more">+{standaloneRuntimeRuns.length - 12} more tasks are being monitored.</div>
                      )}
                    </div>
                  )}
                </div>
                {readinessNoticeKey && gatewayStartupNotice && (
                  <Button
                    className="dy-automnia-runtime-stop shrink-0"
                    onClick={() => setDismissedReadinessNoticeKey(readinessNoticeKey)}
                    title="Dismiss Gateway readiness notice"
                    aria-label="Dismiss Gateway readiness notice"
                    variant="secondary"
                    size="compact"
                  >
                    Dismiss
                  </Button>
                )}
                {gatewayStartupRun && (
                  <Button
                    className="dy-automnia-runtime-stop"
                    disabled={Boolean(activeRunActionId)}
                    loading={activeRunActionId === gatewayStartupRun.id || activeRunActionId === '__all__'}
                    onClick={() => void stopAuthoritativeRuntimeRun(gatewayStartupRun.id)}
                    title="Stop Gateway startup"
                    aria-label="Stop Gateway startup"
                    variant="danger"
                    size="compact"
                  >
                    {activeRunActionId === gatewayStartupRun.id || activeRunActionId === '__all__' ? 'Stopping' : 'Stop'}
                  </Button>
                )}
              </div>
            )}
            {!gatewayStartupNotice && standaloneRuntimeRuns.slice(0, 12).map((run) => {
              const elapsedMs = Math.max(
                run.elapsedMs || 0,
                timestampMs(run.startedAt) ? Date.now() - timestampMs(run.startedAt) : 0,
              )
              const stopping = activeRunActionId === run.id || activeRunActionId === '__all__'
              return (
                <div key={run.id} className="dy-automnia-runtime-notice" data-active-runtime-run-id={run.id} data-runtime-notification-id={run.id}>
                  <div className="dy-automnia-runtime-avatar" aria-hidden="true">
                    <img src="/brand/automnia-ai-nexus-emblem-v2.png" alt="" draggable={false} />
                    <span />
                  </div>
                  <div className="dy-automnia-runtime-copy">
                    <div className="dy-automnia-runtime-head">
                      <strong>Automnia</strong>
                      <span>Runtime task</span>
                    </div>
                    <p title={run.command}>{runtimeRunCommandPreview(run.command)}</p>
                    <div className="dy-automnia-runtime-meta">
                      <span>{formatShortElapsed(elapsedMs) || 'starting'} elapsed</span>
                    </div>
                  </div>
                  <Button
                    className="shrink-0"
                    disabled={Boolean(activeRunActionId)}
                    loading={stopping}
                    onClick={() => void stopAuthoritativeRuntimeRun(run.id)}
                    title={`Stop ${runtimeRunDisplayLabel(run)} runtime run`}
                    aria-label={`Stop ${runtimeRunDisplayLabel(run)} runtime run`}
                    variant="danger"
                    size="compact"
                  >
                    {stopping ? 'Stopping' : 'Stop'}
                  </Button>
                </div>
              )
            })}
          </div>
          {standaloneRuntimeRuns.length > 12 && (
            <div className="mt-1 text-[11px] text-[var(--text-secondary)]">+{standaloneRuntimeRuns.length - 12} more standalone runs are being monitored.</div>
          )}
        </div>
      )}

      <div className="au-chat-reading">
          {historyNotice && <div data-notice-phase={historyPhase} className="au-history-notice" role="status">
            <span>{historyNotice.text}</span>
            {historyNotice.undoId && <Button size="compact" variant="quiet" onClick={() => {
              const row = chatHistory.threads.find(t => t.id === historyNotice.undoId)
              if (row) handleHistoryCommand(row, 'restore')
            }}>Undo</Button>}
            <IconButton size="compact" variant="quiet" aria-label="Dismiss history notice"
              onClick={() => setHistoryNotice(undefined)} icon={<XIcon size={14}/>}/>
          </div>}
      {threadResponses.length > 0 && historySearchOpen && (
        <div id="agent-chat-history-search" className="dy-chat-history-tools flex min-w-0 shrink-0 flex-wrap gap-2 px-3 py-2" role="search">
          <input
            ref={historySearchInputRef}
            type="search"
            aria-label="Search retained conversation"
            data-dialog-escape-handler
            placeholder="Search agents, prompts and replies…"
            autoComplete="off"
            value={responseQuery}
            onChange={(event) => { setResponseQuery(event.target.value); setResponseLimit(MESSAGE_RENDER_LIMIT) }}
            onKeyDown={(event) => {
              if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
              event.preventDefault()
              event.stopPropagation()
              closeHistorySearch(true)
            }}
            className="min-w-0 flex-1 rounded border border-white/15 bg-transparent px-2 py-2 text-[12px]"
          />
          <select aria-label="Filter conversation by status" value={historyFilter}
            onChange={event => setHistoryFilter(event.target.value as HistoryFilter)}>
            <option value="all">All messages</option>
            <option value="active">Running</option>
            <option value="failed">Stopped or failed</option>
            <option value="complete">Completed</option>
          </select>
          {responseQuery && <Button size="compact" variant="quiet" aria-label="Clear conversation search" onClick={() => { setResponseQuery(''); setResponseLimit(MESSAGE_RENDER_LIMIT); historySearchInputRef.current?.focus() }}>Clear</Button>}
          <Button size="compact" variant="quiet" onClick={exportVisibleConversation} disabled={historySearchPending || !visibleDisplayedResponses.length}
            title="Save the displayed messages as JSON">Export visible</Button>
          <IconButton size="compact" variant="quiet" aria-label="Close search" title="Close search (Esc)" onClick={() => closeHistorySearch(true)}
            icon={<XIcon size={16} aria-hidden="true" />} />
          <span role="status" className="dy-history-count">{historySearchPending ? 'Searching…' :
            <>{visibleDisplayedResponses.length} of {responseHistory.total} {responseHistory.total === 1 ? 'message' : 'messages'} · {selectedTargets.length === 1 ? selectedTargets[0].name : selectedTargets.length ? selectedTargets.length + ' selected agents' : 'All agents'}</>}</span>
        </div>
      )}
      <div className="dy-chat-transcript">
      <div
        ref={listRef}
        onScroll={handleMessageScroll}
        onWheel={handleMessageWheel}
        onPointerDown={handleMessagePointerDown}
        onMouseDown={handleMessagePointerDown}
        role="log"
        tabIndex={0}
        aria-live="polite"
        aria-relevant="additions text"
        aria-label="Command console responses"
        className="dy-command-messages min-h-0 flex-1 overflow-y-auto overflow-x-hidden"
        data-scroll-surface="chat-history"
        data-live-turn={agentReplyInFlight || !!liveChatRows.length || (chatHistory.liveTurn && !!threadResponses[0]?.ok)}
        data-empty={visibleDisplayedResponses.length === 0 ? 'true' : 'false'}
      >
        {hiddenResponseCount > 0 && <Button size="compact" variant="quiet" onClick={() => {
          const list = listRef.current
          if (list) olderResponseAnchor.current = { height: list.scrollHeight, top: list.scrollTop }
          stickToBottomRef.current = false
          setFollowingLatest(false)
          setResponseLimit((current) => current + MESSAGE_RENDER_LIMIT)
        }}>Show {Math.min(MESSAGE_RENDER_LIMIT, hiddenResponseCount)} older {deferredResponseQuery.trim() ? 'matches' : 'messages'} ({hiddenResponseCount} remaining)</Button>}
        {!historySearchPending && (deferredResponseQuery.trim() || historyFilter !== 'all') && !visibleDisplayedResponses.length &&
          <div className="dy-history-empty"><p>No retained messages match this search.</p>
            <Button variant="quiet" size="compact" onClick={() => { setResponseQuery(''); setHistoryFilter('all'); historySearchInputRef.current?.focus() }}>Reset filters</Button>
          </div>}
        {chatHistory.loading && !visibleDisplayedResponses.length && <div data-notice-phase={historyPhase} className="au-history-notice" role="status">Loading conversation…</div>}
        {!chatHistory.loading && visibleDisplayedResponses.length === 0 && historyFilter === 'all' && !responseQuery.trim() && !historySearchPending && (
          <div className="dy-command-idle-hint" aria-label="Command console is standing by">
            <img className="dy-command-idle-hint__brand" src={AUTOMNIA_RUNTIME_MARK_SRC} alt="" aria-hidden="true" />
            <p className="dy-command-idle-hint__title">
              <ChatGreeting key={draftRouteKey} text={namedTeam ? `How can ${namedTeam.name} help?` : targetCount === 1
                ? `How can ${armedTargets[0].name} help?`
                : targetCount > 1 ? 'How can the team help?' : 'What can I help with?'}/>
            </p>
            {targetCount === 0 && <Button variant="quiet" size="compact" onClick={event => {
              const firstProfile = consoleRootRef.current?.querySelector<HTMLButtonElement>('.dy-chat-profile:not(.dy-chat-profile--party)')
              if (firstProfile) {
                compactToggleRef.current = event.currentTarget
                setCompactPanel('agents')
                window.requestAnimationFrame(() => firstProfile.focus({ preventScroll: true }))
              } else useNexusStore.getState().setTab('agents')
            }}>Browse agents</Button>}
          </div>
        )}
        <ResponseMessages visibleDisplayedResponses={visibleDisplayedResponses} agentMetaById={agentMetaById} failedPortraitKeys={failedPortraitKeys}
          markPortraitFailed={markPortraitFailed} restartGatewayFromMessage={restartGatewayFromMessage} cancelQueuedTurnFromMessage={cancelQueuedTurnFromMessage}
          messageActionId={messageActionId} hostedCreditsFirst={hostedCreditsFirst} onResendPrompt={resendEditedPrompt} userAvatar={userAvatar} userAvatarName={userAvatarName} />
      </div>
      {!followingLatest && <ChatJumpToLatest unread={unreadResponseCount}
        lastCompletion={visibleDisplayedResponses.reduce((last, entry) => Math.max(last, timestampMs(entry.completedAt)), 0)}
        replyLabel={replyingAgentNames.length ? replyBelowLabel : ''} onJump={() => {
        listRef.current?.focus({ preventScroll: true })
        scrollToLatest()
      }} />}
      </div>

      {uploadError && (
        <div className="dy-command-upload-error shrink-0" role="alert">
          {uploadError}
        </div>
      )}
      {messageActionError && (
        <div className="dy-command-upload-error shrink-0">
          {messageActionError}
        </div>
      )}
      {suggestedCommands.length > 0 ? <div className="chat-shortcuts" aria-label="Local chat commands">
        {suggestedCommands.map(([name, description]) => <button key={name} type="button" onClick={() => {
          setPrompt('/' + name + (['focus', 'run', 'name'].includes(name) ? ' ' : ''))
          textareaRef.current?.focus()
        }}><strong>/{name}</strong> {description}</button>)}
      </div> : commandNote?.route === draftRouteKey && <div className="chat-command-result">
        <span role="status">{commandNote.text}</span>
        <button type="button" onClick={() => setCommandNote(undefined)}>Dismiss</button>
      </div>}
      {/* Input area */}
      <div className="dy-command-composer shrink-0"
        data-file-drag-active={fileDragActive ? 'true' : 'false'}
        onDragEnter={(event) => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); fileDragDepth.current += 1; setFileDragActive(true) } }}
        onDragLeave={() => { if (fileDragDepth.current > 0) { fileDragDepth.current -= 1; if (!fileDragDepth.current) setFileDragActive(false) } }}
        onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy' } }}
        onDrop={(event) => { fileDragDepth.current = 0; setFileDragActive(false); if (event.dataTransfer.files.length) { event.preventDefault(); addAttachments(Array.from(event.dataTransfer.files)) } }}
        onPaste={(event) => { if (event.clipboardData.files.length) { event.preventDefault(); addAttachments(Array.from(event.clipboardData.files)) } }}
      >
        {(voiceError || voiceRetry) && <VoiceNotice
          message={voiceError}
          onDismiss={dismissVoiceError}
          onOpenPermissions={() => { void openMicrophoneSettings().then(setVoiceError).catch(error => setVoiceError(friendlyMicrophoneError(error))) }}
          onRetry={voiceRetry ? () => void transcribeVoiceBlob(voiceRetry.blob, voiceRetry.mode, voiceRetry.target) : undefined}
          onDiscard={() => { setRetryRecording(null); setVoiceError(''); settleVoiceStatus('Recording discarded') }}
        />}
        {fileDragActive && <p role="status" className="px-3 pt-2 text-xs font-medium text-cyan-100">{isUploading ? 'Wait for the current upload to finish.' : 'Drop files to add them to this draft.'}</p>}
        <div
          className="dy-command-composer__row"
          data-has-draft={prompt.trim() ? 'true' : 'false'}
          data-has-attachment={uploadedAttachments.length ? 'true' : 'false'}
        >
          {uploadedAttachments.length > 0 && <section className="dy-attachment-tray" aria-label="Draft attachments">
          <div className="dy-attachment-tray__header"><strong>Attachments <span>{uploadedAttachments.length}</span></strong><button type="button" disabled={isUploading} onClick={removeAllAttachments}>Remove all</button></div>
          <div className="dy-attachment-tray__list" role="list" aria-label="Attached files">
          {uploadedAttachments.map((uploadedAttachment) => (
            <div key={uploadedAttachment.id} className="dy-command-upload-preview shrink-0" role="listitem">
              <div className="relative inline-flex max-w-full items-center gap-3">
                {mediaKind(uploadedAttachment.file.name) ? (
                  <DraftMedia file={uploadedAttachment.file}/>
                ) : (
                  <div
                    className="dy-command-attachment-card flex h-16 w-[260px] min-w-0 max-w-full items-center gap-3 rounded-xl border border-white/[0.06] bg-slate-950/60 px-3 text-slate-300"
                    data-kind={uploadedAttachment.kind}
                    title={uploadedAttachment.file.name}
                    aria-label={`${uploadedAttachment.file.name}, ${attachmentKindLabel(uploadedAttachment.kind, uploadedAttachment.file)}, ${formatFileSize(uploadedAttachment.file.size)}`}
                  >
                    <span className="dy-command-attachment-icon flex h-9 w-9 shrink-0 items-center justify-center rounded-lg" aria-hidden="true">
                      <FileIcon className="dy-phosphor h-[18px] w-[18px]" />
                    </span>
                    <span className="dy-command-attachment-copy min-w-0">
                      <span className="dy-command-attachment-name">{uploadedAttachment.file.name}</span>
                      <span className="block text-[11px] font-bold uppercase tracking-[0.08em] text-slate-400">
                        {attachmentKindLabel(uploadedAttachment.kind, uploadedAttachment.file)}
                      </span>
                    </span>
                  </div>
                )}
                <IconButton
                  onClick={() => removeAttachment(uploadedAttachment.id)}
                  disabled={isUploading}
                  aria-label={`Remove attached file ${uploadedAttachment.file.name}`}
                  className="dy-command-upload-remove absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center"
                  title="Remove attachment"
                  variant="danger"
                  size="compact"
                  icon={<XIcon className="dy-phosphor h-3 w-3" weight="bold" aria-hidden="true" />}
                />
              </div>
              <span className="dy-command-upload-size" title={`${uploadedAttachment.file.name} · ${formatFileSize(uploadedAttachment.file.size)}`}>
                {formatFileSize(uploadedAttachment.file.size)}{uploadedAttachment.uploaded ? ' · Uploaded' : ''}
              </span>
              {(uploadedAttachment.uploaded?.delivery === 'workspace' || uploadedAttachment.file.size > (uploadedAttachment.kind === 'image' ? 6 : 20) * 1024 * 1024) && <span className="max-w-56 text-xs text-amber-200">Saved to workspace. Requires file access.</span>}
              {uploadedAttachment.error && <div className="max-w-56 text-xs text-rose-200" role="alert">Upload failed. <button type="button" disabled={isUploading} onClick={() => void retryAttachment(uploadedAttachment)} className="underline">Retry upload</button></div>}
            </div>
          ))}</div></section>}

          {/* Restore through the layout effect above. A nonempty React defaultValue
              rewrites the textarea's text node on every input, invalidating styles
              across the workspace even when the component didn't render. */}
          <div className="dy-command-composer__field relative flex-1">
            {interim?.route === draftRouteKey && (voicePhase === 'recording' || voicePhase === 'processing') && <LiveDictation text={interim.text}/>}
            <textarea
              ref={textareaRef}
              autoFocus={isFullScreen}
              key={draftStorageKey}
              aria-label="Command console message"
              aria-describedby={composerHintId}
              aria-keyshortcuts="Enter ArrowUp ArrowDown"
              title="Type / for local commands"
              onChange={(e) => {
                promptHistoryRef.current = null
                pendingPromptCaret.current = null
                const value = e.currentTarget.value
                const draftPresenceChanged = Boolean(promptRef.current.trim()) !== Boolean(value.trim())
                  || (value === '/') !== (promptRef.current === '/')
                promptRef.current = value
                if (pendingDraftWrite.current?.key !== draftStorageKey) flushDraftWrite()
                pendingDraftWrite.current = { key: draftStorageKey, value }
                window.clearTimeout(draftWriteTimer.current)
                draftWriteTimer.current = window.setTimeout(flushDraftWrite, 160)
                // React only needs to know when the send/voice controls change.
                if (draftPresenceChanged) setPromptDraft({ storageKey: draftStorageKey, value })
                if (CSS.supports('field-sizing', 'content')) return
                if (inputResizeFrame.current === undefined) inputResizeFrame.current = window.requestAnimationFrame(() => {
                  inputResizeFrame.current = undefined
                  resizeComposerTextarea()
                })
              }}
              onKeyDown={(e) => {
                // Enter can commit an input-method composition; it must not
                // submit the message while the user is still choosing text.
                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                if (e.key === 'Escape' && (suggestedCommands.length > 0 || commandNote?.route === draftRouteKey)) {
                  e.preventDefault()
                  e.stopPropagation()
                  if (suggestedCommands.length) setPrompt('')
                  setCommandNote(undefined)
                  return
                }
                if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) {
                  const key = e.key.toLowerCase()
                  if (key === 'b' || key === 'i' || key === 'e') {
                    e.preventDefault()
                    e.stopPropagation()
                    if (!e.repeat) formatMessage(key === 'b' ? 'bold' : key === 'i' ? 'italic' : 'code')
                    return
                  }
                }
                if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.ctrlKey && !e.metaKey && !e.shiftKey && promptHistory.length) {
                  const historyNavigationActive = promptHistoryRef.current !== null
                  const textarea = e.currentTarget
                  const caretIsOnFirstLine = textarea.selectionStart === textarea.selectionEnd
                    && !textarea.value.slice(0, textarea.selectionStart).includes('\n')
                  if ((e.key === 'ArrowUp' && (historyNavigationActive || caretIsOnFirstLine || e.altKey))
                    || (e.key === 'ArrowDown' && (historyNavigationActive || e.altKey))) {
                    e.preventDefault()
                    navigatePromptHistory(e.key === 'ArrowUp' ? 1 : -1)
                    return
                  }
                }
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  if (!e.repeat) void handleSend()
                }
              }}
              onFocus={() => setCompactPanel(null)}
              placeholder={compactChat && chatSettingsAgent && !steeringHint ? `Message ${chatSettingsAgent.name}…` : composerPlaceholder}
              rows={1}
              data-run-status={hardBlockedSendReason ? 'blocked' : steeringHint ? 'steering' : 'idle'}
              className="dy-command-textarea w-full resize-none outline-none"
            />
          </div>

          <div className="dy-command-composer__toolbar">
            <div className="dy-command-composer__tools">
              <IconButton className="dy-command-add-files" aria-label="Add files" size="compact" variant="quiet" disabled={isUploading} onClick={openAttachmentPicker} icon={<PlusIcon className="dy-phosphor" size={15} weight="bold" />} />
              <ProjectFolderControl key={JSON.stringify(selectedAgentIds.length ? selectedAgentIds : [partyTargetIds])} compact chatAccess targetAgentIds={selectedAgentIds} targetScopeLabel="Chat targets" partyAgentIds={partyTargetIds} />
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept={COMMAND_CONSOLE_ACCEPTED_FILE_TYPES}
                className="hidden"
                onChange={handleAttachmentUpload}
              />
            </div>

            <div className="dy-command-composer__actions">
              {composerModelAgent && <button
                type="button"
                ref={modelSelectorAnchorRef}
                id={composerHintId}
                className="dy-chat-composer-hint"
                aria-label={`Model and thinking level for ${composerModelAgent.name}`}
                aria-haspopup="dialog"
                aria-expanded={modelSelectorOpen}
                aria-controls={modelSelectorId}
                data-dialog-popover-trigger
                title={`Change ${composerModelAgent.name}'s model and thinking level`}
                onClick={() => setModelSelectorAgentId(modelSelectorOpen ? '' : composerModelAgent.id)}
              >
                <span>{activeModelLabel}</span>
                <span className="dy-chat-composer-hint__thinking">{CONSOLE_THINKING_LABELS[activeThinkingLevel]}</span>
                <CaretRightIcon aria-hidden="true" />
              </button>}
              {isUploading && <Button size="compact" variant="quiet" onClick={() => uploadController.current?.abort()}>Cancel upload</Button>}
              {voiceStatus && (voiceBusy || (!voiceError && !voiceRetry)) && (
                <span className="dy-command-voice-status" data-phase={voicePhase} title={loadingModel ? 'Loading the on-device speech model' : voiceStatus}>
                  {voicePhase === 'recording' ? <>
                    <span ref={voiceWaveformRef} className="dy-command-voice-waveform" aria-hidden="true">
                      <i /><i /><i /><i /><i /><i /><i />
                    </span>
                    <span role="status">Listening</span>
                    <time aria-label={`${recordingSeconds} seconds recorded`}>
                      {`${Math.floor(recordingSeconds / 60)}:${String(recordingSeconds % 60).padStart(2, '0')}`}
                    </time>
                  </> : <span role="status">{loadingModel ? 'Loading speech' : voiceStatus}</span>}
                  {modelProgress !== undefined && (
                    <span role="progressbar" aria-label="Local speech model preparation" aria-valuenow={modelProgress}>{modelProgress}%</span>
                  )}
                </span>
              )}
              <IconButton
                aria-label={micLabel}
                disabled={voicePhase === 'requesting' || (voicePhase === 'idle' && isUploading)}
                onClick={() => {
                  if (voicePhase === 'processing') cancelTranscription()
                  else if (voicePhase === 'recording') stopVoiceRecording()
                  else void startVoiceRecording()
                }}
                className="dy-command-voice flex h-10 w-10 shrink-0 items-center justify-center"
                data-phase={voicePhase}
                data-mode={speechMode}
                title={voiceBusy ? micLabel : speechMode === 'local' ? 'Dictate on device' : 'Dictate in the cloud'}
                variant="quiet"
                icon={voicePhase === 'requesting' || voicePhase === 'processing' ? (
                  <svg className="dy-voice-ring" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                    <circle cx="12" cy="12" r="10" opacity=".2" />
                    <circle cx="12" cy="12" r="10" pathLength="100" strokeDasharray={`${modelProgress ?? 29} 100`}
                      transform="rotate(-90 12 12)" className={modelProgress === undefined ? 'dy-voice-ring__spin' : undefined} />
                    {voicePhase === 'processing' && <path d="M9 9l6 6m0-6-6 6" />}
                  </svg>
                ) : voicePhase === 'recording' ? (
                  <svg className="dy-command-voice-stop" viewBox="0 0 24 24" aria-hidden="true">
                    <rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor" />
                  </svg>
                ) : (
                  <MicrophoneIcon className="dy-phosphor h-[18px] w-[18px]" aria-hidden="true" />
                )}
              />

              {stopInComposer ? stopControl : <IconButton
                aria-label={steeringHint ? 'Steer active conversation' : 'Send message'}
                disabled={!canSend}
                onClick={() => void handleSend()}
                className="dy-command-send flex h-10 w-10 shrink-0 items-center justify-center"
                title={voiceBusy ? 'Finish voice input before sending' : isUploading ? 'Uploading attachment' : hardBlockedSendReason || steeringHint || 'Send (Enter)'}
                icon={<ArrowUpIcon size={16} weight="bold" aria-hidden="true" />}
              />}
              {modelActions}
            </div>
          </div>
        </div>
      </div>
        </div>
        </div>
      </div>
      </div>
    </section>
  )
  return <>
    {fullScreenPortalRoot ? createPortal(consolePanel, fullScreenPortalRoot) : consolePanel}
    {historyDialog && <ConversationDialog action={historyDialog} onClose={() => setHistoryDialog(undefined)}
      onDelete={removeConversation} onPatch={chatHistory.patch}/>}
    {confirmReset && <Dialog open title="Clear all conversations?" role="alertdialog"
      preventClose={resetting} onClose={() => setConfirmReset(false)}
      description="This clears saved chats on this device and resets every agent’s chat session, including messages hidden by the current filter."
      footer={<>
        <Button variant="quiet" disabled={resetting} onClick={() => setConfirmReset(false)}>Cancel</Button>
        <Button variant="danger" loading={resetting} onClick={() => void clearConversation()}>{resetting ? 'Clearing…' : 'Clear all conversations'}</Button>
      </>}>
      <p>Running tasks will stop and recent prompts will be removed.</p>
    </Dialog>}
    {modelSelectorOpen && composerModelAgent && modelSelectorAnchorRef.current && <ChatModelMenu
      id={modelSelectorId}
      anchor={modelSelectorAnchorRef.current}
      model={composerModelAgent.model?.primary || ''}
      effectiveModel={composerModelAgent.effectiveModel?.primary || ''}
      modelLabel={activeModelLabel}
      thinking={activeThinkingLevel}
      onClose={closeModelSelector}
      onThinkingChange={(level) => saveConsoleThinking(composerModelAgent.id, level)}
      onModelChange={saveComposerModel}
    />}
  </>
}
