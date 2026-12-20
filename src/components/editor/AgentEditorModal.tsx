import { durationLabel as formatDuration } from '../settings/durationInput'
import { NuanceSettings } from '../nuance/NuanceSettings'
import '../../styles/automnia-theme/137-agent-settings.css'
import { AvatarFallback } from '../ui/AvatarFallback'
import { AgentToolPicker } from './AgentToolPicker'
import { AgentWebSearchStatus } from './AgentWebSearchStatus'
import { createSerialSaveQueue } from '../monitor/serialSaveQueue'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { CSSProperties } from 'react'
import { BrainIcon } from '@phosphor-icons/react/dist/csr/Brain'
import { ClockIcon } from '@phosphor-icons/react/dist/csr/Clock'
import { FileTextIcon } from '@phosphor-icons/react/dist/csr/FileText'
import { FolderIcon } from '@phosphor-icons/react/dist/csr/Folder'
import { PuzzlePieceIcon } from '@phosphor-icons/react/dist/csr/PuzzlePiece'
import { ShieldCheckIcon } from '@phosphor-icons/react/dist/csr/ShieldCheck'
import { UserCircleIcon } from '@phosphor-icons/react/dist/csr/UserCircle'
import { useDialogFocus } from '../ui/Dialog'
import { navigateTabList } from '../ui/tabNavigation'
import { apiErrorMessage, apiRequest, type ApiResult } from '../../api/client'
import { AGENT_TOOL_ACCESS_OPTIONS, saveAgentToolAccess } from '../../api/agentToolAccess'
import { clawHubInstallConfirmationPrompt, parseClawHubInstallConfirmation } from '../../utils/clawHubInstallConfirmation'
import type { AgentEditorTab } from '../../store/nexusUiState'
import {
  authLabelForProvider,
  effectiveAuthStatusForProvider,
  fetchProviderAuthStatuses,
  saveProviderApiKey,
  type AuthProviderStatus,
} from '../../api/providerAuth'
import { useNexusStore } from '../../store/nexusStore'
import type { AgentSkillEntry, BehaviorProfile, FastModeDefault, HeartbeatConfig, OpenClawAgent, ThinkingLevel } from '../../types/nexus'
import { apiUrl } from '../../utils/apiUrl'
import { isSelectableModelId } from '../../utils/modelGrouping'
import {
  AUTOMNIA_DEFAULT_MODEL_ID,
  AUTOMNIA_RELAY_MODEL_IDS,
  AUTOMNIA_RELAY_MODEL_LABELS,
  automniaRelayModelLabel,
  isAutomniaCreditsModelId,
  isAutomniaCreditsModelSelectionRoute,
  isAutomniaFrontierModelId,
  isAutomniaProModelId,
  resolveAgentRoutePresentation,
  resolveLicenseEntitlement,
} from '../../utils/licenseEntitlement'
import { agentPortraitSrc, localPortraitPathFromInput } from '../../utils/portrait'
import { ProviderAuthModal } from '../auth/ProviderAuthModal'
import { AgentModelPicker } from '../models/AgentModelPicker'
import { useLicense } from '../../context/useLicense'

type EditorTab = AgentEditorTab
type AgentMetaPatch = Partial<Pick<OpenClawAgent, 'name'|'portrait'|'className'|'role'|'level'|'behaviorProfile'|'workspace'>>
type HeartbeatPatch = Partial<HeartbeatConfig>




interface AvailableModel { id:string; alias:string; provider:string; name:string }
type AgentConfigPayload = {
  sandbox?:OpenClawAgent['sandbox']
  automation?:AutomationAccess
  tools?:{allow?:string[];deny?:string[];exec?:{security?:string;ask?:string}}
  model?:OpenClawAgent['model']
  heartbeat?:HeartbeatConfig
  runtime?:{thinkingDefault?:ThinkingLevel;timeoutSeconds?:number;parallelPreferred?:boolean;fastModeDefault?:FastModeDefault}
}
type AgentModelSavePayload = {
  ok?: boolean
  error?: string
  warning?: string
  model?: OpenClawAgent['model']
  config?: { model?: OpenClawAgent['model'] }
}

type AgentConfigPatch = {
  identity?:{name?:string;avatar?:string}
  profile?:{className?:string;role?:string;level?:number;behaviorProfile?:BehaviorProfile}
  runtime?:{thinkingDefault?:ThinkingLevel;timeoutSeconds?:number;parallelPreferred?:boolean;fastModeDefault?:FastModeDefault}
}
type AgentConfigDirtySection = 'profile'|'model'|'runtime'|'heartbeat'|'policy'
type ApplyAgentConfigOptions = { skipDirty?: boolean }
type AutomationAccess = { browser:boolean; computer:boolean; showBrowser:boolean }
type PolicyDraft = { allow:string; deny:string; automation?:AutomationAccess }
type EditorAutosavePhase = 'saved'|'saving'|'attention'|'error'
type FolderListPayload = { base?:string; folders?:string[] }
type FolderPickerSessionPayload = { sessionId?:string; status?:'pending'|'selected'|'cancelled'|'error'; path?:string|null; cancelled?:boolean; detail?:string }
type AgentResourceListPayload = { files?:string[] }
type AgentResourceContentPayload = { content?:string; revision?:string }
type AgentResourceSavePayload = { file?:string; resourcePath?:string; revision?:string }

type TimedEditorCache<T> = { expiresAt:number; value:T }

const EDITOR_CACHE_MS = 5 * 60 * 1000
const EDITOR_CONFIG_CACHE_MS = 30 * 1000
const EDITOR_AUTH_CACHE_MS = 15 * 1000
const EDITOR_MODEL_FETCH_TIMEOUT_MS = 8000
const EDITOR_PATCH_DEBOUNCE_MS = 500
const IS_WINDOWS_CLIENT = typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent)
const AUTOMNIA_MODEL_OPTIONS: AvailableModel[] = AUTOMNIA_RELAY_MODEL_IDS.map((id) => ({
  id,
  alias: AUTOMNIA_RELAY_MODEL_LABELS[id],
  provider: 'automnia-cloud',
  name: AUTOMNIA_RELAY_MODEL_LABELS[id],
}))
const AUTOMNIA_MODEL_IDS = new Set<string>(AUTOMNIA_RELAY_MODEL_IDS)
let modelsCache: TimedEditorCache<AvailableModel[]> | null = null
let modelsRequest: Promise<AvailableModel[]> | null = null
let authProvidersCache: TimedEditorCache<AuthProviderStatus[]> | null = null
const agentConfigCache = new Map<string, TimedEditorCache<AgentConfigPayload>>()
if (typeof window !== 'undefined') {
  window.addEventListener('automnia:agent-tool-access-changed', (event) => {
    const agentId = (event as CustomEvent<{ agentId?: string }>).detail?.agentId
    if (agentId) agentConfigCache.delete(agentId)
  })
}
const skillsCache = new Map<string, TimedEditorCache<AgentSkillEntry[]>>()

const isOpenAiCodexSubscriptionModel = (modelId: string) => {
  const [, model = ''] = modelId.trim().split('/')
  return /^gpt-(?:5|6)(?:\.\d+)?(?:-[a-z0-9][a-z0-9.-]*)?$/i.test(model)
}

const isAvailableModel = (value: unknown): value is AvailableModel => {
  if (!value || typeof value !== 'object') return false
  const entry = value as Partial<AvailableModel>
  return typeof entry.id === 'string' && typeof entry.alias === 'string' && typeof entry.provider === 'string' && typeof entry.name === 'string'
}

const safeAvailableModels = (value: unknown): AvailableModel[] =>
  Array.isArray(value) ? value.filter(isAvailableModel).filter((model) => isSelectableModelId(model.id)) : []

const modelOptionFromId = (modelId: string): AvailableModel | null => {
  const id = modelId.trim()
  if (!id) return null
  const [rawProvider = '', ...modelParts] = id.split('/')
  const provider = isOpenAiCodexSubscriptionModel(id) ? 'openai' : rawProvider || 'model'
  const name = modelParts.join('/') || id
  const managedName = provider.toLowerCase() === 'automnia-cloud' ? automniaRelayModelLabel(id) : name
  return { id, alias: managedName, provider, name: managedName }
}

const isAutomniaPaidTierModel = (modelId: string) =>
  isAutomniaFrontierModelId(modelId) || isAutomniaProModelId(modelId) || modelId === 'automnia-cloud/gemini-4-hydrogen'

const isAllowedAutomniaHostedModel = (modelId: string, frontierAllowed: boolean) =>
  isAutomniaCreditsModelId(modelId) || (frontierAllowed && isAutomniaPaidTierModel(modelId))

const mergeSelectedModelOptions = (catalog: AvailableModel[], selectedIds: string[], creditsOnly = false, frontierAllowed = false) => {
  const merged = new Map<string, AvailableModel>()
  const allowedCatalog = creditsOnly
    ? [
        ...AUTOMNIA_MODEL_OPTIONS.filter((model) => isAllowedAutomniaHostedModel(model.id, frontierAllowed)),
        ...catalog.filter((model) => isAllowedAutomniaHostedModel(model.id, frontierAllowed)),
      ]
    : catalog.filter((model) => frontierAllowed || !isAutomniaPaidTierModel(model.id))
  const seededCatalog = allowedCatalog
  for (const model of seededCatalog) {
    if (model.id.trim() && isSelectableModelId(model.id)) merged.set(model.id, model)
  }
  for (const selectedId of creditsOnly
    ? selectedIds.filter((modelId) => isAllowedAutomniaHostedModel(modelId, frontierAllowed))
    : selectedIds.filter((modelId) => frontierAllowed || !isAutomniaPaidTierModel(modelId))) {
    if (!isSelectableModelId(selectedId)) continue
    const synthetic = modelOptionFromId(selectedId)
    if (synthetic && !merged.has(synthetic.id)) merged.set(synthetic.id, synthetic)
  }
  return Array.from(merged.values())
}

async function loadEditorModels(force = false) {
  const cached = modelsCache && modelsCache.expiresAt > Date.now() ? modelsCache.value : null
  if (!force && cached) return cached
  if (!force && modelsRequest) return modelsRequest

  const path = force ? '/api/models/available?refresh=1' : '/api/models/available?background=0'
  modelsRequest = apiRequest<{ models?: unknown }>(path, { timeoutMs: EDITOR_MODEL_FETCH_TIMEOUT_MS })
    .then((result) => {
      if (!result.ok) throw new Error(apiErrorMessage(result.error))
      const next = safeAvailableModels(result.data.models)
      modelsCache = { expiresAt: Date.now() + EDITOR_CACHE_MS, value: next }
      return next
    })
    .finally(() => {
      modelsRequest = null
    })

  return modelsRequest
}

interface ClawHubSkillResult {
  slug: string
  install?: { reference?: string }
  displayName?: string
  summary?: string
  version?: string | null
  updatedAt?: number | null
  downloads?: number | null
  rating?: number | null
  ownerHandle?: string
  owner?: { handle?: string; displayName?: string; image?: string }
}
interface ClawHubSearchPayload { results?:ClawHubSkillResult[] }
interface ClawHubInstallPayload { quarantined?:string[]; alreadyInstalled?:boolean; skill?:AgentSkillEntry; output?:string }

function clawHubSkillReference(skill: ClawHubSkillResult) {
  const registryReference = skill.install?.reference?.trim()
  if (registryReference) return registryReference.includes('/') && !registryReference.startsWith('@') ? `@${registryReference}` : registryReference
  const owner = (skill.ownerHandle || skill.owner?.handle || '').trim().replace(/^@/, '')
  return owner ? `@${owner}/${skill.slug}` : skill.slug
}

const EDITOR_TABS: EditorTab[] = ['profile', 'model', 'heartbeat', 'policy', 'workspace', 'skills', 'files']
const EDITOR_COMPACT_QUERY = '(max-width: 47.5rem)'
const EDITOR_TAB_LABEL: Record<EditorTab,string> = {
  profile: 'Profile',
  model: 'Model',
  heartbeat: 'Schedule',
  policy: 'Permissions',
  workspace: 'Workspace',
  skills: 'Skills',
  files: 'Agent files',
}
const EDITOR_TAB_HELP: Record<EditorTab,string> = {
  profile: 'Set your agent’s identity, role, and working style.',
  model: 'Choose a model and adjust how deeply and how long your agent works.',
  heartbeat: 'Control how often your agent wakes up and how it recovers from interruptions.',
  policy: 'Manage isolation, workspace access, and the tools your agent can use.',
  workspace: 'Browse and assign the agent workspace directory.',
  skills: 'Search, install, update, and enable agent skills.',
  files: 'View and edit the agent markdown resource files.',
}
const EDITOR_TAB_DETAIL: Record<EditorTab,string> = {
  profile: 'Identity & working style',
  model: 'Model & reasoning',
  heartbeat: 'Wake & recovery',
  policy: 'Tools & access',
  workspace: 'Working directory',
  skills: 'Installed capabilities',
  files: 'Instructions & memory',
}
const EDITOR_TAB_ICON = {
  profile: UserCircleIcon,
  model: BrainIcon,
  heartbeat: ClockIcon,
  policy: ShieldCheckIcon,
  workspace: FolderIcon,
  skills: PuzzlePieceIcon,
  files: FileTextIcon,
} satisfies Record<EditorTab, typeof UserCircleIcon>
const REASONING_EFFORT_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const satisfies readonly ThinkingLevel[]
const REASONING_EFFORT_LABEL: Record<ThinkingLevel,string> = { off:'Off', minimal:'Minimal', low:'Low', medium:'Medium', high:'High', xhigh:'Extra high', max:'Maximum' }
const BEHAVIOR_OPTIONS = ['executor','architect','auditor','researcher','hybrid'] as const satisfies readonly BehaviorProfile[]




const isOption = <T extends string>(value: string, options: readonly T[]): value is T =>
  (options as readonly string[]).includes(value)



const rangeFillStyle = (
  value: number,
  min: number,
  max: number,
  start = '#22d3ee',
  end = '#67e8f9',
  glow = 'rgba(34, 211, 238, .34)',
) => {
  const bounded = Math.min(max, Math.max(min, value))
  const percentage = max > min ? ((bounded - min) / (max - min)) * 100 : 0
  return {
    '--dy-range-value': `${percentage}%`,
    '--dy-range-start': start,
    '--dy-range-end': end,
    '--dy-range-glow': glow,
  } as CSSProperties
}

const editorRangeStyle = (...args: Parameters<typeof rangeFillStyle>) =>
  rangeFillStyle(...args)

const agentEditorRenderKey = (agent: OpenClawAgent | undefined | null) => {
  if (!agent) return ''
  return [
    agent.id,
    agent.name,
    agent.isDefault ? 'default' : '',
    agent.portrait || '',
    agent.className,
    agent.role,
    String(agent.level),
    agent.behaviorProfile,
    agent.rarity,
    agent.workspace || '',
    agent.model?.primary || '',
    (agent.model?.fallbacks || []).join(','),
    (agent.unlockedSkills || []).join(','),
  ].join('\u001f')
}

const WORK_TIMEOUT_PRESETS = [
  { label: '2 hours', seconds: 7200 },
  { label: '4 hours', seconds: 14400 },
  { label: '8 hours', seconds: 28800 },
  { label: '24 hours', seconds: 86400 },
]

function compactText(value: string, max = 120) {
  const compact = value.replace(/\s+/g, ' ').trim()
  if (compact.length <= max) return compact
  return `${compact.slice(0, Math.max(0, max - 3)).trim()}...`
}

function formatClawHubDate(value?: number | null) {
  if (!value || !Number.isFinite(value)) return ''
  try {
    return new Date(value).toLocaleDateString()
  } catch {
    return ''
  }
}

function formatClawHubMetric(value?: number | null) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return ''
  return new Intl.NumberFormat().format(value)
}

function skillIdKey(value: string) {
  return value.trim().toLowerCase()
}

function sourceLabel(source: AgentSkillEntry['source']) {
  if (source === 'clawhub') return 'clawhub'
  if (source === 'library') return 'shared'
  if (source === 'learned') return 'learned'
  return source
}

function mergeSkillEntries(...groups: Array<AgentSkillEntry[] | undefined>) {
  const byId = new Map<string, AgentSkillEntry>()
  for (const group of groups) {
    if (!Array.isArray(group)) continue
    for (const skill of group) {
      if (typeof skill?.id !== 'string' || !skill.id.trim() || typeof skill.name !== 'string'
        || typeof skill.description !== 'string' || (skill.path != null && typeof skill.path !== 'string')) continue
      byId.set(skill.id, skill)
    }
  }
  return Array.from(byId.values()).sort((a,b)=>a.name.localeCompare(b.name))
}

function isAbortError(error: unknown) {
  return typeof error === 'object' && error !== null && 'name' in error && String((error as { name?: unknown }).name) === 'AbortError'
}

function errorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : String(error ?? '')
  return message.trim() || 'Unknown error'
}

function isFetchNetworkError(error: unknown) {
  return /\b(failed to fetch|networkerror)\b/i.test(errorMessage(error))
}

