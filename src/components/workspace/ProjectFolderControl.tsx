import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { FolderSimpleIcon } from '@phosphor-icons/react/dist/csr/FolderSimple'
import { ShieldCheckIcon } from '@phosphor-icons/react/dist/csr/ShieldCheck'
import { XIcon } from '@phosphor-icons/react/dist/csr/X'
import { AGENT_TOOL_ACCESS_OPTIONS, saveAgentToolAccess, type AgentToolAccessMode } from '../../api/agentToolAccess'
import { apiErrorMessage, apiRequest } from '../../api/client'
import { useNexusStore } from '../../store/nexusStore'
import { Button } from '../ui/Button'
import { IconButton } from '../ui/IconButton'

const PROJECT_FOLDER_STORAGE_KEY = 'automnia:project-folder'
const PROJECT_FOLDER_CHANGED_EVENT = 'automnia:project-folder-changed'

type ProjectFolderControlProps = {
  chatAccess?: boolean
  /** Agents that make up the current context, such as the mission team or chat lanes. */
  targetAgentIds?: string[]
  /** Short label for the scoped target action in the current surface. */
  targetScopeLabel?: string
  /** The active party when it can differ from the current chat targets. */
  partyAgentIds?: string[]
  className?: string
  compact?: boolean
}

type WorkspaceSavePayload = {
  ok?: boolean
  workspace?: string
  error?: string
  detail?: string
}

type FolderPickerSessionPayload = {
  sessionId?: string
  status?: 'pending' | 'selected' | 'cancelled' | 'error'
  path?: string | null
  cancelled?: boolean
  detail?: string
}

function readProjectFolder(): string {
  if (typeof window === 'undefined') return ''
  try {
    return window.localStorage.getItem(PROJECT_FOLDER_STORAGE_KEY) || ''
  } catch {
    return ''
  }
}

function writeProjectFolder(path: string): void {
  try {
    window.localStorage.setItem(PROJECT_FOLDER_STORAGE_KEY, path)
  } catch {
    // The folder is still usable for the current session if storage is full.
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(PROJECT_FOLDER_CHANGED_EVENT, { detail: { path } }))
  }
}

const EMPTY_TARGET_IDS: string[] = []

type ProjectView = 'workspace' | 'permissions'
type AgentScope = 'targets' | 'party' | 'custom' | 'all'

