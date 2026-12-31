import { packagePortrait } from '../../utils/packagePortrait'
import { parseAgentFile, agentFileLimit, type AgentPackage } from '../../shared/agentPackage'
import { NuanceFields } from '../nuance/NuanceSettings'
import { blankSetup, liveError, updateProfile } from '../nuance/profile'
import '../../styles/automnia-theme/166-recruit-graphite.css'
import { XIcon } from '@phosphor-icons/react/dist/csr/X'
import { CheckIcon } from '@phosphor-icons/react/dist/csr/Check'
import { ArrowRightIcon } from '@phosphor-icons/react/dist/csr/ArrowRight'
import { Select } from '@base-ui/react/select'
import { useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react'
import { Dialog, useDialogFocus } from '../ui/Dialog'
import { navigateTabList } from '../ui/tabNavigation'
import type { CSSProperties, FormEvent, KeyboardEvent, ReactNode } from 'react'
import { apiErrorMessage, apiRequest } from '../../api/client'
import {
  fetchRecruitAgentTemplate,
  fetchRecruitAgentTemplates,
  type RecruitAgentTemplate,
  type RecruitAgentTemplateSummary,
} from '../../api/party'
import {
  authStatusForProvider,
  fetchProviderAuthStatuses,
  saveProviderApiKey,
  safeAuthProviders,
  type AuthProviderStatus,
} from '../../api/providerAuth'
import { useNexusStore } from '../../store/nexusStore'
import type { RecruitAgentInput } from '../../store/nexusStore'
import type { BehaviorProfile, CapabilityKey } from '../../types/nexus'
import { isSelectableModelId } from '../../utils/modelGrouping'
import { AUTOMNIA_DEFAULT_MODEL_ID, automniaRelayModelLabel, isAutomniaCreditsModelId, isCreditsOnlyEntitlement } from '../../utils/licenseEntitlement'
import { ProviderAuthModal } from '../auth/ProviderAuthModal'
import { ModelPicker } from '../models/ModelPicker'
import { useLicense } from '../../context/useLicense'
import { RecruitGuideText } from './RecruitGuideText'
import { validateRecruitProfile, type RecruitProfileIssue } from './recruitValidation'
import './recruit-guided.css'

type AvailableModel = {
  id: string
  alias: string
  provider: string
  name: string
}

type AutoForgeApiResponse = {
  ok?: boolean
  error?: string
  detail?: unknown
  modelId?: string
  provider?: string
  personalityDepth?: number
  files?: Array<{ file: string; content: string }>
}

type AvatarUploadResponse = {
  avatar?: string | null
  previewUrl?: string | null
}

const RECRUIT_LOOKUP_CACHE_MS = 5 * 60 * 1000
const MARKDOWN_HIGHLIGHT_MAX_LINES = 650
const MARKDOWN_HIGHLIGHT_MAX_CHARS = 18000

let recruitModelsCache: { value: AvailableModel[]; expiresAt: number } | null = null
let recruitModelsRequest: Promise<AvailableModel[]> | null = null
let recruitAuthProvidersCache: { value: AuthProviderStatus[]; expiresAt: number } | null = null
let recruitAuthProvidersRequest: Promise<AuthProviderStatus[]> | null = null
let recruitTemplatesCache: { value: RecruitAgentTemplateSummary[]; expiresAt: number } | null = null
let recruitTemplatesRequest: Promise<RecruitAgentTemplateSummary[]> | null = null

const isAvailableModel = (value: unknown): value is AvailableModel => {
  if (!value || typeof value !== 'object') return false
  const entry = value as Partial<AvailableModel>
  return typeof entry.id === 'string' && typeof entry.provider === 'string'
}

const safeAvailableModels = (value: unknown): AvailableModel[] =>
  Array.isArray(value) ? value.filter(isAvailableModel).filter((model) => isSelectableModelId(model.id)) : []

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value))

const safeString = (value: unknown, fallback = '') =>
  typeof value === 'string' ? value : fallback

const safeStringArray = (value: unknown) =>
  Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
    : []

const policyToolList = (value: string) => Array.from(new Set(
  value
    .split(/[\n,]/)
    .map((entry) => entry.trim())
    .filter(Boolean),
))

const safeBehaviorProfile = (value: unknown): BehaviorProfile =>
  value === 'executor' || value === 'architect' || value === 'auditor' || value === 'researcher' || value === 'hybrid'
    ? value
    : 'hybrid'

const safeCapabilityRecord = (value: unknown): Record<CapabilityKey, boolean> => {
  const entry = isRecord(value) ? value : {}
  return {
    codeGeneration: entry.codeGeneration === undefined ? true : entry.codeGeneration === true,
    planning: entry.planning === undefined ? true : entry.planning === true,
    research: entry.research === true,
    orchestration: entry.orchestration === true,
    memoryManagement: entry.memoryManagement === undefined ? true : entry.memoryManagement === true,
  }
}

const normalizeRecruitAgentTemplateSummary = (value: unknown): RecruitAgentTemplateSummary | null => {
  if (!isRecord(value)) return null
  const defaults = isRecord(value.defaults) ? value.defaults : null
  const id = safeString(value.id).trim()
  const name = safeString(value.name).trim()
  if (!id || !name) return null

  const division = safeString(value.division, 'specialized').trim() || 'specialized'
  const divisionLabel = safeString(value.divisionLabel, division).trim() || division
  const description = safeString(value.description).trim()
  const defaultsRecord = defaults || {}
  return {
    id,
    slug: safeString(value.slug, id),
    name,
    description,
    division,
    divisionLabel,
    color: safeString(value.color).trim() || '#64748b',
    ...(typeof value.emoji === 'string' ? { emoji: value.emoji } : {}),
    ...(typeof value.vibe === 'string' ? { vibe: value.vibe } : {}),
    relativePath: safeString(value.relativePath),
    sourceUrl: safeString(value.sourceUrl),
    defaults: {
      agentId: safeString(defaultsRecord.agentId, id),
      name: safeString(defaultsRecord.name, name),
      className: safeString(defaultsRecord.className, divisionLabel),
      role: safeString(defaultsRecord.role, description),
      behaviorProfile: safeBehaviorProfile(defaultsRecord.behaviorProfile),
      level: Number.isFinite(defaultsRecord.level) ? Number(defaultsRecord.level) : 22,
      capabilities: safeCapabilityRecord(defaultsRecord.capabilities),
      tools: safeStringArray(defaultsRecord.tools),
    },
  }
}

const safeRecruitAgentTemplates = (value: unknown): RecruitAgentTemplateSummary[] =>
  Array.isArray(value)
    ? value
      .map(normalizeRecruitAgentTemplateSummary)
      .filter((entry): entry is RecruitAgentTemplateSummary => Boolean(entry))
    : []

function applyDivisionCatalogColors(
  templates: RecruitAgentTemplateSummary[],
  divisions: unknown,
): RecruitAgentTemplateSummary[] {
  if (!isRecord(divisions)) return templates
  return templates.map((template) => {
    const divisionValue = divisions[template.division]
    const division = isRecord(divisionValue) ? divisionValue : null
    if (!division) return template
    const color = safeString(division.color).trim()
    const label = safeString(division.label).trim()
    return {
      ...template,
      ...(color ? { color } : {}),
      ...(label ? { divisionLabel: label } : {}),
    }
  })
}

const cachedRecruitModels = () =>
  recruitModelsCache && recruitModelsCache.expiresAt > Date.now() ? recruitModelsCache.value : null

const cachedRecruitAuthProviders = () =>
  recruitAuthProvidersCache && recruitAuthProvidersCache.expiresAt > Date.now() ? recruitAuthProvidersCache.value : null

const cachedRecruitTemplates = () =>
  recruitTemplatesCache && recruitTemplatesCache.expiresAt > Date.now() ? recruitTemplatesCache.value : null

async function loadRecruitModels() {
  const cached = cachedRecruitModels()
  if (cached) return cached
  if (recruitModelsRequest) return recruitModelsRequest

  recruitModelsRequest = apiRequest<{ models?: unknown }>('/api/models/available?background=0', { timeoutMs: 10_000 })
    .then((result) => {
      if (!result.ok) throw new Error(apiErrorMessage(result.error))
      const payload = result.data
      const models = safeAvailableModels(payload.models)
      recruitModelsCache = { value: models, expiresAt: Date.now() + RECRUIT_LOOKUP_CACHE_MS }
      return models
    })
    .finally(() => {
      recruitModelsRequest = null
    })
  return recruitModelsRequest
}

async function loadRecruitAuthProviders(force = false) {
  const cached = force ? null : cachedRecruitAuthProviders()
  if (cached) return cached
  if (!force && recruitAuthProvidersRequest) return recruitAuthProvidersRequest

  recruitAuthProvidersRequest = fetchProviderAuthStatuses({
    refresh: force,
    timeoutMs: force ? 30_000 : 10_000,
  })
    .then((result) => {
      if (!result.ok) throw new Error(apiErrorMessage(result.error))
      const data = result.data
      const providers = safeAuthProviders(data.providers)
      recruitAuthProvidersCache = { value: providers, expiresAt: Date.now() + RECRUIT_LOOKUP_CACHE_MS }
      return providers
    })
    .finally(() => {
      recruitAuthProvidersRequest = null
    })
  return recruitAuthProvidersRequest
}

async function loadRecruitTemplates(force = false) {
  const cached = force ? null : cachedRecruitTemplates()
  if (cached) return cached
  if (!force && recruitTemplatesRequest) return recruitTemplatesRequest

  recruitTemplatesRequest = fetchRecruitAgentTemplates(force)
    .then(async (result) => {
      if (!result.ok) throw new Error(apiErrorMessage(result.error))
      const catalog = isRecord(result.data) ? result.data : {}
      let templates = applyDivisionCatalogColors(safeRecruitAgentTemplates(catalog.templates), catalog.divisions)
      if (!force && templates.length > 0 && templates.length <= 51) {
        const refreshed = await fetchRecruitAgentTemplates(true)
        if (refreshed.ok) {
          const refreshedCatalog = isRecord(refreshed.data) ? refreshed.data : {}
          const nextTemplates = applyDivisionCatalogColors(safeRecruitAgentTemplates(refreshedCatalog.templates), refreshedCatalog.divisions)
          if (nextTemplates.length > templates.length) templates = nextTemplates
        }
      }
      recruitTemplatesCache = { value: templates, expiresAt: Date.now() + RECRUIT_LOOKUP_CACHE_MS }
      return templates
    })
    .finally(() => {
      recruitTemplatesRequest = null
    })
  return recruitTemplatesRequest
}

const isOpenAiCodexSubscriptionModel = (modelId: string) => {
  const [provider = '', ...modelParts] = modelId.trim().split('/')
  const model = modelParts.join('/') || modelId.trim()
  return /^(openai|openai-codex|codex)$/i.test(provider) && /^gpt-(?:5|6)(?:\.\d+)?(?:-[a-z0-9][a-z0-9.-]*)?$/i.test(model)
}

const BEHAVIOR_OPTIONS: Array<{
  id: BehaviorProfile
  label: string
  className: string
  role: string
  brief: string
}> = [
  {
    id: 'executor',
    label: 'Executor',
    className: 'Field Operator',
    role: 'Implementation and task execution specialist',
    brief: 'Fast delivery and verification.',
  },
  {
    id: 'architect',
    label: 'Architect',
    className: 'Systems Architect',
    role: 'Planning, scope, and delegation commander',
    brief: 'Owns structure and handoffs.',
  },
  {
    id: 'auditor',
    label: 'Auditor',
    className: 'Risk Sentinel',
    role: 'Quality, security, and regression reviewer',
    brief: 'Reviews for risk and regressions.',
  },
  {
    id: 'researcher',
    label: 'Researcher',
    className: 'Research Analyst',
    role: 'Evidence gathering and synthesis specialist',
    brief: 'Finds evidence and context.',
  },
  {
    id: 'hybrid',
    label: 'Hybrid',
    className: 'Adaptive Operator',
    role: 'Flexible support across execution and planning',
    brief: 'Balanced mixed-work lane.',
  },
]

const CAPABILITY_OPTIONS: Array<{ key: CapabilityKey; label: string; detail: string }> = [
  { key: 'codeGeneration', label: 'Code', detail: 'Patch and verify files' },
  { key: 'planning', label: 'Plan', detail: 'Break work into phases' },
  { key: 'research', label: 'Research', detail: 'Gather external context' },
  { key: 'orchestration', label: 'Command', detail: 'Coordinate handoffs' },
  { key: 'memoryManagement', label: 'Memory', detail: 'Record continuity' },
]

type RecruitCommandAccess = 'ask' | 'full'

type RecruitPolicyDraft = {
  mode: RecruitCommandAccess
  allow: string
  deny: string
}

const DEFAULT_RECRUIT_POLICY: RecruitPolicyDraft = {
  mode: 'ask',
  allow: 'read, write, edit, apply_patch, session_status',
  deny: '',
}

const POLICY_MODE_OPTIONS: RecruitChoiceOption[] = [
  { value: 'ask', label: 'Ask for approval', detail: 'Show a prompt when command access is needed.' },
  { value: 'full', label: 'Full access', detail: 'Run authorized commands without approval prompts.' },
]

