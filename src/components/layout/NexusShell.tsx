import { useNoticeExpiry } from '../../hooks/useNoticeExpiry'
import { NuanceWorkspace } from '../nuance/NuanceWorkspace'
import { useAgentVoiceStore } from '../../speech/agentVoiceStore'
import { BackgroundNotifications } from './BackgroundNotifications'
import { ToolApprovals } from './ToolApprovals'
import { NavigationTooltip } from './NavigationTooltip'
import { GatewayStartupIndicator } from './GatewayStartupIndicator'
import { useCompactChatLayout } from '../../hooks/useCompactChatLayout'
import { useDialogFocus } from '../ui/Dialog'
import { ListIcon } from '@phosphor-icons/react/dist/csr/List'
import { XIcon } from '@phosphor-icons/react/dist/csr/X'
import { beginMigrationNotice } from './migrationNotice'
import { Activity, lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNexusStore } from '../../store/nexusStore'
import type { MonitorTab } from '../monitor/LiveOperationMonitor'
import type { AppTab } from '../../store/nexusStore'
import { resolveAgentEditorId, type AgentEditorTab } from '../../store/nexusUiState'
import { listCronShifts, stopCronShift, useRuntimeSummaryStatus } from '../../hooks/useRuntimeStatus'
import type { RuntimeCronJob } from '../../hooks/useRuntimeStatus'
import { ActionStatusBanner } from '../common/ActionStatusBanner'
import { useWorkspaceScroll } from '../../hooks/useWorkspaceScroll'
import type { HelpNavigationTarget } from '../help/HelpAssistantPanel'
import { CreditUsage } from './CreditUsage'
import type { SettingsSectionId } from '../settings/SettingsPanel'
import { ActivePartyStrip } from '../party/ActivePartyStrip'
import { PartySelector } from '../party/PartySelector'
import { useRegistryWork } from '../../hooks/useRegistryWork'
import { applyStoredUiSettings } from '../settings/uiSettings'
import { Button, StatusChip } from '../ui'

const AgentCalendar = lazy(() => import('../monitor/AgentCalendar').then(module => ({ default: module.AgentCalendar })))

const LAZY_IMPORT_RELOAD_WINDOW_MS = 30_000

function isLazyImportFailure(error: unknown): boolean {
  return error instanceof Error && /failed to fetch dynamically imported module|dynamically imported module|importing a module script failed|unable to preload css/i.test(error.message)
}

function recoverableLazyImport<T>(key: string, loader: () => Promise<T>): Promise<T> {
  return loader()
    .then((module) => {
      try {
        window.sessionStorage.removeItem(`automnia.lazy-import-recovery.${key}`)
      } catch {
        // Storage may be unavailable in a restricted renderer; the import is
        // still valid and should continue normally.
      }
      return module
    })
    .catch((error: unknown) => {
      if (!isLazyImportFailure(error) || typeof window === 'undefined') throw error

      const storageKey = `automnia.lazy-import-recovery.${key}`
      const now = Date.now()
      let previousAttempt = 0
      try {
        previousAttempt = Number(window.sessionStorage.getItem(storageKey) || 0)
      } catch {
        // Without a persistent retry marker a failed chunk would reload forever.
        throw error
      }

      if (!Number.isFinite(previousAttempt) || previousAttempt > now || now - previousAttempt > LAZY_IMPORT_RELOAD_WINDOW_MS) {
        try {
          window.sessionStorage.setItem(storageKey, String(now))
        } catch {
          throw error
        }
        window.location.reload()
        return new Promise<T>(() => {})
      }

      throw error
    })
}

const StableActivePartyStrip = memo(ActivePartyStrip)
const StablePartySelector = memo(PartySelector)

// Keep secondary workspaces lazy while chat is the default landing workspace.
const AgentResponseConsole = memo(lazy(() => recoverableLazyImport('agent-response-console', () => import('../monitor/AgentResponseConsole').then((module) => ({ default: module.AgentResponseConsole })))))
const LiveOperationMonitor = memo(lazy(() => recoverableLazyImport('live-operation-monitor', () => import('../monitor/LiveOperationMonitor').then((module) => ({ default: module.LiveOperationMonitor })))))
const PluginsPanel = memo(lazy(() => recoverableLazyImport('plugins-panel', () => import('../plugins/PluginsPanel').then((module) => ({ default: module.PluginsPanel })))))
const SettingsPanel = memo(lazy(() => recoverableLazyImport('settings-panel', () => import('../settings/SettingsPanel').then((module) => ({ default: module.SettingsPanel })))))
function loadAgentEditorModal() {
  return recoverableLazyImport('agent-editor-modal', () => import('../editor/AgentEditorModal').then((module) => ({ default: module.AgentEditorModal })))
}
let agentEditorModalPromise: ReturnType<typeof loadAgentEditorModal> | null = null
function getAgentEditorModal() {
  if (!agentEditorModalPromise) {
    agentEditorModalPromise = loadAgentEditorModal().catch((error: unknown) => {
      agentEditorModalPromise = null
      throw error
    })
  }
  return agentEditorModalPromise
}
const AgentEditorModal = lazy(getAgentEditorModal)
const RecruitAgentModal = lazy(() => recoverableLazyImport('recruit-agent-modal', () => import('../recruit/RecruitAgentModal').then((module) => ({ default: module.RecruitAgentModal }))))
const HelpAssistantPanel = lazy(() => recoverableLazyImport('help-assistant', () => import('../help/HelpAssistantPanel').then((module) => ({ default: module.HelpAssistantPanel }))))
const QuickLinksMenu = lazy(() => recoverableLazyImport('quick-links-menu', () => import('./QuickLinksMenu').then((module) => ({ default: module.QuickLinksMenu }))))

function prefetchWorkspace(tab: AppTab) {
  const load = {
    chat: () => import('../monitor/AgentResponseConsole'),
    agents: () => Promise.resolve(),
    calendar: () => import('../monitor/AgentCalendar'),
    monitor: () => import('../monitor/LiveOperationMonitor'),
    plugins: () => import('../plugins/PluginsPanel'),
    settings: () => import('../settings/SettingsPanel'),
  }[tab]
  void load().catch(() => undefined)
}