export function ProjectFolderControl({ targetAgentIds = EMPTY_TARGET_IDS, targetScopeLabel = 'Current lanes', partyAgentIds = EMPTY_TARGET_IDS, className = '', compact = false, chatAccess = false }: ProjectFolderControlProps) {
  const panelId = useId()
  const agents = useNexusStore((state) => state.agents)
  const updateAgentMeta = useNexusStore((state) => state.updateAgentMeta)
  const [projectFolder, setProjectFolder] = useState(readProjectFolder)
  const [view, setView] = useState<ProjectView>(chatAccess ? 'permissions' : 'workspace')
  const [scope, setScope] = useState<AgentScope>(targetAgentIds.length ? 'targets' : partyAgentIds.length ? 'party' : 'custom')
  const [selectedAgentIds, setSelectedAgentIds] = useState<string[]>([])
  const [permissionMode, setPermissionMode] = useState<AgentToolAccessMode | ''>('')
  const [currentAccess, setCurrentAccess] = useState('')
  const [targetAccess, setTargetAccess] = useState<Record<string, string>>({})
  const [isPicking, setIsPicking] = useState(false)
  const [isApplying, setIsApplying] = useState(false)
  const [isExpanded, setIsExpanded] = useState(!compact)
  const [popoverPosition, setPopoverPosition] = useState({ top: 0, left: 16 })
  const [status, setStatus] = useState('')
  const [failures, setFailures] = useState<string[]>([])
  const controlRef = useRef<HTMLElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)

  const targetIdSet = useMemo(() => new Set(targetAgentIds.map((id) => id.trim())), [targetAgentIds])
  const targetAgents = agents.filter((agent) => targetIdSet.has(agent.id))
  const partyAgents = agents.filter((agent) => partyAgentIds.includes(agent.id))
  const scopeAgents = { all: agents, targets: targetAgents, party: partyAgents, custom: agents.filter((agent) => selectedAgentIds.includes(agent.id)) }
  const recipients = scopeAgents[scope]
  const recipientLabel = `${recipients.length} ${recipients.length === 1 ? 'agent' : 'agents'}`
  const canApply = recipients.length > 0 && (view === 'workspace' ? projectFolder.trim() !== '' : permissionMode !== '')
  const isBusy = isPicking || isApplying
  const emptyScopeMessage = !agents.length ? 'No agents available.'
    : scope === 'targets' && !targetAgents.length ? `No agents in ${targetScopeLabel.toLowerCase()}.`
    : scope === 'party' && !partyAgents.length ? 'No agents in the active party.' : ''

  const singleRecipientId = recipients.length === 1 ? recipients[0].id : ''
  const chatTargetId = chatAccess && targetAgents.length === 1 ? targetAgents[0].id : ''
  const accessLabel = chatAccess && targetAgents.length && targetAgents.every(agent => targetAccess[agent.id] && targetAccess[agent.id] === targetAccess[targetAgents[0].id])
    ? targetAccess[targetAgents[0].id] : 'Access'
  useEffect(() => {
    if (!chatTargetId || isApplying) return
    const controller = new AbortController()
    let revision = 0
    const refresh = () => {
      const request = ++revision
      void apiRequest<{ config?: { tools?: { exec?: { security?: string; ask?: string } } } }>(
        `/api/party/agent/${encodeURIComponent(chatTargetId)}/config`, { cache: 'no-store', timeoutMs: 12_000, signal: controller.signal },
      ).then(result => {
        if (!result.ok || request !== revision || controller.signal.aborted) return
        const exec = result.data.config?.tools?.exec
        const label = exec?.security === 'full' && exec.ask === 'off' ? 'Full access' : 'Ask for approval'
        setTargetAccess(previous => previous[chatTargetId] === label ? previous : { ...previous, [chatTargetId]: label })
      })
    }
    const onAccessChange = (event: Event) => { if ((event as CustomEvent<{ agentId: string }>).detail?.agentId === chatTargetId) refresh() }
    refresh()
    window.addEventListener('automnia:agent-tool-access-changed', onAccessChange)
    return () => { controller.abort(); window.removeEventListener('automnia:agent-tool-access-changed', onAccessChange) }
  }, [chatTargetId, isApplying])
  useEffect(() => {
    let cancelled = false
    setCurrentAccess('')
    if (!isExpanded || view !== 'permissions' || !singleRecipientId || isApplying) return () => { cancelled = true }
    void apiRequest<{ config?: { tools?: { exec?: { security?: string; ask?: string } } } }>(
      `/api/party/agent/${encodeURIComponent(singleRecipientId)}/config`, { cache: 'no-store', timeoutMs: 12_000 },
    ).then((result) => {
      if (cancelled) return
      const exec = result.ok ? result.data.config?.tools?.exec : undefined
      setCurrentAccess(exec?.security === 'full' && exec.ask === 'off' ? 'Full access' : exec?.ask ? 'Ask for approval' : 'Not available')
    }).catch(() => { if (!cancelled) setCurrentAccess('Not available') })
    return () => { cancelled = true }
  }, [view, singleRecipientId, isApplying, isExpanded])
  useEffect(() => {
    if (!status || failures.length || isBusy) return
    const timer = window.setTimeout(() => setStatus(''), 6000)
    return () => window.clearTimeout(timer)
  }, [status, failures.length, isBusy])

  const clearResult = () => {
    setStatus('')
    setFailures([])
  }

  useEffect(() => {
    const sync = (event?: Event) => {
      const detail = event instanceof CustomEvent ? event.detail as { path?: unknown } : undefined
      if (detail && typeof detail.path === 'string') setProjectFolder(detail.path)
      else setProjectFolder(readProjectFolder())
    }
    window.addEventListener(PROJECT_FOLDER_CHANGED_EVENT, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(PROJECT_FOLDER_CHANGED_EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])

  const positionCompactPanel = useCallback(() => {
    const trigger = triggerRef.current?.getBoundingClientRect()
    const panel = panelRef.current
    if (!trigger || !panel) return
    const gap = 8
    const edge = 12
    const panelRect = panel.getBoundingClientRect()
    const panelHeight = panelRect.height
    const panelWidth = panelRect.width
    const above = trigger.top - panelHeight - gap >= edge
    const top = Math.max(edge, above
      ? trigger.top - panelHeight - gap
      : Math.min(trigger.bottom + gap, window.innerHeight - panelHeight - edge))
    const left = Math.max(edge, Math.min(trigger.left, window.innerWidth - panelWidth - edge))
    setPopoverPosition((current) => current.top === top && current.left === left ? current : { top, left })
  }, [])

  useLayoutEffect(() => {
    if (!compact || !isExpanded) return
    positionCompactPanel()
    const observer = new ResizeObserver(positionCompactPanel)
    if (panelRef.current) observer.observe(panelRef.current)
    if (triggerRef.current) observer.observe(triggerRef.current)
    window.addEventListener('resize', positionCompactPanel)
    window.addEventListener('scroll', positionCompactPanel, true)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', positionCompactPanel)
      window.removeEventListener('scroll', positionCompactPanel, true)
    }
  }, [compact, isExpanded, positionCompactPanel])

  useLayoutEffect(() => {
    if (!compact || !isExpanded) return
    document.dispatchEvent(new Event('automnia:dialog-popovers-changed'))
    const frame = window.requestAnimationFrame(() => {
      document.dispatchEvent(new Event('automnia:dialog-popovers-changed'))
      panelRef.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]:not(:disabled)')?.focus({ preventScroll: true })
      if (!panelRef.current?.contains(document.activeElement)) panelRef.current?.focus({ preventScroll: true })
    })
    return () => { window.cancelAnimationFrame(frame); queueMicrotask(() => document.dispatchEvent(new Event('automnia:dialog-popovers-changed'))) }
  }, [compact, isExpanded])

  const closeCompactPanel = useCallback(() => {
    setIsExpanded(false)
    window.requestAnimationFrame(() => triggerRef.current?.focus({ preventScroll: true }))
  }, [])

  useEffect(() => {
    if (!compact || !isExpanded) return
    const dismissOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !controlRef.current?.contains(event.target) && !panelRef.current?.contains(event.target)) setIsExpanded(false)
    }
    const handleKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return
      if (event.key === 'Escape') {
        event.preventDefault()
        closeCompactPanel()
      }
      const panel = panelRef.current
      if (event.key === 'Tab' && panel?.contains(document.activeElement)) {
        const controls = Array.from(panel.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), summary'))
        const first = controls[0]
        const last = controls.at(-1)
        if (event.shiftKey && (document.activeElement === first || document.activeElement === panel)) {
          event.preventDefault()
          last?.focus()
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault()
          first?.focus()
        }
      }
    }
    document.addEventListener('pointerdown', dismissOutside)
    window.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('pointerdown', dismissOutside)
      window.removeEventListener('keydown', handleKey)
    }
  }, [closeCompactPanel, compact, isExpanded])

  const setPickedFolder = (path: string) => {
    const normalized = path.trim()
    if (!normalized) {
      setStatus('No folder selected.')
      return
    }
    setProjectFolder(normalized)
    writeProjectFolder(normalized)
    setStatus('')
  }

  const pickFolder = async () => {
    if (isBusy) return
    setIsPicking(true)
    setFailures([])
    setStatus('Opening folder picker…')
    try {
      const nativePicker = window.automniaDesktop?.pickDirectory
      if (nativePicker) {
        try {
          const picked = await nativePicker({ startPath: projectFolder })
          if (picked.path?.trim()) {
            setPickedFolder(picked.path)
            return
          }
          if (picked.cancelled) {
            setStatus(picked.detail || 'No folder selected.')
            return
          }
          if (picked.error || picked.detail) throw new Error(picked.error || picked.detail)
        } catch {
          // Try the server-backed picker used by the Agent Workspace editor.
        }
      }

      const started = await apiRequest<FolderPickerSessionPayload>('/api/party/folder-picker/start', {
        method: 'POST',
        timeoutMs: 30_000,
        body: { startPath: projectFolder },
      })
      if (!started.ok) {
        setStatus(apiErrorMessage(started.error))
        return
      }
      const session = started.data
      if (session.path?.trim()) {
        setPickedFolder(session.path)
        return
      }
      if (session.cancelled || session.status === 'cancelled') {
        setStatus(session.detail || 'No folder selected.')
        return
      }
      if (!session.sessionId) {
        setStatus(session.detail || 'Folder picker could not start.')
        return
      }

      setStatus('Choose a folder in the folder picker.')
      const deadline = Date.now() + 120_000
      while (Date.now() < deadline) {
        await new Promise((resolve) => window.setTimeout(resolve, 750))
        const result = await apiRequest<FolderPickerSessionPayload>(
          `/api/party/folder-picker/${encodeURIComponent(session.sessionId)}`,
          { timeoutMs: 10_000 },
        )
        if (!result.ok) {
          setStatus(apiErrorMessage(result.error))
          return
        }
        const picked = result.data
        if (picked.status === 'pending') continue
        if (picked.status === 'selected' && picked.path?.trim()) {
          setPickedFolder(picked.path)
          return
        }
        if (picked.status === 'cancelled' || picked.cancelled) {
          setStatus(picked.detail || 'No folder selected.')
          return
        }
        setStatus(picked.detail || 'Folder picker failed.')
        return
      }
      setStatus('Folder picker timed out. Choose the folder again to retry.')
    } catch (error) {
      setStatus(`Folder picker failed: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setIsPicking(false)
    }
  }

  const saveWorkspace = async (agentId: string, workspace: string) => {
    const result = await apiRequest<WorkspaceSavePayload>('/api/party/workspace', {
      method: 'POST',
      timeoutMs: 90_000,
      body: { agentId, workspace },
    })
    if (!result.ok) return apiErrorMessage(result.error)
    if (!result.data.ok) return result.data.error || result.data.detail || 'Workspace update failed.'
    updateAgentMeta(agentId, { workspace: result.data.workspace || workspace })
    window.dispatchEvent(new CustomEvent('automnia:agent-workspace-changed', { detail: { agentId } }))
    return ''
  }

  const applyChanges = async () => {
    if (!canApply || isBusy) return
    const workspace = projectFolder.trim()
    setIsApplying(true)
    setFailures([])
    const errors: string[] = []
    // Workspace and permission changes both write shared runtime configuration.
    for (const [index, agent] of recipients.entries()) {
      setStatus(`Updating ${agent.name} (${index + 1} of ${recipients.length})…`)
      let error = ''
      try {
        if (view === 'workspace') {
          error = await saveWorkspace(agent.id, workspace)
        } else if (permissionMode) {
          const result = await saveAgentToolAccess(agent.id, permissionMode)
          if (!result.ok) {
            error = result.error.code === 'agent_turn_still_running'
              ? 'Busy. Apply permissions again after the agent finishes its current work.'
              : apiErrorMessage(result.error)
          } else {
            const label = result.data.mode === 'full' ? 'Full access' : 'Ask for approval'
            if (recipients.length === 1) setCurrentAccess(label)
            if (chatAccess) setTargetAccess(previous => ({ ...previous, [agent.id]: label }))
          }
        }
      } catch {
        error = 'The update could not be confirmed. Try again.'
      }
      if (error) errors.push(`${agent.name} — ${error}`)
    }
    const updated = recipients.length - errors.length
    const setting = view === 'workspace' ? 'Workspace' : 'Permissions'
    setStatus(errors.length ? `${setting} updated for ${updated} of ${recipientLabel}.` : `${setting} updated for ${recipientLabel}.`)
    setFailures(errors)
    setIsApplying(false)
  }

  const panel = (!compact || isExpanded) && (
    <div
      id={compact ? panelId : undefined}
      ref={panelRef}
      className={`dui-project-folder-control__panel${compact ? ' is-floating' : ''}`}
      role={compact ? 'dialog' : undefined}
      aria-labelledby={compact ? `${panelId}-title` : undefined}
      tabIndex={compact ? -1 : undefined}
      style={compact ? popoverPosition : undefined}
    >
      <div className="dui-project-folder-control__head">
        <h2 id={`${panelId}-title`}>{chatAccess ? 'Access' : 'Project'}</h2>
        {compact && <IconButton aria-label={chatAccess ? 'Close access' : 'Close project'} size="compact" variant="quiet" icon={<XIcon size={16} />} onClick={closeCompactPanel} />}
      </div>
      <div className="dui-project-folder-control__views" role="group" aria-label="Project settings">
        <button type="button" aria-pressed={view === 'workspace'} disabled={isBusy} onClick={() => { setView('workspace'); clearResult() }}>
          <FolderSimpleIcon size={17} aria-hidden="true" /> Workspace
        </button>
        <button type="button" aria-pressed={view === 'permissions'} disabled={isBusy} onClick={() => { setView('permissions'); clearResult() }}>
          <ShieldCheckIcon size={17} aria-hidden="true" /> Permissions
        </button>
      </div>
      {view === 'workspace' ? (
        <div className="dui-project-folder-control__field">
          <span className="dui-project-folder-control__label">Project folder</span>
          {singleRecipientId && recipients[0]?.workspace && <p className="dui-project-folder-control__hint">
            {recipients[0].name} currently uses {recipients[0].workspace}
          </p>}
          <div className="dui-project-folder-control__path-row">
            <span className="dui-project-folder-control__path" title={projectFolder || undefined}>{projectFolder || 'No folder selected'}</span>
            <Button size="compact" disabled={isBusy} onClick={() => void pickFolder()}>
              {isPicking ? 'Opening…' : projectFolder ? 'Change folder' : 'Choose folder'}
            </Button>
          </div>
        </div>
      ) : (
        <div className="dui-project-folder-control__field">
          <label htmlFor={`${panelId}-access`} className="dui-project-folder-control__label">Tool access</label>
          {currentAccess && <p className="dui-project-folder-control__hint">Current access: {currentAccess}</p>}
          <select id={`${panelId}-access`} value={permissionMode} disabled={isBusy} aria-describedby={permissionMode === 'full' ? `${panelId}-access-hint` : undefined} onChange={(event) => {
            const mode = event.currentTarget.value
            if (mode !== 'ask' && mode !== 'full') return
            setPermissionMode(mode)
            clearResult()
          }}>
            <option value="" disabled>Choose access level</option>
            {AGENT_TOOL_ACCESS_OPTIONS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </select>
          {permissionMode === 'full' && <p id={`${panelId}-access-hint`} className="dui-project-folder-control__hint">Agents can use available tools and run host commands without approval prompts.</p>}
        </div>
      )}
      <div className="dui-project-folder-control__field">
        <label htmlFor={`${panelId}-agents`} className="dui-project-folder-control__label">Apply to</label>
        <select id={`${panelId}-agents`} value={scope} disabled={isBusy} onChange={(event) => {
          const nextScope = event.currentTarget.value
          if (nextScope !== 'targets' && nextScope !== 'party' && nextScope !== 'custom' && nextScope !== 'all') return
          setScope(nextScope)
          clearResult()
        }}>
          {(targetAgents.length > 0 || scope === 'targets') && <option value="targets" disabled={!targetAgents.length}>{targetScopeLabel} ({targetAgents.length})</option>}
          {(partyAgents.length > 0 || scope === 'party') && <option value="party" disabled={!partyAgents.length}>Active party ({partyAgents.length})</option>}
          <option value="custom">Choose agents{scope === 'custom' && recipients.length > 0 ? ` (${recipients.length})` : ''}</option>
          <option value="all" disabled={!agents.length}>All agents ({agents.length})</option>
        </select>
        {scope === 'custom' && agents.length > 0 && (
          <div className="dui-project-folder-control__agents" role="group" aria-label="Choose agents">
            {agents.map((agent) => (
              <label key={agent.id}>
                <input type="checkbox" checked={selectedAgentIds.includes(agent.id)} disabled={isBusy} onChange={(event) => {
                  const checked = event.currentTarget.checked
                  setSelectedAgentIds((current) => checked ? [...current, agent.id] : current.filter((id) => id !== agent.id))
                  clearResult()
                }} />
                <span>{agent.name}</span>
              </label>
            ))}
          </div>
        )}
      </div>
      <div className="dui-project-folder-control__footer">
        <Button variant="primary" size="compact" fullWidth loading={isApplying} disabled={!canApply || isBusy} onClick={() => void applyChanges()}>
          {isApplying ? 'Applying…' : `Apply ${view === 'workspace' ? 'workspace' : 'permissions'}${recipients.length ? ` to ${recipientLabel}` : ''}`}
        </Button>
        <p className="dui-project-folder-control__status" role="status">
          {status || emptyScopeMessage}
        </p>
        {failures.length > 0 && <details open className="dui-project-folder-control__errors">
          <summary>{failures.length} {failures.length === 1 ? 'agent needs' : 'agents need'} attention</summary>
          <ul>{failures.map((failure, index) => <li key={index}>{failure}</li>)}</ul>
        </details>}
      </div>
    </div>
  )

  return (
    <section ref={controlRef} className={`dui-project-folder-control ${compact ? 'is-compact' : ''} ${className}`.trim()} aria-label="Project folder">
      {compact && (
        <button
          type="button"
          ref={triggerRef}
          className="dui-project-folder-control__compact-trigger"
          aria-expanded={isExpanded}
          aria-haspopup="dialog"
          aria-controls={isExpanded ? panelId : undefined}
          data-dialog-popover-trigger
          data-access={chatAccess && accessLabel === 'Full access' ? 'full' : undefined}
          onClick={() => setIsExpanded((open) => !open)}
          title={chatAccess ? 'Workspace and tool access' : projectFolder ? `Project folder: ${projectFolder}` : 'Choose a project folder'}
        >
          {chatAccess ? <ShieldCheckIcon className="dy-phosphor dui-project-folder-control__compact-icon" size={15} aria-hidden="true" /> : <FolderSimpleIcon className="dy-phosphor dui-project-folder-control__compact-icon" size={15} aria-hidden="true" />}<span>{chatAccess ? accessLabel : 'Project'}</span>
        </button>
      )}
      {panel && (compact ? createPortal(panel, document.body) : panel)}
    </section>
  )
}