const DEFAULT_CAPABILITIES: Record<CapabilityKey, boolean> = {
  codeGeneration: true,
  planning: true,
  research: false,
  orchestration: false,
  memoryManagement: true,
}

const DEFAULT_MD_FILES = [
  'IDENTITY.md',
  'SOUL.md',
  'BOOTSTRAP.md',
  'AGENTS.md',
  'USER.md',
  'HEARTBEAT.md',
  'MEMORY.md',
  'TOOLS.md',
  'MISSION_PROMPT.md',
]

const AGENCY_TEMPLATE_CATEGORY_ORDER = [
  'academic',
  'engineering',
  'design',
  'finance',
  'game-development',
  'gis',
  'marketing',
  'paid-media',
  'product',
  'project-management',
  'sales',
  'security',
  'testing',
  'support',
  'spatial-computing',
  'specialized',
]

// Start unfiltered. A search is always global, and choosing a category is an
// intentional way to narrow the catalog rather than an invisible constraint.
const DEFAULT_RECRUIT_TEMPLATE_DIVISION = ''

const PERSONALITY_DEPTH_OPTIONS = [
  { value: 1, label: 'Basic', detail: 'Concise, task-focused instructions.' },
  { value: 2, label: 'Guided', detail: 'Adds consistent working preferences.' },
  { value: 3, label: 'Detailed', detail: 'Defines character, voice, and boundaries.' },
  { value: 4, label: 'Signature', detail: 'Adds distinctive tone and examples.' },
  { value: 5, label: 'Full', detail: 'A complete, expressive persona.' },
]

const DEFAULT_PERSONALITY_DEPTH = 3

const TAB_INSERT = '  '

type RecruitWizardStep = 1 | 2 | 3 | 4

type RecruitDraft = {
  name: string; agentId: string; idTouched: boolean; behaviorProfile: BehaviorProfile
  className: string; role: string; level: number; personalityDepth: number; policy: RecruitPolicyDraft
  avatarFile: File | null; primaryModel: string; capabilities: Record<CapabilityKey, boolean>; addToParty: boolean
  storeSkills?: AgentPackage['skills']
  selectedTemplateId: string; selectedTemplate: RecruitAgentTemplate | null; templateToolAccess: string[]
  fileOrder: string[]; resourceFiles: Record<string, string>; activeFile: string; filesTouched: boolean
  currentStep: RecruitWizardStep; furthestStep: RecruitWizardStep
}
// Keep unfinished work when the lazy modal closes; credentials never enter this draft.
let recruitDraftCache: RecruitDraft | null = null

const RECRUIT_WIZARD_STEPS: Array<{ id: RecruitWizardStep; label: string; title: string }> = [
  { id: 1, label: 'Template', title: 'Choose a starting point' },
  { id: 2, label: 'Profile', title: 'Name and role' },
  { id: 3, label: 'Tools', title: 'Model and access' },
  { id: 4, label: 'Review', title: 'Review setup' },
]

const CLASS_OPTIONS = Array.from(new Set(BEHAVIOR_OPTIONS.map((option) => option.className)))

const personalityDepthOption = (value: number) =>
  PERSONALITY_DEPTH_OPTIONS.find((option) => option.value === value) || PERSONALITY_DEPTH_OPTIONS[DEFAULT_PERSONALITY_DEPTH - 1]

type RecruitIconName = 'identity' | 'role' | 'runtime' | 'policy' | 'capabilities' | 'markdown' | 'status' | 'rocket' | 'close' | 'add' | 'expand' | 'chevron'

function RecruitIcon({ type }: { type: RecruitIconName }) {
  if (type === 'identity') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M6 5v14" />
        <path d="M18 5v14" />
        <path d="M4 9h5" />
        <path d="M15 9h5" />
        <path d="M9 15h6" />
        <path d="M10 7h4" />
        <path d="M8 17h8" />
      </svg>
    )
  }
  if (type === 'role') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z" />
        <path d="M5 21a7 7 0 0 1 14 0" />
      </svg>
    )
  }
  if (type === 'runtime') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z" />
        <path d="M12 7v5l3 2" />
      </svg>
    )
  }
  if (type === 'policy') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 3 19 6v5c0 4.7-2.8 8.2-7 10-4.2-1.8-7-5.3-7-10V6l7-3Z" />
        <path d="m9 12 2 2 4-4" />
      </svg>
    )
  }
  if (type === 'capabilities') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M5 5h5v5H5z" />
        <path d="M14 5h5v5h-5z" />
        <path d="M5 14h5v5H5z" />
        <path d="M14 14h5v5h-5z" />
      </svg>
    )
  }
  if (type === 'markdown') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M7 3h8l4 4v14H7z" />
        <path d="M14 3v5h5" />
        <path d="M10 13h6" />
        <path d="M10 17h4" />
      </svg>
    )
  }
  if (type === 'status') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M20 6 9 17l-5-5" />
      </svg>
    )
  }
  if (type === 'rocket') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M5 19c2-5 6-10 12-14 1.4-.9 2.6.3 1.7 1.7C14.7 12.7 9 16.8 5 19Z" />
        <path d="M12 12 5 9l2.5-2.5 6.5 1" />
        <path d="M12 12l3 7 2.5-2.5-1-6.5" />
        <path d="M6 18 3 21" />
        <path d="M16 7h.01" />
      </svg>
    )
  }
  if (type === 'close') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M6 6l12 12" />
        <path d="M18 6 6 18" />
      </svg>
    )
  }
  if (type === 'add') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 5v14" />
        <path d="M5 12h14" />
      </svg>
    )
  }
  if (type === 'chevron') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M6 9l6 6 6-6" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M8 3H3v5" />
      <path d="M16 3h5v5" />
      <path d="M21 16v5h-5" />
      <path d="M3 16v5h5" />
    </svg>
  )
}

function SectionTitle({ icon, label, meta }: { icon: RecruitIconName; label: string; meta?: ReactNode }) {
  return (
    <div className="dui-recruit-section-head">
      <strong>
        <span className="dui-recruit-section-icon">
          <RecruitIcon type={icon} />
        </span>
        {label}
      </strong>
      {meta ? <span>{meta}</span> : null}
    </div>
  )
}

type RecruitChoiceOption = {
  value: string
  label: ReactNode
  detail?: ReactNode
  disabled?: boolean
}