function wait(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

function workspaceStatusIsError(status: string) {
  return /\b(failed|timed out|unavailable|could not|invalid|error)\b/i.test(status)
}

function dirnameFromPath(value: string) {
  const trimmed = value.trim().replace(/[\\/]+$/, '')
  const index = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  return index > 0 ? trimmed.slice(0, index) : ''
}

function directoryFromPickedFolderFile(file: File, filePath: string) {
  const absolute = filePath.trim()
  if (!absolute) return ''
  const relativeParts = (file.webkitRelativePath || '').split(/[\\/]/).filter(Boolean)
  if (relativeParts.length <= 1) return dirnameFromPath(absolute)
  let directory = absolute
  for (let index = 0; index < relativeParts.length - 1; index += 1) {
    directory = dirnameFromPath(directory)
    if (!directory) break
  }
  return directory
}

function isSupportedPortraitFile(file: File) {
  return file.type.startsWith('image/') || /\.(?:png|jpe?g|webp|gif|bmp|ico|svg)$/i.test(file.name)
}

function mergeAgentConfigPatch(left: AgentConfigPatch, right: AgentConfigPatch): AgentConfigPatch {
  return {
    ...left,
    ...right,
    identity: right.identity ? { ...(left.identity || {}), ...right.identity } : left.identity,
    profile: right.profile ? { ...(left.profile || {}), ...right.profile } : left.profile,
    runtime: right.runtime ? { ...(left.runtime || {}), ...right.runtime } : left.runtime,
  }
}

export function AgentEditorModal() {
  const dialogId = useId()
  const dialogRootRef = useRef<HTMLDivElement>(null)
  const dialogPanelRef = useRef<HTMLDivElement>(null)
  const editorBodyRef = useRef<HTMLDivElement>(null)
  const editorTabsRef = useRef<HTMLDivElement>(null)
  const retireRootRef = useRef<HTMLDivElement>(null)
  const retirePanelRef = useRef<HTMLDivElement>(null)
  const { license } = useLicense()
  const entitlement = resolveLicenseEntitlement(license)
  const routePresentation = resolveAgentRoutePresentation(license)
  const automniaCreditsOnlyRoute = isAutomniaCreditsModelSelectionRoute(license)
  const isOpen = useNexusStore((s)=>s.isEditorOpen)
  const closeEditor = useNexusStore((s)=>s.closeEditor)
  const editingAgentId = useNexusStore((s)=>s.editingAgentId)
  const requestedEditorTab = useNexusStore((s)=>s.editorTab)
  const editorOpenRequest = useNexusStore((s)=>s.editorOpenRequest)
  const editingAgentRenderKey = useNexusStore((s)=>agentEditorRenderKey(s.editingAgentId?s.agents.find((a)=>a.id===s.editingAgentId):null))
  const agentConfigSaveStatus = useNexusStore((s)=>editingAgentId?s.agentConfigSaveStatus[editingAgentId]:undefined)
  const agent = useMemo(()=>editingAgentId&&editingAgentRenderKey?useNexusStore.getState().agents.find((a)=>a.id===editingAgentId)??null:null,[editingAgentId,editingAgentRenderKey])
  const activePartyIds = useNexusStore((s)=>s.activePartyIds)
  const updateAgentMeta = useNexusStore((s)=>s.updateAgentMeta)
  const updateHeartbeat = useNexusStore((s)=>s.updateHeartbeat)
  const updateAgentModel = useNexusStore((s)=>s.updateAgentModel)
  const updateAgentRuntimePolicy = useNexusStore((s)=>s.updateAgentRuntimePolicy)
  const setAgentEnabledSkills = useNexusStore((s)=>s.setAgentEnabledSkills)
  const retireAgent = useNexusStore((s)=>s.retireAgent)
  const [tab,setTab] = useState<EditorTab>('profile')
  const [wideEditorTabs,setWideEditorTabs] = useState(() => typeof window === 'undefined' || typeof window.matchMedia !== 'function' || !window.matchMedia(EDITOR_COMPACT_QUERY).matches)

  const [nameDraft,setNameDraft] = useState('')
  const [roleDraft,setRoleDraft] = useState('')
  const [classDraft,setClassDraft] = useState('')
  const [levelDraft,setLevelDraft] = useState('')
  const [portraitDraft,setPortraitDraft] = useState('')
  const [portraitPreviewSrc,setPortraitPreviewSrc] = useState('')
  const [portraitPreviewFailed,setPortraitPreviewFailed] = useState(false)
  const [portraitStatus,setPortraitStatus] = useState('')
  const [portraitPicking,setPortraitPicking] = useState(false)
  const [defaultAgentSaving,setDefaultAgentSaving] = useState(false)
  const [defaultAgentStatus,setDefaultAgentStatus] = useState('')
  const [autosavePhase,setAutosavePhase] = useState<EditorAutosavePhase>('saved')
  const [autosaveMessage,setAutosaveMessage] = useState('')
  const closeInFlightRef = useRef(false)
  const portraitRef = useRef<HTMLInputElement|null>(null)
  const portraitSaveTimerRef = useRef<number|null>(null)

  const [models,setModels] = useState<AvailableModel[]>([])
  const [modelsLoading,setModelsLoading] = useState(false)
  const [authProviders,setAuthProviders] = useState<AuthProviderStatus[]>([])
  const [authModalProvider,setAuthModalProvider] = useState<AuthProviderStatus|null>(null)
  const [primary,setPrimary] = useState('')
  const [fallbacks,setFallbacks] = useState<string[]>([])
  const [thinkingOn,setThinkingOn] = useState(false)
  const [thinkingLevel,setThinkingLevel] = useState<Exclude<ThinkingLevel,'off'>>('minimal')
  const [runtimeTimeoutSeconds,setRuntimeTimeoutSeconds] = useState(7200)
  const [ms,setMs] = useState(false); const [msStatus,setMsStatus] = useState('')

  const [tick,setTick] = useState(4200); const [idle,setIdle] = useState(40000)
  const [cont,setCont] = useState(false); const [rec,setRec] = useState(true)
  const heartbeatDraftRef = useRef<HeartbeatConfig|null>(null)
  const heartbeatCommitRef = useRef<HeartbeatConfig|null>(null)
  const heartbeatSaveSeqRef = useRef(0)
  const runtimeCommitRef = useRef<NonNullable<OpenClawAgent['runtimePolicy']>|null>(null)
  const modelSaveTimerRef = useRef<number|null>(null)
  const configPatchRef = useRef<AgentConfigPatch|null>(null)
  const configPatchAgentIdRef = useRef('')
  const configPatchTimerRef = useRef<number|null>(null)
  const configPatchSaveQueueRef = useRef(createSerialSaveQueue())
  const configLoadSeqRef = useRef(0)
  const dirtyConfigSectionsRef = useRef<Set<AgentConfigDirtySection>>(new Set())
  const authRefreshKeyRef = useRef('')
  const authProvidersRef = useRef<AuthProviderStatus[]>([])
  const pendingModelSaveRef = useRef<{agentId:string;primary:string;fallbacks:string[]}|null>(null)
  const modelSaveSeqRef = useRef(0)
  const modelSaveInFlightRef = useRef<Promise<unknown>|null>(null)
  const fileListSeqRef = useRef(0)
  const fileContentSeqRef = useRef(0)


  const [toolAccess,setToolAccess] = useState('')


  const [automation,setAutomation] = useState<AutomationAccess>()
  const [tAllow,setTAllow] = useState(''); const [tDeny,setTDeny] = useState('')
  const [ps,setPs] = useState(false); const [psStatus,setPsStatus] = useState('')
  const [pendingToolAccessSave,setPendingToolAccessSave] = useState<string|null>(null)
  const [toolAccessRevision,setToolAccessRevision] = useState(0)
  const toolAccessSaveRef = useRef<Promise<boolean>|null>(null)
  const policySaveTimerRef = useRef<number|null>(null)
  const policySaveQueueRef = useRef<Promise<void>>(Promise.resolve())
  const policyRevisionRef = useRef(0)

  const [wsPath,setWsPath] = useState(''); const [wsFolders,setWsFolders] = useState<string[]>([])
  const [wsLoading,setWsLoading] = useState(false); const [wsSaving,setWsSaving] = useState(false)
  const [wsStatus,setWsStatus] = useState('')
  const workspaceDirectoryRef = useRef<HTMLInputElement|null>(null)
  const workspaceSaveTimerRef = useRef<number|null>(null)
  const workspaceSaveQueueRef = useRef(createSerialSaveQueue())
  const workspaceSaveSeqRef = useRef(0)
  const folderLoadSeqRef = useRef(0)
  const skillsLoadSeqRef = useRef(0)
  const skillSearch = useRef<AbortController | null>(null)
  const skillContext = useRef(0)
  useEffect(() => () => {
    skillSearch.current?.abort()
    skillContext.current++
    skillsLoadSeqRef.current++
  }, [editingAgentId, isOpen])

  const [sk,setSk] = useState(''); const [skFilter,setSkFilter] = useState<'all'|'enabled'|'disabled'>('all')
  const [installedSkills,setInstalledSkills] = useState<AgentSkillEntry[]>([])
  const [sharedSkillsLoading,setSharedSkillsLoading] = useState(false)
  const [clawHubQuery,setClawHubQuery] = useState('ui')
  const [clawHubResults,setClawHubResults] = useState<ClawHubSkillResult[]>([])
  const [clawHubSearching,setClawHubSearching] = useState(false)
  const [clawHubInstalling,setClawHubInstalling] = useState('')
  const [clawHubUpdating,setClawHubUpdating] = useState('')
  const [clawHubStatus,setClawHubStatus] = useState('')
  const [clawHubError,setClawHubError] = useState('')

  const [rfiles,setRfiles] = useState<string[]>([]); const [rfile,setRfile] = useState('SOUL.md')
  const [rcontent,setRcontent] = useState(''); const [rstatus,setRstatus] = useState('')
  const [rloading,setRloading] = useState(false); const [rcontentLoading,setRcontentLoading] = useState(false)
  const [rsaving,setRsaving] = useState(false)
  const [loadedResource,setLoadedResource] = useState('')
  const [resourceLoadError,setResourceLoadError] = useState(false)
  const resourceError=resourceLoadError||rstatus.toLowerCase().includes('fail')
  const resourceSaveTimerRef = useRef<number|null>(null)
  const resourceDirtyRef = useRef(false)
  const resourceRevisionsRef = useRef(new Map<string, string>())
  const resourceSaveQueueRef = useRef(createSerialSaveQueue())
  const resourceEditVersionRef = useRef(0)
  const [resourceConflict, setResourceConflict] = useState<AgentResourceContentPayload | null>(null)
  const [retireConfirmOpen,setRetireConfirmOpen] = useState(false)
  const [retiring,setRetiring] = useState(false)

  const agentId = agent?.id || ''
  const pSrc = agentPortraitSrc(agentId, portraitPreviewSrc || portraitDraft || agent?.portrait || '')
  const showPortraitPreview = Boolean(pSrc && !portraitPreviewFailed)
  const partySlotIndex = useMemo(()=>agentId?activePartyIds.indexOf(agentId):-1,[activePartyIds,agentId])
  const enabledSkillIds = useMemo(()=>new Set(agent?.unlockedSkills || []),[agent?.unlockedSkills])
  const ul = installedSkills.filter((skill)=>enabledSkillIds.has(skill.id)).length
  const vs = useMemo(()=>{ const q=sk.trim().toLowerCase(); return installedSkills.filter((skill)=>{const on=enabledSkillIds.has(skill.id);if(skFilter==='enabled'&&!on)return false;if(skFilter==='disabled'&&on)return false;return !q||skill.name.toLowerCase().includes(q)||skill.description.toLowerCase().includes(q)||skill.id.toLowerCase().includes(q)||skill.source.toLowerCase().includes(q)})},[enabledSkillIds,installedSkills,sk,skFilter])
  const installedClawHubIds = useMemo(()=>new Set(installedSkills.filter((skill)=>skill.source==='clawhub').map((skill)=>skill.id.toLowerCase())),[installedSkills])
  const sharedClawHubCount = useMemo(()=>installedSkills.filter((skill)=>skill.source==='clawhub').length,[installedSkills])
  const csv = (v:string)=>v.split(',').map((e)=>e.trim()).filter(Boolean)

  const markConfigDirty = useCallback((agentId:string|undefined,...sections:AgentConfigDirtySection[])=>{
    if(!agentId)return
    sections.forEach((section)=>dirtyConfigSectionsRef.current.add(section))
    agentConfigCache.delete(agentId)
  },[])
  const clearConfigDirty = useCallback((...sections:AgentConfigDirtySection[])=>{
    sections.forEach((section)=>dirtyConfigSectionsRef.current.delete(section))
  },[])
  const patchDirtySections = useCallback((patch:AgentConfigPatch): AgentConfigDirtySection[] => {
    const sections: AgentConfigDirtySection[] = []
    if(patch.identity||patch.profile)sections.push('profile')
    if(patch.runtime)sections.push('runtime')
    return sections
  },[])

  const flushPendingConfigPatch = useCallback(async ()=>{
    if(configPatchTimerRef.current){
      window.clearTimeout(configPatchTimerRef.current)
      configPatchTimerRef.current = null
    }
    return configPatchSaveQueueRef.current(async () => {
      const patch = configPatchRef.current
      const agentId = configPatchAgentIdRef.current
      configPatchRef.current = null
      configPatchAgentIdRef.current = ''
      if(!patch||!agentId)return
      setAutosavePhase('saving')
      setAutosaveMessage('Saving changes…')
      try {
        const result = await apiRequest(`/api/party/agent/${encodeURIComponent(agentId)}/config`,{
          method:'POST',
          timeoutMs:18_000,
          body:patch,
        })
        if(!result.ok) throw new Error(apiErrorMessage(result.error))
      } catch (error) {
        if(!configPatchAgentIdRef.current || configPatchAgentIdRef.current===agentId){
          configPatchRef.current = mergeAgentConfigPatch(patch,configPatchRef.current||{})
          configPatchAgentIdRef.current = agentId
        }
        setAutosavePhase('error')
        setAutosaveMessage(`Autosave failed: ${errorMessage(error)}`)
        throw error
      }
      agentConfigCache.delete(agentId)
      const pendingSections = patchDirtySections(configPatchRef.current || {})
      clearConfigDirty(...patchDirtySections(patch).filter(section => !pendingSections.includes(section)))
      if(configPatchRef.current)return
      setAutosavePhase('saved')
      setAutosaveMessage('All changes saved')
    })
  },[clearConfigDirty,patchDirtySections])

  const scheduleConfigPatch = useCallback((agentId:string,patch:AgentConfigPatch)=>{
    if(configPatchAgentIdRef.current&&configPatchAgentIdRef.current!==agentId){
      void flushPendingConfigPatch().catch(()=>{})
    }
    configPatchAgentIdRef.current = agentId
    setAutosavePhase('saving')
    setAutosaveMessage('Waiting to save…')
    markConfigDirty(agentId,...patchDirtySections(patch))
    configPatchRef.current = mergeAgentConfigPatch(configPatchRef.current||{},patch)
    if(configPatchTimerRef.current)window.clearTimeout(configPatchTimerRef.current)
    configPatchTimerRef.current = window.setTimeout(()=>{
      const scheduledPatch = configPatchRef.current
      void flushPendingConfigPatch().catch((error)=>{
        if(scheduledPatch?.runtime)setMsStatus(`Failed to save runtime policy: ${errorMessage(error)}`)
      })
    },EDITOR_PATCH_DEBOUNCE_MS)
  },[flushPendingConfigPatch,markConfigDirty,patchDirtySections])

  const PM = useCallback((p:AgentMetaPatch)=>{
    if(!agent)return
    const localPatch:AgentMetaPatch={}
    if(typeof p.name==='string'&&p.name!==agent.name)localPatch.name=p.name
    if(typeof p.portrait==='string'&&p.portrait!==agent.portrait)localPatch.portrait=p.portrait
    if(typeof p.className==='string'&&p.className!==agent.className)localPatch.className=p.className
    if(typeof p.role==='string'&&p.role!==agent.role)localPatch.role=p.role
    if(typeof p.level==='number'&&p.level!==agent.level)localPatch.level=p.level
    if(p.behaviorProfile&&p.behaviorProfile!==agent.behaviorProfile)localPatch.behaviorProfile=p.behaviorProfile
    if(!Object.keys(localPatch).length)return
    updateAgentMeta(agent.id,localPatch)
    const i:{name?:string;avatar?:string}={}
    if(typeof localPatch.name==='string')i.name=localPatch.name
    if(typeof localPatch.portrait==='string')i.avatar=localPatch.portrait
    const r:{className?:string;role?:string;level?:number;behaviorProfile?:BehaviorProfile}={}
    if(typeof localPatch.className==='string')r.className=localPatch.className
    if(typeof localPatch.role==='string')r.role=localPatch.role
    if(typeof localPatch.level==='number')r.level=localPatch.level
    if(localPatch.behaviorProfile)r.behaviorProfile=localPatch.behaviorProfile
    scheduleConfigPatch(agent.id,{...(Object.keys(i).length?{identity:i}:{}),...(Object.keys(r).length?{profile:r}:{})})
  },[agent,scheduleConfigPatch,updateAgentMeta])

  const commitProfileDraft = useCallback((field:'name'|'role'|'className'|'level')=>{
    if(!agent)return
    if(field==='name'){
      const next=nameDraft.trim()
      if(next)PM({name:next})
    }else if(field==='role'){
      PM({role:roleDraft.trim()})
    }else if(field==='className'){
      PM({className:classDraft.trim()})
    }else{
      const next=parseInt(levelDraft,10)
      if(next>0&&next<100)PM({level:next})
      else setLevelDraft(String(agent.level))
    }
  },[agent,PM,classDraft,levelDraft,nameDraft,roleDraft])

  const saveHeartbeatConfig = useCallback(async (agentId:string, heartbeat:HeartbeatConfig)=>{
    const seq = ++heartbeatSaveSeqRef.current
    heartbeatDraftRef.current = heartbeat
    const result = await apiRequest<{ok?:boolean;error?:string;detail?:unknown}>(`/api/party/agent/${encodeURIComponent(agentId)}/config`,{method:'POST',timeoutMs:18_000,body:{heartbeat}})
    if(!result.ok)throw new Error(apiErrorMessage(result.error))
    agentConfigCache.delete(agentId)
    if(seq===heartbeatSaveSeqRef.current){
      heartbeatDraftRef.current = null
      clearConfigDirty('heartbeat')
    }
  },[clearConfigDirty])
  const PH = (p:HeartbeatPatch)=>{
    if(!agent)return
    const heartbeat={...agent.heartbeat,tickIntervalMs:tick,idleTimeoutMs:idle,continuous:cont,recoveryMode:rec,...p}
    const previous=heartbeatCommitRef.current||agent.heartbeat
    if(
      previous.tickIntervalMs===heartbeat.tickIntervalMs&&
      previous.idleTimeoutMs===heartbeat.idleTimeoutMs&&
      previous.continuous===heartbeat.continuous&&
      previous.recoveryMode===heartbeat.recoveryMode&&
      previous.maxExecutionTimeMs===heartbeat.maxExecutionTimeMs
    ) return
    heartbeatCommitRef.current=heartbeat
    heartbeatDraftRef.current=heartbeat
    markConfigDirty(agent.id,'heartbeat')
    updateHeartbeat(agent.id,heartbeat)
  }
  const closeWithHeartbeatFlush = async ()=>{
    if(closeInFlightRef.current)return
    closeInFlightRef.current=true
    const closingVersion=resourceEditVersionRef.current
    try{
      if(portraitSaveTimerRef.current){window.clearTimeout(portraitSaveTimerRef.current);portraitSaveTimerRef.current=null;await CommitPortraitDraft()}
      if(modelSaveTimerRef.current){window.clearTimeout(modelSaveTimerRef.current);modelSaveTimerRef.current=null;await SvM(primary,fallbacks)}
      else if(pendingModelSaveRef.current?.agentId===agent?.id){await retryPendingModelSave()}
      if(toolAccessSaveRef.current && !await toolAccessSaveRef.current)return
      await flushPolicySave()
      if(workspaceSaveTimerRef.current){window.clearTimeout(workspaceSaveTimerRef.current);workspaceSaveTimerRef.current=null;await SvW(wsPath,workspaceSaveSeqRef.current)}
      else await workspaceSaveQueueRef.current(async()=>undefined)
      if(closingVersion!==resourceEditVersionRef.current)return
      if(resourceDirtyRef.current&&!(await flushResource()))return
      await flushPendingConfigPatch()
      if(agent&&heartbeatDraftRef.current)await saveHeartbeatConfig(agent.id,heartbeatDraftRef.current)
      if(closingVersion===resourceEditVersionRef.current&&!resourceDirtyRef.current)closeEditor()
    }catch(e){
      const message=`Could not finish autosave: ${errorMessage(e)}`
      setMsStatus(message)
      setAutosavePhase('error')
      setAutosaveMessage(message)
    }finally{
      closeInFlightRef.current=false
    }
  }
  const PR = (p:Partial<NonNullable<OpenClawAgent['runtimePolicy']>>)=>{
    if(!agent)return
    const runtime={
      thinkingDefault:(thinkingOn?thinkingLevel:'off') as ThinkingLevel,
      timeoutSeconds:Math.max(7200,Math.min(86400,Math.round(runtimeTimeoutSeconds))),
      parallelPreferred:agent.runtimePolicy?.parallelPreferred??true,
      fastModeDefault:agent.runtimePolicy?.fastModeDefault??'auto',
      ...p,
    }
    const previous=runtimeCommitRef.current||agent.runtimePolicy
    if(
      previous?.thinkingDefault===runtime.thinkingDefault&&
      previous?.timeoutSeconds===runtime.timeoutSeconds&&
      previous?.parallelPreferred===runtime.parallelPreferred&&
      previous?.fastModeDefault===runtime.fastModeDefault
    ) return
    runtimeCommitRef.current=runtime
    updateAgentRuntimePolicy(agent.id,runtime,{persist:false})
    scheduleConfigPatch(agent.id,{runtime})
  }

  const LdM = useCallback(async (force=false)=>{
    const cached = modelsCache && modelsCache.expiresAt>Date.now() ? modelsCache.value : null
    if(!force&&cached){
      setModels(cached)
      setModelsLoading(false)
      return
    }
    if(modelsCache?.value?.length) setModels(modelsCache.value)
    setModelsLoading(!modelsCache?.value?.length)
    try{
      const next=await loadEditorModels(force)
      setModels(next)
    }catch{
      setModels((current)=>current.length?current:modelsCache?.value||[])
    }finally{
      setModelsLoading(false)
    }
  },[])
  const upsertAuthProviderStatus = useCallback((next?: AuthProviderStatus|null)=>{
    if(!next)return
    setAuthModalProvider((current)=>current?.provider===next.provider?next:current)
    setAuthProviders((current)=>{
      const merged = current.some((entry)=>entry.provider===next.provider)
        ? current.map((entry)=>entry.provider===next.provider?next:entry)
        : [next,...current]
      authProvidersRef.current=merged
      authProvidersCache={expiresAt:Date.now()+EDITOR_AUTH_CACHE_MS,value:merged}
      return merged
    })
  },[])
  const LdAuth = useCallback(async (force=false):Promise<AuthProviderStatus[]>=>{
    const now=Date.now()
    if(!force&&authProvidersCache&&authProvidersCache.expiresAt>now){
      authProvidersRef.current=authProvidersCache.value
      setAuthProviders(authProvidersCache.value)
      return authProvidersCache.value
    }
    try{
      const result = await fetchProviderAuthStatuses({ refresh: force, timeoutMs: force ? 30_000 : 8_000 })
      if(!result.ok)throw new Error(apiErrorMessage(result.error))
      const next=result.data.providers||[]
      authProvidersRef.current=next
      authProvidersCache={expiresAt:Date.now()+EDITOR_AUTH_CACHE_MS,value:next}
      setAuthProviders(next)
      setAuthModalProvider((current)=>current?next.find((entry)=>entry.provider===current.provider)||current:current)
      return next
    }catch{
      const fallback=authProvidersCache?.value||authProvidersRef.current
      authProvidersRef.current=fallback
      setAuthProviders(fallback)
      return fallback
    }
  },[])
  const selectedModelIds = useMemo(() => [primary, ...fallbacks].filter(Boolean), [primary, fallbacks])
  const selectableModels = useMemo(() => {
    if (!automniaCreditsOnlyRoute) return mergeSelectedModelOptions(models, selectedModelIds, false, entitlement.automniaFrontierAllowed)
    const routeModels = [
      ...AUTOMNIA_MODEL_OPTIONS.filter((model) => isAllowedAutomniaHostedModel(model.id, entitlement.automniaFrontierAllowed)),
      ...models.filter((model) => AUTOMNIA_MODEL_IDS.has(model.id) && isAllowedAutomniaHostedModel(model.id, entitlement.automniaFrontierAllowed)),
    ]
    const routeSelectedModelIds = selectedModelIds.filter((modelId) => isAllowedAutomniaHostedModel(modelId, entitlement.automniaFrontierAllowed))
    return mergeSelectedModelOptions(routeModels, routeSelectedModelIds, true, entitlement.automniaFrontierAllowed)
  }, [automniaCreditsOnlyRoute, entitlement.automniaFrontierAllowed, models, selectedModelIds])
  const providerForModel = (modelId:string)=>selectableModels.find((model)=>model.id===modelId)?.provider || (isOpenAiCodexSubscriptionModel(modelId) ? 'openai' : modelId.split('/')[0]||'')
  const authForProvider = (provider:string)=>effectiveAuthStatusForProvider(authProviders, provider)
  const dismissedProvider = useRef('')
  const maybePromptProviderAuth = (modelId:string)=>{dismissedProvider.current='';const status=authForProvider(providerForModel(modelId));if(status&&!status.configured)setAuthModalProvider(status)}
  const closeProviderAuthModal = useCallback(()=>{
    dismissedProvider.current = authModalProvider?.provider || ''
    setTab('model')
    setAuthModalProvider(null)
  },[authModalProvider])
  const selectedPrimaryProviderForAuthRefresh = primary ? providerForModel(primary) : ''
  const selectedPrimaryAuthForRefresh = selectedPrimaryProviderForAuthRefresh ? authForProvider(selectedPrimaryProviderForAuthRefresh) : undefined
  const SvM = async (nextPrimary=primary,nextFallbacks=fallbacks) => {
    if (!agent) return
    const requestSeq=modelSaveSeqRef.current
    const provider=providerForModel(nextPrimary)
    let providerStatus = effectiveAuthStatusForProvider(authProvidersRef.current, provider)
    if (!authProvidersRef.current.length || (providerStatus && !providerStatus.configured)) {
      // Auth can finish between the model selection and this debounced save.
      // Re-read the server state before treating the model as unauthorized.
      await LdAuth(true)
      providerStatus = effectiveAuthStatusForProvider(authProvidersRef.current, provider)
    }
    if (requestSeq!==modelSaveSeqRef.current) return
    if (providerStatus && !providerStatus.configured) {
      const message=`Connect ${authLabelForProvider(providerStatus.provider, providerStatus)} to save this model.`
      setMsStatus(message)
      setAutosavePhase('attention')
      setAutosaveMessage(message)
      if (dismissedProvider.current !== providerStatus.provider) setAuthModalProvider(providerStatus)
      return
    }
    const previousSave=modelSaveInFlightRef.current
    if(previousSave){
      await previousSave.catch(()=>{})
      const pendingModelSave=pendingModelSaveRef.current
      if(requestSeq!==modelSaveSeqRef.current
        || pendingModelSave?.agentId!==agent.id
        || pendingModelSave.primary!==nextPrimary
        || JSON.stringify(pendingModelSave.fallbacks)!==JSON.stringify(nextFallbacks)) return
    }
    setMs(true)
    setMsStatus('Saving model…')
    setAutosavePhase('saving')
    setAutosaveMessage('Saving model settings…')
    configLoadSeqRef.current += 1
    let saveRequest:Promise<ApiResult<AgentModelSavePayload>>|null=null
    try {
      saveRequest=apiRequest<AgentModelSavePayload>(`/api/party/agent/${encodeURIComponent(agent.id)}/model`, {
        method: 'POST',
        timeoutMs: 60_000,
        body: { primary:nextPrimary, fallbacks:nextFallbacks },
      })
      modelSaveInFlightRef.current=saveRequest
      const result = await saveRequest
      if (!result.ok) {
        if (requestSeq!==modelSaveSeqRef.current) return
        const message=apiErrorMessage(result.error)
        setMsStatus(`Autosave failed: ${message}`)
        setAutosavePhase('error')
        setAutosaveMessage(`Model autosave failed: ${message}`)
        return
      }
      const savedModel = result.data.model || result.data.config?.model || { primary:nextPrimary, fallbacks:nextFallbacks }
      const pendingModelSave=pendingModelSaveRef.current
      const requestIsCurrent = requestSeq===modelSaveSeqRef.current
        && pendingModelSave?.agentId===agent.id
        && pendingModelSave.primary===nextPrimary
        && JSON.stringify(pendingModelSave.fallbacks)===JSON.stringify(nextFallbacks)
      if (!requestIsCurrent) return
      updateAgentModel(agent.id, savedModel)
      // Re-read the server's effective route after a model edit. The saved
      // model is the user's durable selection; the overview supplies the
      // active provider/billing projection shown on the registry card.
      void useNexusStore.getState().syncPartyOverview()
      setPrimary(savedModel.primary || nextPrimary)
      setFallbacks(savedModel.fallbacks || [])
      pendingModelSaveRef.current=null
      agentConfigCache.delete(agent.id)
      clearConfigDirty('model')
      setMsStatus(result.data.warning ? `Model saved. ${result.data.warning}` : 'Model saved.')
      setAutosavePhase('saved')
      setAutosaveMessage(result.data.warning ? `Model saved with note: ${result.data.warning}` : 'All changes saved')
    } catch (e) {
      if (requestSeq!==modelSaveSeqRef.current) return
      const message=errorMessage(e)
      setMsStatus(`Autosave failed: ${message}`)
      setAutosavePhase('error')
      setAutosaveMessage(`Model autosave failed: ${message}`)
    } finally {
      if (modelSaveInFlightRef.current===saveRequest) modelSaveInFlightRef.current=null
      if (requestSeq===modelSaveSeqRef.current) setMs(false)
    }
  }

  const scheduleModelAutosave = (nextPrimary:string,nextFallbacks:string[]) => {
    if(!agent)return
    modelSaveSeqRef.current+=1
    pendingModelSaveRef.current={agentId:agent.id,primary:nextPrimary,fallbacks:[...nextFallbacks]}
    markConfigDirty(agent.id,'model')
    if(modelSaveTimerRef.current)window.clearTimeout(modelSaveTimerRef.current)
    setMsStatus('Waiting to save…')
    setAutosavePhase('saving')
    setAutosaveMessage('Waiting to save model…')
    modelSaveTimerRef.current=window.setTimeout(()=>{
      modelSaveTimerRef.current=null
      void SvM(nextPrimary,nextFallbacks)
    },EDITOR_PATCH_DEBOUNCE_MS)
  }

  const retryPendingModelSave = async () => {
    const pending=pendingModelSaveRef.current
    if(!pending||!agent||pending.agentId!==agent.id)return
    if(modelSaveTimerRef.current){
      window.clearTimeout(modelSaveTimerRef.current)
      modelSaveTimerRef.current=null
    }
    await SvM(pending.primary,pending.fallbacks)
  }

  const applyAgentConfigPayload = useCallback((agentId:string,config:AgentConfigPayload,options:ApplyAgentConfigOptions={})=>{
    const shouldApply = (section:AgentConfigDirtySection) => !options.skipDirty || !dirtyConfigSectionsRef.current.has(section)
    if(shouldApply('policy')){
      const t=config.tools||{}
      setAutomation(config.automation)
      setToolAccess(t.exec?.security === 'full' && t.exec?.ask === 'off' ? 'full' : t.exec?.ask ? 'ask' : '')
      setTAllow((t.allow||[]).join(', '))
      setTDeny((t.deny||[]).join(', '))
    }
    if(config.model&&shouldApply('model')){
      setPrimary(config.model.primary||'')
      setFallbacks(config.model.fallbacks||[])
      updateAgentModel(agentId,config.model)
    }
    if(config.heartbeat&&shouldApply('heartbeat')){
      setTick(config.heartbeat.tickIntervalMs)
      setIdle(config.heartbeat.idleTimeoutMs)
      setCont(config.heartbeat.continuous)
      setRec(config.heartbeat.recoveryMode)
      heartbeatCommitRef.current=config.heartbeat
      updateHeartbeat(agentId,config.heartbeat,{persist:false})
    }
    if(config.runtime&&shouldApply('runtime')){
      const rt=config.runtime.thinkingDefault||'off'
      setThinkingOn(rt!=='off')
      setThinkingLevel(rt==='off'?'minimal':rt)
      const timeoutSeconds=Number.isFinite(config.runtime.timeoutSeconds)?Math.max(7200,Math.min(86400,Math.round(config.runtime.timeoutSeconds||7200))):7200
      const runtime={thinkingDefault:rt,timeoutSeconds,parallelPreferred:config.runtime.parallelPreferred??true,fastModeDefault:config.runtime.fastModeDefault||'auto'}
      setRuntimeTimeoutSeconds(timeoutSeconds)
      runtimeCommitRef.current=runtime
      updateAgentRuntimePolicy(agentId,runtime,{persist:false})
    }
  },[updateAgentModel,updateAgentRuntimePolicy,updateHeartbeat])
  const LdP = useCallback(async (force=false)=>{
    const agentId=agent?.id
    if(!agentId)return
    const cached=agentConfigCache.get(agentId)
    if(!force&&cached&&cached.expiresAt>Date.now()){
      applyAgentConfigPayload(agentId,cached.value,{skipDirty:true})
      return
    }
    const seq = ++configLoadSeqRef.current
    const result=await apiRequest<{ok?:boolean;config?:AgentConfigPayload}>(`/api/party/agent/${encodeURIComponent(agentId)}/config`,{timeoutMs:12000})
    if(seq!==configLoadSeqRef.current)return
    if(result.ok&&result.data.config){
      agentConfigCache.set(agentId,{expiresAt:Date.now()+EDITOR_CONFIG_CACHE_MS,value:result.data.config})
      applyAgentConfigPayload(agentId,result.data.config,{skipDirty:true})
    }
  },[agent?.id,applyAgentConfigPayload])
  const SvP = (draft:PolicyDraft={allow:tAllow,deny:tDeny}) => {
    const revision = policyRevisionRef.current
    const save = async () => {
    if (!agent) return
    setPs(true)
    setPsStatus('Saving policy…')
    setAutosavePhase('saving')
    setAutosaveMessage('Saving policy settings…')

    try {
      const result = await apiRequest<{config?:AgentConfigPayload}>(`/api/party/agent/${encodeURIComponent(agent.id)}/config`, {
        method: 'POST',
        timeoutMs: 18000,
        body: draft.automation ? { automation:draft.automation } : {
          tools: { profile: 'full', allow: csv(draft.allow), deny: csv(draft.deny), alsoAllow: [] },
          ...(automation && draft.deny.trim() !== '*' ? {automation} : {}),
        },
      })
      if (result.ok) {

        agentConfigCache.delete(agent.id)
        if (revision === policyRevisionRef.current) {
          clearConfigDirty('policy')
          const saved=result.data.config
          if(saved){
            setAutomation(saved.automation)
            setTAllow((saved.tools?.allow||[]).join(', '))
            setTDeny((saved.tools?.deny||[]).join(', '))
          }
        }
        setAutosavePhase('saved')
        setAutosaveMessage('All changes saved')
      }else{
        throw new Error(apiErrorMessage(result.error))
      }
      setPsStatus('Saved · tool changes apply to the next message.')
    } catch (e) {
      const message=errorMessage(e)
      setPsStatus(`Autosave failed: ${message}`)
      setAutosavePhase('error')
      setAutosaveMessage(`Policy autosave failed: ${message}`)
      throw e
    } finally {
      setPs(false)
    }
    }
    const pending = policySaveQueueRef.current.catch(() => undefined).then(save)
    policySaveQueueRef.current = pending
    return pending
  }

  const changeAutomation = async (name:keyof AutomationAccess, enabled:boolean) => {
    if(!agent || !automation || ps)return
    try {
      await flushPolicySave()
    } catch { return }
    try {
      await SvP({allow:tAllow,deny:tDeny,automation:{...automation,[name]:enabled}})
    } catch {
      // The save handler displays the server error. Leave the last saved switches in place.
      policySaveQueueRef.current = Promise.resolve()
    }
  }

  const schedulePolicyAutosave = (patch:Partial<PolicyDraft>) => {
    if(!agent)return
    policyRevisionRef.current += 1
    const next:PolicyDraft={allow:tAllow,deny:tDeny,...patch}
    markConfigDirty(agent.id,'policy')
    if(policySaveTimerRef.current)window.clearTimeout(policySaveTimerRef.current)
    setPsStatus('Waiting to save…')
    setAutosavePhase('saving')
    setAutosaveMessage('Waiting to save policy…')
    policySaveTimerRef.current=window.setTimeout(()=>{
      policySaveTimerRef.current=null
      void SvP(next).catch(() => undefined)
    },EDITOR_PATCH_DEBOUNCE_MS)
  }

  const flushPolicySave = async () => {
    if(policySaveTimerRef.current){window.clearTimeout(policySaveTimerRef.current);policySaveTimerRef.current=null;await SvP()}
    else {
      try { await policySaveQueueRef.current } catch { await SvP() }
    }
  }
  const changeEditorTab = (next:EditorTab) => {
    if(tab === 'files' && next !== tab && resourceDirtyRef.current) {
      void flushResource().then(saved => { if(saved)setTab(next) })
      return
    }
    if(tab !== 'policy') { setTab(next); return }
    void flushPolicySave().then(() => setTab(next)).catch(() => undefined)
  }
  const saveToolAccess = (mode:string, stopActiveTurns=false) => {
    if(!agent || (mode !== 'ask' && mode !== 'full') || toolAccessSaveRef.current)return
    const agentId=agent.id
    const save = async () => {
      try {
        await flushPolicySave()
      } catch { return false }
      configLoadSeqRef.current += 1
      setPendingToolAccessSave(null)
      setPs(true)
      setPsStatus(stopActiveTurns ? 'Stopping active work and saving permissions…' : 'Saving permissions…')
      try {
        const result = await saveAgentToolAccess(agentId, mode, stopActiveTurns)
        if (!result.ok) {
          if(result.error.code==='agent_turn_still_running'){
            setPendingToolAccessSave(mode)
            setPsStatus(apiErrorMessage(result.error))
          }else{
            setPsStatus(`Save failed: ${apiErrorMessage(result.error)}`)
          }
          return false
        }
        setToolAccess(result.data.mode)
        setToolAccessRevision(revision => revision + 1)
        setPsStatus('Permissions saved.')
        return true
      } catch (error) {
        setPsStatus(`Save failed: ${errorMessage(error)}`)
        return false
      } finally {
        setPs(false)
        agentConfigCache.delete(agentId)
        void LdP(true).catch(() => undefined)
      }
    }
    const pending = save().finally(() => { toolAccessSaveRef.current = null })
    toolAccessSaveRef.current = pending
  }

  const LdW = useCallback(async ()=>{
    const agentId=agent?.id
    if(!agentId)return
    const seq=++folderLoadSeqRef.current
    const revision=workspaceSaveSeqRef.current
    setWsLoading(true)
    try{
      const q=agent?.workspace?`?path=${encodeURIComponent(agent.workspace)}`:''
      const result=await apiRequest<FolderListPayload>(`/api/party/folders${q}`,{timeoutMs:20000})
      if(seq!==folderLoadSeqRef.current||revision!==workspaceSaveSeqRef.current)return
      if(result.ok&&Array.isArray(result.data?.folders)&&result.data.folders.every(folder=>typeof folder==='string')){
        setWsFolders(result.data.folders)
        if(typeof result.data.base==='string'&&result.data.base)setWsPath((current)=>current||result.data.base||'')
      }else{
        setWsFolders([])
        setWsStatus(result.ok?'Could not load folders.':apiErrorMessage(result.error))
      }
    }catch(e){
      if(seq!==folderLoadSeqRef.current||revision!==workspaceSaveSeqRef.current)return
      setWsFolders([])
      if(isAbortError(e))setWsStatus('Folder list timed out. Paste a path manually or try Browse again.')
    }finally{if(seq===folderLoadSeqRef.current)setWsLoading(false)}
  },[agent?.id,agent?.workspace])
  const Br = async (f:string)=>{
    if(!f.trim()){setWsStatus('Enter a path or use default.');return}
    const seq=++folderLoadSeqRef.current
    const saveRevisionAtStart=workspaceSaveSeqRef.current
    setWsPath(f);setWsLoading(true);setWsStatus('')
    try{
      const result=await apiRequest<FolderListPayload>(`/api/party/folders?path=${encodeURIComponent(f)}`,{timeoutMs:20000})
      if(result.ok&&Array.isArray(result.data?.folders)&&result.data.folders.every(folder=>typeof folder==='string')){
        if(seq===folderLoadSeqRef.current&&saveRevisionAtStart===workspaceSaveSeqRef.current){
          setWsFolders(result.data.folders)
          setWsStatus(result.data.base?`Browsing: ${result.data.base}`:'')
        }
      }else{
        if(seq===folderLoadSeqRef.current&&saveRevisionAtStart===workspaceSaveSeqRef.current){
          setWsStatus(`${result.ok?'Could not list folders':apiErrorMessage(result.error)} (path: ${f})`)
          setWsFolders([])
        }
      }
    }catch(e){
      if(seq===folderLoadSeqRef.current&&saveRevisionAtStart===workspaceSaveSeqRef.current){
        setWsStatus(isAbortError(e)?'Browse timed out. Paste a directory path and pause briefly to save it.':isFetchNetworkError(e)?'Browse request failed before the server responded. Check that the backend is running, then try again.':`Browse failed: ${errorMessage(e)}`)
        setWsFolders([])
      }
    }finally{if(seq===folderLoadSeqRef.current)setWsLoading(false)}
  }
  const applyPickedWorkspace = (pickedPath:string)=>{
    const p=pickedPath.trim()
    if(!p)return false
    setWsPath(p)
    setWsStatus(`Selected: ${p}`)
    scheduleWorkspaceAutosave(p)
    void Br(p)
    return true
  }
  const PickWorkspaceDirectoryInput = async (files:FileList|null)=>{
    const selected=files?.[0]
    if(!selected){setWsStatus('No folder selected.');return}
    const resolvePath=window.automniaDesktop?.getPathForFile
    if(!resolvePath){setWsStatus('Desktop folder path access is not loaded. Restart the desktop app, then try Browse again.');return}
    setWsLoading(true)
    setWsStatus('Reading selected folder...')
    try{
      const selectedFilePath=await Promise.resolve(resolvePath(selected))
      const selectedDirectory=directoryFromPickedFolderFile(selected, selectedFilePath)
      if(!selectedDirectory)throw new Error('Could not read the selected folder path.')
      applyPickedWorkspace(selectedDirectory)
    }catch(e){
      setWsStatus(`Folder picker failed: ${errorMessage(e)}`)
    }finally{
      setWsLoading(false)
    }
  }
  const Pk = async ()=>{
    if(wsLoading)return
    setWsLoading(true)
    setWsStatus('Opening folder picker...')
    try{
      const desktopPicker=window.automniaDesktop?.pickDirectory
      if(desktopPicker){
        try{
          const picked=await desktopPicker({startPath:wsPath||agent?.workspace||''})
          if(picked?.path?.trim()){applyPickedWorkspace(picked.path);return}
          if(picked?.cancelled){setWsStatus(picked.detail||'No folder selected.');return}
          if(picked?.error||picked?.detail)throw new Error(picked.error||picked.detail)
        }catch(e){
          setWsStatus(`Native folder picker failed: ${errorMessage(e)}. Trying fallback picker...`)
        }
      }
      if(!desktopPicker&&window.automniaDesktop?.getPathForFile&&workspaceDirectoryRef.current){
        setWsLoading(false)
        setWsStatus('')
        workspaceDirectoryRef.current.value=''
        workspaceDirectoryRef.current.click()
        return
      }
      const pickerStart=await apiRequest<FolderPickerSessionPayload>('/api/party/folder-picker/start',{method:'POST',timeoutMs:30000,body:{startPath:wsPath||agent?.workspace||''}})
      if(!pickerStart.ok){setWsStatus(apiErrorMessage(pickerStart.error));return}
      const d=pickerStart.data
      if(d.path?.trim()){applyPickedWorkspace(d.path);return}
      if(d.status==='cancelled'||d.cancelled){setWsStatus(d.detail||'No folder selected.');return}
      if(!d.sessionId){setWsStatus(d.detail||'Folder picker could not start.');return}
      setWsStatus('Folder picker is open. Choose a folder or cancel it.')
      const deadline=Date.now()+120000
      while(Date.now()<deadline){
        await wait(750)
        const poll=await apiRequest<FolderPickerSessionPayload>(`/api/party/folder-picker/${encodeURIComponent(d.sessionId)}`,{timeoutMs:10000})
        if(!poll.ok){setWsStatus(apiErrorMessage(poll.error));return}
        const pd=poll.data
        if(pd.status==='pending')continue
        if(pd.status==='selected'&&pd.path?.trim()){applyPickedWorkspace(pd.path);return}
        if(pd.status==='cancelled'||pd.cancelled){setWsStatus(pd.detail||'No folder selected.');return}
        setWsStatus(pd.detail||'Folder picker failed.')
        return
      }
      setWsStatus('Folder picker timed out. Paste a directory path and pause briefly to save it, or try Browse again.')
    }catch(e){
      setWsStatus(isAbortError(e)?'Folder picker timed out. Paste a directory path and pause briefly to save it, or try Browse again.':isFetchNetworkError(e)?'Folder picker request was interrupted. Paste a directory path and pause briefly to save it.':`Picker failed: ${errorMessage(e)}`)
    }finally{
      setWsLoading(false)
    }
  }
  const SvW = (nextPath=wsPath,requestSeq=workspaceSaveSeqRef.current)=>{
    if(!agent)return Promise.resolve()
    const normalizedPath=nextPath.trim()
    if(!normalizedPath)return Promise.resolve()
    const agentId=agent.id
    return workspaceSaveQueueRef.current(async()=>{
      if(requestSeq!==workspaceSaveSeqRef.current)return
      if(requestSeq===workspaceSaveSeqRef.current){
        setWsSaving(true)
        setWsStatus('Saving workspace…')
        setAutosavePhase('saving')
        setAutosaveMessage('Saving workspace…')
      }
      try{
        const result=await apiRequest<{ok?:boolean;workspace?:string;error?:string;detail?:string;suggestedWorkspace?:string|null}>('/api/party/workspace',{method:'POST',timeoutMs:90000,body:{agentId,workspace:normalizedPath}})
        if(result.ok&&result.data.ok){
          const d=result.data
          const finalPath=d.workspace||normalizedPath
          updateAgentMeta(agentId,{workspace:finalPath})
          if(requestSeq===workspaceSaveSeqRef.current){
            setWsPath(finalPath)
            setWsStatus(`Saved: ${finalPath}`)
            setAutosavePhase('saved')
            setAutosaveMessage('All changes saved')
          }
        }else if(result.ok&&result.data.suggestedWorkspace){
          const d=result.data
          const suggestedWorkspace=d.suggestedWorkspace||''
          if(requestSeq===workspaceSaveSeqRef.current){
            setAutosavePhase('error')
            setAutosaveMessage('Workspace was not saved')
            setWsPath(suggestedWorkspace)
            setWsStatus(`${d.error||d.detail||'Failed.'} Suggested: ${suggestedWorkspace}`)
          }
        }else if(result.ok){
          if(requestSeq===workspaceSaveSeqRef.current){
            setWsStatus(result.data.error||result.data.detail||'Autosave failed.')
            setAutosavePhase('error')
            setAutosaveMessage('Workspace autosave failed')
          }
        }else if(requestSeq===workspaceSaveSeqRef.current){
          const message=result.error.code==='timeout'?'Workspace autosave timed out. Pause, then change the path to retry.':`Workspace autosave failed: ${apiErrorMessage(result.error)}`
          setWsStatus(message)
          setAutosavePhase('error')
          setAutosaveMessage(message)
        }
      }catch(e){
        if(requestSeq===workspaceSaveSeqRef.current){
          const message=isAbortError(e)?'Workspace autosave timed out. Change the path to retry.':isFetchNetworkError(e)?'Workspace autosave could not reach the backend. It will retry after the next change.':`Workspace autosave failed: ${errorMessage(e)}`
          setWsStatus(message)
          setAutosavePhase('error')
          setAutosaveMessage(message)
        }
      }finally{
        if(requestSeq===workspaceSaveSeqRef.current)setWsSaving(false)
      }
    })
  }
  const scheduleWorkspaceAutosave = (nextPath:string)=>{
    const requestSeq=++workspaceSaveSeqRef.current
    if(workspaceSaveTimerRef.current)window.clearTimeout(workspaceSaveTimerRef.current)
    if(!nextPath.trim()){
      workspaceSaveTimerRef.current=null
      setWsSaving(false)
      setWsStatus('Enter a directory to change the workspace.')
      setAutosavePhase('saved')
      setAutosaveMessage('')
      return
    }
    setWsStatus('Waiting to save…')
    setAutosavePhase('saving')
    setAutosaveMessage('Waiting to save workspace…')
    workspaceSaveTimerRef.current=window.setTimeout(()=>{
      workspaceSaveTimerRef.current=null
      void SvW(nextPath,requestSeq)
    },800)
  }

  type AvatarPickerPayload = { ok?:boolean; sessionId?:string; status?:string; path?:string|null; sourcePath?:string|null; avatar?:string|null; previewUrl?:string|null; error?:string; detail?:string }
  const applyPickedPortrait = useCallback((payload:AvatarPickerPayload)=>{
    if(!agent)return false
    const storedAvatar=(payload.avatar||payload.path||'').trim()
    const rawPreview=(payload.previewUrl||'').trim()
    const preview=rawPreview ? apiUrl(rawPreview) : (storedAvatar?apiUrl(`/api/party/avatar/${agent.id}?v=${Date.now()}`):'')
    if(!storedAvatar&&!preview)return false
    setPortraitDraft(storedAvatar||preview)
    setPortraitPreviewSrc(preview||storedAvatar)
    setPortraitPreviewFailed(false)
    if(storedAvatar){
      PM({portrait:storedAvatar})
    }else{
      updateAgentMeta(agent.id,{portrait:preview})
      agentConfigCache.delete(agent.id)
      setAutosavePhase('saved')
      setAutosaveMessage('All changes saved')
    }
    setPortraitStatus('Updated.')
    return true
  },[PM,agent,updateAgentMeta])
  const UploadPortraitFile = async (file:File)=>{
    if(!agent)return
    if(!isSupportedPortraitFile(file)){
      setPortraitStatus('Choose an image file.')
      return
    }
    const localPreview = URL.createObjectURL(file)
    setPortraitPicking(true)
    setPortraitPreviewSrc(localPreview)
    setPortraitPreviewFailed(false)
    setPortraitStatus('Uploading image...')
    try{
      const result=await apiRequest<AvatarPickerPayload>(`/api/party/avatar-upload/${encodeURIComponent(agent.id)}?filename=${encodeURIComponent(file.name||'avatar')}`,{
        method:'POST',
        timeoutMs:90000,
        headers:{'Content-Type':file.type||'application/octet-stream'},
        body:file,
      })
      if(!result.ok){
        if(result.error.code==='timeout')throw new Error('Avatar upload timed out. Try a smaller image or try again.')
        if(result.error.code==='network_error')throw new Error('Avatar upload failed before the server responded. Restart the backend if this repeats.')
        throw new Error(apiErrorMessage(result.error))
      }
      if(!applyPickedPortrait(result.data)){
        throw new Error('Avatar upload finished but no preview was returned.')
      }
    }catch(e){
      setPortraitPreviewSrc('')
      const message=errorMessage(e)
      setPortraitStatus(isAbortError(e)?'Avatar upload timed out. Try a smaller image or try again.':isFetchNetworkError(e)?'Avatar upload failed before the server responded. Restart the backend if this repeats.':message.startsWith('Avatar upload')?message:`Upload failed: ${message}`)
    }finally{
      setPortraitPicking(false)
      window.setTimeout(()=>URL.revokeObjectURL(localPreview),30000)
    }
  }
  const CommitPortraitDraft = useCallback(async (draftValue=portraitDraft)=>{
    if(!agent)return
    const next=draftValue.trim()
    setPortraitPreviewFailed(false)
    if(!next){
      setPortraitStatus('')
      return
    }
    const localPath=localPortraitPathFromInput(next)
    if(localPath){
      setPortraitPicking(true)
      setPortraitStatus('Importing image...')
      try{
        const result=await apiRequest<AvatarPickerPayload>(`/api/party/avatar-path/${encodeURIComponent(agent.id)}`,{
          method:'POST',
          timeoutMs:90000,
          body:{path:localPath},
        })
        if(!result.ok){
          if(result.error.code==='timeout')throw new Error('Avatar import timed out. Try Browse or a smaller image.')
          if(result.error.code==='network_error')throw new Error('Avatar import failed before the server responded. Restart the backend if this repeats.')
          throw new Error(apiErrorMessage(result.error))
        }
        if(!applyPickedPortrait(result.data)){
          throw new Error('Avatar import finished but no preview was returned.')
        }
      }catch(e){
        const message=errorMessage(e)
        setPortraitStatus(message.startsWith('Avatar import')?message:`Import failed: ${message}`)
      }finally{
        setPortraitPicking(false)
      }
      return
    }
    PM({portrait:next})
    setPortraitStatus('Updated.')
  },[PM,agent,applyPickedPortrait,portraitDraft])
  const SchedulePortraitAutosave = (next:string)=>{
    if(portraitSaveTimerRef.current)window.clearTimeout(portraitSaveTimerRef.current)
    if(!next.trim())return
    setAutosavePhase('saving')
    setAutosaveMessage('Waiting to save portrait…')
    portraitSaveTimerRef.current=window.setTimeout(()=>{
      portraitSaveTimerRef.current=null
      void CommitPortraitDraft(next)
    },800)
  }
  const PickPortrait = ()=>{
    if(!agent||portraitPicking)return
    setPortraitStatus('')
    portraitRef.current?.click()
  }
  const SetDefaultInboundAgent = async ()=>{
    if(!agent||defaultAgentSaving)return
    setDefaultAgentSaving(true)
    setDefaultAgentStatus('Saving message routing...')
    try{
      await flushPendingConfigPatch()
      const result=await apiRequest<{ok?:boolean;agentId?:string;channels?:string[]}>(
        '/api/party/default-agent',
        {method:'POST',timeoutMs:30_000,body:{agentId:agent.id,channels:['telegram']}},
      )
      if(!result.ok||!result.data.ok)throw new Error(result.ok?'Could not save default message routing.':apiErrorMessage(result.error))
      await useNexusStore.getState().syncPartyOverview()
      setDefaultAgentStatus('Saved. New unbound messages and Telegram DMs will come here.')
    }catch(error){
      setDefaultAgentStatus(`Could not save: ${errorMessage(error)}`)
    }finally{
      setDefaultAgentSaving(false)
    }
  }

  const LdSharedSkills = useCallback(async (agentId:string,force=false)=>{
    const seq=++skillsLoadSeqRef.current
    const cached=skillsCache.get(agentId)
    if(!force&&cached&&cached.expiresAt>Date.now()){
      setSharedSkillsLoading(false)
      setInstalledSkills(cached.value)
      return
    }
    setSharedSkillsLoading(true)
    try {
      const result = await apiRequest<{shared?:AgentSkillEntry[]; agent?:AgentSkillEntry[]}>(`/api/skills/library?agentId=${encodeURIComponent(agentId)}${force?'&refresh=1':''}`, {
        cache: force ? 'no-store' : 'default',
        timeoutMs: 20_000,
      })
      if(seq!==skillsLoadSeqRef.current)return
      if (result.ok) {
        const d = result.data
        const next=mergeSkillEntries(d.shared, d.agent)
        skillsCache.set(agentId,{expiresAt:Date.now()+EDITOR_CONFIG_CACHE_MS,value:next})
        setInstalledSkills(next)
      }
      else setClawHubError(apiErrorMessage(result.error))
    } catch(e) {
      if(seq===skillsLoadSeqRef.current)setClawHubError(`Could not load shared skills: ${String(e)}`)
    } finally {
      if(seq===skillsLoadSeqRef.current)setSharedSkillsLoading(false)
    }
  },[])

  const SearchClawHub = useCallback(async ()=>{
    if (skillSearch.current) return
    const q = clawHubQuery.trim()
    if(!q){setClawHubError('Enter a ClawHub search term.');return}
    const controller = new AbortController()
    skillSearch.current = controller
    setClawHubSearching(true);setClawHubError('');setClawHubStatus('')
    try {
      const result = await apiRequest<ClawHubSearchPayload>(`/api/skills/clawhub/search?q=${encodeURIComponent(q)}&limit=8`, { timeoutMs: 90_000, signal: controller.signal })
      if (controller.signal.aborted) return
      if(!result.ok){setClawHubError(apiErrorMessage(result.error));return}
      const d = result.data
      setClawHubResults(d.results||[])
      setClawHubStatus((d.results||[]).length?`Found ${(d.results||[]).length} skills.`:'No ClawHub skills matched that search.')
    } catch(e) {
      if (!controller.signal.aborted) setClawHubError(`ClawHub search failed: ${String(e)}`)
    } finally {
      if (skillSearch.current === controller) {
        skillSearch.current = null
        setClawHubSearching(false)
      }
    }
  },[clawHubQuery])

  const InstallClawHub = useCallback(async (skill:ClawHubSkillResult)=>{
    if(!agent)return
    const revision = skillContext.current
    const skillRef = clawHubSkillReference(skill)
    setClawHubInstalling(skillRef);setClawHubError('');setClawHubStatus('')
    try {
      const installRequest = (confirmation?: { confirmationId: string }) => apiRequest<ClawHubInstallPayload>('/api/skills/clawhub/install',{method:'POST',timeoutMs:420_000,body:{
        skillRef,
        ...(skill.version ? { version: skill.version } : {}),
        ...(confirmation ? { confirmReview: true, confirmationId: confirmation.confirmationId } : {}),
      }})
      let result = await installRequest()
      if (!result.ok && revision !== skillContext.current) return
      if(!result.ok && result.error.code === 'skill_install_confirmation_required'){
        const confirmation = parseClawHubInstallConfirmation(result.error.detail)
        if(!confirmation || !window.confirm(clawHubInstallConfirmationPrompt(confirmation))){
          setClawHubStatus('Install canceled; the ClawHub review was not acknowledged.')
          return
        }
        result = await installRequest(confirmation)
      }
      if (result.ok) skillsCache.clear()
      if (revision !== skillContext.current) return
      if(!result.ok){setClawHubError(apiErrorMessage(result.error));return}
      const d = result.data
      setClawHubStatus(d.alreadyInstalled?`${skill.displayName||skill.slug} is already installed.`:`Installed ${d.skill?.name||skill.displayName||skill.slug} to the shared OpenClaw skills folder.`)
      if (d.quarantined?.length) setClawHubError('Integrity checks quarantined ' + d.quarantined.join(', ') + '. Review the skill library.')
      await LdSharedSkills(agent.id,true)
    } catch(e) {
      if (revision === skillContext.current) setClawHubError(`ClawHub install failed: ${String(e)}`)
    } finally {
      setClawHubInstalling('')
    }
  },[agent,LdSharedSkills])

  const UpdateClawHub = useCallback(async (skill:ClawHubSkillResult)=>{
    if(!agent)return
    const revision = skillContext.current
    const skillRef = clawHubSkillReference(skill)
    setClawHubUpdating(skillRef);setClawHubError('');setClawHubStatus('')
    try {
      const updateRequest = (confirmation?: { confirmationId: string }) => apiRequest<ClawHubInstallPayload>('/api/skills/clawhub/update',{method:'POST',timeoutMs:240_000,body:{
        skillRef,
        ...(confirmation ? { confirmReview: true, confirmationId: confirmation.confirmationId } : {}),
      }})
      let result = await updateRequest()
      if (!result.ok && revision !== skillContext.current) return
      if(!result.ok && result.error.code === 'skill_install_confirmation_required'){
        const confirmation = parseClawHubInstallConfirmation(result.error.detail)
        if(!confirmation || !window.confirm(clawHubInstallConfirmationPrompt(confirmation))){
          setClawHubStatus('Update canceled; the ClawHub review was not acknowledged.')
          return
        }
        result = await updateRequest(confirmation)
      }
      if (result.ok) skillsCache.clear()
      if (revision !== skillContext.current) return
      if(!result.ok){setClawHubError(apiErrorMessage(result.error));return}
      const d = result.data
      setClawHubStatus(`Updated ${d.skill?.name||skill.displayName||skill.slug}.`)
      if (d.quarantined?.length) setClawHubError('Integrity checks quarantined ' + d.quarantined.join(', ') + '. Review the skill library.')
      await LdSharedSkills(agent.id,true)
    } catch(e) {
      if (revision === skillContext.current) setClawHubError(`ClawHub update failed: ${String(e)}`)
    } finally {
      setClawHubUpdating('')
    }
  },[agent,LdSharedSkills])

  const ToggleInstalledSkill = useCallback((skill:AgentSkillEntry,on:boolean)=>{
    if(!agent)return
    const currentAgent = useNexusStore.getState().agents.find((entry)=>entry.id===agent.id) || agent
    const current = new Set(currentAgent.unlockedSkills || [])
    if(on) current.add(skill.id)
    else current.delete(skill.id)
    const next = installedSkills.filter((entry)=>current.has(entry.id)).map((entry)=>entry.id)
    setAgentEnabledSkills(agent.id, installedSkills, next)
  },[agent,installedSkills,setAgentEnabledSkills])

  const cancelResourceLoads = useCallback(()=>{
    fileListSeqRef.current++
    fileContentSeqRef.current++
    setRfiles([])
    setRcontentLoading(false)
    setLoadedResource('')
  },[])
  const LdF = useCallback(async ()=>{
    const agentId=agent?.id
    if(!agentId)return
    const seq=++fileListSeqRef.current
    setRloading(true);setRstatus('');setResourceLoadError(false)
    try{
      const result=await apiRequest<AgentResourceListPayload>(`/api/party/resources/${encodeURIComponent(agentId)}`,{timeoutMs:15000})
      if(seq!==fileListSeqRef.current)return
      if(result.ok&&Array.isArray(result.data?.files)&&result.data.files.every(file=>typeof file==='string'&&file.trim())){
        const files=[...new Set(result.data.files)]
        setRfiles(files)
        setRfile(current=>files.includes(current)?current:files[0]||'')
        if(!files.length){setRcontent('');setLoadedResource('')}
      }else{
        setRfiles([]);setResourceLoadError(true)
        setRstatus(result.ok?'Could not load files.':apiErrorMessage(result.error))
      }
    }catch(e){
      if(seq===fileListSeqRef.current){
        setRfiles([]);setResourceLoadError(true)
        setRstatus(isAbortError(e)?'File list timed out. Try Reload.':`Could not load files: ${errorMessage(e)}`)
      }
    }finally{
      if(seq===fileListSeqRef.current)setRloading(false)
    }
  },[agent?.id])
  const LdFC = useCallback(async (f:string)=>{
    const agentId=agent?.id
    if(!agentId||!f||resourceDirtyRef.current)return
    const seq=++fileContentSeqRef.current
    setLoadedResource('');setResourceLoadError(false)
    setRcontentLoading(true);setRstatus('')
    try{
      const result=await apiRequest<AgentResourceContentPayload>(`/api/party/resources/${encodeURIComponent(agentId)}/${encodeURIComponent(f)}`,{timeoutMs:15000})
      if(seq!==fileContentSeqRef.current)return
      if(!result.ok)throw new Error(apiErrorMessage(result.error)||`Could not load ${f}.`)
      if(typeof result.data?.content!=='string'||!result.data.revision)throw new Error('Missing file content or revision. Try Reload.')
      const key=`${agentId}/${f}`
      resourceRevisionsRef.current.set(key,result.data.revision)
      setRcontent(result.data.content)
      setResourceConflict(null)
      setLoadedResource(key)
    }catch(e){
      if(seq===fileContentSeqRef.current){
        setResourceLoadError(true)
        setRcontent('')
        setRstatus(isAbortError(e)?`${f} timed out. Try Reload.`:`Could not load ${f}: ${errorMessage(e)}`)
      }
    }finally{
      if(seq===fileContentSeqRef.current)setRcontentLoading(false)
    }
  },[agent?.id])
  const SvF = (content=rcontent,file=rfile):Promise<boolean>=>{
    const savingAgentId=agent?.id
    if(!savingAgentId||!file)return Promise.resolve(false)
    const requestSequence=fileContentSeqRef.current
    const editVersion=resourceEditVersionRef.current
    const coordinate=`${savingAgentId}/${file}`
    return resourceSaveQueueRef.current(async ()=>{
      const isCurrent=()=>requestSequence===fileContentSeqRef.current
      if(!isCurrent()||editVersion!==resourceEditVersionRef.current)return false
      if(!resourceDirtyRef.current)return true
      if(!resourceRevisionsRef.current.get(coordinate)||loadedResource!==coordinate)return false
      setRsaving(true);setRstatus(`Saving ${file}…`);setAutosavePhase('saving');setAutosaveMessage(`Saving ${file}…`)
      try{
        const result=await apiRequest<AgentResourceSavePayload>(`/api/party/resources/${encodeURIComponent(savingAgentId)}/${encodeURIComponent(file)}`,{method:'PUT',timeoutMs:20000,body:{content,expectedRevision:resourceRevisionsRef.current.get(coordinate)}})
        if(result.ok){
          if(!result.data?.revision)throw new Error('The saved file revision is missing.')
          resourceRevisionsRef.current.set(coordinate,result.data.revision)
          if(!isCurrent()||editVersion!==resourceEditVersionRef.current)return false
          resourceDirtyRef.current=false
          setResourceConflict(null);setRstatus(`${file} saved.`);setAutosavePhase('saved');setAutosaveMessage('All changes saved')
          return true
        }
        if(result.status===409){
          const current=await apiRequest<AgentResourceContentPayload>(`/api/party/resources/${encodeURIComponent(savingAgentId)}/${encodeURIComponent(file)}`,{timeoutMs:15000})
          if(current.ok&&isCurrent()&&typeof current.data?.content==='string'&&current.data.revision){
            if(resourceSaveTimerRef.current)window.clearTimeout(resourceSaveTimerRef.current)
            resourceSaveTimerRef.current=null
            resourceEditVersionRef.current++
            setResourceConflict(current.data)
          }
        }
        if(isCurrent()){
          const message=apiErrorMessage(result.error)
          setRstatus(`Autosave failed: ${message}`);setAutosavePhase('error');setAutosaveMessage(`${file} autosave failed: ${message}`)
        }
        return false
      }catch(e){
        if(isCurrent()){const message=errorMessage(e);setRstatus(`Autosave failed: ${message}`);setAutosavePhase('error');setAutosaveMessage(`${file} autosave failed: ${message}`)}
        return false
      }finally{if(isCurrent())setRsaving(false)}
    })
  }
  const ScheduleResourceAutosave = (content:string)=>{
    resourceDirtyRef.current=true
    resourceEditVersionRef.current+=1
    if(resourceConflict){setRstatus('Resolve the file conflict below before autosave can continue.');return}
    if(resourceSaveTimerRef.current)window.clearTimeout(resourceSaveTimerRef.current)
    setRstatus('Waiting to save…')
    setAutosavePhase('saving')
    setAutosaveMessage(`Waiting to save ${rfile}…`)
    const file=rfile
    resourceSaveTimerRef.current=window.setTimeout(()=>{
      resourceSaveTimerRef.current=null
      void SvF(content,file)
    },800)
  }
  const flushResource = async ()=>{
    if(resourceConflict)return false
    if(resourceSaveTimerRef.current){window.clearTimeout(resourceSaveTimerRef.current);resourceSaveTimerRef.current=null}
    return !resourceDirtyRef.current || (await SvF(rcontent,rfile) && !resourceDirtyRef.current)
  }
  const SelectResourceFile = async (file:string)=>{
    if(file===rfile||!(await flushResource()))return
    fileContentSeqRef.current++
    setLoadedResource('')
    setRcontent('')
    setRfile(file)
  }
  const RetireAgent = useCallback(async ()=>{
    if(!agent||retiring)return
    if(configPatchTimerRef.current){
      window.clearTimeout(configPatchTimerRef.current)
      configPatchTimerRef.current=null
    }
    configPatchRef.current=null
    configPatchAgentIdRef.current=''
    setRetiring(true)
    setRstatus('Retiring agent...')
    try{
      await retireAgent(agent.id)
      agentConfigCache.delete(agent.id)
      skillsCache.delete(agent.id)
      setRetireConfirmOpen(false)
    }catch(e){
      setRstatus(`Retire failed: ${errorMessage(e)}`)
      setRetiring(false)
    }
  },[agent,retireAgent,retiring])
  useEffect(()=>{
    const currentAgent=useNexusStore.getState().agents.find((a)=>a.id===editingAgentId)??null
    if(!isOpen||!currentAgent)return
    const runtimePolicy=currentAgent.runtimePolicy
    const think=runtimePolicy?.thinkingDefault||'off'
    const timeoutSeconds=Math.max(7200, runtimePolicy?.timeoutSeconds||7200)
    setAutomation(undefined)
    setPsStatus('')
    setNameDraft(currentAgent.name)
    setRoleDraft(currentAgent.role)
    setClassDraft(currentAgent.className)
    setLevelDraft(String(currentAgent.level))
    setPortraitDraft(currentAgent.portrait||'')
    setPortraitPreviewSrc('')
    setPortraitPreviewFailed(false)
    setPortraitStatus('')
    setPortraitPicking(false)
    setDefaultAgentStatus('')
    setDefaultAgentSaving(false)
    setAutosavePhase('saved')
    setAutosaveMessage('')
    setTick(currentAgent.heartbeat.tickIntervalMs)
    setIdle(currentAgent.heartbeat.idleTimeoutMs)
    setCont(currentAgent.heartbeat.continuous)
    setRec(currentAgent.heartbeat.recoveryMode)
    heartbeatDraftRef.current=null
    heartbeatCommitRef.current=currentAgent.heartbeat
    setPrimary(currentAgent.model?.primary||'')
    setFallbacks(currentAgent.model?.fallbacks||[])
    setThinkingOn(think!=='off')
    setThinkingLevel(think==='off'?'minimal':think)
    setRuntimeTimeoutSeconds(timeoutSeconds)
    runtimeCommitRef.current=runtimePolicy||{thinkingDefault:think,timeoutSeconds,parallelPreferred:true,fastModeDefault:'auto'}
    setMsStatus('')
    folderLoadSeqRef.current++
    skillsLoadSeqRef.current++
    setWsLoading(false)
    setSharedSkillsLoading(false)
    setWsPath(currentAgent.workspace||'')
    setWsStatus('')
    setWsFolders([])
    cancelResourceLoads()
    resourceEditVersionRef.current++
    if(resourceSaveTimerRef.current)window.clearTimeout(resourceSaveTimerRef.current)
    resourceSaveTimerRef.current=null
    setRsaving(false)
    setResourceLoadError(false)
    setRfile('SOUL.md')
    setRcontent('')
    setRstatus('')
    setResourceConflict(null)
    resourceDirtyRef.current=false
    setRloading(false)
    setRetireConfirmOpen(false)
    setRetiring(false)
    setTab(requestedEditorTab)
    setSk('')
    setSkFilter('all')
    setInstalledSkills([])
    setClawHubStatus('')
    setClawHubError('')
    skillSearch.current?.abort()
    skillSearch.current=null
    setClawHubSearching(false)
    setClawHubResults([])
    dirtyConfigSectionsRef.current.clear()
    pendingModelSaveRef.current=null
    if (modelSaveTimerRef.current) window.clearTimeout(modelSaveTimerRef.current)
    modelSaveTimerRef.current = null
    setMs(false)
    dismissedProvider.current=''
    setAuthModalProvider(null)
    modelSaveSeqRef.current++
    modelSaveInFlightRef.current=null
    configLoadSeqRef.current += 1
    authRefreshKeyRef.current = ''
  },[isOpen,editingAgentId,requestedEditorTab,editorOpenRequest,cancelResourceLoads])
  useEffect(()=>{
    if(!isOpen||!automniaCreditsOnlyRoute)return
    const normalizedPrimary=isAllowedAutomniaHostedModel(primary, entitlement.automniaFrontierAllowed)?primary:AUTOMNIA_DEFAULT_MODEL_ID
    const normalizedFallbacks=fallbacks.filter((modelId)=>isAllowedAutomniaHostedModel(modelId, entitlement.automniaFrontierAllowed)&&modelId!==normalizedPrimary)
    if(normalizedPrimary!==primary)setPrimary(normalizedPrimary)
    if(normalizedFallbacks.length!==fallbacks.length)setFallbacks(normalizedFallbacks)
  },[isOpen,automniaCreditsOnlyRoute,entitlement.automniaFrontierAllowed,primary,fallbacks])
  useEffect(()=>{
    if(!isOpen||automniaCreditsOnlyRoute||entitlement.automniaFrontierAllowed)return
    const normalizedPrimary=isAutomniaPaidTierModel(primary)?AUTOMNIA_DEFAULT_MODEL_ID:primary
    const normalizedFallbacks=fallbacks.filter((modelId)=>!isAutomniaPaidTierModel(modelId))
    if(normalizedPrimary!==primary)setPrimary(normalizedPrimary)
    if(normalizedFallbacks.length!==fallbacks.length)setFallbacks(normalizedFallbacks)
  },[isOpen,automniaCreditsOnlyRoute,entitlement.automniaFrontierAllowed,primary,fallbacks])
  useEffect(()=>{if(isOpen&&agent?.id&&(tab==='model'||tab==='heartbeat'||tab==='policy'))void LdP(tab==='policy')},[isOpen,agent?.id,tab,LdP])
  useEffect(()=>{if(isOpen&&tab==='model'){void LdM();void LdAuth()}},[isOpen,tab,LdM,LdAuth])
  useEffect(()=>{
    if(!isOpen||tab!=='model'||!primary||!selectedPrimaryProviderForAuthRefresh)return
    if(!selectedPrimaryAuthForRefresh?.oauth?.supported||selectedPrimaryAuthForRefresh.configured)return
    const key=`${selectedPrimaryProviderForAuthRefresh}:${primary}`
    if(authRefreshKeyRef.current===key)return
    authRefreshKeyRef.current=key
    void LdAuth(true).then((next)=>{
      const refreshedStatus=effectiveAuthStatusForProvider(next,selectedPrimaryProviderForAuthRefresh)
      if(refreshedStatus&&!refreshedStatus.configured)setAuthModalProvider(refreshedStatus)
    })
  },[isOpen,tab,primary,selectedPrimaryProviderForAuthRefresh,selectedPrimaryAuthForRefresh?.configured,selectedPrimaryAuthForRefresh?.oauth?.supported,LdAuth])
  useEffect(()=>{if(isOpen&&agent?.id&&tab==='workspace')void LdW()},[isOpen,agent?.id,tab,LdW])
  useEffect(()=>{
    if(!isOpen||!agent?.id||tab!=='files')return
    void LdF()
    return cancelResourceLoads
  },[isOpen,agent?.id,tab,LdF,cancelResourceLoads])
  useEffect(()=>{
    if(isOpen&&editingAgentId&&tab==='files'&&rfile&&rfiles.includes(rfile)&&!rloading)void LdFC(rfile)
  },[isOpen,editingAgentId,tab,rfile,rfiles,rloading,LdFC])
  useEffect(()=>{if(isOpen&&agent?.id&&tab==='skills')void LdSharedSkills(agent.id)},[isOpen,agent?.id,tab,LdSharedSkills])
  useEffect(()=>{setPortraitPreviewFailed(false)},[pSrc])
  useEffect(()=>()=>{void flushPendingConfigPatch().catch(()=>{})},[flushPendingConfigPatch])
  useEffect(()=>{
    if(typeof window.matchMedia !== 'function')return
    const media=window.matchMedia(EDITOR_COMPACT_QUERY)
    const sync=()=>setWideEditorTabs(!media.matches)
    sync()
    media.addEventListener('change',sync)
    return ()=>media.removeEventListener('change',sync)
  },[])
  useEffect(()=>{if(editorBodyRef.current)editorBodyRef.current.scrollTop=0},[tab])
  useEffect(()=>{
    if(!isOpen || wideEditorTabs)return
    editorTabsRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({block:'nearest',inline:'nearest'})
  },[isOpen,tab,wideEditorTabs])

  useDialogFocus({ open: isOpen && Boolean(agent), rootRef: dialogRootRef, panelRef: dialogPanelRef, onClose: () => { void closeWithHeartbeatFlush() } })
  useDialogFocus({ open: retireConfirmOpen, rootRef: retireRootRef, panelRef: retirePanelRef, onClose: () => setRetireConfirmOpen(false), preventClose: retiring })

  if(!agent)return null

  const heartbeatSaveStatus = agentConfigSaveStatus?.heartbeat
  const runtimeSaveStatus = agentConfigSaveStatus?.runtime
  const heartbeatSaveStatusClass = heartbeatSaveStatus?.phase === 'failed'
    ? 'text-red-300'
    : heartbeatSaveStatus?.phase === 'saving'
    ? 'text-amber-300/80'
    : 'text-emerald-400/70'
  const heartbeatSaveStatusText = heartbeatSaveStatus?.phase === 'saved'
    ? 'Saved to backend.'
    : heartbeatSaveStatus?.message || ''
  const runtimeStoreStatusText = runtimeSaveStatus?.phase === 'failed' || runtimeSaveStatus?.phase === 'saving'
    ? runtimeSaveStatus.message
    : ''
  const backendSaveEntries = Object.values(agentConfigSaveStatus || {})
  const backendFailure = backendSaveEntries.find((entry) => entry?.phase === 'failed')
  const backendSaving = backendSaveEntries.find((entry) => entry?.phase === 'saving')
  const effectiveAutosavePhase:EditorAutosavePhase = backendFailure ? 'error' : backendSaving || autosavePhase === 'saving' ? 'saving' : autosavePhase
  const effectiveAutosaveMessage = backendFailure?.message || backendSaving?.message || autosaveMessage
  const usesHostedCredits = entitlement.isHosted
  const providerFirst = routePresentation.providerFirst

  return createPortal(
    <>
      {isOpen&&(
        <div ref={dialogRootRef} data-dui-overlay="agent-editor" data-windows={IS_WINDOWS_CLIENT?'true':'false'} className={`fixed inset-0 z-50 grid place-items-center p-3 ${IS_WINDOWS_CLIENT?'bg-[#030712]/96':'bg-[#030712]/90 backdrop-blur-xl'}`}>
          <div ref={dialogPanelRef} role="dialog" aria-modal="true" aria-labelledby={`${dialogId}-title`} tabIndex={-1} data-dui-modal="agent-editor" data-windows={IS_WINDOWS_CLIENT?'true':'false'} className="agent-settings-refresh dy-surface-enter flex max-h-[78vh] w-full max-w-[720px] flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-gradient-to-b from-[#0b1120] to-[#060b12] shadow-2xl shadow-black/50">

            {/* HEADER */}
            <div data-editor-header className="shrink-0 border-b border-white/[0.06] bg-white/[0.015] px-5 py-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div data-editor-avatar className="relative h-12 w-12 overflow-hidden rounded-full ring-2 ring-white/10">
                    {showPortraitPreview?<img src={pSrc} alt="" className="h-full w-full object-cover" onError={()=>setPortraitPreviewFailed(true)}/>:<div className="flex h-full w-full items-center justify-center bg-white/[0.03] text-lg font-black text-slate-600">{agent.name.charAt(0)}</div>}
                    <div className="pointer-events-none absolute inset-0 rounded-full bg-gradient-to-b from-white/10 to-transparent"/>
                  </div>
                  <div className="min-w-0">
                    <p data-editor-eyebrow>Agent settings</p>
                    <h2 id={`${dialogId}-title`} className="text-sm font-extrabold text-white tracking-tight">{agent.name}</h2>
                    <details className="mt-1 text-xs text-slate-400">
                      <summary className="cursor-pointer rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300">Agent details</summary>
                      <dl className="mt-2 grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
                        <dt>ID</dt><dd className="select-all break-all font-mono text-slate-200">{agent.id}</dd>
                        <dt>Level</dt><dd className="tabular-nums">{agent.level}</dd>
                        <dt>Rarity</dt><dd className="capitalize">{agent.rarity}</dd>
                      </dl>
                    </details>
                  </div>
                </div>
                <div data-editor-header-actions>
                  <span data-editor-autosave="global" data-phase={effectiveAutosavePhase} role={effectiveAutosavePhase==='error'?'alert':'status'} aria-live="polite" title={effectiveAutosaveMessage || 'Changes save automatically'}><i aria-hidden="true" /><span>{effectiveAutosaveMessage || 'Changes save automatically'}</span></span>
                  <button type="button" data-editor-action="done" onClick={()=>void closeWithHeartbeatFlush()} title="Close agent settings after pending autosaves finish" aria-label="Close agent settings" className="rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 text-[9px] font-bold uppercase tracking-[0.14em] text-slate-400 transition hover:border-white/20 hover:text-white">Done</button>
                </div>
              </div>
            </div>

            <div data-editor-layout>
              <aside data-editor-navigation>
                <p data-editor-nav-heading>Settings</p>
                <div ref={editorTabsRef} data-editor-tabs role="tablist" aria-label="Agent settings" aria-orientation={wideEditorTabs?'vertical':'horizontal'}>
                  {EDITOR_TABS.map((t)=>{
                    const Icon=EDITOR_TAB_ICON[t]
                    return <button type="button" key={t} role="tab" id={`${dialogId}-tab-${t}`} aria-controls={`${dialogId}-panel`} aria-selected={tab===t} tabIndex={tab===t?0:-1} onKeyDown={(event)=>navigateTabList(event, EDITOR_TABS, t, changeEditorTab)} data-editor-tab data-active={tab===t?'true':'false'} onClick={()=>changeEditorTab(t)} title={EDITOR_TAB_HELP[t]} aria-label={EDITOR_TAB_LABEL[t]}>
                      <Icon size={19} weight={tab===t?'fill':'regular'} aria-hidden="true" />
                      <span data-editor-tab-copy><strong>{EDITOR_TAB_LABEL[t]}</strong><small>{EDITOR_TAB_DETAIL[t]}</small></span>
                    </button>
                  })}
                </div>
              </aside>

            {/* BODY */}
            <div ref={editorBodyRef} data-editor-body role="tabpanel" id={`${dialogId}-panel`} aria-labelledby={`${dialogId}-tab-${tab}`} tabIndex={0} className="flex-1 overflow-auto p-4">
              <div key={tab} data-editor-content className="mx-auto max-w-md">
                <div data-editor-section-heading>
                  <h3>{EDITOR_TAB_LABEL[tab]}</h3>
                  <p>{EDITOR_TAB_HELP[tab]}</p>
                </div>
                {/* PROFILE */}
                {tab==='profile'&&(
                  <div data-editor-panel="profile" className="space-y-4">
                    <NuanceSettings key={agent.id} id={agent.id} className={agent.className} />
                    <div data-editor-card="portrait" className="flex items-center gap-4">
                      <button type="button" data-editor-portrait onClick={()=>void PickPortrait()} disabled={portraitPicking} title="Upload a new portrait image" aria-label="Upload a new portrait image" className="group relative h-32 w-32 shrink-0 overflow-hidden rounded-full ring-2 ring-white/15 transition hover:ring-cyan-400/40 disabled:opacity-60">
                        {showPortraitPreview?<img src={pSrc} alt="" className="h-full w-full object-cover" onError={()=>setPortraitPreviewFailed(true)}/>:<AvatarFallback name={agent.name} large />}
                        <div className="absolute inset-0 flex items-end justify-center rounded-full bg-gradient-to-t from-black/70 to-transparent opacity-0 transition group-hover:opacity-100"><span className="pb-1.5 text-[9px] font-bold text-white">Change</span></div>
                      </button>
                      <input ref={portraitRef} type="file" accept="image/*" className="hidden" onChange={(e)=>{const f=e.target.files?.[0];e.currentTarget.value='';if(f)void UploadPortraitFile(f)}}/>
                      <div className="min-w-0 flex-1 space-y-2">
                        <label htmlFor={`${dialogId}-portrait`}>Profile image</label>
                        <p data-editor-field-help>Upload an image or enter an image URL or path.</p>
                        <input id={`${dialogId}-portrait`} type="text" value={portraitDraft} onChange={(e)=>{const next=e.target.value;setPortraitDraft(next);setPortraitPreviewSrc('');setPortraitPreviewFailed(false);SchedulePortraitAutosave(next)}} onBlur={()=>{if(portraitSaveTimerRef.current){window.clearTimeout(portraitSaveTimerRef.current);portraitSaveTimerRef.current=null}void CommitPortraitDraft()}} onKeyDown={(e)=>{if(e.key==='Enter')e.currentTarget.blur()}} placeholder="Portrait URL or path" className="w-full rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-[11px] text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-cyan-400/40"/>
                        <div className="flex gap-1.5">
                          <button type="button" onClick={()=>void PickPortrait()} disabled={portraitPicking} title="Choose a portrait image file" className="rounded-md border border-cyan-400/20 bg-cyan-400/[0.05] px-3 py-1.5 text-[9px] font-bold text-cyan-300 hover:bg-cyan-400/[0.1] disabled:opacity-40">{portraitPicking?'Opening...':'Browse'}</button>
                          <button type="button" onClick={()=>{setPortraitDraft('');setPortraitPreviewSrc('');setPortraitPreviewFailed(false);PM({portrait:''});setPortraitStatus('Cleared.')}} title="Remove the current portrait" className="rounded-md border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 text-[9px] font-bold text-slate-400 hover:border-white/20">Clear</button>
                        </div>
                        {portraitStatus&&<p className="text-[9px] text-cyan-400">{portraitStatus}</p>}
                      </div>
                    </div>

                    <div data-editor-card="identity">
                      <div data-editor-card-heading><h3>Identity</h3><p>Define how this agent appears and works.</p></div>
                    <div className="grid gap-2.5 sm:grid-cols-2">
                      {[{l:'Name',v:nameDraft,s:(v:string)=>{setNameDraft(v);if(v.trim())PM({name:v.trim()})},b:()=>commitProfileDraft('name'),p:'Agent name'},
                        {l:'Role',v:roleDraft,s:(v:string)=>{setRoleDraft(v);PM({role:v.trim()})},b:()=>commitProfileDraft('role'),p:'e.g. Scope Commander'},
                        {l:'Class',v:classDraft,s:(v:string)=>{setClassDraft(v);PM({className:v.trim()})},b:()=>commitProfileDraft('className'),p:'e.g. Strategist'},
                        {l:'Level',v:levelDraft,s:(v:string)=>{setLevelDraft(v);const next=parseInt(v,10);if(next>0&&next<100)PM({level:next})},b:()=>commitProfileDraft('level'),p:'1-99'},
                      ].map((f)=>(
                        <div key={f.l} className="space-y-1">
                          <label htmlFor={`${dialogId}-${f.l}`} className="block text-[9px] font-bold uppercase tracking-[0.12em] text-slate-500">{f.l}</label>
                          <input id={`${dialogId}-${f.l}`} type="text" value={f.v} onChange={(e)=>f.s(e.target.value)} onBlur={f.b} onKeyDown={(e)=>{if(e.key==='Enter')e.currentTarget.blur()}} placeholder={f.p} className="w-full rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-[11px] text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-cyan-400/40"/>
                        </div>
                      ))}
                    </div>
                    <div className="space-y-1">
                      <label htmlFor={`${dialogId}-working-style`} className="block text-[9px] font-bold uppercase tracking-[0.12em] text-slate-500">Working style</label>
                      <select id={`${dialogId}-working-style`} value={agent.behaviorProfile} onChange={(e)=>{const next=e.target.value;if(isOption(next,BEHAVIOR_OPTIONS))PM({behaviorProfile:next})}} className="w-full rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-[11px] text-slate-200 focus:outline-none focus:border-cyan-400/40">
                        <option value="executor">Executor</option><option value="architect">Architect</option><option value="auditor">Auditor</option><option value="researcher">Researcher</option><option value="hybrid">Hybrid</option>
                      </select>
                    </div>
                    </div>
                    <div data-editor-card="inbound-routing" className="rounded-xl border border-cyan-400/15 bg-cyan-400/[0.04] p-3">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <p className="text-[11px] font-extrabold text-cyan-100">Default assistant</p>
                          <p className="mt-0.5 text-[9px] text-slate-400">{agent.isDefault?'Primary assistant for unbound messages; custom routes can still target other agents.':'Choose this agent for unbound messages and Telegram DMs.'}</p>
                        </div>
                        {agent.isDefault ? (
                          <span data-primary-assistant="true" role="status" className="shrink-0 rounded-md border border-emerald-300/25 bg-emerald-400/[0.08] px-2.5 py-1.5 text-[9px] font-bold text-emerald-200">Primary assistant</span>
                        ) : (
                          <button type="button" onClick={()=>void SetDefaultInboundAgent()} disabled={defaultAgentSaving} className="shrink-0 rounded-md border border-cyan-300/25 bg-cyan-400/[0.08] px-2.5 py-1.5 text-[9px] font-bold text-cyan-200 hover:bg-cyan-400/[0.14] disabled:opacity-50">
                            {defaultAgentSaving?'Saving…':'Make default'}
                          </button>
                        )}
                      </div>
                      {defaultAgentStatus&&<p className="mt-2 text-[9px] text-cyan-300">{defaultAgentStatus}</p>}
                    </div>

                  </div>
                )}

                {/* MODEL */}
                {tab==='model'&&(
                  <div data-editor-panel="model" className="space-y-4">
                    <div>
                      {routePresentation.managedRoute && <div data-editor-managed-route className="mb-3 rounded-lg border border-emerald-400/20 bg-emerald-400/[0.05] px-3 py-3">
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-sm font-extrabold text-emerald-100">Automnia</span>
                          <span className="rounded-full border border-emerald-300/25 bg-emerald-300/[0.08] px-2 py-1 text-[8px] font-bold uppercase tracking-[0.12em] text-emerald-200">Subscription Relay</span>
                        </div>
                        <p className="mt-2 text-[9px] text-slate-400">{routePresentation.managedRouteDescription}</p>
                      </div>}
                      <AgentModelPicker
                        models={selectableModels}
                        selectedIds={primary ? [primary] : []}
                        fallbackIds={fallbacks}
                        onToggleFallback={(modelId) => {
                          setFallbacks((current) => {
                            const next = current.includes(modelId)
                              ? current.filter((id) => id !== modelId)
                              : [...current, modelId]
                            scheduleModelAutosave(primary, next)
                            return next
                          })
                        }}
                        disabled={modelsLoading}
                        loading={modelsLoading}
                        providerAuthStatusFor={(provider) => authForProvider(provider)}
                        onProviderAuth={(_, providerStatus) => setAuthModalProvider(providerStatus)}
                        onSelect={(next) => {
                          setPrimary(next)
                          setFallbacks(current => current.filter(id => id !== next))
                          maybePromptProviderAuth(next)
                          scheduleModelAutosave(next, fallbacks.filter((id) => id !== next))
                        }}
                      />
                    </div>
                    {usesHostedCredits && providerFirst && <div data-editor-managed-route className="rounded-xl border border-emerald-400/15 bg-emerald-400/[0.04] p-3">
                      <p className="text-[11px] font-extrabold text-emerald-100">Automnia</p>
                      <p className="mt-1 text-[9px] text-slate-400">{routePresentation.managedRouteDescription}</p>
                    </div>}
                    <div className="amp-effort rounded-xl border p-3">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <p className="text-[11px] font-extrabold text-violet-100">Reasoning effort</p>
                          <p className="mt-0.5 text-[9px] text-slate-500">Higher effort gives the model more time to reason.</p>
                        </div>
                      </div>
                      <div className="mt-3 grid grid-cols-5 gap-1">
                        {REASONING_EFFORT_LEVELS.map((level)=>{
                          const selected = (thinkingOn ? thinkingLevel : 'off') === level
                          return (
                            <button
                              key={level}
                              type="button"
                              aria-pressed={selected}
                              data-editor-preset="reasoning"
                              data-selected={selected ? 'true' : 'false'}
                              onClick={()=>{markConfigDirty(agent.id,'runtime');if(level==='off'){setThinkingOn(false);PR({thinkingDefault:'off'})}else{setThinkingOn(true);setThinkingLevel(level);PR({thinkingDefault:level})}}}
                              title={`Set reasoning effort to ${level}`}
                              className={`dy-agent-editor-preset rounded-md border px-1.5 py-1.5 text-[9px] font-bold capitalize transition ${selected?'border-violet-300/50 bg-violet-400/[0.14] text-violet-100':'border-white/[0.06] bg-white/[0.02] text-slate-500 hover:text-violet-200'}`}
                            >
                              {REASONING_EFFORT_LABEL[level]}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                    <details data-model-advanced>
                      <summary>Advanced settings <span>Work timeout · {formatDuration(runtimeTimeoutSeconds*1000)}</span></summary>
                    <div className="rounded-xl border border-amber-400/15 bg-amber-400/[0.04] p-3">
                      <div className="mb-2 flex items-center justify-between gap-3">
                        <div>
                          <p className="text-[11px] font-extrabold text-amber-100">Work timeout</p>
                          <p className="mt-0.5 text-[9px] text-slate-500">Maximum time allowed for an agent turn.</p>
                        </div>
                        <span className="rounded-full border border-amber-400/20 bg-amber-400/[0.06] px-2.5 py-0.5 text-[9px] font-extrabold tabular-nums text-amber-200">{formatDuration(runtimeTimeoutSeconds*1000)}</span>
                      </div>
                      <input aria-label="Work timeout" aria-valuetext={formatDuration(runtimeTimeoutSeconds*1000)} type="range" min={7200} max={86400} step={1800} value={runtimeTimeoutSeconds}
                        onChange={(e)=>{const value=Number(e.target.value);markConfigDirty(agent.id,'runtime');setRuntimeTimeoutSeconds(value);PR({timeoutSeconds:value})}}
                        onPointerUp={(e)=>PR({timeoutSeconds:Number(e.currentTarget.value)})}
                        onKeyUp={(e)=>PR({timeoutSeconds:Number(e.currentTarget.value)})}
                        onBlur={(e)=>PR({timeoutSeconds:Number(e.currentTarget.value)})}
                        style={editorRangeStyle(runtimeTimeoutSeconds,7200,86400,'#f59e0b','#fde68a','rgba(251, 191, 36, .34)')} className="dy-agent-range h-2 w-full cursor-pointer appearance-none rounded-full bg-slate-800/80 accent-amber-400" />
                      <div className="mt-2 grid grid-cols-4 gap-1">
                        {WORK_TIMEOUT_PRESETS.map((p)=>{
                          const selected = runtimeTimeoutSeconds === p.seconds
                          return (
                            <button
                              key={p.label}
                              type="button"
                              aria-pressed={selected}
                              data-editor-preset="timeout"
                              data-selected={selected ? 'true' : 'false'}
                              onClick={()=>{markConfigDirty(agent.id,'runtime');setRuntimeTimeoutSeconds(p.seconds);PR({timeoutSeconds:p.seconds})}}
                              title={`Set work timeout to ${formatDuration(p.seconds*1000)}`}
                              className={`dy-agent-editor-preset rounded-md border px-2 py-1.5 text-[9px] font-bold transition ${selected?'border-amber-300/50 bg-amber-400/[0.14] text-amber-100':'border-white/[0.06] bg-white/[0.02] text-slate-500 hover:text-amber-200'}`}
                            >
                              {p.label}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                    </details>
                    {(msStatus||runtimeStoreStatusText) && <div data-editor-autosave="section" data-phase={msStatus && msStatus === autosaveMessage && autosavePhase === 'attention' ? 'attention' : (msStatus||runtimeStoreStatusText).toLowerCase().includes('fail')?'error':ms?'saving':'saved'} role={(msStatus||runtimeStoreStatusText).toLowerCase().includes('fail')?'alert':'status'} aria-live="polite">
                      <i aria-hidden="true" /><span>{msStatus||runtimeStoreStatusText}</span>
                    </div>}
                  </div>
                )}

                {/* HEARTBEAT */}
                {tab==='heartbeat'&&(
                  <div data-editor-panel="heartbeat" className="space-y-5">
                    {/* Leader auto-detect badge */}
                    {partySlotIndex===0?(
                      <div className="rounded-xl border border-amber-400/30 bg-gradient-to-r from-amber-400/[0.08] to-amber-300/[0.04] px-4 py-3">
                        <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-amber-200">Team leader</p>
                        <p className="mt-0.5 text-[9px] text-amber-300/70">This agent wakes first and coordinates the team.</p>
                      </div>
                    ):partySlotIndex<=0?(
                      <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] px-4 py-3">
                        <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-400">Not in party</p>
                        <p className="mt-0.5 text-[9px] text-slate-500">Add to party to activate heartbeat.</p>
                      </div>
                    ): null}

                    {/* Tick interval — auto-saving slider */}
                    <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-4">
                      <div className="mb-2 flex items-center justify-between">
                        <label className="text-[9px] font-bold uppercase tracking-[0.14em] text-slate-500">Wake interval</label>
                        <span className="rounded-full border border-cyan-400/20 bg-cyan-400/[0.06] px-2.5 py-0.5 text-[9px] font-extrabold tabular-nums text-cyan-200">{formatDuration(tick)}</span>
                      </div>
                      <p data-editor-field-help>How often the agent checks for work.</p>
                      <input aria-label="Wake interval" aria-valuetext={formatDuration(tick)} type="range" min={1000} max={1800000} step={1000} value={tick}
                        onChange={(e)=>{const value=Number(e.target.value);markConfigDirty(agent.id,'heartbeat');setTick(value);PH({tickIntervalMs:value})}}
                        onPointerUp={(e)=>PH({tickIntervalMs:Number(e.currentTarget.value)})}
                        onKeyUp={(e)=>PH({tickIntervalMs:Number(e.currentTarget.value)})}
                        onBlur={()=>PH({tickIntervalMs:tick})}
                        style={editorRangeStyle(tick,1000,1800000)}
                        className="dy-agent-range w-full accent-cyan-400 h-2 rounded-full appearance-none bg-slate-800/80 cursor-pointer" />
                      <div data-editor-range-scale className="mt-1 flex justify-between text-[7px] font-semibold text-slate-600">
                        <span>0:01</span><span>15 min</span><span>30 min</span>
                      </div>
                    </div>

                    {/* Idle timeout — auto-saving slider */}
                    <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-4">
                      <div className="mb-2 flex items-center justify-between">
                        <label className="text-[9px] font-bold uppercase tracking-[0.14em] text-slate-500">Idle timeout</label>
                        <span className="rounded-full border border-cyan-400/20 bg-cyan-400/[0.06] px-2.5 py-0.5 text-[9px] font-extrabold tabular-nums text-cyan-200">{formatDuration(idle)}</span>
                      </div>
                      <p data-editor-field-help>How long an inactive loop waits before yielding.</p>
                      <input aria-label="Idle timeout" aria-valuetext={formatDuration(idle)} type="range" min={5000} max={1800000} step={5000} value={idle}
                        onChange={(e)=>{const value=Number(e.target.value);markConfigDirty(agent.id,'heartbeat');setIdle(value);PH({idleTimeoutMs:value})}}
                        onPointerUp={(e)=>PH({idleTimeoutMs:Number(e.currentTarget.value)})}
                        onKeyUp={(e)=>PH({idleTimeoutMs:Number(e.currentTarget.value)})}
                        onBlur={()=>PH({idleTimeoutMs:idle})}
                        style={editorRangeStyle(idle,5000,1800000)}
                        className="dy-agent-range w-full accent-cyan-400 h-2 rounded-full appearance-none bg-slate-800/80 cursor-pointer" />
                      <div data-editor-range-scale className="mt-1 flex justify-between text-[7px] font-semibold text-slate-600">
                        <span>0:05</span><span>15 min</span><span>30 min</span>
                      </div>
                    </div>

                    {/* Mode toggles */}
                    <div className="grid gap-2 sm:grid-cols-2">
                      {[{l:'Continuous',v:cont,s:(b:boolean)=>{markConfigDirty(agent.id,'heartbeat');setCont(b);PH({continuous:b})},h:'Stays awake between ticks'},
                        {l:'Auto-Recovery',v:rec,s:(b:boolean)=>{markConfigDirty(agent.id,'heartbeat');setRec(b);PH({recoveryMode:b})},h:'Retry on failure'},
                      ].map((f)=>(
                        <label
                          key={f.l}
                          data-editor-toggle="heartbeat-mode"
                          data-selected={f.v ? 'true' : 'false'}
                          className="flex items-center gap-3 rounded-xl border border-white/[0.06] bg-white/[0.02] px-4 py-3 cursor-pointer hover:border-cyan-400/20 transition group"
                        >

                          <div className="flex-1"><p className="text-[11px] font-bold text-slate-200">{f.l}</p><p className="text-[8px] text-slate-500">{f.h}</p></div>
                          <div className={`dy-agent-editor-switch-track relative h-6 w-11 rounded-full transition-colors ${f.v?'bg-cyan-500/80':'bg-slate-700/80'}`}>
                            <div className={`dy-agent-editor-switch-thumb absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow-md transition-transform ${f.v?'translate-x-5':''}`} />
                          </div>
                          <input type="checkbox" checked={f.v} onChange={(e)=>f.s(e.target.checked)} className="sr-only" />
                        </label>
                      ))}
                    </div>

                    {/* Quick presets */}
                    <div>
                      <p className="text-[9px] font-bold uppercase tracking-[0.14em] text-slate-600 mb-2">Schedule presets</p>
                      <div className="grid grid-cols-5 gap-1.5">
                        {[{l:'Fast',h:{tickIntervalMs:2000,idleTimeoutMs:15000,continuous:true,recoveryMode:false}},
                          {l:'Standard',h:{tickIntervalMs:4200,idleTimeoutMs:40000,continuous:false,recoveryMode:true}},
                          {l:'Deep work',h:{tickIntervalMs:7000,idleTimeoutMs:90000,continuous:false,recoveryMode:true}},
                          {l:'Loop',h:{tickIntervalMs:3000,idleTimeoutMs:20000,continuous:true,recoveryMode:true}},
                          {l:'Build',h:{tickIntervalMs:900000,idleTimeoutMs:780000,continuous:true,recoveryMode:true}},
                        ].map((p)=>{
                          const selected = tick===p.h.tickIntervalMs&&idle===p.h.idleTimeoutMs&&cont===p.h.continuous&&rec===p.h.recoveryMode
                          return (
                            <button
                              key={p.l}
                              type="button"
                              aria-pressed={selected}
                              data-editor-preset="quick"
                              data-selected={selected ? 'true' : 'false'}
                              onClick={()=>{markConfigDirty(agent.id,'heartbeat');setTick(p.h.tickIntervalMs);setIdle(p.h.idleTimeoutMs);setCont(p.h.continuous);setRec(p.h.recoveryMode);PH(p.h)}}
                              title={`Apply ${p.l} heartbeat preset`}
                              className="dy-agent-editor-preset rounded-lg border border-white/[0.06] bg-white/[0.02] px-2 py-2.5 text-[9px] font-bold text-slate-300 hover:border-cyan-400/30 hover:bg-cyan-400/[0.05] hover:text-cyan-200 active:scale-95 transition-all"
                            >
                              {p.l}
                            </button>
                          )
                        })}
                      </div>
                    </div>

                    {/* Auto-save indicator */}
                    <p
                      className={`text-center text-[8px] font-semibold ${heartbeatSaveStatusClass}`}
                      role={heartbeatSaveStatus?.phase === 'failed' ? 'alert' : 'status'}
                      aria-live={heartbeatSaveStatus?.phase === 'failed' ? 'assertive' : 'polite'}
                    >
                      {heartbeatSaveStatusText}
                    </p>
                  </div>
                )}

                {/* POLICY */}
                {tab==='policy'&&(
                  <div data-editor-panel="policy" className="space-y-4">
                    <label className="block text-sm">Access level
                      <select value={toolAccess} disabled={ps || Boolean(pendingToolAccessSave)} className="ml-3 rounded bg-slate-900 p-2" onChange={event => saveToolAccess(event.target.value)}>
                        <option value="" disabled>Use current configuration</option>
                        {AGENT_TOOL_ACCESS_OPTIONS.map(({ value, label }) => <option key={value} value={value}>{label}{value === 'full' ? ' — tools on demand' : ''}</option>)}
                      </select>
                    </label>
                    <p className="text-xs text-slate-400">Full access allows host commands without approval. The switches below control OpenClaw’s browser and desktop tools separately. Other tools such as shell commands can still interact with this computer.</p>
                    <fieldset className="space-y-2" disabled={!automation || ps || Boolean(pendingToolAccessSave) || autosavePhase==='saving'}>
                      <legend className="text-sm font-bold">Automation</legend>
                      {(['browser','computer'] as const).map(name=><label key={name} className="flex items-start gap-3 rounded-lg bg-white/[0.03] p-3 text-xs">
                        <input className="mt-0.5" type="checkbox" checked={Boolean(automation?.[name])} onChange={event=>void changeAutomation(name,event.target.checked)}/>
                        <span><strong>{name==='browser'?'Browser use':'Computer use'}</strong>
                          <span className="mt-1 block text-slate-400">{name==='browser'
                            ? 'Use a dedicated browser with its own sign-ins across jobs. Runs in the background by default.'
                            : 'See and control this computer, including open apps and signed-in accounts. Requires a vision model and an available desktop. Screenshots go to the model.'}</span>
                        </span>
                      </label>)}
                      {automation?.browser && <label className="flex items-center gap-2 px-3 text-xs text-slate-300">
                        <input type="checkbox" checked={automation.showBrowser} onChange={event=>void changeAutomation('showBrowser',event.target.checked)}/>
                        Show browser window for sign-in (applies on next launch)
                      </label>}
                      <p className="text-xs text-slate-400">Applies to new turns and scheduled jobs. Computer use shares your desktop. Enable it only for trusted agents.</p>
                    </fieldset>
                    <AgentWebSearchStatus key={`web-search-${agent.id}`} agentId={agent.id} revision={toolAccessRevision} />
                    {pendingToolAccessSave && <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300/20 bg-amber-300/[0.05] p-3">
                      <p className="flex-1 text-xs text-amber-100">The agent is still working. You can leave it running and save again later, or stop its active work to apply these permissions now.</p>
                      <button type="button" disabled={ps} onClick={() => saveToolAccess(pendingToolAccessSave,true)} className="rounded-md border border-amber-200/30 bg-amber-200/[0.1] px-3 py-2 text-xs font-semibold text-amber-50 disabled:opacity-50">Stop active work and save</button>
                      <button type="button" disabled={ps} onClick={() => {
                        setPendingToolAccessSave(null)
                        setPsStatus('')
                      }} className="rounded-md border border-white/10 px-3 py-2 text-xs font-semibold text-slate-300 disabled:opacity-50">Keep current permissions</button>
                    </div>}
                    <AgentToolPicker key={`tool-picker-${agent.id}`} agentId={agent.id} fullAccess={toolAccess==='full'} disabled={ps || Boolean(pendingToolAccessSave)} allow={tAllow} deny={tDeny} onChange={(allow,deny)=>{setTAllow(allow);setTDeny(deny);schedulePolicyAutosave({allow,deny})}} />
                    {toolAccess !== 'full' &&
                    <div data-editor-card="tool-rules" className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <label htmlFor={`${dialogId}-allow`} className="block text-[9px] font-bold uppercase tracking-[0.12em] text-slate-500">Allow</label>
                        <input type="text" id={`${dialogId}-allow`} value={tAllow} disabled={ps || Boolean(pendingToolAccessSave)} onChange={(e)=>{const next=e.target.value;setTAllow(next);schedulePolicyAutosave({allow:next})}} placeholder="read, write, edit" className="w-full rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-[11px] text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-cyan-400/40"/>
                      </div>
                      <div className="space-y-1">
                        <label htmlFor={`${dialogId}-deny`} className="block text-[9px] font-bold uppercase tracking-[0.12em] text-slate-500">Deny</label>
                        <input type="text" id={`${dialogId}-deny`} value={tDeny} disabled={ps || Boolean(pendingToolAccessSave)} onChange={(e)=>{const next=e.target.value;setTDeny(next);schedulePolicyAutosave({deny:next})}} placeholder="exec, process" className="w-full rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-[11px] text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-cyan-400/40"/>
                      </div>
                    </div>
                    }
                    {psStatus && <div data-editor-autosave="section" data-phase={psStatus.toLowerCase().includes('fail')?'error':ps||pendingToolAccessSave?'saving':'saved'} role={psStatus.toLowerCase().includes('fail')?'alert':'status'} aria-live="polite"><i aria-hidden="true" /><span>{psStatus}</span></div>}
                  </div>
                )}

                {/* WORKSPACE */}
                {tab==='workspace'&&(
                  <div data-editor-panel="workspace" className="space-y-4">
                    <div>
                      <h3 className="text-xs font-extrabold text-slate-200 mb-1">Directory</h3>
                      <input
                        ref={workspaceDirectoryRef}
                        type="file"
                        className="hidden"
                        {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
                        onChange={(event)=>{
                          const files=event.currentTarget.files
                          void PickWorkspaceDirectoryInput(files)
                        }}
                      />
                      <div className="flex gap-1.5 mb-2">
                        <input type="text" aria-label="Workspace directory" value={wsPath} onChange={(e)=>{const next=e.target.value;setWsPath(next);scheduleWorkspaceAutosave(next)}} placeholder="/home/.../project" className="flex-1 rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-[11px] font-mono text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-cyan-400/40"/>
                      <button type="button" onClick={()=>void Pk()} disabled={wsLoading} className="rounded-lg border border-cyan-400/20 bg-cyan-400/[0.05] px-3 py-2 text-[9px] font-bold text-cyan-300 hover:bg-cyan-400/[0.1] disabled:opacity-40">{wsLoading?'Working...':'Browse'}</button>
                      </div>
                      {wsFolders.length>0&&(
                        <div className="max-h-40 overflow-auto rounded-lg border border-white/[0.06] bg-white/[0.02] p-1 space-y-0.5">
                          {wsFolders.map((f)=>(
                            <button type="button" key={f} onClick={()=>{scheduleWorkspaceAutosave(f);void Br(f)}} className="w-full text-left rounded-md px-2.5 py-1.5 text-[11px] text-cyan-300 font-mono truncate hover:bg-cyan-400/[0.06]">{f}</button>
                          ))}
                        </div>
                      )}
                    </div>
                    {wsStatus && <div data-editor-autosave="section" data-phase={workspaceStatusIsError(wsStatus)?'error':wsSaving?'saving':'saved'} role={workspaceStatusIsError(wsStatus)?'alert':'status'} aria-live="polite"><i aria-hidden="true" /><span>{wsStatus}</span></div>}
                  </div>
                )}

                {/* SKILLS */}
                {tab==='skills'&&(
                  <div data-editor-panel="skills" className="space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex flex-wrap gap-1.5">
                        <span className="rounded-full border border-cyan-400/20 bg-cyan-400/[0.04] px-2.5 py-1 text-[9px] font-bold text-cyan-300">Enabled {ul}/{installedSkills.length}</span>
                        <span className="rounded-full border border-emerald-400/20 bg-emerald-400/[0.04] px-2.5 py-1 text-[9px] font-bold text-emerald-300">{sharedSkillsLoading?'Syncing':`${sharedClawHubCount} ClawHub`}</span>
                      </div>
                      <div className="flex gap-0.5">
                        {(['all','enabled','disabled'] as const).map((f)=>(
                          <button type="button" key={f} aria-pressed={skFilter===f} onClick={()=>setSkFilter(f)} title={`Show ${f} skills`} className={`rounded-md px-2.5 py-1.5 text-[9px] font-bold uppercase tracking-[0.08em] transition ${skFilter===f?'bg-cyan-400/[0.1] text-cyan-200 border border-cyan-400/20':'text-slate-600 hover:text-slate-400 border border-transparent'}`}>{f[0].toUpperCase()+f.slice(1)}</button>
                        ))}
                      </div>
                    </div>
                    <input type="text" aria-label="Search installed skills" value={sk} onChange={(e)=>setSk(e.target.value)} placeholder="Search installed skills..." className="w-full rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-[11px] text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-cyan-400/40"/>

                    <div className="rounded-xl border border-emerald-400/15 bg-emerald-400/[0.035] p-3">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <h3 className="text-[11px] font-extrabold text-emerald-100">ClawHub</h3>
                          <p className="mt-0.5 text-[9px] font-medium text-slate-500">Installs save to the shared OpenClaw skills folder.</p>
                        </div>
                        <button type="button" onClick={()=>agent&&void LdSharedSkills(agent.id,true)} disabled={sharedSkillsLoading} className="shrink-0 whitespace-nowrap rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1.5 text-[8px] font-bold uppercase tracking-[0.10em] text-slate-400 hover:border-white/20 hover:text-slate-200 disabled:opacity-40">Refresh</button>
                      </div>
                      <div className="mt-2 flex gap-1.5">
                        <input type="text" aria-label="Search ClawHub" value={clawHubQuery} onChange={(e)=>{
                          skillSearch.current?.abort()
                          skillSearch.current=null
                          setClawHubSearching(false)
                          setClawHubResults([])
                          setClawHubError('')
                          setClawHubStatus('')
                          setClawHubQuery(e.target.value)
                        }} onKeyDown={(e)=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing)void SearchClawHub()}} placeholder="Search ClawHub..." className="min-w-0 flex-1 rounded-lg border border-white/[0.08] bg-black/20 px-3 py-2 text-[11px] text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-emerald-400/40"/>
                        <button type="button" onClick={()=>void SearchClawHub()} disabled={clawHubSearching||!clawHubQuery.trim()} title="Search ClawHub for shared skills" className="shrink-0 whitespace-nowrap rounded-lg border border-emerald-400/25 bg-emerald-400/[0.08] px-3 py-2 text-[9px] font-bold uppercase tracking-[0.12em] text-emerald-200 hover:bg-emerald-400/[0.14] disabled:opacity-40">{clawHubSearching?'Searching':'Search'}</button>
                      </div>
                      {(clawHubStatus||clawHubError)&&(
                        <p role={clawHubError?'alert':'status'} className={`mt-2 text-[9px] font-semibold ${clawHubError?'text-red-300':'text-emerald-300'}`}>{clawHubError||clawHubStatus}</p>
                      )}
                      {clawHubResults.length>0&&(
                        <div className="mt-2 max-h-56 space-y-1.5 overflow-auto pr-1">
                          {clawHubResults.map((result)=>{
                            const skillRef = clawHubSkillReference(result)
                            const installed = installedClawHubIds.has(skillIdKey(result.slug))
                            const updated = formatClawHubDate(result.updatedAt)
                            const downloads = formatClawHubMetric(result.downloads)
                            const rating = formatClawHubMetric(result.rating)
                            return (
                              <div key={skillRef} className="rounded-lg border border-white/[0.06] bg-black/20 px-3 py-2.5">
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <p className="truncate text-[11px] font-bold text-slate-100">{result.displayName||result.slug}</p>
                                    <p className="mt-0.5 truncate font-mono text-[8px] text-slate-600">{skillRef}{result.version?` / v${result.version}`:''}{updated?` / ${updated}`:''}</p>
                                    {(downloads||rating)&&<p className="mt-1 flex flex-wrap gap-x-2 font-mono text-[8px] text-slate-500">{rating&&<span title="ClawHub ratings">★ {rating}</span>}{downloads&&<span title="ClawHub downloads">↓ {downloads}</span>}</p>}
                                  </div>
                                  {installed?(
                                    <button type="button" onClick={()=>void UpdateClawHub(result)} disabled={Boolean(clawHubInstalling || clawHubUpdating)} title={`Update ${result.displayName||result.slug}`} className="shrink-0 rounded-md border border-cyan-400/20 bg-cyan-400/[0.06] px-2.5 py-1.5 text-[8px] font-bold uppercase tracking-[0.10em] text-cyan-300 hover:bg-cyan-400/[0.12] disabled:opacity-40">{clawHubUpdating===skillRef?'Updating':'Update'}</button>
                                  ):(
                                    <button type="button" onClick={()=>void InstallClawHub(result)} disabled={Boolean(clawHubInstalling || clawHubUpdating)} title={`Install ${result.displayName||result.slug}`} className="shrink-0 rounded-md border border-emerald-400/25 bg-emerald-400/[0.08] px-2.5 py-1.5 text-[8px] font-bold uppercase tracking-[0.10em] text-emerald-200 hover:bg-emerald-400/[0.14] disabled:opacity-40">{clawHubInstalling===skillRef?'Installing':'Install'}</button>
                                  )}
                                </div>
                                {result.summary&&<p className="mt-1.5 text-[9px] leading-snug text-slate-500">{compactText(result.summary)}</p>}
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>

                    <div className="space-y-0.5 max-h-56 overflow-auto">
                      {sharedSkillsLoading&&<p className="rounded-lg border border-dashed border-white/[0.05] py-4 text-center text-[11px] text-slate-600">Loading installed skills...</p>}
                      {!sharedSkillsLoading&&!installedSkills.length&&<p className="rounded-lg border border-dashed border-white/[0.05] py-4 text-center text-[11px] text-slate-600">No installed skills found. Install one from ClawHub first.</p>}
                      {!sharedSkillsLoading&&installedSkills.length>0&&!vs.length&&<p className="rounded-lg border border-dashed border-white/[0.05] py-4 text-center text-[11px] text-slate-600">No installed skills match this filter.</p>}
                      {vs.map((s)=>{const on=enabledSkillIds.has(s.id);return(
                        <label key={s.id} className="flex items-start gap-2.5 rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2.5 cursor-pointer hover:bg-white/[0.04] transition">
                          <input type="checkbox" checked={on} onChange={(e)=>ToggleInstalledSkill(s,e.target.checked)} className="mt-0.5 rounded accent-cyan-500"/>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <p className="truncate text-[11px] font-bold text-slate-200">{s.name}</p>
                              <span className="rounded-full border border-white/[0.06] bg-white/[0.03] px-2 py-0.5 text-[8px] font-semibold uppercase tracking-[0.10em] text-slate-500">{sourceLabel(s.source)}</span>
                            </div>
                            <p className="mt-0.5 text-[9px] leading-snug text-slate-500">{compactText(s.description,160)}</p>
                            {s.path&&<p className="mt-0.5 truncate font-mono text-[8px] text-slate-700">{s.path}</p>}
                          </div>
                        </label>
                      )})}
                    </div>
                  </div>
                )}

                {/* FILES */}
                {tab==='files'&&(
                  <div data-editor-panel="files" className="space-y-3">
                    <div className="flex gap-1 flex-wrap">
                      {rloading&&rfiles.length===0&&<span className="rounded-md border border-white/[0.05] bg-white/[0.02] px-2.5 py-1.5 text-[9px] font-bold uppercase tracking-[0.08em] text-slate-500">Loading files...</span>}
                      {!rloading&&rfiles.length===0&&<span className="rounded-md border border-white/[0.05] bg-white/[0.02] px-2.5 py-1.5 text-[9px] font-bold uppercase tracking-[0.08em] text-slate-500">No files loaded</span>}
                      {rfiles.map((f)=>(
                        <button type="button" key={f} aria-pressed={f===rfile} onClick={()=>void SelectResourceFile(f)} className={`rounded-md px-2.5 py-1.5 text-[9px] font-bold uppercase tracking-[0.08em] transition ${f===rfile?'bg-cyan-400/[0.08] text-cyan-200 border border-cyan-400/20':'bg-white/[0.02] text-slate-500 hover:text-slate-300 border border-white/[0.05]'}`}>{f}</button>
                      ))}
                    </div>
                    {resourceConflict&&<section className="space-y-3 rounded-lg border border-amber-300/30 p-3" role="alert">
                      <p className="text-sm text-amber-100">This file changed on disk. Your draft remains in the editor below.</p>
                      <details><summary className="cursor-pointer text-sm">Review the version on disk</summary><pre className="mt-2 max-h-52 overflow-auto whitespace-pre-wrap break-words text-xs">{resourceConflict.content||'(Empty file)'}</pre></details>
                      <div className="flex flex-wrap gap-2">
                        <button type="button" disabled={rsaving||!resourceConflict.revision} className="rounded border border-white/20 px-3 py-2 text-xs" onClick={()=>{if(resourceConflict.revision)resourceRevisionsRef.current.set(`${agentId}/${rfile}`,resourceConflict.revision);void SvF()}}>Save my draft over this version</button>
                        <button type="button" disabled={rsaving} className="rounded border border-white/20 px-3 py-2 text-xs" onClick={()=>{setRcontent(resourceConflict.content||'');if(resourceConflict.revision)resourceRevisionsRef.current.set(`${agentId}/${rfile}`,resourceConflict.revision);resourceDirtyRef.current=false;setResourceConflict(null);setRstatus('Using the reviewed version from disk.');setAutosavePhase('saved');setAutosaveMessage('')}}>Discard my draft and use disk version</button>
                      </div>
                    </section>}
                    <textarea aria-label={`${rfile} content`} value={rcontent} onChange={(e)=>{const next=e.target.value;setRcontent(next);ScheduleResourceAutosave(next)}} spellCheck readOnly={rloading||rcontentLoading||loadedResource!==`${agentId}/${rfile}`} placeholder={rcontentLoading?`Loading ${rfile}...`:rloading?'Loading agent files...':'Select a markdown file.'} className="h-64 w-full rounded-lg border border-white/[0.08] bg-white/[0.02] p-3 font-mono text-[11px] text-slate-300 leading-relaxed resize-y placeholder:text-slate-600 focus:outline-none focus:border-cyan-400/30"/>
                    <div className="flex flex-wrap items-center gap-2">
                      <button type="button" onClick={()=>void (rfiles.length?LdFC(rfile):LdF())} disabled={rloading||rcontentLoading||rsaving||Boolean(resourceConflict)||rstatus==='Waiting to save…'} title={`Reload ${rfile || 'selected file'}`} className="rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-[9px] font-bold uppercase tracking-[0.12em] text-slate-400 hover:border-white/20 disabled:opacity-40">{rcontentLoading?'Loading...':'Reload'}</button>
                      {(rstatus || rcontentLoading || rloading) && <div data-editor-autosave="section" data-phase={resourceError?'error':rsaving?'saving':'saved'} role={resourceError?'alert':'status'} aria-live="polite"><i aria-hidden="true" /><span>{rstatus || (rcontentLoading ? `Loading ${rfile}…` : 'Loading files…')}</span></div>}
                      <button type="button" data-editor-action="retire" onClick={()=>setRetireConfirmOpen(true)} disabled={retiring||rsaving||Boolean(resourceConflict)} title={`Retire ${agent.name}`} className="ml-auto rounded-lg border border-red-400/40 bg-red-500/[0.10] px-4 py-2 text-[9px] font-bold uppercase tracking-[0.12em] text-red-200 transition hover:border-red-300/70 hover:bg-red-500/[0.18] disabled:opacity-40">{retiring?'Retiring...':'Retire'}</button>
                    </div>
                  </div>
                )}
              </div>
            </div>
            </div>
          </div>
        </div>
      )}
      {authModalProvider&&(
        <ProviderAuthModal
          isOpen
          provider={authModalProvider.provider}
          envKeys={authModalProvider.envKeys}
          providerStatus={authModalProvider}
          onClose={closeProviderAuthModal}
          onSave={async(apiKey)=>{
            const result=await saveProviderApiKey(authModalProvider.provider, apiKey)
            if(!result.ok)throw new Error(apiErrorMessage(result.error))
            await LdAuth(true)
            void LdM(true)
            await retryPendingModelSave()
            if (!pendingModelSaveRef.current) setMsStatus('API key saved.')
          }}
          onConnected={async(nextStatus)=>{
            upsertAuthProviderStatus(nextStatus)
            await LdAuth(true)
            void LdM(true)
            await retryPendingModelSave()
          }}
          onOAuthComplete={closeProviderAuthModal}
        />
      )}
      {retireConfirmOpen&&(
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div ref={retirePanelRef} tabIndex={-1} role="alertdialog" aria-modal="true" aria-labelledby="retire-agent-title" className="dy-surface-enter w-full max-w-md rounded-lg border border-red-400/20 bg-[#111417] p-5 shadow-2xl shadow-black/50">
            <p id="retire-agent-title" className="text-[11px] font-bold uppercase tracking-[0.16em] text-red-300">Retire agent</p>
            <p className="mt-3 text-sm font-semibold text-slate-100">Are you sure you would like to retire this agent?</p>
            <p className="mt-2 text-[11px] leading-relaxed text-slate-400">You will permanently delete {agent.name}, including its OpenClaw customizations, profile, sessions, and agent state. The workspace folder will not be deleted.</p>
            <p className="mt-2 text-[11px] font-semibold text-red-200">This cannot be undone.</p>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button type="button" onClick={()=>setRetireConfirmOpen(false)} disabled={retiring} className="rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-[9px] font-bold uppercase tracking-[0.12em] text-slate-400 transition hover:border-white/20 hover:text-white disabled:opacity-40">Cancel</button>
              <button type="button" onClick={()=>void RetireAgent()} disabled={retiring} className="rounded-lg border border-red-300/50 bg-red-500/[0.16] px-4 py-2 text-[9px] font-bold uppercase tracking-[0.12em] text-red-100 transition hover:bg-red-500/[0.24] disabled:opacity-40">{retiring?'Retiring...':'Yes, retire'}</button>
            </div>
          </div>
        </div>
      )}
    </>,
    document.body,
  )
}