function AgentEditorLoadingFallback() {
  return (
    <div
      data-editor-loading="true"
      role="status"
      aria-live="polite"
      aria-label="Loading agent settings"
      className="fixed inset-0 grid place-items-center bg-[#030712]/96 p-4"
      style={{ zIndex: 60 }}
    >
      <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-[#080d16] px-5 py-4 text-sm font-semibold text-slate-200 shadow-2xl shadow-black/60">
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-cyan-300/30 border-t-cyan-200" aria-hidden="true" />
        <span>Opening agent settings…</span>
      </div>
    </div>
  )
}


const RECRUIT_ICON_SRC = '/icons/nav-flat/nav-recruit.png'
const SETTINGS_ICON_SRC = '/icons/nav-flat/nav-settings.png'
const HELP_ICON_SRC = '/icons/nav-flat/nav-help.png'
const EMPTY_RUNTIME_CRON_JOBS: RuntimeCronJob[] = []
type ShellNotice = { tone: 'success' | 'warning' | 'error' | 'neutral'; message: string }

type PrimaryWorkspace = Exclude<AppTab, 'settings'>

type CronCountBand = 'idle' | 'green' | 'yellow' | 'teal'

function resolveCronCountBand(count: number): CronCountBand {
  if (!Number.isFinite(count) || count <= 0) return 'idle'
  if (count <= 5) return 'green'
  if (count <= 8) return 'yellow'
  return 'teal'
}

const WORKSPACE_META: Record<AppTab, { label: string; tone: string }> = {
  chat: { label: 'Workspace', tone: 'chat' },
  agents: { label: 'Agents', tone: 'agents' },
  calendar: { label: 'Calendar', tone: 'monitor' },
  monitor: { label: 'Monitor', tone: 'monitor' },
  plugins: { label: 'Plugins', tone: 'plugins' },
  settings: { label: 'Settings', tone: 'settings' },
}

const workspaceOrder: PrimaryWorkspace[] = ['chat', 'agents', 'calendar', 'monitor', 'plugins']
const PRIMARY_WORKSPACES = workspaceOrder.map(id => ({ id, ...WORKSPACE_META[id] }))

function WorkspaceIcon({ id }: { id: PrimaryWorkspace }) {
  if (id === 'calendar' || id === 'monitor') {
    return <svg className="dy-human-nav-icon-img" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
      {id === 'calendar' ? (
        <path fillRule="evenodd" d="M7 4V3a1 1 0 0 1 2 0v1h6V3a1 1 0 0 1 2 0v1h1a3 3 0 0 1 3 3v11a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3Z
          M5 7.5h14V9H5z M7.5 11a1.25 1.25 0 1 0 0 2.5 1.25 1.25 0 1 0 0-2.5
          M12 11a1.25 1.25 0 1 0 0 2.5 1.25 1.25 0 1 0 0-2.5 M16.5 11a1.25 1.25 0 1 0 0 2.5 1.25 1.25 0 1 0 0-2.5
          M7.5 15.5a1.25 1.25 0 1 0 0 2.5 1.25 1.25 0 1 0 0-2.5 M12 15.5a1.25 1.25 0 1 0 0 2.5 1.25 1.25 0 1 0 0-2.5" />
      ) : (
        <path fillRule="evenodd" d="M5.5 3.5h13a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H14V19h2a1 1 0 0 1 0 2H8a1 1 0 0 1 0-2h2v-1.5H5.5a3 3 0 0 1-3-3v-8a3 3 0 0 1 3-3Z
          M5.5 10.25h2.8l1.8-4a.9.9 0 0 1 1.67.08l2.05 5.89 1.04-2.07a.9.9 0 0 1 .81-.5h2.83a.9.9 0 0 1 0 1.8h-2.27l-1.75 3.48a.9.9 0 0 1-1.66-.11L10.8 9l-1.09 2.5a.9.9 0 0 1-.83.55H5.5a.9.9 0 0 1 0-1.8Z" />
      )}
    </svg>
  }
  return <img className="dy-human-nav-icon-img" src={`/icons/nav-flat/nav-${id === 'chat' ? 'workspace' : id}.png`} alt="" />
}

function PanelLoader({ workspace = 'console' }: { workspace?: AppTab | 'console' }) {
  const workspaceLabel = workspace === 'console' ? 'workspace' : `${WORKSPACE_META[workspace].label} workspace`

  return (
    <div
      className="min-h-[280px] rounded-xl border border-white/10 p-4 sm:p-6"
      role="status"
      aria-live="polite"
      aria-label={`Loading ${workspaceLabel}`}
    >
      <div className="mb-4 flex items-center gap-3">
        {workspace !== 'plugins' && <span className="h-4 w-4 animate-spin motion-reduce:animate-none rounded-full border-2 border-slate-400/30 border-t-slate-200" aria-hidden="true" />}
        <span className="text-xs font-semibold text-slate-200">Loading {workspaceLabel}…</span>
      </div>
      <div aria-hidden="true" className="space-y-4">
        <div data-skeleton className="h-5 w-40 rounded bg-white/10" />
        <div data-skeleton className="h-10 rounded-lg bg-white/5" />
        <div className={`grid gap-3 ${workspace === 'plugins' ? 'sm:grid-cols-2 lg:grid-cols-3' : ''}`}>
          {Array.from({ length: workspace === 'console' ? 2 : 3 }, (_, index) => <div key={index} className="space-y-3 rounded-lg border border-white/5 p-4">
            <div data-skeleton className="h-3 w-2/3 rounded bg-white/10" /><div data-skeleton className="h-3 w-full rounded bg-white/5" /><div data-skeleton className="h-3 w-4/5 rounded bg-white/5" />
          </div>)}
        </div>
        {workspace === 'console' && <div data-skeleton className="h-16 rounded-lg border border-white/10 bg-white/5" />}
      </div>
    </div>
  )
}

export function NexusShell() {
  const [approvalsAvailable, setApprovalsAvailable] = useState(true)
  const tab = useNexusStore((s) => s.tab)
  const compactChatLayout = useCompactChatLayout()
  const compactChat = compactChatLayout && tab === 'chat'
  const [compactNavigationOpen, setCompactNavigationOpen] = useState(false)
  const navigationLayerRef = useRef<HTMLDivElement>(null)
  const navigationPanelRef = useRef<HTMLElement>(null)
  const openNavigation = useCallback(() => setCompactNavigationOpen(true), [])
  const closeCompactNavigation = useCallback(() => setCompactNavigationOpen(false), [])
  useEffect(() => {
    // Visual viewport changes (keyboard, address bar) must not dismiss navigation.
    const breakpoint = window.matchMedia('(max-width: 45rem)')
    breakpoint.addEventListener('change', closeCompactNavigation)
    return () => breakpoint.removeEventListener('change', closeCompactNavigation)
  }, [closeCompactNavigation])
  useDialogFocus({
    open: compactChatLayout && compactNavigationOpen,
    rootRef: navigationLayerRef,
    panelRef: navigationPanelRef,
    onClose: closeCompactNavigation,
  })
  const workspaceScrollRoot = useRef<HTMLDivElement>(null)
  useWorkspaceScroll(tab, workspaceScrollRoot)
  const [monitorTab, setMonitorTab] = useState<MonitorTab>('gateway')
  const setTab = useNexusStore((s) => s.setTab)
  const syncPartyOverview = useNexusStore((s) => s.syncPartyOverview)
  const syncMissionProjection = useNexusStore((s) => s.syncMissionProjection)
  const agents = useNexusStore((s) => s.agents)
  const agentCount = useNexusStore((s) => s.agents.length)
  const activePartyIds = useNexusStore((s) => s.activePartyIds)
  const activePartyCount = useNexusStore((s) => s.activePartyIds.length)
  const busyAgentIds = useNexusStore((s) => s.busyAgentIds)
  const responseCount = useNexusStore((s) => s.agentResponses.length)
  const activeMission = useNexusStore((s) => s.activeMission)
  const isEditorOpen = useNexusStore((s) => s.isEditorOpen)
  const missionRunning = activeMission?.status === 'running'

  // Warm the settings chunk only after the first paint or when someone reaches
  // a settings trigger. A speculative import failure must never initiate the
  // lazy-import recovery reload; the actual click still uses that recovery.
  useEffect(() => {
    let cancelled = false
    let idleHandle: number | null = null
    let timeoutHandle: number | null = null
    const idleWindow = window as unknown as {
      requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number
      cancelIdleCallback?: (handle: number) => void
    }
    const preload = () => {
      if (!cancelled) void import('../editor/AgentEditorModal').catch(() => undefined)
    }
    const onIntent = (event: Event) => {
      if (event.target instanceof Element && event.target.closest('[data-agent-editor-trigger]')) preload()
    }
    if (idleWindow.requestIdleCallback) idleHandle = idleWindow.requestIdleCallback(preload, { timeout: 2500 })
    else timeoutHandle = window.setTimeout(preload, 1200)
    window.addEventListener('pointerover', onIntent, { passive: true })
    window.addEventListener('focusin', onIntent)
    return () => {
      cancelled = true
      if (idleHandle !== null) idleWindow.cancelIdleCallback?.(idleHandle)
      if (timeoutHandle !== null) window.clearTimeout(timeoutHandle)
      window.removeEventListener('pointerover', onIntent)
      window.removeEventListener('focusin', onIntent)
    }
  }, [])
  const activeTab = WORKSPACE_META[tab] || WORKSPACE_META.agents
  // Runtime status is useful context, not a frame-by-frame feed. Keep the
  // Monitor responsive without repeatedly waking the Gateway and renderer on
  // lower-powered PCs; polling also pauses when the window is not focused.
  const runtimeSummaryPollInterval = 10000
  const { status: runtimeStatus, error: runtimeError, refresh: refreshRuntimeStatus } = useRuntimeSummaryStatus(runtimeSummaryPollInterval)
  const [unreadActions, setUnreadActions] = useState<ReadonlyMap<string, () => void>>(() => new Map())
  // Retain the roster DOM after its first visit. Activity disconnects its
  // effects while hidden so observers and card listeners don't run in chat.
  const [visitedAgents, setVisitedAgents] = useState(tab === 'agents')
  if (tab === 'agents' && !visitedAgents) setVisitedAgents(true)
  const registryWork = useRegistryWork(tab === 'agents', runtimeError ? null : runtimeStatus)
  const busyAgentCount = tab === 'agents'
    ? agents.filter(agent => busyAgentIds.includes(agent.id) || registryWork.has(agent.id)).length
    : busyAgentIds.length
  const gateway = runtimeStatus?.gateway
  const gatewayReconnecting = runtimeStatus?.gateway.chat?.connection === 'reconnecting'
  const agentChecksPending = gateway?.healthy === true && gateway.readiness?.coreReady === false
  const gatewayOnline = gateway?.healthy === true && !runtimeError && !gatewayReconnecting && !agentChecksPending
  const gatewayWaiting = !gatewayOnline && (gatewayReconnecting || runtimeStatus?.gateway.processRunning)
  const gatewayMigration = runtimeStatus?.gateway.migration?.active === true
  const [showMigrationNotice, setShowMigrationNotice] = useState(false)
  useEffect(() => {
    if (!gatewayMigration) return
    // Short-lived migrations do not need an extra interrupting notice.
    const timer = window.setTimeout(() => setShowMigrationNotice(beginMigrationNotice()), 2500)
    return () => {
      window.clearTimeout(timer)
      setShowMigrationNotice(false)
    }
  }, [gatewayMigration])
  const gatewayMigrationMessage = runtimeStatus?.gateway.migration?.message
    || 'Automnia is applying startup migrations.'
  const gatewayRecovering = !gatewayOnline && (gateway?.restartScheduled || gateway?.state === 'restarting')
  const gatewayStarting = !gatewayOnline && !gatewayRecovering && (gateway?.state === 'starting' || (agentChecksPending && gateway.ensureInFlight))
  const showGatewayStartup = !runtimeError && !gatewayOnline && Boolean(gatewayStarting || gatewayRecovering || gatewayMigration)
  useEffect(() => {
    if (!showGatewayStartup) return
    // Track readiness promptly during startup, then return to quiet polling.
    const timer = window.setInterval(() => {
      if (!document.hidden) refreshRuntimeStatus()
    }, 1500)
    return () => window.clearInterval(timer)
  }, [showGatewayStartup, refreshRuntimeStatus])
  const gatewayStatusLabel = gatewayMigration ? 'Migrating'
    : runtimeError ? 'Unknown'
      : gatewayOnline ? 'On'
        : gatewayRecovering ? 'Restarting'
          : gatewayStarting ? 'Starting'
            : agentChecksPending ? 'Checking agents'
            : gatewayWaiting ? 'Reconnecting'
              : gateway?.state === 'unresponsive' ? 'Unresponsive'
                : gateway ? 'Off' : '...'
  const gatewayWarning = Boolean(runtimeError || (gateway && !gatewayOnline))
  const gatewayStatusMessage = gatewayMigration ? gatewayMigrationMessage
    : runtimeError ? 'Gateway status is unavailable. Reconnecting to the local runtime.'
      : gatewayRecovering ? 'The gateway went offline. Recovering automatically.'
        : gatewayStarting ? 'The gateway is starting.'
          : gatewayReconnecting ? 'Chat transport is reconnecting while the Gateway process stays running.'
            : agentChecksPending ? 'Waiting for the gateway to confirm agent readiness.'
            : gatewayWaiting ? 'Gateway is running. Waiting for health confirmation.'
          : gateway?.state === 'unresponsive' ? 'The gateway is running but is not responding.'
            : 'The gateway is offline. Open the Runtime Monitor for details.'
  const cronJobs = runtimeStatus?.shifts?.active ?? EMPTY_RUNTIME_CRON_JOBS
  const cronStatusUnavailable = Boolean(runtimeStatus?.shifts?.error)
  const activeCronCount = runtimeStatus?.shifts?.activeCount ?? cronJobs.length
  const cronCountBand = runtimeStatus
    ? cronStatusUnavailable ? 'idle' : resolveCronCountBand(activeCronCount)
    : 'idle'
  const primaryAgent = useMemo(() => {
    const agentsById = new Map(agents.map((agent) => [agent.id, agent]))
    const candidateIds = [
      missionRunning ? activeMission?.selectedAgents[0] : undefined,
      activePartyIds.find((agentId) => agentsById.get(agentId)?.isDefault),
      agents.find((agent) => agent.isDefault)?.id,
      activePartyIds[0],
      agents[0]?.id,
    ]
    return candidateIds
      .filter((agentId): agentId is string => Boolean(agentId))
      .map((agentId) => agentsById.get(agentId))
      .find((agent) => Boolean(agent))
  }, [activeMission, activePartyIds, agents, missionRunning])
  // Startup and reconnect are transient. Keep the workspace header quiet
  // instead of adding a second status message beneath the header metrics.
  const workspaceState = gatewayReconnecting || gatewayStarting
    ? null
    : gatewayWaiting && !gatewayMigration
    ? 'Gateway starting'
    : gatewayMigration
    ? 'Gateway migration in progress'
    : tab === 'agents' || tab === 'chat'
      ? gatewayOnline
        ? null
        : runtimeStatus
          ? 'Runtime offline'
          : 'Connecting to runtime'
      : tab === 'monitor'
        ? gatewayOnline ? null : runtimeStatus ? 'Runtime offline' : 'Connecting to runtime'
        : gatewayOnline ? null : runtimeStatus ? 'Gateway offline' : 'Checking gateway'
  const workspaceStateTone = gatewayMigration || gatewayWaiting
    ? 'active'
    : tab === 'agents' || tab === 'chat'
      ? gatewayOnline ? 'healthy' : runtimeStatus ? 'offline' : 'loading'
      : gatewayOnline ? 'healthy' : runtimeStatus ? 'offline' : 'loading'
  const cronJobSummary = useMemo(() => cronJobs.slice(0, 4).map((job) => `${job.name} (${job.agent})`).join(', '), [cronJobs])
  const cronChipTitle = runtimeStatus
    ? cronStatusUnavailable
      ? 'Cron status temporarily unavailable. Open Monitor to retry.'
      : activeCronCount
      ? `${activeCronCount} active/scheduled cron job${activeCronCount === 1 ? '' : 's'}${cronJobSummary ? `: ${cronJobSummary}` : ''}. Right-click to pause.`
      : 'No active/scheduled cron jobs.'
    : 'Loading cron jobs...'
  const [isRecruitOpen, setRecruitOpen] = useState(false)
  const [isHelpOpen, setHelpOpen] = useState(false)
  useEffect(() => window.automniaDesktop?.onOpenHelp?.(() => setHelpOpen(true)), [])
  const [isQuickLinksOpen, setQuickLinksOpen] = useState(false)
  const toggleQuickLinks = useCallback(() => setQuickLinksOpen(open => !open), [])
  const closeQuickLinks = useCallback(() => setQuickLinksOpen(false), [])
  const [storageWarning, setStorageWarning] = useState(false)
  const [clearFailure, setClearFailure] = useState<{ message: string; party: boolean } | null>(null)
  const [retryClearBusy, setRetryClearBusy] = useState(false)
  useEffect(() => {
    const report = (event: Event) => {
      const outcome = (event as CustomEvent<{ ok: boolean; message: string; party: boolean }>).detail
      if (outcome) setClearFailure(outcome.ok ? null : outcome)
    }
    window.addEventListener('automnia:console-clear-result', report)
    return () => window.removeEventListener('automnia:console-clear-result', report)
  }, [])
  useEffect(() => {
    const warn = () => setStorageWarning(true)
    window.addEventListener('automnia:persistence-warning', warn)
    return () => window.removeEventListener('automnia:persistence-warning', warn)
  }, [])
  const [pluginsFocusQuery, setPluginsFocusQuery] = useState('')
  const [settingsFocusSection, setSettingsFocusSection] = useState<SettingsSectionId>('account')
  const [settingsFocusRequest, setSettingsFocusRequest] = useState(0)
  const [helperDraft, setHelperDraft] = useState('')
  const [focusCommandConsole, setFocusCommandConsole] = useState(false)
  const closeHelp = useCallback(() => setHelpOpen(false), [])
  const [cronClearBusy, setCronClearBusy] = useState(false)
  const [cronClearTargets, setCronClearTargets] = useState<RuntimeCronJob[]>([])
  const [cronNotice, setCronNotice] = useState<ShellNotice | null>(null)
  const cronNoticePhase = useNoticeExpiry(!cronClearBusy && !cronClearTargets.length && cronNotice, () => setCronNotice(null))
  const pendingVoiceAgentId = useAgentVoiceStore((s) => s.pendingAgentId)
  const pendingTabRef = useRef<AppTab | null>(null)
  const selectTab = useCallback((nextTab: AppTab) => {
    setCompactNavigationOpen(false)
    const currentTab = useNexusStore.getState().tab
    if (nextTab === currentTab && pendingTabRef.current == null) return
    const queued = pendingTabRef.current !== null
    pendingTabRef.current = nextTab
    if (queued) return
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('automnia:workspace-leaving'))
    // Collapse same-event requests without waiting a frame behind active streams.
    queueMicrotask(() => {
      const target = pendingTabRef.current
      pendingTabRef.current = null
      if (!target) return
      if (target !== useNexusStore.getState().tab) setTab(target)
      else if (typeof window !== 'undefined') window.dispatchEvent(new Event('automnia:workspace-staying'))
    })
  }, [setTab])
  useEffect(() => {
    if (pendingVoiceAgentId) selectTab('chat')
  }, [pendingVoiceAgentId, selectTab])
  const navigateFromHelp = useCallback((target: HelpNavigationTarget, draft?: string) => {
    closeHelp()
    if (target === 'recruit') {
      setRecruitOpen(true)
      return
    }
    if (target === 'settings-nuance') {
      const state = useNexusStore.getState()
      const live = state.agents.filter(agent => agent.className === 'Nuance Labs')
      const agent = live.find(item => item.id === state.selectedAgentId) ?? live[0]
      selectTab('agents')
      if (agent) state.openEditor(agent.id, 'nuance')
      else setRecruitOpen(true)
      return
    }
    if (target.startsWith('agent-editor')) {
      const editorTab = target === 'agent-editor'
        ? 'profile'
        : target.replace('agent-editor-', '') as AgentEditorTab
      const state = useNexusStore.getState()
      const firstVisibleRegistryAgentId = typeof document === 'undefined'
        ? undefined
        : document.querySelector<HTMLElement>('[data-agent-registry-scroll] [data-agent-card="true"]')?.dataset.agentId
      const agentId = resolveAgentEditorId(state.agents, state.selectedAgentId, state.activePartyIds, firstVisibleRegistryAgentId, state.selectedAgentIds)
      if (!agentId) {
        selectTab('agents')
        return
      }
      state.selectAgent(agentId)
      state.openEditor(agentId, editorTab)
      selectTab('agents')
      return
    }
    if (target.startsWith('settings-')) {
      setSettingsFocusSection(target.replace('settings-', '') as SettingsSectionId)
      setSettingsFocusRequest((request) => request + 1)
      selectTab('settings')
      return
    }
    if (target === 'command-console') {
      if (draft?.trim()) setHelperDraft(draft.trim())
      setFocusCommandConsole(true)
      selectTab('chat')
      return
    }
    if (target === 'plugins-clawtalk' || target === 'plugins-telegram' || target === 'plugins-codex') {
      setPluginsFocusQuery({ 'plugins-clawtalk': 'ClawTalk', 'plugins-telegram': 'Telegram', 'plugins-codex': 'Codex' }[target])
      selectTab('plugins')
      return
    }
    if (target === 'agents' || target === 'calendar' || target === 'monitor' || target === 'plugins' || target === 'settings') {
      selectTab(target)
    }
  }, [closeHelp, selectTab])
  useEffect(() => {
    const navigate = (event: Event) => {
      if (!(event instanceof CustomEvent)) return
      if (event.detail?.target === 'settings-nuance' && typeof event.detail.agentId === 'string') {
        closeHelp()
        selectTab('agents')
        useNexusStore.getState().openEditor(event.detail.agentId, 'nuance')
        return
      }
      const target = event.detail
      if (target === 'missions') {
        closeHelp()
        setMonitorTab('missions')
        selectTab('monitor')
        return
      }
      if (target !== 'command-console' && target !== 'settings-account' && target !== 'settings-telegram' && target !== 'agents' && target !== 'plugins' && target !== 'plugins-codex' && target !== 'calendar' && target !== 'monitor') return
      if (target === 'settings-account') {
        useNexusStore.getState().closeEditor()
        setRecruitOpen(false)
      }
      navigateFromHelp(target as HelpNavigationTarget)
    }
    window.addEventListener('automnia:navigate', navigate)
    return () => window.removeEventListener('automnia:navigate', navigate)
  }, [navigateFromHelp, closeHelp, selectTab])
  useEffect(() => () => {
    pendingTabRef.current = null
  }, [])
  const requestClearCronJobs = async () => {
    if ((!activeCronCount && !cronJobs.length) || cronClearBusy) return
    setCronClearTargets([])
    setCronNotice(null)
    setCronClearBusy(true)
    const current = await listCronShifts().catch(() => null)
    setCronClearBusy(false)
    if (!current) {
      setCronNotice({ tone: 'error', message: 'Could not verify the schedules. Refresh and try again.' })
      return
    }
    const jobs = current.filter(job => !job.systemOwned && job.source !== 'system-cron' && !['paused', 'ended', 'completed'].includes(job.status || ''))
    if (!jobs.length) {
      refreshRuntimeStatus()
      setCronNotice({ tone: 'neutral', message: 'No active schedules to pause.' })
      return
    }
    setCronClearTargets(jobs)
    setCronNotice({
      tone: 'warning',
      message: `Review before pausing ${jobs.length} active/scheduled cron job${jobs.length === 1 ? '' : 's'}.`,
    })
  }
  const cancelClearCronJobs = () => {
    setCronClearTargets([])
    setCronNotice({ tone: 'neutral', message: 'Schedules unchanged.' })
  }
  const confirmClearCronJobs = async () => {
    const jobs = cronClearTargets
    if (!jobs.length || cronClearBusy) return
    setCronClearBusy(true)
    setCronNotice({ tone: 'warning', message: `Pausing ${jobs.length} cron job${jobs.length === 1 ? '' : 's'}...` })
    try {
      const results = await Promise.allSettled(jobs.map((job) => stopCronShift(job.id)))
      const failed = results.filter((result) => result.status === 'rejected')
      refreshRuntimeStatus()
      setCronClearTargets([])
      if (failed.length) {
        setCronNotice({
          tone: 'error',
          message: `Paused ${jobs.length - failed.length} cron job${jobs.length - failed.length === 1 ? '' : 's'}; ${failed.length} could not be paused.`,
        })
      } else {
        setCronNotice({
          tone: 'success',
          message: `Paused ${jobs.length} cron job${jobs.length === 1 ? '' : 's'}.`,
        })
      }
    } finally {
      setCronClearBusy(false)
    }
  }
  useEffect(() => { void syncPartyOverview().catch(() => undefined) }, [syncPartyOverview])
  useEffect(() => { void syncMissionProjection().catch(() => undefined) }, [syncMissionProjection])
  useEffect(() => { applyStoredUiSettings() }, [])
  useEffect(() => {
    const handleWorkspaceShortcut = (event: globalThis.KeyboardEvent) => {
      if (event.isComposing || event.repeat || event.defaultPrevented) return
      if (document.querySelector('[aria-modal="true"]')) return
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k' && !event.defaultPrevented) {
        event.preventDefault()
        setQuickLinksOpen((open) => !open)
        return
      }
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented) return
      const target = event.target as HTMLElement | null
      const tagName = target?.tagName
      if (target?.isContentEditable || tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT') return

      const shortcuts: Record<string, AppTab | 'recruit'> = {
        '0': 'chat',
        '1': 'agents',
        '3': 'monitor',
        '6': 'calendar',
        '4': 'plugins',
        '5': 'settings',
        n: 'recruit',
      }
      const action = shortcuts[event.key.toLowerCase()]
      if (!action) return

      event.preventDefault()
      if (action === 'recruit') {
        setRecruitOpen(true)
      } else {
        selectTab(action)
      }
    }

    window.addEventListener('keydown', handleWorkspaceShortcut)
    return () => window.removeEventListener('keydown', handleWorkspaceShortcut)
  }, [selectTab])
  useEffect(() => {
    if (!focusCommandConsole || tab !== 'chat') return
    const focusConsole = () => {
      const textarea = document.querySelector<HTMLTextAreaElement>('.dy-command-textarea')
      if (!textarea) return
      textarea.focus({ preventScroll: true })
      setFocusCommandConsole(false)
    }
    window.addEventListener('automnia:console-ready', focusConsole)
    focusConsole()
    return () => window.removeEventListener('automnia:console-ready', focusConsole)
  }, [focusCommandConsole, tab])
  return (
    <div data-active-workspace={tab} data-compact-chat={compactChatLayout ? 'true' : 'false'} data-compact-navigation={compactNavigationOpen ? 'open' : 'closed'} className={`app-bg relative min-h-screen text-[var(--text-1)] ${tab === 'monitor' ? 'dy-monitor-focus' : ''} ${isEditorOpen ? 'dy-editor-open' : ''}`}>
      <svg aria-hidden="true" width="0" height="0" style={{ position: 'absolute', overflow: 'hidden' }}>
        <defs><filter id="automnia-generated-icon-ink" x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
          <feComponentTransfer result="shape"><feFuncA type="discrete" tableValues="0 0 0 0 0 0 0 0 1" /></feComponentTransfer>
          <feFlood floodColor="#d3d9df" result="ink" /><feComposite in="ink" in2="shape" operator="in" />
        </filter></defs>
      </svg>
      <NuanceWorkspace>
      <ToolApprovals onAvailabilityChange={setApprovalsAvailable} />
      <div className="pointer-events-none fixed inset-0 grid-overlay" />
      <a className="dy-skip-link" href="#automnia-main">Skip to workspace</a>

      <div ref={navigationLayerRef} className="dy-navigation-layer">
      {compactChatLayout && compactNavigationOpen && <button type="button" className="dy-compact-navigation-backdrop" aria-label="Close navigation" tabIndex={-1} onClick={closeCompactNavigation} />}
      <aside
        id="nexus-navigation"
        ref={navigationPanelRef}
        className="dy-human-rail fixed z-40 flex flex-col overflow-hidden"
        aria-label="Automnia AI Nexus navigation"
        role={compactChatLayout && compactNavigationOpen ? 'dialog' : undefined}
        aria-modal={compactChatLayout && compactNavigationOpen || undefined}
        inert={compactChatLayout && !compactNavigationOpen}
        tabIndex={-1}
      >
        {compactChatLayout && compactNavigationOpen && <div className="au-navigation-heading">
          <span className="au-navigation-brand">
            <img src="/brand/automnia-ai-nexus-emblem-v2.png" width="27" height="27" alt="" draggable={false} />
            Automnia
          </span>
          <button type="button" className="dy-compact-navigation-close" aria-label="Close navigation" onClick={closeCompactNavigation}><XIcon aria-hidden="true" /></button>
        </div>}
        <GatewayStartupIndicator active={showGatewayStartup} />

        <div className="dy-human-rail-navigation">
          <nav className="dy-human-nav flex flex-col" aria-label="Primary navigation">
          <Button
            variant="quiet"
            className="dy-human-nav-action flex items-center gap-3 text-left"
            data-tone="recruit"
            data-nav-label="Recruit" aria-label="Recruit"
            onClick={() => { closeCompactNavigation(); setRecruitOpen(true) }}
            leadingIcon={(
              <span className="dy-human-nav-icon">
                <img className="dy-human-nav-icon-img" src={RECRUIT_ICON_SRC} alt="" />
              </span>
            )}
          >
            <span className="dy-human-nav-copy"><strong className="block">Recruit</strong></span>
          </Button>
          {PRIMARY_WORKSPACES.map((t) => (
            <Button
              key={t.id}
              id={`nexus-nav-${t.id}`}
              aria-keyshortcuts={t.id === 'chat' ? 'Alt+0' : t.id === 'agents' ? 'Alt+1' : t.id === 'monitor' ? 'Alt+3' : t.id === 'plugins' ? 'Alt+4' : t.id === 'calendar' ? 'Alt+6' : undefined}
              variant="quiet"
              onPointerEnter={() => prefetchWorkspace(t.id)}
              onFocus={() => prefetchWorkspace(t.id)}
              onClick={() => selectTab(t.id)}
              data-nav-label={t.label} aria-label={t.label}
              aria-current={tab === t.id ? 'page' : undefined}
              data-tone={t.tone}
              className={`flex items-center gap-3 text-left ${tab === t.id ? 'is-active' : ''}`}
              leadingIcon={(
                <span className="dy-human-nav-icon">
                  <WorkspaceIcon id={t.id} />
                </span>
              )}
            >
              <span className="dy-human-nav-copy"><strong className="block">{t.label}</strong></span>
            </Button>
          ))}
          </nav>
        </div>

        <CreditUsage />
        <div className="dy-human-rail-bottom">
          {!approvalsAvailable && <div className="dy-approvals-status" role="status" title="Approval requests may be unavailable while the connection is being restored.">Approvals reconnecting</div>}
          <nav className="dy-human-nav dy-human-nav--utility flex flex-col" aria-label="Utility navigation">
            <Button
              id="nexus-nav-settings" aria-keyshortcuts="Alt+5"
              variant="quiet"
              data-tone="settings"
              className={`dy-human-nav-utility flex items-center gap-3 text-left ${tab === 'settings' ? 'is-active' : ''}`}
              data-nav-label="Settings" aria-label="Open runtime settings"
              aria-current={tab === 'settings' ? 'page' : undefined}
              onPointerEnter={() => prefetchWorkspace('settings')}
              onFocus={() => prefetchWorkspace('settings')}
              onClick={() => selectTab('settings')}
              leadingIcon={(
                <span className="dy-human-nav-icon dy-human-nav-icon--settings" aria-hidden="true">
                  <img className="dy-human-nav-icon-img" src={SETTINGS_ICON_SRC} alt="" />
                </span>
              )}
            >
              <span className="dy-human-nav-copy">
                <strong className="block">Settings</strong>
                <span className="block">System</span>
              </span>
            </Button>
            <Button
              variant="quiet"
              data-tone="help"
              className="dy-human-nav-utility flex items-center gap-3 text-left"
              data-nav-label="Help" aria-label="Open Automnia Assistant help"
              onClick={() => { closeCompactNavigation(); setHelpOpen(true) }}
              leadingIcon={(
                <span className="dy-human-nav-icon dy-human-nav-icon--help" aria-hidden="true">
                  <img className="dy-human-nav-icon-img" src={HELP_ICON_SRC} alt="" />
                </span>
              )}
            >
              <span className="dy-human-nav-copy">
                <strong className="block">Help</strong>
                <span className="block">Assistant</span>
              </span>
            </Button>
          </nav>
        </div>

      </aside>
      </div>

      <main id="automnia-main" tabIndex={-1} data-workspace={tab} className="dy-app-main mx-auto max-w-[1680px] px-4 py-6 sm:px-6 sm:py-8">
        {tab === 'chat' && gatewayWarning && !gatewayStarting && (
          <div className="dy-workspace-context__state" data-state={gatewayStarting || gatewayRecovering ? 'active' : 'offline'} role="status">
            {gatewayStatusMessage}
          </div>
        )}
        {/* Workspace header */}
        {tab !== 'chat' && <section className="dy-workspace-context" data-workspace={tab} data-status-style="inline" aria-labelledby="automnia-workspace-title">
          <div className="dy-workspace-context__copy">
            {compactChatLayout && <button type="button" className="au-workspace-menu" aria-label="Open navigation"
              aria-controls="nexus-navigation" aria-expanded={compactNavigationOpen} aria-haspopup="dialog"
              onClick={() => setCompactNavigationOpen(true)}><ListIcon size={22}/></button>}
            <h1 id="automnia-workspace-title" className="sr-only">Automnia — {activeTab.label}</h1>
          </div>
          <div className="dy-workspace-context__meta">
            <div className="dy-status-grid flex flex-wrap items-center justify-end gap-2" aria-label="Workspace status summary">
              <StatusChip
                className="badge dy-status-chip"
                data-tone="neutral"
                data-indicator="agents"
                data-agent-rarity={primaryAgent?.rarity ?? 'none'}
                label="Agents"
                value={agentCount}
                showDot={false}
              />
              <StatusChip
                className="badge badge--live dy-status-chip"
                data-tone="live"
                data-indicator="party"
                data-party-count={Math.min(activePartyCount, 6)}
                label="In Party"
                value={activePartyCount}
                tone="info"
                showDot={false}
              />
              <StatusChip
                className={busyAgentCount ? 'badge badge--warn dy-status-chip' : 'badge dy-status-chip'}
                data-indicator="running"
                data-tone={busyAgentCount ? 'warn' : 'neutral'}
                data-status-kind="running-agents"
                label="Running"
                state={busyAgentCount ? 'active' : 'idle'}
                tone={busyAgentCount ? 'warning' : 'neutral'}
                title={busyAgentCount ? `${busyAgentCount} agent${busyAgentCount === 1 ? '' : 's'} running` : 'No agents running'}
                value={busyAgentCount}
                showDot={false}
              />
              <StatusChip
                className={gatewayWarning ? 'badge badge--warn dy-status-chip' : gatewayOnline ? 'badge badge--success dy-status-chip' : 'badge dy-status-chip'}
                data-indicator="gateway"
                data-tone={gatewayWarning ? 'warn' : gatewayOnline ? 'success' : 'neutral'}
                label="Gateway"
                state={gatewayMigration ? 'migrating' : gatewayOnline ? 'online' : gatewayRecovering ? 'restarting' : gatewayStarting ? 'starting' : gatewayWaiting ? 'reconnecting' : gateway?.state || 'loading'}
                tone={gatewayWarning || gatewayWaiting ? 'warning' : gatewayOnline ? 'success' : 'neutral'}
                value={gatewayStatusLabel}
                title={gatewayWarning ? gatewayStatusMessage : undefined}
                live
                showDot={false}
              />
              <button
                type="button"
                className={activeCronCount && !cronStatusUnavailable ? 'badge badge--live dy-status-chip' : 'badge dy-status-chip'}
                data-indicator="cron"
                data-cron-band={cronCountBand}
                data-state={cronClearBusy ? 'busy' : runtimeStatus ? cronStatusUnavailable ? 'error' : activeCronCount ? 'active' : 'idle' : 'loading'}
                data-tone={cronStatusUnavailable ? 'warning' : activeCronCount ? 'live' : 'neutral'}
                title={cronChipTitle}
                aria-label={`${cronChipTitle} Activate to open Monitor${activeCronCount && !cronStatusUnavailable ? '; press Delete to review clearing.' : '.'}`}
                aria-keyshortcuts={activeCronCount && !cronStatusUnavailable ? 'Delete' : undefined}
                disabled={cronClearBusy || !runtimeStatus}
                onClick={() => selectTab('monitor')}
                onKeyDown={(event) => {
                  if (event.key !== 'Delete' || !activeCronCount) return
                  event.preventDefault()
                  void requestClearCronJobs()
                }}
                onContextMenu={(event) => {
                  event.preventDefault()
                  void requestClearCronJobs()
                }}
              >
                <span className="dy-status-label">Cron</span>
                <span className="dy-status-value">
                  {cronClearBusy ? '...' : runtimeStatus ? cronStatusUnavailable ? '—' : activeCronCount : '-'}
                </span>
              </button>
              <StatusChip
                className="badge dy-status-chip"
                data-tone="neutral"
                data-indicator="results"
                label="Results"
                state={responseCount ? 'active' : 'idle'}
                tone="neutral"
                value={responseCount}
                showDot={false}
              />
              {activeMission && (
                <StatusChip
                  className={`badge dy-status-chip ${missionRunning ? 'badge--warn' : 'badge--success'}`}
                  data-tone={missionRunning ? 'warn' : 'success'}
                  label="Mission"
                  tone={missionRunning ? 'warning' : 'success'}
                  value={activeMission.status}
                  showDot={false}
                />
              )}
            </div>
            <div className="relative inline-flex" data-quick-links-root>
              <Button
                id="nexus-quick-links-trigger"
                variant="quiet"
                size="compact"
                onClick={() => setQuickLinksOpen((open) => !open)}
                aria-haspopup="dialog"
                aria-expanded={isQuickLinksOpen}
                aria-controls={isQuickLinksOpen ? 'quick-links-menu' : undefined}
                aria-keyshortcuts="Control+k Meta+k"
                title="Quick Links (Ctrl/⌘ K)"
              >
                Quick Links
              </Button>
              {isQuickLinksOpen && <Suspense fallback={null}><QuickLinksMenu placement="anchored" anchorId="nexus-quick-links-trigger" onClose={closeQuickLinks} onNavigate={navigateFromHelp} /></Suspense>}
            </div>
            {workspaceState && (
              <div className="dy-workspace-context__state" data-state={workspaceStateTone} role="status" aria-live="polite">
                {workspaceState}
              </div>
            )}
            {gatewayMigration && showMigrationNotice ? (
              <ActionStatusBanner
                className="dy-workspace-context__notice dy-gateway-migration-notice mt-3 w-full text-left text-[11px] leading-relaxed"
                rounded="lg"
                tone="neutral"
                message="Updating agent data"
                detail={gatewayMigrationMessage}
              />
            ) : null}
          </div>
          {(cronNotice || cronClearTargets.length > 0) && (
            <ActionStatusBanner
              className={'dy-workspace-context__notice relative w-full px-4 text-[11px] leading-relaxed' + (cronNoticePhase === 'leaving' ? ' au-notice-leaving' : '')}
              rounded="2xl"
              buttonRounded="none"
              actionTextClassName="text-[8px]"
              tone={cronNotice?.tone || (cronClearTargets.length ? 'warning' : 'neutral')}
              message={cronNotice?.message || 'Cron jobs need review.'}
              detail={cronClearTargets.length > 0 ? (
                <>
                  {cronClearTargets.slice(0, 3).map((job) => job.name).join(', ')}
                  {cronClearTargets.length > 3 ? ` +${cronClearTargets.length - 3} more` : ''}
                </>
              ) : undefined}
              detailTitle={cronClearTargets.map((job) => `${job.name} (${job.agent})`).join(', ')}
              confirmLabel="Pause"
              confirmBusyLabel="Pausing"
              confirmAriaLabel={`Pause ${cronClearTargets.length} cron job${cronClearTargets.length === 1 ? '' : 's'}`}
              cancelAriaLabel="Keep cron jobs scheduled"
              busy={cronClearBusy}
              onConfirm={cronClearTargets.length > 0 ? () => void confirmClearCronJobs() : undefined}
              onCancel={cronClearTargets.length > 0 ? cancelClearCronJobs : undefined}
            />
          )}
        </section>}

        <NavigationTooltip />
        <BackgroundNotifications />
        {storageWarning && <ActionStatusBanner tone="warning" message="Local preferences could not be saved." detail="Your previous saved copy is preserved. Free storage space before closing the app." />}
        {clearFailure && <ActionStatusBanner tone="error" message={clearFailure.message} confirmLabel="Retry clearing sessions" confirmBusyLabel="Clearing sessions" busy={retryClearBusy} onConfirm={() => {
          setRetryClearBusy(true)
          const action = clearFailure.party ? useNexusStore.getState().clearAll : useNexusStore.getState().clearAgentResponses
          void action().finally(() => setRetryClearBusy(false))
        }} />}
        {/* Workspace content */}
        {/* Keep the host node stable. Deferred workspaces each have their own
            boundary key, so React never updates one workspace's Suspense subtree as another. */}
        <div
          id={`nexus-workspace-${tab}`}
          ref={workspaceScrollRoot}
          role="region"
          aria-label={`${activeTab.label} workspace`}
          className="dy-tab-content dy-surface-enter"
        >
          <div className="dy-chat-workspace" hidden={tab !== 'chat'}>
            <Suspense fallback={<PanelLoader workspace="chat" />}>
              <AgentResponseConsole
                onUnreadChange={setUnreadActions}
                helperDraft={helperDraft}
                onDraftConsumed={setHelperDraft}
                quickLinksOpen={isQuickLinksOpen}
                onToggleQuickLinks={toggleQuickLinks}
                isActive={tab === 'chat'}
                onOpenNavigation={openNavigation}
                navigationOpen={compactChat && compactNavigationOpen}
                gatewayStarting={compactChat && showGatewayStartup}
              />
            </Suspense>
          </div>

          {visitedAgents && (
            <Activity mode={tab === 'agents' ? 'visible' : 'hidden'}>
              <div className="dy-agents-workspace is-console-hidden grid gap-5" data-console-visible="false" data-agent-workspace="refined">
                <div className="dy-active-party-pane min-w-0"><StableActivePartyStrip /></div>
                <div className="agent-registry-pane min-h-0"><StablePartySelector externalWork={registryWork} unreadActions={unreadActions} /></div>
              </div>
            </Activity>
          )}

          {tab === 'calendar' && (
            <Suspense key="calendar" fallback={<PanelLoader workspace="calendar" />}>
              <AgentCalendar />
            </Suspense>
          )}

          {tab === 'monitor' && (
            <Suspense key="monitor" fallback={<PanelLoader workspace="monitor" />}>
              <LiveOperationMonitor tab={monitorTab} setTab={setMonitorTab} status={runtimeStatus} error={runtimeError} onRefresh={refreshRuntimeStatus} />
            </Suspense>
          )}

          {tab === 'plugins' && (
            <Suspense key="plugins" fallback={<PanelLoader workspace="plugins" />}>
              <PluginsPanel focusQuery={pluginsFocusQuery} />
            </Suspense>
          )}

          {tab === 'settings' && (
            <Suspense key="settings" fallback={<PanelLoader workspace="settings" />}>
              <SettingsPanel focusSection={settingsFocusSection} focusRequest={settingsFocusRequest} />
            </Suspense>
          )}

        </div>
      </main>
      </NuanceWorkspace>

      {isEditorOpen && <Suspense fallback={<AgentEditorLoadingFallback />}><AgentEditorModal /></Suspense>}
      {isRecruitOpen && <Suspense fallback={null}><RecruitAgentModal isOpen={isRecruitOpen} onClose={() => setRecruitOpen(false)} /></Suspense>}
      {isHelpOpen && <Suspense fallback={<PanelLoader />}><HelpAssistantPanel isOpen onClose={closeHelp} onNavigate={navigateFromHelp} /></Suspense>}
      {tab === 'chat' && isQuickLinksOpen && <Suspense fallback={null}><QuickLinksMenu placement="anchored" anchorId="agent-chat-quick-links-trigger" onClose={closeQuickLinks} onNavigate={navigateFromHelp} /></Suspense>}
    </div>
  )
}