function RecruitChoiceField({
  label,
  value,
  options,
  placeholder,
  meta,
  disabled,
  className,
  onChange,
}: {
  label: string
  value: string
  options: RecruitChoiceOption[]
  placeholder: ReactNode
  meta?: ReactNode
  disabled?: boolean
  className?: string
  onChange: (value: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [portalContainer, setPortalContainer] = useState<HTMLElement | null>(null)
  const attachTrigger = useCallback((node: HTMLElement | null) => {
    if (node) setPortalContainer(node.closest<HTMLElement>('[data-dui-modal="recruit-agent"]'))
  }, [])
  const selected = options.find((option) => option.value === value)

  return (
    <div
      className={['dui-recruit-field', 'dui-recruit-choice-field', className || ''].filter(Boolean).join(' ')}
      data-open={open ? 'true' : 'false'}
    >
      <Select.Root value={value} disabled={disabled} open={open} onOpenChange={setOpen} onValueChange={(next) => { if (next !== null) onChange(next) }} modal={false}>
        <Select.Label>{label}</Select.Label>
        <Select.Trigger ref={attachTrigger} className="dui-recruit-choice-trigger" data-dialog-select-trigger>
          <strong>{selected?.label || placeholder}</strong>
          <RecruitIcon type="chevron" />
        </Select.Trigger>
        {meta ? <small>{meta}</small> : null}
        <Select.Portal container={portalContainer}>
          <Select.Positioner className="dui-recruit-select-positioner" sideOffset={6} align="start" collisionBoundary={portalContainer || undefined} collisionPadding={8}>
            <Select.Popup className="dui-recruit-select-popup">
              <Select.List>
                {options.map((option) => <Select.Item key={option.value || 'empty'} value={option.value} disabled={option.disabled} className="dui-recruit-select-item">
                  <Select.ItemText><strong>{option.label}</strong></Select.ItemText>
                  {option.detail ? <small>{option.detail}</small> : null}
                </Select.Item>)}
              </Select.List>
            </Select.Popup>
          </Select.Positioner>
        </Select.Portal>
      </Select.Root>
    </div>
  )
}

function renderInlineMarkdown(text: string) {
  if (!text) return null

  const parts: ReactNode[] = []
  const tokenPattern = /(`[^`]+`|\*\*[^*]+?\*\*|__[^_]+?__|\*[^*\s][^*]*\*|_[^_\s][^_]*_|\[[^\]]+\]\([^)]+\)|\b[A-Z][A-Z0-9_ -]*\.md\b)/g
  let lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = tokenPattern.exec(text)) !== null) {
    if (match.index > lastIndex) parts.push(text.slice(lastIndex, match.index))
    const token = match[0]
    const className = token.startsWith('`')
      ? 'dui-token-inline-code'
      : token.startsWith('[')
        ? 'dui-token-link'
        : /^[A-Z][A-Z0-9_ -]*\.md$/.test(token)
          ? 'dui-token-file-ref'
          : 'dui-token-emphasis'
    parts.push(<span key={`${match.index}-${token}`} className={className}>{token}</span>)
    lastIndex = match.index + token.length
  }

  if (lastIndex < text.length) parts.push(text.slice(lastIndex))
  return parts.length ? parts : text
}

function renderMarkdownLine(line: string) {
  if (!line) return null
  if (/^```/.test(line)) return <span className="dui-token-code-fence">{line}</span>
  if (line.startsWith('## ')) return <span className="dui-token-section">{line}</span>
  if (line.startsWith('# ')) return <span className="dui-token-title">{line}</span>
  if (/^---+$/.test(line.trim())) return <span className="dui-token-rule">{line}</span>

  const fieldMatch = line.match(/^(Agent ID|Class|Role|Behavior profile):\s*(.*)$/)
  if (fieldMatch) {
    const valueClass = fieldMatch[1] === 'Agent ID' ? 'dui-token-id' : 'dui-token-value'
    return (
      <>
        <span className="dui-token-label">{fieldMatch[1]}:</span>{' '}
        <span className={valueClass}>{renderInlineMarkdown(fieldMatch[2])}</span>
      </>
    )
  }

  const listMatch = line.match(/^(\s*)((?:[-*+]|\d+\.))(\s+)(.*)$/)
  if (listMatch) {
    return (
      <>
        {listMatch[1]}
        <span className="dui-token-list-marker">{listMatch[2]}</span>
        {listMatch[3]}
        {renderInlineMarkdown(listMatch[4])}
      </>
    )
  }

  return renderInlineMarkdown(line)
}

function markdownFileTone(file: string) {
  const normalized = file.toUpperCase()
  if (normalized === 'IDENTITY.MD') return 'identity'
  if (normalized === 'SOUL.MD') return 'soul'
  if (normalized === 'BOOTSTRAP.MD') return 'bootstrap'
  if (normalized === 'AGENTS.MD') return 'agents'
  if (normalized === 'USER.MD') return 'user'
  if (normalized === 'HEARTBEAT.MD') return 'heartbeat'
  if (normalized === 'MEMORY.MD') return 'memory'
  if (normalized === 'TOOLS.MD') return 'tools'
  if (normalized === 'MISSION_PROMPT.MD') return 'mission'
  return 'custom'
}

function cursorPositionFor(value: string, selectionStart: number, selectionEnd: number) {
  const beforeCursor = value.slice(0, selectionStart)
  const lines = beforeCursor.split('\n')
  const currentLine = lines[lines.length - 1] || ''
  return {
    line: lines.length,
    column: currentLine.length + 1,
    selectionLength: Math.abs(selectionEnd - selectionStart),
  }
}

function slugifyAgentId(value: string) {
  const base = value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
  if (base.length >= 3) return base
  return base ? `${base}-agent` : ''
}

function normalizeAgentIdInput(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
}

function behaviorOption(profile: BehaviorProfile) {
  return BEHAVIOR_OPTIONS.find((option) => option.id === profile) || BEHAVIOR_OPTIONS[0]
}

function normalizeMdFileName(value: unknown) {
  const cleaned = safeString(value)
    .trim()
    .replace(/[\\/]/g, '')
    .replace(/\s+/g, '_')
    .replace(/[^a-zA-Z0-9_.-]/g, '')
  if (!cleaned) return ''
  return cleaned.toLowerCase().endsWith('.md') ? cleaned : `${cleaned}.md`
}

function uniqueRecruitAgentId(base: string, existingIds: Set<string>) {
  const fallback = slugifyAgentId(base) || 'agency-agent'
  if (!existingIds.has(fallback)) return fallback
  for (let index = 2; index < 1000; index += 1) {
    const suffix = `-${index}`
    const stem = fallback.slice(0, Math.max(3, 60 - suffix.length)).replace(/-+$/g, '')
    const candidate = `${stem || 'agency'}${suffix}`
    if (!existingIds.has(candidate)) return candidate
  }
  return fallback
}

function templateDocumentsToResources(template: RecruitAgentTemplate) {
  const order: string[] = []
  const files: Record<string, string> = {}
  const seen = new Set<string>()
  const documents = Array.isArray(template.documents) ? template.documents : []
  for (const document of documents) {
    if (!isRecord(document)) continue
    const file = normalizeMdFileName(document.file)
    const content = safeString(document.content).trim()
    if (!file || !content) continue
    const key = file.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    order.push(file)
    files[file] = content.endsWith('\n') ? content : `${content}\n`
  }
  return { order, files }
}

function normalizeRecruitAgentTemplate(value: unknown): RecruitAgentTemplate | null {
  const summary = normalizeRecruitAgentTemplateSummary(value)
  if (!summary || !isRecord(value)) return null
  const documents = Array.isArray(value.documents)
    ? value.documents
      .filter(isRecord)
      .map((document) => ({
        file: safeString(document.file),
        content: safeString(document.content),
      }))
      .filter((document) => Boolean(document.file.trim()))
    : []
  return {
    ...summary,
    documents,
    sourceMarkdown: safeString(value.sourceMarkdown),
  }
}

function templateCategoryRank(division: string) {
  const index = AGENCY_TEMPLATE_CATEGORY_ORDER.indexOf(division)
  return index === -1 ? AGENCY_TEMPLATE_CATEGORY_ORDER.length : index
}

function compareTemplateCategories(
  left: Pick<RecruitAgentTemplateSummary, 'division' | 'divisionLabel'>,
  right: Pick<RecruitAgentTemplateSummary, 'division' | 'divisionLabel'>,
) {
  return templateCategoryRank(left.division) - templateCategoryRank(right.division)
    || (left.divisionLabel || left.division).localeCompare(right.divisionLabel || right.division)
}

function normalizeRecruitTemplateSearch(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function templateMatchesSearch(template: RecruitAgentTemplateSummary, normalizedQuery: string) {
  if (!normalizedQuery) return true
  const enabledCapabilities = Object.entries(template.defaults.capabilities || {})
    .filter(([, enabled]) => enabled)
    .map(([capability]) => capability)
  const haystack = normalizeRecruitTemplateSearch([
    template.name,
    template.description,
    template.division,
    template.divisionLabel,
    template.relativePath,
    template.defaults.role,
    template.defaults.behaviorProfile,
    ...(template.defaults.tools || []),
    ...enabledCapabilities,
  ].join(' '))
  return normalizedQuery
    .split(/\s+/)
    .filter(Boolean)
    .every((token) => haystack.includes(token))
}

function markdownDefaults(input: {
  name: string
  agentId: string
  className: string
  role: string
  behaviorLabel: string
  capabilities: string[]
  files: string[]
}): Record<string, string> {
  const name = input.name || 'New Agent'
  const agentId = input.agentId || 'agent-id'
  const className = input.className || 'Field Operator'
  const role = input.role || 'Implementation and task execution specialist'
  const capabilities = input.capabilities.length ? input.capabilities.join(', ') : 'Plan, Code, Memory'
  const fileList = input.files.map((file) => `- ${file}`).join('\n')

  return {
    'IDENTITY.md': `# IDENTITY.md - ${name}

Agent ID: ${agentId}
Class: ${className}
Role: ${role}
Behavior profile: ${input.behaviorLabel}

## Operating Identity
You are ${name}. Work as a practical teammate.
State assumptions, make concrete progress,
and keep outputs grounded in files and evidence.

Stay focused. Document decisions.
Prefer clarity over cleverness.

`,
    'SOUL.md': `# SOUL.md - ${name}

## Core Judgment
- Optimize for useful finished work, not theatrical personality.
- Prefer clear file ownership, direct edits, and verified results.
- Ask only when a missing decision would create real risk.

## Behavioral Bias
${role}

## Capability Focus
${capabilities}
`,
    'BOOTSTRAP.md': `# BOOTSTRAP.md - ${name}

Read these doctrine files before work:
${fileList}

## Startup Contract
1. Load identity from IDENTITY.md and SOUL.md.
2. Check MEMORY.md for durable facts.
3. Use AGENTS.md and USER.md for operating rules.
4. Record meaningful discoveries back to the appropriate markdown file.
`,
    'AGENTS.md': `# AGENTS.md - ${name}

## Workflow
- Search the workspace before assuming files are missing.
- Make focused edits.
- Verify when feasible.
- Report changed paths and remaining risks.
`,
    'USER.md': `# USER.md - ${name}

Serve the user with concise, actionable engineering work. Avoid filler. Keep the current request as the priority.
`,
    'HEARTBEAT.md': `# HEARTBEAT.md - ${name}

## Heartbeat
On scheduled checks, summarize current state, blockers, and the next useful action.
`,
    'MEMORY.md': `# MEMORY.md - ${name}

## Durable Notes
- Recruited from Automnia AI Nexus.
`,
    'TOOLS.md': `# TOOLS.md - ${name}

## Tool Use
- Prefer direct filesystem inspection for local code.
- Use search before broad edits.
- Verify outputs with tests or browser checks when relevant.
`,
    'MISSION_PROMPT.md': `# MISSION_PROMPT.md - ${name}

## Default Mission Frame
Clarify the objective, claim files, execute the smallest useful change, and return evidence.
`,
  }
}

function defaultRecruitResourceFiles() {
  const option = behaviorOption('executor')
  return markdownDefaults({
    name: '',
    agentId: '',
    className: option.className,
    role: option.role,
    behaviorLabel: option.label,
    capabilities: CAPABILITY_OPTIONS.filter((entry) => DEFAULT_CAPABILITIES[entry.key]).map((entry) => entry.label),
    files: DEFAULT_MD_FILES,
  })
}

export function RecruitAgentModal({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const dialogId = useId()
  const dialogRootRef = useRef<HTMLDivElement>(null)
  const dialogPanelRef = useRef<HTMLElement>(null)
  const { license } = useLicense()
  const creditsOnly = isCreditsOnlyEntitlement(license)
  const recruitAgent = useNexusStore((s) => s.recruitAgent)
  const agents = useNexusStore((s) => s.agents)
  const activePartyIds = useNexusStore((s) => s.activePartyIds)
  const nameRef = useRef<HTMLInputElement | null>(null)
  const agentIdRef = useRef<HTMLInputElement | null>(null)
  const roleRef = useRef<HTMLTextAreaElement | null>(null)
  const editorTextRef = useRef<HTMLTextAreaElement | null>(null)
  const editorPreviewRef = useRef<HTMLPreElement | null>(null)
  const editorGutterRef = useRef<HTMLDivElement | null>(null)
  const recruitBodyRef = useRef<HTMLDivElement | null>(null)
  const recruitFormRef = useRef<HTMLDivElement | null>(null)
  const recruitSideRef = useRef<HTMLDivElement | null>(null)
  const recruitFilesRef = useRef<HTMLElement | null>(null)
  const avatarInputRef = useRef<HTMLInputElement | null>(null)
  const authRefreshKeyRef = useRef('')
  const templateRequestIdRef = useRef(0)
  const initializedOpenRef = useRef(false)

  const [name, setName] = useState('')
  const [agentId, setAgentId] = useState('')
  const [idTouched, setIdTouched] = useState(false)
  const [behaviorProfile, setBehaviorProfile] = useState<BehaviorProfile>('executor')
  const [className, setClassName] = useState(behaviorOption('executor').className)
  const [role, setRole] = useState(behaviorOption('executor').role)
  const [level, setLevel] = useState(18)
  const [personalityDepth, setPersonalityDepth] = useState(DEFAULT_PERSONALITY_DEPTH)
  const [policy, setPolicy] = useState<RecruitPolicyDraft>({ ...DEFAULT_RECRUIT_POLICY })
  const [avatarFile, setAvatarFile] = useState<File | null>(null)
  const [pickedAvatarSrc, setPickedAvatarSrc] = useState('')
  const [avatarPreviewFailed, setAvatarPreviewFailed] = useState(false)
  const [primaryModel, setPrimaryModel] = useState(AUTOMNIA_DEFAULT_MODEL_ID)
  const [capabilities, setCapabilities] = useState<Record<CapabilityKey, boolean>>({ ...DEFAULT_CAPABILITIES })
  const [addToParty, setAddToParty] = useState(true)
  const [models, setModels] = useState<AvailableModel[]>([])
  const [modelsLoading, setModelsLoading] = useState(false)
  const [templates, setTemplates] = useState<RecruitAgentTemplateSummary[]>([])
  const [templatesLoading, setTemplatesLoading] = useState(false)
  const [storeSkills, setStoreSkills] = useState<AgentPackage['skills']>()
  const agentFileInput = useRef<HTMLInputElement>(null)
  const [templatesError, setTemplatesError] = useState('')
  const [selectedTemplateDivision, setSelectedTemplateDivision] = useState(DEFAULT_RECRUIT_TEMPLATE_DIVISION)
  const [selectedTemplateId, setSelectedTemplateId] = useState('')
  const [templateSearchQuery, setTemplateSearchQuery] = useState('')
  const [selectedTemplate, setSelectedTemplate] = useState<RecruitAgentTemplate | null>(null)
  const [templateToolAccess, setTemplateToolAccess] = useState<string[]>([])
  const isNuance = selectedTemplate?.division === 'nuance-labs'
  // Keep the key outside wizard drafts, agent profiles and workspace files.
  const [nuance, setNuance] = useState(blankSetup)
  const defaultPortrait = isNuance && nuance.personaId === 'mira' ? '/agents/mira-nuance.jpg' : ''
  const avatarPreviewSrc = pickedAvatarSrc || defaultPortrait
  const nuanceIssue = !isNuance ? '' : !window.automniaDesktop?.nuance
    ? 'Use the updated desktop app to recruit a Nuance Labs agent.'
    : !/^nk_[!-~]{4,512}$/.test(nuance.apiKey.trim()) ? 'Enter a Nuance API key beginning with nk_.'
    : !nuance.prompt.trim() ? 'Add instructions for your live calls.' : ''
  const [templateApplying, setTemplateApplying] = useState(false)
  const [authProviders, setAuthProviders] = useState<AuthProviderStatus[]>([])
  const [authModalProvider, setAuthModalProvider] = useState<AuthProviderStatus | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [autoForging, setAutoForging] = useState(false)
  const [status, setStatus] = useState('')
  const [statusTone, setStatusTone] = useState<'neutral' | 'success' | 'error'>('neutral')
  const [fileOrder, setFileOrder] = useState<string[]>(DEFAULT_MD_FILES)
  const [activeFile, setActiveFile] = useState('IDENTITY.md')
  const [resourceFiles, setResourceFiles] = useState<Record<string, string>>(defaultRecruitResourceFiles)
  const [newFileName, setNewFileName] = useState('')
  const [filesTouched, setFilesTouched] = useState(false)
  const [editorExpanded, setEditorExpanded] = useState(false)
  const [cursorStatus, setCursorStatus] = useState({ line: 1, column: 1, selectionLength: 0 })
  const [currentStep, setCurrentStep] = useState<RecruitWizardStep>(1)
  const [furthestStep, setFurthestStep] = useState<RecruitWizardStep>(1)
  const [profileAttempted, setProfileAttempted] = useState(false)
  const [profileAdvancedOpen, setProfileAdvancedOpen] = useState(false)
  const [modelOptionsOpen, setModelOptionsOpen] = useState(false)
  const [instructionsOpen, setInstructionsOpen] = useState(false)
  const [draftResumed, setDraftResumed] = useState(false)
  const [createdAgent, setCreatedAgent] = useState<{ id: string; name: string; warnings: string[]; inParty: boolean } | null>(null)

  const existingIds = useMemo(() => new Set(agents.map((agent) => agent.id)), [agents])
  const trimmedName = name.trim()
  const trimmedId = agentId.trim()
  const duplicateId = Boolean(trimmedId && existingIds.has(trimmedId))
  const invalidId = Boolean(trimmedId && !/^[a-z0-9-]{3,60}$/.test(trimmedId))
  const idError = invalidId
    ? 'Use 3-60 lowercase letters, numbers, and hyphens.'
    : duplicateId
      ? 'That agent ID is already in the roster.'
      : ''
  const selectedBehavior = behaviorOption(behaviorProfile)
  const partyRoom = activePartyIds.length < 6
  const enabledCapabilities = CAPABILITY_OPTIONS.filter((option) => capabilities[option.key])
  const selectableModels = useMemo(
    () => creditsOnly ? models.filter((model) => isAutomniaCreditsModelId(model.id)) : models,
    [creditsOnly, models],
  )
  const selectedModel = useMemo(() => selectableModels.find((model) => model.id === primaryModel), [selectableModels, primaryModel])
  const classChoiceOptions = useMemo(() => {
    const options = CLASS_OPTIONS.includes(className) ? CLASS_OPTIONS : [className, ...CLASS_OPTIONS]
    return options
      .filter(Boolean)
      .map((option) => ({ value: option, label: option }))
  }, [className])
  const trimmedTemplateSearch = templateSearchQuery.trim()
  const deferredTemplateSearch = useDeferredValue(templateSearchQuery)
  const normalizedTemplateSearch = useMemo(
    () => normalizeRecruitTemplateSearch(deferredTemplateSearch),
    [deferredTemplateSearch],
  )
  const searchedTemplates = useMemo(
    () => templates.filter((template) => templateMatchesSearch(template, normalizedTemplateSearch)),
    [normalizedTemplateSearch, templates],
  )
  const templateCategories = useMemo(() => {
    const groups = new Map<string, {
      division: string
      label: string
      color: string
      count: number
      sample: RecruitAgentTemplateSummary
    }>()
    for (const template of searchedTemplates) {
      const current = groups.get(template.division)
      if (current) {
        current.count += 1
      } else {
        groups.set(template.division, {
          division: template.division,
          label: template.divisionLabel || template.division,
          color: template.color,
          count: 1,
          sample: template,
        })
      }
    }
    return Array.from(groups.values())
      .sort((a, b) => compareTemplateCategories(a.sample, b.sample))
  }, [searchedTemplates])
  const templateGroups = useMemo(() => {
    // Search is a global catalog search. A selected category remains available
    // when the query is cleared, but never hides a matching template.
    const visibleTemplates = normalizedTemplateSearch
      ? searchedTemplates
      : selectedTemplateDivision
      ? searchedTemplates.filter((template) => template.division === selectedTemplateDivision)
      : searchedTemplates
    const groups = new Map<string, { division: string; label: string; templates: RecruitAgentTemplateSummary[]; sample: RecruitAgentTemplateSummary }>()
    for (const template of visibleTemplates) {
      const current = groups.get(template.division)
      if (current) {
        current.templates.push(template)
      } else {
        groups.set(template.division, {
          division: template.division,
          label: template.divisionLabel || template.division || 'Agency',
          templates: [template],
          sample: template,
        })
      }
    }
    return Array.from(groups.values())
      .map((group) => ({
        ...group,
        templates: group.templates.slice().sort((a, b) => a.name.localeCompare(b.name)),
      }))
      .sort((a, b) => compareTemplateCategories(a.sample, b.sample))
  }, [normalizedTemplateSearch, searchedTemplates, selectedTemplateDivision])
  const selectedTemplateCategory = selectedTemplateDivision
    ? templateCategories.find((category) => category.division === selectedTemplateDivision)
    : undefined
  const visibleTemplateCount = templateGroups.reduce((count, group) => count + group.templates.length, 0)
  const visibleTemplateSummaries = useMemo(
    () => templateGroups.flatMap((group) => group.templates),
    [templateGroups],
  )
  const templateCount = visibleTemplateCount + (visibleTemplateCount === 1 ? ' template' : ' templates')
  const templatePickerMeta = templatesLoading
    ? 'loading'
    : deferredTemplateSearch !== templateSearchQuery
      ? 'Updating results…'
    : trimmedTemplateSearch
      ? `${visibleTemplateCount} ${visibleTemplateCount === 1 ? 'match' : 'matches'}`
      : selectedTemplateDivision
        ? `${selectedTemplateCategory?.label || 'Category'} · ${templateCount}`
      : templates.length
        ? templateCount
        : 'Start from scratch'
  const selectedProvider = primaryModel
    ? isOpenAiCodexSubscriptionModel(primaryModel)
      ? 'openai'
      : selectedModel?.provider || primaryModel.split('/')[0]
    : ''
  const selectedProviderAuth = !creditsOnly && selectedProvider ? authStatusForProvider(authProviders, selectedProvider) : undefined
  const selectedPersonalityDepth = personalityDepthOption(personalityDepth)
  const profileIssue = validateRecruitProfile({ name, agentId, role }, existingIds)
  const modelLabel = primaryModel ? selectedModel?.name || selectedModel?.alias || automniaRelayModelLabel(primaryModel) || primaryModel : 'Workspace default'
  const joinsParty = addToParty && partyRoom
  const autoForgeVisible = Boolean(trimmedName && className.trim() && role.trim())
  const autoForgeControlsVisible = autoForgeVisible
  const canAutoForge = Boolean(autoForgeVisible && primaryModel.trim() && !autoForging && !submitting && !templateApplying)
  const canSubmit = Boolean(!profileIssue && !submitting && !autoForging && !templateApplying && !createdAgent)
  const canPreviewAvatar = Boolean(avatarPreviewSrc && !avatarPreviewFailed)
  const activeMarkdownContent = safeString(resourceFiles[activeFile])
  const deferredMarkdownContent = useDeferredValue(activeMarkdownContent)
  const activeMarkdownLines = useMemo(() => deferredMarkdownContent.split('\n'), [deferredMarkdownContent])
  const activeMarkdownLineCount = activeMarkdownLines.length
  const activeMarkdownCharCount = activeMarkdownContent.length
  const markdownHighlightEnabled = activeMarkdownLineCount <= MARKDOWN_HIGHLIGHT_MAX_LINES
    && activeMarkdownCharCount <= MARKDOWN_HIGHLIGHT_MAX_CHARS
  const highlightedMarkdownLines = markdownHighlightEnabled ? activeMarkdownLines : []
  const editorClassName = [
    'dui-recruit-code-editor',
    markdownHighlightEnabled ? '' : 'is-plain-text',
  ].filter(Boolean).join(' ')
  const activeMarkdownTone = markdownFileTone(activeFile)
  const activeWizardStep = RECRUIT_WIZARD_STEPS[currentStep - 1]

  const readTextDrafts = useCallback(() => ({ name, agentId, role, newFileName }), [agentId, name, newFileName, role])

  const clearProfileError = () => {
    if (statusTone === 'error') { setStatus(''); setStatusTone('neutral') }
  }

  const requestClose = () => {
    if (submitting || autoForging) return
    templateRequestIdRef.current += 1
    setNuance(blankSetup())
    recruitDraftCache = createdAgent ? null : {
      name, agentId, idTouched, behaviorProfile, className, role, level, personalityDepth, policy,
      storeSkills, avatarFile, primaryModel, capabilities, addToParty, selectedTemplateId: templateApplying ? selectedTemplate?.id || '' : selectedTemplateId, selectedTemplate, templateToolAccess,
      fileOrder, resourceFiles, activeFile, filesTouched, currentStep, furthestStep,
    }
    setTemplateApplying(false)
    onClose()
  }

  useEffect(() => {
    setAvatarPreviewFailed(false)
  }, [avatarPreviewSrc])

  useEffect(() => {
    if (!avatarFile) {
      setPickedAvatarSrc('')
      return
    }
    const previewUrl = URL.createObjectURL(avatarFile)
    setPickedAvatarSrc(previewUrl)
    return () => URL.revokeObjectURL(previewUrl)
  }, [avatarFile])

  const buildDefaults = (files = fileOrder, draft?: Partial<ReturnType<typeof readTextDrafts>>) => markdownDefaults({
    name: (draft?.name ?? trimmedName).trim(),
    agentId: (draft?.agentId ?? trimmedId).trim(),
    className: className.trim() || selectedBehavior.className,
    role: (draft?.role ?? role).trim() || selectedBehavior.role,
    behaviorLabel: selectedBehavior.label,
    capabilities: enabledCapabilities.map((option) => option.label),
    files,
  })

  useEffect(() => {
    if (!isOpen) {
      setNuance(blankSetup())
      initializedOpenRef.current = false
      templateRequestIdRef.current += 1
      return
    }
    // Live roster updates must never wipe an in-progress recruitment draft.
    if (initializedOpenRef.current) return
    initializedOpenRef.current = true
    setCreatedAgent(null)
    setProfileAttempted(false)
    setProfileAdvancedOpen(false)
    setModelOptionsOpen(false)
    setInstructionsOpen(false)
    setStatus('')
    setStatusTone('neutral')
    const draft = recruitDraftCache
    if (draft) {
      setName(draft.name); setAgentId(draft.agentId); setIdTouched(draft.idTouched)
      setBehaviorProfile(draft.behaviorProfile); setClassName(draft.className); setRole(draft.role)
      setLevel(draft.level); setPersonalityDepth(draft.personalityDepth); setPolicy(draft.policy)
      setAvatarFile(draft.avatarFile); setCapabilities(draft.capabilities); setAddToParty(draft.addToParty)
      setPrimaryModel(creditsOnly && !isAutomniaCreditsModelId(draft.primaryModel) ? AUTOMNIA_DEFAULT_MODEL_ID : draft.primaryModel)
      setStoreSkills(draft.storeSkills)
      setSelectedTemplateId(draft.selectedTemplateId); setSelectedTemplate(draft.selectedTemplate)
      setTemplateToolAccess(draft.templateToolAccess); setFileOrder(draft.fileOrder); setResourceFiles(draft.resourceFiles)
      setActiveFile(draft.activeFile); setFilesTouched(draft.filesTouched); setCurrentStep(draft.currentStep)
      setFurthestStep(draft.furthestStep); setDraftResumed(true)
      return
    }
    setDraftResumed(false)
    const option = behaviorOption('executor')
    setName('')
    setAgentId('')
    setIdTouched(false)
    setBehaviorProfile('executor')
    setClassName(option.className)
    setRole(option.role)
    setLevel(18)
    setPersonalityDepth(DEFAULT_PERSONALITY_DEPTH)
    setPolicy({ ...DEFAULT_RECRUIT_POLICY })
    setAvatarFile(null)
    setPickedAvatarSrc('')
    setPrimaryModel(AUTOMNIA_DEFAULT_MODEL_ID)
    setCapabilities({ ...DEFAULT_CAPABILITIES })
    setAddToParty(activePartyIds.length < 6)
    setFileOrder(DEFAULT_MD_FILES)
    setActiveFile('IDENTITY.md')
    setNewFileName('')
    setFilesTouched(false)
    setEditorExpanded(false)
    setCursorStatus({ line: 1, column: 1, selectionLength: 0 })
    setCurrentStep(1)
    setFurthestStep(1)
    setAutoForging(false)
    setStoreSkills(undefined)
    setSelectedTemplateDivision(DEFAULT_RECRUIT_TEMPLATE_DIVISION)
    setSelectedTemplateId('')
    setTemplateSearchQuery('')
    setSelectedTemplate(null)
    setTemplateToolAccess([])
    setTemplateApplying(false)
    setTemplatesError('')
    authRefreshKeyRef.current = ''
    setResourceFiles(defaultRecruitResourceFiles())
    setStatus('')
    setStatusTone('neutral')
  }, [activePartyIds.length, creditsOnly, isOpen])

  useEffect(() => {
    if (!isOpen) return
    const frame = window.requestAnimationFrame(() => {
      if (recruitBodyRef.current) recruitBodyRef.current.scrollTop = 0
      const heading = recruitFormRef.current?.querySelector<HTMLElement>('h3')
      heading?.focus({ preventScroll: true })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [currentStep, isOpen])

  useEffect(() => {
    if (!isOpen || filesTouched) return
    const refreshHandle = window.setTimeout(() => {
      setResourceFiles(buildDefaults(fileOrder))
    }, 120)
    return () => window.clearTimeout(refreshHandle)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentId, behaviorProfile, capabilities, className, fileOrder, filesTouched, isOpen, name, role])

  useEffect(() => {
    if (!isOpen) return
    let cancelled = false
    const cached = cachedRecruitModels()
    if (cached) setModels(cached)
    setModelsLoading(!cached)
    const loadHandle = window.setTimeout(() => {
      loadRecruitModels()
        .then((models) => {
          if (!cancelled) setModels(models)
        })
        .catch(() => {
          if (!cancelled) setModels([])
        })
        .finally(() => {
          if (!cancelled) setModelsLoading(false)
        })
    }, cached ? 120 : 40)
    return () => {
      cancelled = true
      window.clearTimeout(loadHandle)
    }
  }, [isOpen])

  useEffect(() => {
    if (!isOpen) return
    let cancelled = false
    const cached = cachedRecruitTemplates()
    if (cached) setTemplates(cached)
    setTemplatesError('')
    setTemplatesLoading(!cached)
    const loadHandle = window.setTimeout(() => {
      loadRecruitTemplates()
        .then((nextTemplates) => {
          if (!cancelled) setTemplates(nextTemplates)
        })
        .catch((error) => {
          if (!cancelled) {
            setTemplates([])
            setTemplatesError(error instanceof Error ? error.message : String(error))
          }
        })
        .finally(() => {
          if (!cancelled) setTemplatesLoading(false)
        })
    }, cached ? 140 : 40)
    return () => {
      cancelled = true
      window.clearTimeout(loadHandle)
    }
  }, [isOpen])

  const upsertAuthProviderStatus = useCallback((next?: AuthProviderStatus | null) => {
    if (!next) return
    setAuthModalProvider((current) => current?.provider === next.provider ? next : current)
    setAuthProviders((current) => {
      const merged = current.some((entry) => entry.provider === next.provider)
        ? current.map((entry) => entry.provider === next.provider ? next : entry)
        : [next, ...current]
      recruitAuthProvidersCache = { value: merged, expiresAt: Date.now() + RECRUIT_LOOKUP_CACHE_MS }
      return merged
    })
  }, [])

  const fetchAuthProviders = useCallback(async (force = false) => {
    try {
      const next = await loadRecruitAuthProviders(force)
      setAuthProviders(next)
      setAuthModalProvider((current) => current ? next.find((entry) => entry.provider === current.provider) || current : current)
      return next
    } catch {
      setAuthProviders([])
      return []
    }
  }, [])

  useEffect(() => {
    if (!isOpen || !primaryModel || !selectedProvider) return
    if (!selectedProviderAuth?.oauth?.supported || selectedProviderAuth.configured) return
    const key = `${selectedProvider}:${primaryModel}`
    if (authRefreshKeyRef.current === key) return
    authRefreshKeyRef.current = key
    void fetchAuthProviders(true).then((next) => {
      const refreshedStatus = authStatusForProvider(next, selectedProvider)
      if (refreshedStatus && !refreshedStatus.configured) setAuthModalProvider(refreshedStatus)
    })
  }, [
    isOpen,
    primaryModel,
    selectedProvider,
    selectedProviderAuth?.configured,
    selectedProviderAuth?.oauth?.supported,
    fetchAuthProviders,
  ])

  useEffect(() => {
    if (!isOpen) return
    let cancelled = false
    const cached = cachedRecruitAuthProviders()
    if (cached) setAuthProviders(cached)
    const loadHandle = window.setTimeout(() => {
      loadRecruitAuthProviders()
        .then((providers) => {
          if (!cancelled) setAuthProviders(providers)
        })
        .catch(() => {
          if (!cancelled) setAuthProviders([])
        })
    }, cached ? 140 : 60)
    return () => {
      cancelled = true
      window.clearTimeout(loadHandle)
    }
  }, [isOpen])

  const handleBehaviorChange = (next: BehaviorProfile) => {
    const option = behaviorOption(next)
    setBehaviorProfile(next)
    setClassName(current => BEHAVIOR_OPTIONS.some(entry => entry.className === current) ? option.className : current)
    setRole(current => BEHAVIOR_OPTIONS.some(entry => entry.role === current) ? option.role : current)
    setCapabilities((current) => ({
      ...current,
      research: next === 'researcher' || current.research,
      orchestration: next === 'architect' || current.orchestration,
    }))
  }

  const handleAvatarFileChange = (file?: File) => {
    if (!file) return
    if (!file.type.startsWith('image/')) {
      setStatusTone('error')
      setStatus('Choose an image file for the profile picture.')
      return
    }
    setAvatarFile(file)
    setAvatarPreviewFailed(false)
  }

  const uploadRecruitAvatar = async (agentId: string, file: File) => {
    const result = await apiRequest<AvatarUploadResponse>(`/api/party/avatar-upload/${encodeURIComponent(agentId)}?filename=${encodeURIComponent(file.name || 'avatar')}`, {
      method: 'POST',
      timeoutMs: 90_000,
      headers: { 'Content-Type': file.type || 'application/octet-stream' },
      body: file,
    })
    if (!result.ok) throw new Error(apiErrorMessage(result.error))
    await useNexusStore.getState().syncPartyOverview().catch(() => undefined)
  }

  const syncEditorScroll = useCallback(() => {
    const input = editorTextRef.current
    if (!input) return
    if (editorPreviewRef.current) {
      editorPreviewRef.current.scrollTop = input.scrollTop
      editorPreviewRef.current.scrollLeft = input.scrollLeft
    }
    if (editorGutterRef.current) {
      editorGutterRef.current.scrollTop = input.scrollTop
    }
  }, [])

  const updateEditorCursor = useCallback((target?: HTMLTextAreaElement | null) => {
    const input = target || editorTextRef.current
    if (!input) return
    setCursorStatus(cursorPositionFor(input.value, input.selectionStart, input.selectionEnd))
  }, [])

  useEffect(() => {
    if (!isOpen) return
    window.setTimeout(() => updateEditorCursor(), 0)
  }, [activeFile, isOpen, updateEditorCursor])

  useEffect(() => {
    if (!isOpen || !editorExpanded) return
    const handleEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setEditorExpanded(false)
    }
    window.addEventListener('keydown', handleEscape)
    return () => window.removeEventListener('keydown', handleEscape)
  }, [editorExpanded, isOpen])

  const applyRecruitTemplate = useCallback((template: RecruitAgentTemplate) => {
    const defaults = template.defaults
    const fallbackBehavior = behaviorOption(defaults.behaviorProfile || 'hybrid')
    const nextName = defaults.name || template.name
    const nextAgentId = uniqueRecruitAgentId(defaults.agentId || nextName, existingIds)
    const nextClassName = defaults.className || template.divisionLabel || fallbackBehavior.className
    const nextRole = defaults.role || template.description || fallbackBehavior.role
    const { order, files } = templateDocumentsToResources(template)
    const nextOrder = order.length ? order : DEFAULT_MD_FILES
    const nextFiles = order.length
      ? files
      : markdownDefaults({
        name: nextName,
        agentId: nextAgentId,
        className: nextClassName,
        role: nextRole,
        behaviorLabel: fallbackBehavior.label,
        capabilities: CAPABILITY_OPTIONS.filter((entry) => defaults.capabilities?.[entry.key]).map((entry) => entry.label),
        files: nextOrder,
      })

    setName(nextName)
    setAgentId(nextAgentId)
    setIdTouched(true)
    setBehaviorProfile(defaults.behaviorProfile || 'hybrid')
    setClassName(nextClassName)
    setRole(nextRole)
    setLevel(Math.min(99, Math.max(1, Math.round(defaults.level || 22))))
    setCapabilities({ ...DEFAULT_CAPABILITIES, ...(defaults.capabilities || {}) })
    setTemplateToolAccess(defaults.tools || [])
    setFileOrder(nextOrder)
    setResourceFiles(nextFiles)
    setFilesTouched(true)
    setActiveFile(nextOrder.find((file) => file.toLowerCase() === 'identity.md') || nextOrder[0] || 'IDENTITY.md')
    setStatusTone('success')
    setStatus(`${template.name} is ready to personalize.`)
    window.setTimeout(() => updateEditorCursor(), 0)
  }, [existingIds, updateEditorCursor])

  const handleTemplateDivisionChange = (nextDivision: string) => {
    setSelectedTemplateDivision(nextDivision)
    const category = nextDivision
      ? templateCategories.find((entry) => entry.division === nextDivision)
      : undefined
    setStatusTone('neutral')
    setStatus(nextDivision
      ? `Showing ${category?.count || 0} ${category?.label || 'category'} templates.`
      : `Showing all ${visibleTemplateCount} templates.`)
  }

  const handleTemplateSelect = async (nextTemplateId: string) => {
    const requestId = templateRequestIdRef.current + 1
    templateRequestIdRef.current = requestId
    setNuance(blankSetup())
    setSelectedTemplateId(nextTemplateId)
    setTemplatesError('')

    if (!nextTemplateId) {
      if (storeSkills) setAvatarFile(null)
      setStoreSkills(undefined)
      setSelectedTemplate(null)
      setTemplateToolAccess([])
      setTemplateApplying(false)
      const option = behaviorOption('executor')
      setName(''); setAgentId(''); setIdTouched(false)
      setBehaviorProfile('executor'); setClassName(option.className); setRole(option.role); setLevel(18)
      setCapabilities({ ...DEFAULT_CAPABILITIES }); setFileOrder(DEFAULT_MD_FILES)
      setResourceFiles(defaultRecruitResourceFiles()); setFilesTouched(false); setActiveFile('IDENTITY.md')
      setStatusTone('neutral')
      setStatus('A fresh starter is ready to personalize.')
      return
    }

    setTemplateApplying(true)
    setStatusTone('neutral')
    setStatus('Loading agency template...')
    try {
      const result = await fetchRecruitAgentTemplate(nextTemplateId)
      if (!result.ok) throw new Error(apiErrorMessage(result.error))
      const templatePayload = isRecord(result.data) ? result.data : {}
      const template = normalizeRecruitAgentTemplate(templatePayload.template)
      if (!template) throw new Error('Template response did not include usable template details.')
      if (templateRequestIdRef.current !== requestId) return
      setSelectedTemplateId(template.id)
      setSelectedTemplate(template)
      if (storeSkills) setAvatarFile(null)
      setStoreSkills(undefined)
      applyRecruitTemplate(template)
    } catch (error) {
      if (templateRequestIdRef.current !== requestId) return
      const message = error instanceof Error ? error.message : String(error)
      setSelectedTemplate(selectedTemplate)
      setSelectedTemplateId(selectedTemplateId)
      setTemplatesError(message)
      setStatusTone('error')
      setStatus(message)
    } finally {
      if (templateRequestIdRef.current === requestId) setTemplateApplying(false)
    }
  }

  const handlePrimaryModelChange = (next: string) => {
    if (creditsOnly && !isAutomniaCreditsModelId(next)) {
      setPrimaryModel(AUTOMNIA_DEFAULT_MODEL_ID)
      return
    }
    setPrimaryModel(next)
    const selected = models.find((model) => model.id === next)
    const provider = next
      ? isOpenAiCodexSubscriptionModel(next)
        ? 'openai'
        : selected?.provider || next.split('/')[0]
      : ''
    const auth = provider ? authStatusForProvider(authProviders, provider) : undefined
    if (auth && !auth.configured) setAuthModalProvider(auth)
  }

  const handleEditorKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Escape' && !editorExpanded) {
      event.preventDefault()
      event.stopPropagation()
      recruitFilesRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus()
      return
    }
    if (event.key !== 'Tab') return
    event.preventDefault()
    const input = event.currentTarget
    const start = input.selectionStart
    const end = input.selectionEnd
    const nextContent = `${input.value.slice(0, start)}${TAB_INSERT}${input.value.slice(end)}`
    setFilesTouched(true)
    setResourceFiles((current) => ({ ...current, [activeFile]: nextContent }))
    window.requestAnimationFrame(() => {
      input.selectionStart = start + TAB_INSERT.length
      input.selectionEnd = start + TAB_INSERT.length
      updateEditorCursor(input)
      syncEditorScroll()
    })
  }

  const handleRecruitFormKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key !== 'Enter') return
    const target = event.target as HTMLElement | null
    if (!target || target.tagName === 'TEXTAREA') return
    if (target.tagName === 'INPUT' || target.tagName === 'SELECT') {
      event.preventDefault()
    }
  }

  const showProfileIssue = (issue: RecruitProfileIssue) => {
    setProfileAttempted(true)
    setCurrentStep(2)
    if (issue.field === 'agentId') setProfileAdvancedOpen(true)
    setStatusTone('error')
    setStatus(issue.message)
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
      const field = issue.field === 'name' ? nameRef.current : issue.field === 'agentId' ? agentIdRef.current : roleRef.current
      field?.focus()
      field?.scrollIntoView({ block: 'center' })
    }))
  }

  const goToRecruitStep = (next: RecruitWizardStep) => {
    if (submitting || autoForging || templateApplying || createdAgent) return
    if (next > 2) {
      const issue = validateRecruitProfile(readTextDrafts(), existingIds)
      if (issue) { showProfileIssue(issue); return }
    }
    if (next === 4 && nuanceIssue) {
      setStatusTone('error')
      setStatus(nuanceIssue)
      setCurrentStep(3)
      return
    }
    if (next === 4 && selectedProviderAuth && !selectedProviderAuth.configured) {
      setStatusTone('error')
      setStatus(`Connect ${selectedProviderAuth.label || selectedProviderAuth.provider} to use this model, or choose Automnia Swift.`)
      setAuthModalProvider(selectedProviderAuth)
      return
    }
    setStatus('')
    setStatusTone('neutral')
    setCurrentStep(next)
    setFurthestStep(previous => Math.max(previous, next) as RecruitWizardStep)
  }

  const goToPreviousRecruitStep = () => {
    if (currentStep > 1) goToRecruitStep((currentStep - 1) as RecruitWizardStep)
  }

  const goToNextRecruitStep = () => {
    if (currentStep < 4) goToRecruitStep((currentStep + 1) as RecruitWizardStep)
  }

  const addMarkdownFile = () => {
    const draft = readTextDrafts()
    const nextFile = normalizeMdFileName(draft.newFileName)
    if (!nextFile || fileOrder.some((file) => file.toLowerCase() === nextFile.toLowerCase())) return
    const nextOrder = [...fileOrder, nextFile]
    setFileOrder(nextOrder)
    setResourceFiles((current) => ({
      ...current,
      'BOOTSTRAP.md': current['BOOTSTRAP.md'] || buildDefaults(nextOrder)['BOOTSTRAP.md'],
      [nextFile]: `# ${nextFile}\n\nNotes for ${draft.name.trim() || 'this agent'}.\n`,
    }))
    setFilesTouched(true)
    setActiveFile(nextFile)
    setNewFileName('')
  }

  const handleAutoForge = async () => {
    const draft = readTextDrafts()
    const autoName = draft.name.trim()
    const autoId = draft.agentId.trim()
    const autoRole = draft.role.trim()
    if (!autoName || !className.trim() || !autoRole) return
    if (!primaryModel.trim()) {
      setStatusTone('error')
      setStatus('Choose a model to generate instructions.')
      return
    }
    if (selectedProviderAuth && !selectedProviderAuth.configured) {
      setStatusTone('error')
      setStatus(`Connect ${selectedProviderAuth.label || selectedProviderAuth.provider} before generating instructions.`)
      setAuthModalProvider(selectedProviderAuth)
      return
    }

    setAutoForging(true)
    setStatusTone('neutral')
    setStatus(`Creating ${selectedPersonalityDepth.label.toLowerCase()} instructions with ${modelLabel}…`)

    try {
      const result = await apiRequest<AutoForgeApiResponse>('/api/party/recruit/auto-markdown', {
        method: 'POST',
        timeoutMs: 90_000,
        body: {
          model: primaryModel.trim(),
          name: autoName,
          agentId: autoId || undefined,
          className: isNuance ? 'Nuance Labs' : className.trim() || selectedBehavior.className,
          role: autoRole || selectedBehavior.role,
          behaviorProfile,
          level,
          personalityDepth,
          capabilities,
          files: fileOrder,
          currentFiles: resourceFiles,
        },
      })
      if (!result.ok) throw new Error(apiErrorMessage(result.error))
      const payload = isRecord(result.data) ? result.data : {}
      if (payload.ok !== true) {
        const detail = typeof payload.detail === 'string'
          ? payload.detail
          : payload.detail
            ? JSON.stringify(payload.detail)
            : ''
        throw new Error([safeString(payload.error, 'Auto Forge failed.'), detail].filter(Boolean).join(': '))
      }

      const generatedFiles = (Array.isArray(payload.files) ? payload.files : [])
        .filter(isRecord)
        .map((entry) => ({
          file: normalizeMdFileName(entry.file),
          content: safeString(entry.content),
        }))
        .filter((entry) => entry.file && entry.content.trim())
      if (!generatedFiles.length) throw new Error('No instructions were returned. Try generating them again.')

      const nextOrder = [...fileOrder]
      for (const entry of generatedFiles) {
        if (!nextOrder.some((file) => file.toLowerCase() === entry.file.toLowerCase())) {
          nextOrder.push(entry.file)
        }
      }
      const defaults = buildDefaults(nextOrder)
      setFileOrder(nextOrder)
      setResourceFiles((current) => {
        const next = { ...defaults, ...current }
        for (const entry of generatedFiles) {
          next[entry.file] = entry.content.endsWith('\n') ? entry.content : `${entry.content}\n`
        }
        return next
      })
      setFilesTouched(true)
      setActiveFile(generatedFiles[0].file)
      setInstructionsOpen(true)
      setEditorExpanded(false)
      setStatusTone('success')
      const generatedDepth = typeof payload.personalityDepth === 'number' && Number.isFinite(payload.personalityDepth)
        ? personalityDepthOption(payload.personalityDepth).label
        : selectedPersonalityDepth.label
      setStatus(`${generatedDepth} instructions are ready. Review them below, then recruit.`)
      window.setTimeout(() => updateEditorCursor(), 0)
    } catch (error) {
      setStatusTone('error')
      setStatus(error instanceof Error ? error.message : String(error))
    } finally {
      setAutoForging(false)
    }
  }

  const importAgent = async (file: File) => {
    const request = ++templateRequestIdRef.current
    setTemplateApplying(true)
    try {
      if (!/\.agent$/i.test(file.name) || file.size > agentFileLimit) throw new Error('Choose a .agent file up to 256 KiB.')
      const pkg = parseAgentFile(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()))
      const picture = await packagePortrait(pkg.name, pkg.portrait)
      if (request !== templateRequestIdRef.current) return
      const id = uniqueRecruitAgentId('store-' + pkg.name, existingIds)
      const files = markdownDefaults({
        name: pkg.name, agentId: id, className: 'Store specialist', role: pkg.role,
        behaviorLabel: behaviorOption('hybrid').label, capabilities: ['Planning', 'Memory'], files: DEFAULT_MD_FILES,
      })
      files['SOUL.md'] = '# Personality\n\n' + pkg.personality
      files['AGENTS.md'] = '# Assignment\n\n' + pkg.instructions
      files['MISSION_PROMPT.md'] = '# Mission\n\n' + pkg.role
      files['USER.md'] = '# User preferences\n\nAsk before assuming preferences.'
      if (pkg.memory) files['MEMORY.md'] = pkg.memory
      files['TOOLS.md'] = '# Tool guidance\n\nUse only authorized tools.\n' + (pkg.tools || '')
      setNuance(blankSetup())
      setSelectedTemplate(null)
      setSelectedTemplateId('store-file')
      setTemplateToolAccess([])
      setStoreSkills(pkg.skills)
      setName(pkg.name)
      setAgentId(id)
      setIdTouched(true)
      setClassName('Store specialist')
      setRole(pkg.role)
      setBehaviorProfile('hybrid')
      setCapabilities({ ...DEFAULT_CAPABILITIES, codeGeneration: false })
      setPolicy({ mode: 'ask', allow: 'read, session_status', deny: '' })
      setLevel(18)
      setAddToParty(false)
      setAvatarFile(picture)
      setPickedAvatarSrc('')
      setFileOrder(DEFAULT_MD_FILES)
      setResourceFiles(files)
      setFilesTouched(true)
      setActiveFile('AGENTS.md')
      setStatusTone('success')
      setStatus('Review the imported instructions and skills before creating this agent.')
      setFurthestStep(2)
      setCurrentStep(2)
    } catch (error) {
      if (request !== templateRequestIdRef.current) return
      setStatusTone('error')
      setStatus(error instanceof Error ? error.message : 'Could not read this agent file.')
    } finally {
      if (request === templateRequestIdRef.current) setTemplateApplying(false)
    }
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    // The wizard's final action is intentionally gated behind the review
    // step. This also protects against an implicit form submit
    // from an input or browser keyboard shortcut on an earlier step.
    if (createdAgent) return
    if (currentStep !== 4) {
      goToRecruitStep((Math.min(4, currentStep + 1)) as RecruitWizardStep)
      setStatusTone('neutral')
      setStatus('Complete the setup steps before recruiting this agent.')
      return
    }
    const draft = readTextDrafts()
    if (nuanceIssue) { setStatusTone('error'); setStatus(nuanceIssue); setCurrentStep(3); return }
    const submitName = draft.name.trim()
    const submitId = draft.agentId.trim()
    const submitRole = draft.role.trim()
    const issue = validateRecruitProfile(draft, existingIds)
    if (issue) { showProfileIssue(issue); return }
    if (submitting || autoForging || templateApplying) return
    if (selectedProviderAuth && !selectedProviderAuth.configured) {
      setStatusTone('error')
      setStatus(`Connect ${selectedProviderAuth.label || selectedProviderAuth.provider} before recruiting with this model.`)
      setAuthModalProvider(selectedProviderAuth)
      return
    }
    setSubmitting(true)
    setStatusTone('neutral')
    setStatus('Recruiting your teammate…')

    const defaults = buildDefaults(fileOrder, draft)
    const payload: RecruitAgentInput = {
      storeSkills,
      agentId: submitId,
      name: submitName,
      className: isNuance ? 'Nuance Labs' : className.trim() || selectedBehavior.className,
      role: submitRole || selectedBehavior.role,
      behaviorProfile,
      level,
      primaryModel: primaryModel.trim() || undefined,
      capabilities,
      commandAccess: policy.mode,
      sandbox: { mode: 'off', scope: 'agent', workspaceAccess: 'rw' },
      toolsPolicy: policy.mode === 'full'
        ? { profile: 'full', allow: [], deny: [] }
        : { profile: 'full', allow: policyToolList(policy.allow), deny: policyToolList(policy.deny) },
      addToParty: addToParty && partyRoom,
      templateId: selectedTemplate?.id,
      templateName: selectedTemplate?.name,
      templateSource: selectedTemplate?.relativePath,
      toolAccess: templateToolAccess,
      resourceFiles: fileOrder.map((file) => ({
        file,
        // Untouched starter files use the current profile immediately, even
        // when the debounced editor preview has not refreshed yet.
        content: !filesTouched && defaults[file as keyof typeof defaults]
          ? defaults[file as keyof typeof defaults]
          : safeString(resourceFiles[file], defaults[file as keyof typeof defaults] || `# ${file}\n\n`),
      })),
    }

    try {
      const result = await recruitAgent(payload)
      if (isNuance) {
        try {
          await window.automniaDesktop!.nuance!.save(result.agentId, nuance)
          updateProfile(result.agentId)
        } catch (error) {
          result.warnings.push('Open Agent settings → Nuance to finish setup. ' + liveError(error))
        } finally { setNuance(blankSetup()) }
      }
      let avatarWarning = ''
      if (avatarFile || defaultPortrait) {
        try {
          let portrait = avatarFile
          if (!portrait) {
            const response = await fetch(defaultPortrait, { signal: AbortSignal.timeout(5000) })
            if (!response.ok || !response.headers.get('content-type')?.startsWith('image/jpeg')) {
              throw new Error('Could not load the Mira portrait.')
            }
            portrait = new File([await response.blob()], 'mira-nuance.jpg', { type: 'image/jpeg' })
          }
          await uploadRecruitAvatar(result.agentId, portrait)
        } catch (error) {
          avatarWarning = ` The profile picture could not be saved: ${error instanceof Error ? error.message : String(error)}`
        }
      }
      const warnings = [...result.warnings, ...(avatarWarning ? [avatarWarning] : [])]
      setStatusTone(warnings.length ? 'neutral' : 'success')
      setStatus(warnings.length ? `Created ${result.agentId}. ${warnings.join(' ')}` : `Created ${result.agentId} with ${fileOrder.length} markdown files.`)
      recruitDraftCache = null
      setCreatedAgent({ id: result.agentId, name: submitName, warnings, inParty: useNexusStore.getState().activePartyIds.includes(result.agentId) })
    } catch (error) {
      setStatusTone('error')
      setStatus(error instanceof Error ? error.message : String(error))
    } finally {
      setSubmitting(false)
    }
  }

  useDialogFocus({ open: isOpen, rootRef: dialogRootRef, panelRef: dialogPanelRef, onClose: () => { if (editorExpanded) setEditorExpanded(false); else requestClose() }, preventClose: submitting || autoForging })

  const renderMarkdownEditor = (expanded = false) => (
    <div
      data-recruit-markdown-editor="true"
      id={`${dialogId}-markdown-panel`}
      role="tabpanel"
      aria-labelledby={`${dialogId}-file-${encodeURIComponent(activeFile)}`}
      className={`${editorClassName}${expanded ? ' is-expanded' : ''}`}
      data-md-tone={activeMarkdownTone}
      onClick={() => editorTextRef.current?.focus()}
    >
      <div className="dui-recruit-code-scroll">
        <div ref={editorGutterRef} className="dui-recruit-code-gutter" aria-hidden="true">
          {highlightedMarkdownLines.map((_, index) => <span key={`${activeFile}-line-${index}`}>{index + 1}</span>)}
        </div>
        <pre ref={editorPreviewRef} className="dui-recruit-code-preview" aria-hidden="true">
          {highlightedMarkdownLines.map((line, index) => <span key={`${activeFile}-preview-${index}`} className="dui-recruit-code-line">{renderMarkdownLine(line)}</span>)}
        </pre>
        <textarea
          ref={editorTextRef}
          className="dui-recruit-code-input"
          value={activeMarkdownContent}
          onChange={(event) => {
            setFilesTouched(true)
            setResourceFiles((current) => ({ ...current, [activeFile]: event.target.value }))
            updateEditorCursor(event.currentTarget)
          }}
          onClick={(event) => updateEditorCursor(event.currentTarget)}
          onFocus={(event) => updateEditorCursor(event.currentTarget)}
          onKeyDown={handleEditorKeyDown}
          onKeyUp={(event) => updateEditorCursor(event.currentTarget)}
          onSelect={(event) => updateEditorCursor(event.currentTarget)}
          onScroll={syncEditorScroll}
          spellCheck
          data-dialog-escape-handler={!expanded ? 'markdown' : undefined}
          aria-label={`Edit ${activeFile}`}
          title="Tab inserts spaces. Press Escape to return to the file tabs."
        />
      </div>
      <div className="dui-recruit-code-status">
        <span className="dui-recruit-code-mode"><span aria-hidden="true">MD</span>{activeFile}</span>
        <span>Ln {cursorStatus.line}, Col {cursorStatus.column}</span>
        <span>{activeMarkdownLineCount} lines</span>
        <span>{activeMarkdownCharCount} chars</span>
        {!markdownHighlightEnabled ? <span>Plain text</span> : null}
        {cursorStatus.selectionLength ? <span>{cursorStatus.selectionLength} selected</span> : null}
        <span>Spaces: 2</span>
        <button
          type="button"
          className="dui-recruit-code-expand"
          aria-label={expanded ? 'Collapse markdown editor' : 'Expand markdown editor'}
          aria-pressed={expanded}
          title={expanded ? 'Return to recruit setup' : 'Open focused editor'}
          onClick={(event) => {
            event.stopPropagation()
            setEditorExpanded(!expanded)
            window.setTimeout(() => {
              editorTextRef.current?.focus()
              syncEditorScroll()
            }, 0)
          }}
        >
          <RecruitIcon type="expand" />
        </button>
      </div>
    </div>
  )

  return (
    <>
      {isOpen && (
        <div
          ref={dialogRootRef}
          className="dui-recruit-backdrop fixed inset-0 z-[60] grid place-items-center p-3"
          onClick={(event) => {
            if (event.target === event.currentTarget && !submitting && !autoForging) requestClose()
          }}
        >
          <section
            ref={dialogPanelRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby="recruit-agent-title"
            data-dui-modal="recruit-agent"
            data-recruit-design="guided"
            data-markdown-editor="open"
            data-markdown-editor-expanded={editorExpanded ? 'true' : 'false'}
            className="dui-recruit-modal w-full overflow-hidden"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
          >
            <form onSubmit={handleSubmit} onKeyDown={handleRecruitFormKeyDown} className="dui-recruit-form-shell flex max-h-[88dvh] flex-col">
              <div className="dui-recruit-header">
                <div className="dui-recruit-title-block">
                  <h2 id="recruit-agent-title">Recruit agent</h2>
                </div>
                <div className="dui-recruit-step-rail" aria-label="Recruit setup progress">
                  {RECRUIT_WIZARD_STEPS.map((step) => (
                    <button
                      key={step.id}
                      type="button"
                      data-state={createdAgent || currentStep > step.id ? 'done' : currentStep === step.id ? 'active' : 'upcoming'}
                      aria-current={currentStep === step.id ? 'step' : undefined}
                      onClick={() => {
                        if (step.id <= furthestStep) goToRecruitStep(step.id)
                      }}
                      disabled={step.id > furthestStep || submitting || autoForging || templateApplying || Boolean(createdAgent)}
                    >
                      <strong>{step.label}</strong>
                    </button>
                  ))}
                </div>
                <button type="button" className="dui-recruit-close" onClick={requestClose} disabled={submitting || autoForging} aria-label="Close recruit agent" title={createdAgent ? 'Close recruit agent' : 'Save draft and close'}>
                  <RecruitIcon type="close" />
                </button>
              </div>

              {createdAgent ? <div className="dui-recruit-created" role="status">
                <span className="dui-recruit-created__check"><CheckIcon aria-hidden="true" /></span>
                <span>Ready for the team</span><h3>{createdAgent.name} is recruited.</h3>
                <p>{createdAgent.inParty ? 'Your agent has joined the active party.' : 'Your agent is in the roster, ready when you need it.'}</p>
                {createdAgent.warnings.length > 0 && <div className="dui-recruit-created__warnings"><strong>Created with a few things to check</strong>{createdAgent.warnings.map((warning, index) => <p key={index}>{warning}</p>)}</div>}
              </div> : <div ref={recruitBodyRef} className="dui-recruit-body min-h-0 overflow-y-auto">
                <div className="dui-recruit-wizard" data-step={currentStep}>
                  <div ref={recruitFormRef} className="dui-recruit-step-window" data-step={currentStep} key={currentStep}>
                    <div className="dui-recruit-step-intro">
                      <h3 tabIndex={-1}>{activeWizardStep.title}</h3>
                      <span>Step {currentStep} of {RECRUIT_WIZARD_STEPS.length}</span>
                    </div>

                    {currentStep === 1 && (
                      <section className="dui-recruit-step-content dui-recruit-template-step" aria-label="Choose an agent template">
                        <div className="dui-recruit-template-panel">
                          <div className="dui-recruit-template-panel-head">
                            <span>
                              <strong>Agent templates</strong>
                              <small>{templatesLoading ? 'Loading agency templates...' : templateApplying ? 'Applying template...' : templatePickerMeta}</small>
                            </span>
                            {selectedTemplateDivision ? (
                              <button type="button" className="dui-recruit-template-reset" disabled={templatesLoading || templateApplying || submitting || autoForging} onClick={() => handleTemplateDivisionChange('')}>
                                All categories
                              </button>
                            ) : null}
                          </div>
                          <div className="dui-recruit-template-search">
                            <input type="search" value={templateSearchQuery} disabled={templatesLoading || templateApplying || submitting || autoForging} placeholder="Search templates…" aria-label="Search agent templates" onChange={(event) => setTemplateSearchQuery(event.target.value)} />
                            {templateSearchQuery ? <button type="button" disabled={templateApplying || submitting || autoForging} aria-label="Clear template search" title="Clear search" onClick={() => setTemplateSearchQuery('')}><XIcon size={14} weight="bold" aria-hidden="true" /></button> : null}
                          </div>
                            <div className="dui-recruit-category-chips" aria-label="Template categories">
                              {templateCategories.map((category) => (
                              <button key={category.division} type="button" data-active={!trimmedTemplateSearch && selectedTemplateDivision === category.division} style={{ '--category-color': category.color } as CSSProperties} disabled={templatesLoading || templateApplying || submitting || autoForging} onClick={() => handleTemplateDivisionChange(category.division)}>
                                {category.label} <small>{category.count}</small>
                              </button>
                            ))}
                          </div>
                          <div className="dui-recruit-template-cards" aria-label="Agent templates">
                            <button type="button" className="dui-recruit-template-card dui-recruit-template-card-blank" data-active={!selectedTemplateId} aria-pressed={!selectedTemplateId} disabled={templateApplying || submitting || autoForging} onClick={() => handleTemplateSelect('')}>
                              <strong>Start from scratch</strong>
                              <small>Use starter instructions.</small>
                            </button>
                            <input hidden ref={agentFileInput} type="file" accept=".agent" aria-label="Choose agent file" onChange={event => {
                              const file = event.currentTarget.files?.[0]
                              event.currentTarget.value = ''
                              if (file) void importAgent(file)
                            }} />
                            <button type="button" className="dui-recruit-template-card" data-active={!!storeSkills} aria-pressed={!!storeSkills} disabled={templateApplying || submitting || autoForging} onClick={() => agentFileInput.current?.click()}>
                              <strong>Import .agent</strong>
                              <small>{storeSkills ? name + ' · ' + storeSkills.length + ' skills' : 'Open a saved agent file'}</small>
                            </button>
                            {templatesError ? <p className="dui-recruit-template-empty" data-tone="error">{templatesError}</p> : null}
                            {!templatesError && templatesLoading ? <p className="dui-recruit-template-empty">Loading templates...</p> : null}
                            {!templatesError && !templatesLoading && visibleTemplateSummaries.length === 0 ? <p className="dui-recruit-template-empty">{trimmedTemplateSearch ? 'No matching templates found.' : 'No templates found for this category.'}</p> : null}
                            {templateGroups.map((group) => (
                              <section key={group.division} className="dui-recruit-template-group" style={{ '--category-color': group.sample.color } as CSSProperties}>
                                <div className="dui-recruit-template-group-head"><span className="dui-recruit-template-group-mark" aria-hidden="true" /><strong>{group.label}</strong><small>{group.templates.length}</small></div>
                                <div className="dui-recruit-template-group-grid">
                                  {group.templates.map((template) => (
                                    <button key={template.id} type="button" className="dui-recruit-template-card" data-template-id={template.id} data-active={selectedTemplateId === template.id} aria-pressed={selectedTemplateId === template.id} disabled={templateApplying || submitting || autoForging} onClick={() => handleTemplateSelect(template.id)}>
                                      <strong>{template.emoji ? `${template.emoji} ` : ''}{template.name}</strong>
                                      <span>{template.description}</span>
                                    </button>
                                  ))}
                                </div>
                              </section>
                            ))}
                          </div>
                        </div>
                        {selectedTemplate ? (
                          <div className="dui-recruit-template-preview" style={{ '--category-color': templates.find((template) => template.id === selectedTemplate.id)?.color || selectedTemplate.color } as CSSProperties}>
                            <div><strong>{selectedTemplate.emoji ? `${selectedTemplate.emoji} ` : ''}{selectedTemplate.name}</strong><p>{selectedTemplate.description}</p></div>
                            <span className="dui-recruit-template-meta"><span>{selectedTemplate.divisionLabel}</span><span>{(selectedTemplate.documents || []).length} files</span><span>{templateToolAccess.length} tools</span></span>
                          </div>
                        ) : (
                          null
                        )}
                      </section>
                    )}

                    {currentStep === 2 && (
                      <div className="dui-recruit-step-content dui-recruit-profile-step">
                        <section className="dui-recruit-section dui-recruit-section-primary">
                          <div className="dui-recruit-profile-name">
                            <button type="button" className="dui-recruit-portrait-preview" onClick={() => avatarInputRef.current?.click()} aria-label="Choose profile picture" title="Add an optional profile picture">
                              {canPreviewAvatar ? <img src={avatarPreviewSrc} alt="" onError={() => setAvatarPreviewFailed(true)} /> : <span>{selectedTemplate?.emoji || '✨'}</span>}
                            </button>
                            <label className="dui-recruit-field"><span>Name <small>Required</small></span><input ref={nameRef} type="text" value={name} onChange={(event) => { const next = event.target.value; clearProfileError(); setName(next); if (!idTouched) setAgentId(slugifyAgentId(next)) }} placeholder="Nova Builder" maxLength={80} aria-invalid={profileAttempted && !trimmedName || undefined} required />{profileAttempted && !trimmedName && <small data-tone="error">Give your agent a name.</small>}</label>
                          </div>
                          <input ref={avatarInputRef} type="file" accept="image/*" className="sr-only" onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; handleAvatarFileChange(file) }} />
                          <div className="dui-recruit-photo-actions">
                            <button type="button" onClick={() => avatarInputRef.current?.click()}>{canPreviewAvatar ? 'Change photo' : 'Add a photo'}</button>
                            {avatarFile && <button type="button" onClick={() => setAvatarFile(null)}>{defaultPortrait ? 'Use default' : 'Remove'}</button>}
                            {!defaultPortrait && <span>Optional</span>}
                          </div>
                          <label className="dui-recruit-field dui-recruit-purpose"><span>What should this agent do? <small>Required</small></span><textarea ref={roleRef} rows={3} value={role} onChange={(event) => { clearProfileError(); setRole(event.target.value) }} placeholder="Review code and flag regressions." maxLength={180} aria-invalid={profileAttempted && !role.trim() || undefined} />{profileAttempted && !role.trim() && <small data-tone="error">Describe what this agent should do.</small>}</label>
                          <details className="dui-recruit-advanced" open={profileAdvancedOpen} onToggle={event => setProfileAdvancedOpen(event.currentTarget.open)}>
                            <summary>Profile details <span>Agent ID, specialty, and level</span><RecruitIcon type="chevron" /></summary>
                            {profileAdvancedOpen && <div className="dui-recruit-advanced__body"><label className="dui-recruit-field"><span>Agent ID</span><input ref={agentIdRef} type="text" value={agentId} onChange={(event) => { clearProfileError(); setIdTouched(true); setAgentId(normalizeAgentIdInput(event.target.value)) }} placeholder="nova-builder" maxLength={60} aria-invalid={Boolean(idError) || undefined} />{idError && <small data-tone="error">{idError}</small>}<small>Used to identify this agent. Defaults to its name.</small></label><div className="dui-recruit-grid two"><RecruitChoiceField label="Specialty" value={className} options={classChoiceOptions} placeholder="Choose specialty" onChange={setClassName} /><label className="dui-recruit-field"><span>Experience level</span><input type="number" min={1} max={99} value={level} onChange={(event) => setLevel(Math.min(99, Math.max(1, Number(event.target.value) || 1)))} /></label></div></div>}
                          </details>
                        </section>
                        <section className="dui-recruit-section">
                          <SectionTitle icon="role" label="Working style" />
                          <div className="dui-recruit-behaviors" role="radiogroup" aria-label="Working style">
                            {BEHAVIOR_OPTIONS.map(option => <label key={option.id} className={`dui-recruit-behavior-choice${behaviorProfile === option.id ? ' is-active' : ''}`}><input type="radio" name={`${dialogId}-behavior`} value={option.id} checked={behaviorProfile === option.id} onChange={() => handleBehaviorChange(option.id)} /><span className="dui-recruit-choice-check" aria-hidden="true">{behaviorProfile === option.id && <CheckIcon />}</span><span><strong>{option.label}</strong><small>{option.brief}</small></span></label>)}
                          </div>
                          <div className="dui-recruit-personality-depth"><div className="dui-recruit-personality-depth-head"><strong>Personality detail</strong><span>{selectedPersonalityDepth.label}</span></div><div className="dui-recruit-personality-depth-scale" aria-label="Persona detail presets">{PERSONALITY_DEPTH_OPTIONS.map(option => <button key={option.value} type="button" data-active={option.value === personalityDepth} aria-pressed={option.value === personalityDepth} aria-label={`${option.label} persona detail`} onClick={() => setPersonalityDepth(option.value)}>{option.label}</button>)}</div><p>{selectedPersonalityDepth.detail}</p><small>Applies to AI-generated instructions.</small></div>
                        </section>
                      </div>
                    )}

                    {currentStep === 3 && (
                      <div className="dui-recruit-step-content dui-recruit-runtime-step">
                        {isNuance && <section className="dui-recruit-section nuance-settings">
                          <NuanceFields value={nuance} change={setNuance} />
                        </section>}
                        <section className="dui-recruit-section dui-recruit-section-primary">
                          <SectionTitle icon="runtime" label={isNuance ? 'Regular Agent Chat model' : 'Choose a model'} meta={modelLabel} />
                          <button type="button" className="dui-recruit-model-recommendation" aria-pressed={primaryModel === AUTOMNIA_DEFAULT_MODEL_ID} onClick={() => { handlePrimaryModelChange(AUTOMNIA_DEFAULT_MODEL_ID); setModelOptionsOpen(false) }}><span className="dui-recruit-choice-check" aria-hidden="true">{primaryModel === AUTOMNIA_DEFAULT_MODEL_ID && <CheckIcon />}</span><span><strong>Automnia Swift <em>Recommended</em></strong><small>Everyday tasks</small></span></button>
                          <button type="button" className="dui-recruit-model-options-toggle" aria-expanded={modelOptionsOpen} onClick={() => setModelOptionsOpen(!modelOptionsOpen)}>{modelOptionsOpen ? 'Hide model options' : primaryModel === AUTOMNIA_DEFAULT_MODEL_ID ? 'Choose another model' : 'Change model'}<RecruitIcon type="chevron" /></button>
                          {modelOptionsOpen && <div className="dui-recruit-model-field"><ModelPicker mode="primary" models={selectableModels} selectedIds={primaryModel ? [primaryModel] : []} emptyOption={creditsOnly ? undefined : { label: 'Use workspace default', detail: 'Follow the model selected in your workspace.' }} label="Model" disabled={modelsLoading} loading={modelsLoading} providerAuthStatusFor={provider => authStatusForProvider(authProviders, provider)} onProviderAuth={(_, providerStatus) => setAuthModalProvider(providerStatus)} onSelect={handlePrimaryModelChange} /></div>}
                          {selectedProviderAuth && !selectedProviderAuth.configured && <div role="alert" className="dui-recruit-auth-notice"><strong>Connect {selectedProviderAuth.label || selectedProviderAuth.provider}</strong><span>This model needs a connected account before it can be used.</span><button type="button" onClick={() => setAuthModalProvider(selectedProviderAuth)}>Connect provider</button></div>}
                          <p className="dui-recruit-section-note">{creditsOnly ? 'Models use your Automnia credits. Your plan includes Automnia Swift and Balanced.' : 'Use Automnia credits or choose a model from a connected provider.'}</p>
                        </section>
                        <section className="dui-recruit-section dui-recruit-policy-panel" aria-label="Agent policy settings">
                          <SectionTitle icon="policy" label="Permissions" />
                          <RecruitChoiceField label="Command access" value={policy.mode} options={POLICY_MODE_OPTIONS} placeholder="Choose access" onChange={value => setPolicy(current => ({ ...current, mode: value as RecruitCommandAccess }))} />
                          <p className="dui-recruit-section-note">{policy.mode === 'full' ? 'All tools enabled. Commands run without prompts. System and account permissions still apply.' : 'The agent asks before running commands.'}</p>
                          <details className="dui-recruit-advanced"><summary>Customize tool access <span>Optional</span><RecruitIcon type="chevron" /></summary><div className="dui-recruit-advanced__body"><div className="dui-recruit-policy-tools"><label className="dui-recruit-field"><span>Enabled tools</span><textarea rows={2} value={policy.allow} disabled={policy.mode === 'full'} onChange={event => setPolicy(current => ({ ...current, allow: event.target.value }))} placeholder="read, write, edit" /></label><label className="dui-recruit-field"><span>Blocked tools</span><textarea rows={2} value={policy.deny} disabled={policy.mode === 'full'} onChange={event => setPolicy(current => ({ ...current, deny: event.target.value }))} placeholder="browser, automations" /></label></div><p className="dui-recruit-section-note">{policy.mode === 'full' ? 'Choose approval mode to apply specific tool lists.' : 'Separate tool names with commas. Blocked tools take precedence.'}</p></div></details>
                        </section>
                        <section className="dui-recruit-section"><SectionTitle icon="capabilities" label="Abilities" meta={`${enabledCapabilities.length} selected`} /><div className="dui-recruit-capability-grid">{CAPABILITY_OPTIONS.map(option => <label key={option.key} className="dui-recruit-capability"><input type="checkbox" checked={capabilities[option.key]} onChange={event => setCapabilities(current => ({ ...current, [option.key]: event.target.checked }))} /><span className="dui-recruit-choice-check" aria-hidden="true">{capabilities[option.key] && <CheckIcon />}</span><span><strong>{option.label}</strong><small>{option.detail}</small></span></label>)}</div><label className="dui-recruit-toggle"><input type="checkbox" checked={joinsParty} disabled={!partyRoom} onChange={event => setAddToParty(event.target.checked)} /><span className="dui-recruit-choice-check" aria-hidden="true">{joinsParty && <CheckIcon />}</span><span><strong>Add to active party</strong>{!partyRoom && <small>Party full. This agent will join the roster.</small>}</span></label></section>
                      </div>
                    )}

                    {currentStep === 4 && (
                      <div className="dui-recruit-step-content dui-recruit-files-step">
                        {isNuance && <p className="dui-recruit-section-note">Automnia Nuance · Mira · Choose Live in the Agent Registry. Your API key stays encrypted on this device.</p>}
                        <section className="dui-recruit-review-overview" aria-label="Recruit setup summary">
                          <div className="dui-recruit-review-strip"><div className="dui-recruit-review-avatar">{canPreviewAvatar ? <img src={avatarPreviewSrc} alt="" onError={() => setAvatarPreviewFailed(true)} /> : <span>{selectedTemplate?.emoji || '✨'}</span>}</div><div className="dui-recruit-review-main"><span>Ready to recruit</span><strong>{trimmedName || 'Your agent'}</strong><small>{className} · {selectedBehavior.label}</small></div><button type="button" className="dui-recruit-edit-link" onClick={() => goToRecruitStep(2)}>Edit profile</button></div>
                          <p className="dui-recruit-review-purpose">{role}</p>
                          {storeSkills && <details style={{ maxHeight: 180, overflow: 'auto', overflowWrap: 'anywhere' }}>
                            <summary>Review store package · {storeSkills.length} skills · New workspace</summary>
                            <p>Only install trusted instructions. Review memory and tool notes below. Grant permissions separately.</p>
                            {storeSkills.map(skill => <details key={skill.id}>
                              <summary>store-{skill.id} · {skill.manual ? 'Manual only' : 'Agent can invoke'}</summary>
                              <p>{skill.description}</p><p style={{ whiteSpace: 'pre-wrap' }}>{skill.instructions}</p>
                            </details>)}
                          </details>}
                          <dl className="dui-recruit-review-facts"><div><dt>Model</dt><dd>{modelLabel}</dd></div><div><dt>Command access</dt><dd>{policy.mode === 'full' ? 'Run without prompts' : 'Ask for approval'}</dd></div><div><dt>Abilities</dt><dd>{enabledCapabilities.map(option => option.label).join(', ') || 'None selected'}</dd></div><div><dt>Placement</dt><dd>{joinsParty ? 'Join active party' : partyRoom ? 'Agent roster' : 'Roster · party is full'}</dd></div></dl>
                          <button type="button" className="dui-recruit-edit-link" onClick={() => goToRecruitStep(3)}>Change model, permissions, or abilities</button>
                        </section>
                        {autoForgeControlsVisible && <section className="dui-recruit-personalize"><div><strong>Personalize instructions</strong><p>Generate a {selectedPersonalityDepth.label.toLowerCase()} persona from this agent’s purpose using {modelLabel}.</p></div><button type="button" className="dui-recruit-auto-button" disabled={!canAutoForge} onClick={handleAutoForge}>{autoForging ? 'Generating instructions…' : 'Generate with AI'}<RecruitIcon type="rocket" /></button><small>Optional. {primaryModel ? 'Uses the selected model and its normal usage allowance.' : 'Choose a model to generate instructions.'}</small></section>}
                        <details className="dui-recruit-advanced dui-recruit-instructions" open={instructionsOpen} onToggle={event => setInstructionsOpen(event.currentTarget.open)}>
                          <summary>Review instructions <span>{fileOrder.length} prepared files · Optional</span><RecruitIcon type="chevron" /></summary>
                          {instructionsOpen && <div className="dui-recruit-advanced__body">
                        <div ref={recruitSideRef} className="dui-recruit-side">
                          <section ref={recruitFilesRef} className="dui-recruit-files" data-markdown-tone={activeMarkdownTone} aria-label="Agent markdown bootstrap files">
                            <SectionTitle icon="markdown" label="Operating files" meta={`${fileOrder.length} files`} />
                            <p className="dui-recruit-files__intro">Select a file to edit its instructions.</p>
                            <div className="dui-recruit-file-toolbar">
                              <div className="dui-recruit-file-tabs" role="tablist" aria-label="Markdown files">
                                {fileOrder.map((file) => (
                                  <button key={file} type="button" role="tab" id={`${dialogId}-file-${encodeURIComponent(file)}`} tabIndex={activeFile === file ? 0 : -1} onKeyDown={(event) => navigateTabList(event, fileOrder, file, setActiveFile)} aria-selected={activeFile === file} aria-controls={`${dialogId}-markdown-panel`} data-md-tone={markdownFileTone(file)} data-file-extension="md" className={activeFile === file ? 'is-active' : ''} onClick={() => setActiveFile(file)} title={`Edit ${file}`}>
                                    <span className="dui-recruit-file-tab__icon" aria-hidden="true"><RecruitIcon type="markdown" /></span>
                                    <span className="dui-recruit-file-tab__name">{file}</span>
                                    <span className="dui-recruit-file-tab__type" aria-hidden="true">MD</span>
                                  </button>
                                ))}
                              </div>
                              <div className="dui-recruit-file-add">
                                <input aria-label="New markdown file name" value={newFileName} onChange={(event) => setNewFileName(event.target.value)} placeholder="NEW-FILE.md" />
                                <button type="button" onClick={addMarkdownFile} title="Add a markdown bootstrap file"><RecruitIcon type="add" /> Add file</button>
                              </div>
                            </div>
                            {!editorExpanded ? renderMarkdownEditor() : null}
                          </section>
                        </div>
                        </div>}
                        </details>
                      </div>
                    )}
                  </div>
                </div>
                {currentStep !== 4 && <aside className="dui-recruit-guide" aria-label="Your agent preview">
                  <span className="dui-recruit-guide__eyebrow">{draftResumed ? 'Draft resumed' : 'Preview'}</span>
                  <div className="dui-recruit-guide__identity">
                    <div className="dui-recruit-guide__avatar" aria-hidden="true">{canPreviewAvatar
                      ? <img src={avatarPreviewSrc} alt="" onError={() => setAvatarPreviewFailed(true)} />
                      : selectedTemplate?.emoji || '✨'}</div>
                    <div key={selectedTemplate?.id || 'custom'}>
                      <strong>{currentStep === 1 && selectedTemplate ? <RecruitGuideText text={trimmedName || selectedTemplate.name} /> : trimmedName || 'Your agent'}</strong>
                      <span>{className || 'Choose a specialty'}</span>
                    </div></div>
                  {currentStep !== 2 && <p className="dui-recruit-guide__role" key={selectedTemplate?.id || 'custom'}>{currentStep === 1 && selectedTemplate
                    ? <RecruitGuideText text={selectedTemplate.description || role} />
                    : role || 'Give your agent a clear purpose.'}</p>}
                  <dl><div><dt>Working style</dt><dd>{selectedBehavior.label}</dd></div><div><dt>Model</dt><dd>{modelLabel}</dd></div><div><dt>Commands</dt><dd>{policy.mode === 'full' ? 'Without prompts' : 'Ask for approval'}</dd></div><div><dt>Abilities</dt><dd>{enabledCapabilities.length} enabled</dd></div><div><dt>Placement</dt><dd>{joinsParty ? 'Active party' : 'Agent roster'}</dd></div></dl>
                </aside>}
              </div>}

              <div className="dui-recruit-footer">
                <p data-tone={statusTone} role={statusTone === 'error' ? 'alert' : 'status'}>
                  <span className="dui-recruit-status-icon"><RecruitIcon type="status" /></span>
                  {createdAgent ? `${createdAgent.name} is ready.` : (idError && currentStep >= 2) ? idError : status || 'Draft kept until Automnia closes.'}
                </p>
                <div>
                  {createdAgent ? <button type="button" className="dui-recruit-primary" onClick={requestClose}>Done<CheckIcon aria-hidden="true" /></button> : <>
                    <button type="button" className="dui-recruit-secondary" onClick={currentStep === 1 ? requestClose : goToPreviousRecruitStep} disabled={submitting || autoForging}>{currentStep === 1 ? 'Save and close' : 'Back'}</button>
                    {/* Distinct buttons prevent a Continue click from becoming a form submission. */}
                    {currentStep === 4 ? <button key="recruit" type="submit" className="dui-recruit-primary" disabled={!canSubmit}>{submitting ? 'Recruiting…' : storeSkills ? 'Install agent' : 'Recruit agent'}<RecruitIcon type="rocket" /></button> : <button key="continue" type="button" className="dui-recruit-primary" disabled={submitting || autoForging || templateApplying} onClick={goToNextRecruitStep}>{currentStep === 1 ? 'Personalize agent' : currentStep === 2 ? 'Choose tools' : 'Review agent'}<ArrowRightIcon aria-hidden="true" /></button>}
                  </>}
                </div>
              </div>
            </form>
          </section>
        </div>
      )}
      {authModalProvider && (
        <ProviderAuthModal
          isOpen
          provider={authModalProvider.provider}
          envKeys={authModalProvider.envKeys}
          providerStatus={authModalProvider}
          onClose={() => setAuthModalProvider(null)}
          onSave={async (apiKey) => {
            const result = await saveProviderApiKey(authModalProvider.provider, apiKey)
            if (!result.ok) throw new Error(apiErrorMessage(result.error))
            await fetchAuthProviders(true)
          }}
          onConnected={async (nextStatus) => {
            upsertAuthProviderStatus(nextStatus)
            await fetchAuthProviders(true)
          }}
        />
      )}
      <Dialog
        open={isOpen && editorExpanded}
        onClose={() => setEditorExpanded(false)}
        title={<span className="dui-recruit-editor-dialog-title"><small>Operating file</small>{activeFile}</span>}
        description="Focused markdown editor · Changes are saved with this recruit"
        className="dui-recruit-editor-dialog"
      >
        {renderMarkdownEditor(true)}
      </Dialog>
    </>
  )
}
