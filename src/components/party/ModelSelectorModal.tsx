import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useDialogFocus } from '../ui/Dialog'
import { Button } from '../ui/Button'
import { FormFeedback } from '../ui/FormFeedback'
import { ProviderAuthModal } from '../auth/ProviderAuthModal'
import type { ThinkingLevel } from '../../types/nexus'
import { thinkingForOpenClawRuntimeModel, thinkingLevels } from '../../utils/modelThinking'
import { apiErrorMessage } from '../../api/client'
import {
  authKindForProvider,
  authLabelForProvider,
  effectiveAuthStatusForProvider,
  fetchProviderAuthStatuses,
  saveProviderApiKey,
  type AuthProviderStatus,
} from '../../api/providerAuth'
import { ModelPicker } from '../models/ModelPicker'
import {
  AUTOMNIA_DEFAULT_MODEL_ID,
  isAutomniaCreditsModelSelectionRoute,
  isAutomniaFrontierEligibleTier,
  resolveAgentRoutePresentation,
  resolveLicenseEntitlement,
} from '../../utils/licenseEntitlement'
import { useLicense } from '../../context/useLicense'

export type { AvailableModel } from './modelSelectorCatalog'
import { cachedModelSelectorModels, fetchModelSelectorModels, mergeSelectedModelOptions, isAllowedAutomniaHostedModel, isAutomniaPaidTierModel, isOpenAiCodexSubscriptionModel, type AvailableModel } from './modelSelectorCatalog'

interface ModelSelectorModalProps {
  isOpen: boolean
  agentId: string
  agentName: string
  currentModel: string
  currentFallbacks: string[]
  currentThinking?: ThinkingLevel
  onClose: () => void
  onSave: (primary: string, fallbacks: string[], thinking: ThinkingLevel) => Promise<void>
}


function modelBrief(modelId: string): { title: string; description: string; tone: string } | null {
  const normalized = modelId.toLowerCase()
  if (normalized.includes('automnia-cloud/gemini-4-carbon')) {
    return { title: 'Automnia Frontier reasoning', description: 'Automnia’s highest hosted tier, powered by Google Gemini 4 Carbon for deep research, software engineering, and long-horizon agent work.', tone: 'cyan' }
  }
  if (normalized.includes('automnia-cloud/gemini-4-neon')) {
    return { title: 'Automnia Pro reasoning', description: 'Automnia Pro is powered by Google Gemini 4 Neon for demanding reasoning, coding, and agent work.', tone: 'cyan' }
  }
  if (normalized.includes('automnia-cloud/gemini-4-hydrogen')) {
    return { title: 'Automnia Balanced reasoning', description: 'Automnia Balanced uses Google Gemini 4 Hydrogen for strong everyday reasoning and agent work.', tone: 'emerald' }
  }
  if (normalized.includes('automnia-cloud/gemini-3.8-flash')) {
    return { title: 'Automnia Swift execution', description: 'Automnia Swift uses Google Gemini 3.8 Flash, the default for fast, efficient hosted tasks.', tone: 'amber' }
  }
  if (normalized.includes('gpt-6.3-astra')) {
    return { title: 'Frontier reasoning and coding', description: 'OpenAI’s GPT-6.3 Astra model for complex coding, visual design, research, and tool-assisted agent projects.', tone: 'cyan' }
  }
  if (normalized.includes('gpt-6.2-astra')) {
    return { title: 'Frontier reasoning and coding', description: 'OpenAI’s most capable GPT-6.2 flagship model for complex reasoning, coding, computer use, and agent projects.', tone: 'cyan' }
  }
  if (normalized.includes('gpt-6.2-sol')) {
    return { title: 'Balanced frontier coding and agents', description: 'OpenAI’s go-to GPT-6.2 model for everyday coding, tool calling, and agent workflows at scale.', tone: 'cyan' }
  }
  if (normalized.includes('gpt-6.1-sol')) {
    return { title: 'Balanced frontier reasoning', description: 'OpenAI’s GPT-6.1 Sol model with near-Astra performance for demanding reasoning and coding at a lower cost.', tone: 'cyan' }
  }
  if (normalized.includes('gpt-6.1-terra')) {
    return { title: 'Fast visual reasoning and computer use', description: 'OpenAI’s fast, efficient GPT-6.1 Terra model for visual reasoning, precise computer use, and natural writing.', tone: 'emerald' }
  }
  if (normalized.includes('gpt-6-astra')) {
    return { title: 'Deep reasoning and complex work', description: 'OpenAI’s GPT-6 Astra reasoning model for complex coding, research, and tool-assisted work.', tone: 'cyan' }
  }
  if (normalized.includes('gpt-6-sol')) {
    return { title: 'Complex coding and agentic workflows', description: 'OpenAI’s GPT-6 Sol model built for complex coding and tool-using agents.', tone: 'cyan' }
  }
  if (normalized.includes('gpt-6-luna')) {
    return { title: 'High-volume frontier execution', description: 'OpenAI’s most efficient GPT-6 Luna model for focused, parallel, and cost-sensitive workloads.', tone: 'amber' }
  }
  if (normalized.includes('gpt-5.6-sol')) {
    return { title: 'Flagship research and coding', description: 'OpenAI’s GPT-5.6 flagship model for complex planning, agentic coding, and difficult research tasks.', tone: 'cyan' }
  }
  if (normalized.includes('gpt-5.6-terra')) {
    return { title: 'Balanced reasoning', description: 'OpenAI’s GPT-5.6 Terra model balancing general reasoning intelligence and cost.', tone: 'emerald' }
  }
  if (normalized.includes('gpt-5.6-luna')) {
    return { title: 'High-volume execution', description: 'OpenAI’s GPT-5.6 Luna model optimized for economical, high-volume task throughput.', tone: 'amber' }
  }
  if (normalized.includes('claude-fable-5-1')) {
    return { title: 'Anthropic frontier reasoning', description: 'Current Fable flagship for difficult reasoning and agent work; check retention requirements before sensitive workloads.', tone: 'violet' }
  }
  if (normalized.includes('claude-fable-5')) {
    return { title: 'Anthropic flagship', description: 'Highest-capability Claude 5 option; check retention requirements before sensitive workloads.', tone: 'violet' }
  }
  if (normalized.includes('claude-sonnet-5')) {
    return { title: 'Fast Claude 5 reasoning', description: 'A strong default for demanding day-to-day analysis and implementation.', tone: 'violet' }
  }
  if (normalized.includes('claude-opus-4-8')) {
    return { title: 'Proven deep reasoning', description: 'A robust Claude option when you need conservative, high-quality outputs.', tone: 'violet' }
  }
  if (normalized.includes('claude-opus-4-7')) {
    return { title: 'Anthropic frontier reasoning', description: 'An active Opus model for complex agent work and careful multi-step reasoning.', tone: 'violet' }
  }
  return null
}

export function ModelSelectorModal({
  isOpen,
  agentId,
  agentName,
  currentModel,
  currentFallbacks,
  currentThinking = 'off',
  onClose,
  onSave,
}: ModelSelectorModalProps) {
  const { license } = useLicense()
  const creditsOnly = isAutomniaCreditsModelSelectionRoute(license)
  const frontierAllowed = isAutomniaFrontierEligibleTier(license?.tier)
  const [models, setModels] = useState<AvailableModel[]>([])
  const [loading, setLoading] = useState(false)
  const dialogId = useId()
  const dialogRootRef = useRef<HTMLDivElement>(null)
  const dialogPanelRef = useRef<HTMLDivElement>(null)
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState('')
  const [statusTone, setStatusTone] = useState<'error' | 'success' | 'info'>('error')
  const saveCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [selectedPrimary, setSelectedPrimary] = useState(currentModel)
  const [selectedFallbacks, setSelectedFallbacks] = useState<string[]>([])
  const [thinkingEnabled, setThinkingEnabled] = useState(currentThinking !== 'off')
  const [thinkingLevel, setThinkingLevel] = useState<Exclude<ThinkingLevel, 'off'>>(
    currentThinking === 'off' ? 'minimal' : currentThinking,
  )
  const [authProviders, setAuthProviders] = useState<AuthProviderStatus[]>([])
  const [authModalProvider, setAuthModalProvider] = useState<AuthProviderStatus | null>(null)
  const authRefreshKeyRef = useRef('')

  const fetchModels = useCallback(async () => {
    const cached = cachedModelSelectorModels()
    if (cached) setModels(cached)
    setLoading(!cached && !currentModel)
    try {
      const models = await fetchModelSelectorModels()
      setModels(models)
      if (creditsOnly) {
        setSelectedPrimary(isAllowedAutomniaHostedModel(currentModel, frontierAllowed) ? currentModel : AUTOMNIA_DEFAULT_MODEL_ID)
        setSelectedFallbacks(currentFallbacks.filter((modelId) => isAllowedAutomniaHostedModel(modelId, frontierAllowed)))
      } else if (!frontierAllowed && isAutomniaPaidTierModel(currentModel)) {
        setSelectedPrimary(AUTOMNIA_DEFAULT_MODEL_ID)
        setSelectedFallbacks(currentFallbacks.filter((modelId) => !isAutomniaPaidTierModel(modelId)))
      } else if (!currentModel && models.length) {
        setSelectedPrimary(models[0].id)
      }
    } catch (error) {
      if (!currentModel) setStatus(`Failed to load models: ${error}`)
      setModels((current) => current.length ? current : cachedModelSelectorModels(true) || [])
    } finally {
      setLoading(false)
    }
  }, [currentFallbacks, currentModel, creditsOnly, frontierAllowed])

  const upsertAuthProviderStatus = useCallback((next?: AuthProviderStatus | null) => {
    if (!next) return
    setAuthModalProvider((current) => current?.provider === next.provider ? next : current)
    setAuthProviders((current) => current.some((entry) => entry.provider === next.provider)
      ? current.map((entry) => entry.provider === next.provider ? next : entry)
      : [next, ...current])
  }, [])

  const fetchAuthProviders = useCallback(async (force = false) => {
    try {
      const result = await fetchProviderAuthStatuses({ refresh: force, timeoutMs: force ? 30_000 : 8_000 })
      const next = result.ok ? result.data.providers || [] : []
      setAuthProviders(next)
      setAuthModalProvider((current) => current ? next.find((entry) => entry.provider === current.provider) || current : current)
      return next
    } catch {
      setAuthProviders([])
      return []
    }
  }, [])

  useEffect(() => {
    if (!isOpen) return
    setSelectedPrimary(creditsOnly && !isAllowedAutomniaHostedModel(currentModel, frontierAllowed)
      ? AUTOMNIA_DEFAULT_MODEL_ID
      : !frontierAllowed && isAutomniaPaidTierModel(currentModel)
        ? AUTOMNIA_DEFAULT_MODEL_ID
        : currentModel)
    setSelectedFallbacks(creditsOnly
      ? currentFallbacks.filter((modelId) => isAllowedAutomniaHostedModel(modelId, frontierAllowed))
      : currentFallbacks.filter((modelId) => frontierAllowed || !isAutomniaPaidTierModel(modelId)))
    setThinkingEnabled(currentThinking !== 'off')
    setThinkingLevel(currentThinking === 'off' ? 'minimal' : currentThinking)
    authRefreshKeyRef.current = ''
    void fetchModels()
    void fetchAuthProviders()
  }, [isOpen, currentModel, currentFallbacks, currentThinking, fetchModels, fetchAuthProviders, creditsOnly, frontierAllowed])

  const selectableModels = useMemo(
    () => mergeSelectedModelOptions(models, [selectedPrimary, ...selectedFallbacks].filter(Boolean), creditsOnly, frontierAllowed),
    [models, selectedPrimary, selectedFallbacks, creditsOnly, frontierAllowed],
  )

  const providerForModel = (modelId: string) =>
    selectableModels.find((model) => model.id === modelId)?.provider || (isOpenAiCodexSubscriptionModel(modelId) ? 'openai' : modelId.split('/')[0] || '')

  useEffect(() => () => { if (saveCloseTimerRef.current) clearTimeout(saveCloseTimerRef.current) }, [isOpen])

  const handleSave = async () => {
    if (saving) return
    if (saveCloseTimerRef.current) clearTimeout(saveCloseTimerRef.current)
    setStatusTone('error')
    if (!selectedPrimary) {
      setStatus('Select a primary model before saving.')
      return
    }
    if (creditsOnly && !isAllowedAutomniaHostedModel(selectedPrimary, frontierAllowed)) {
      setSelectedPrimary(AUTOMNIA_DEFAULT_MODEL_ID)
      setSelectedFallbacks([])
      setStatus(frontierAllowed
        ? 'Choose an Automnia hosted model.'
        : 'Starter subscriptions can use Automnia credits only.')
      return
    }
    if (!frontierAllowed && isAutomniaPaidTierModel(selectedPrimary)) {
      setSelectedPrimary(AUTOMNIA_DEFAULT_MODEL_ID)
      setSelectedFallbacks((current) => current.filter((modelId) => !isAutomniaPaidTierModel(modelId)))
      setStatus('Automnia Pro and Frontier models require a Pro, Enterprise, or Automnia Frontier entitlement.')
      return
    }
    const primaryProvider = providerForModel(selectedPrimary)
    const providerStatus = effectiveAuthStatusForProvider(authProviders, primaryProvider)
    if (providerStatus && !providerStatus.configured) {
      setStatus(`Missing ${authLabelForProvider(primaryProvider, providerStatus)} ${authKindForProvider(providerStatus)}. Connect this provider before saving.`)
      setAuthModalProvider(providerStatus)
      return
    }
    setSaving(true)
    setStatus('')
    try {
      await onSave(selectedPrimary, selectedFallbacks, selectedThinking)
      setStatusTone('success')
      setStatus('Model configuration saved')
      saveCloseTimerRef.current = setTimeout(onClose, 1200)
    } catch (error) {
      setStatus(`Failed to save: ${error}`)
    } finally {
      setSaving(false)
    }
  }

  const toggleFallback = (modelId: string) => {
    setSelectedFallbacks((current) => current.includes(modelId)
      ? current.filter((id) => id !== modelId)
      : [...current, modelId])
  }

  const primaryProvider = selectedPrimary ? providerForModel(selectedPrimary) : ''
  const primaryProviderStatus = primaryProvider
    ? effectiveAuthStatusForProvider(authProviders, primaryProvider)
    : undefined
  const selectedModelBrief = selectedPrimary ? modelBrief(selectedPrimary) : null
  const entitlement = resolveLicenseEntitlement(license)
  const routePresentation = resolveAgentRoutePresentation(license)
  const usesHostedCredits = entitlement.isHosted
  const usesByok = entitlement.isByok
  const providerFirst = routePresentation.providerFirst
  useEffect(() => {
    if (!isOpen || !selectedPrimary || !primaryProvider) return
    if (!primaryProviderStatus?.oauth?.supported || primaryProviderStatus.configured) return
    const key = `${primaryProvider}:${selectedPrimary}`
    if (authRefreshKeyRef.current === key) return
    authRefreshKeyRef.current = key
    void fetchAuthProviders(true).then((next) => {
      const refreshedStatus = effectiveAuthStatusForProvider(next, primaryProvider)
      if (refreshedStatus && !refreshedStatus.configured) setAuthModalProvider(refreshedStatus)
    })
  }, [
    isOpen,
    selectedPrimary,
    primaryProvider,
    primaryProviderStatus?.configured,
    primaryProviderStatus?.oauth?.supported,
    fetchAuthProviders,
  ])
  const selectedThinking = thinkingForOpenClawRuntimeModel(selectedPrimary, thinkingEnabled ? thinkingLevel : 'off')

  useDialogFocus({ open: isOpen, rootRef: dialogRootRef, panelRef: dialogPanelRef, onClose, preventClose: saving })
  if (!isOpen) return null

  return (
    <>
      <div
        ref={dialogRootRef}
        className="dui-modal-backdrop fixed inset-0 z-50 grid place-items-center bg-slate-950/80 p-4 backdrop-blur-md"
      >
        <div ref={dialogPanelRef} role="dialog" aria-modal="true" aria-labelledby={`${dialogId}-title`} tabIndex={-1} className="dui-modal-surface dy-surface-enter max-h-[90dvh] w-full max-w-3xl overflow-auto rounded-2xl border p-5">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h3 id={`${dialogId}-title`} className="font-heading text-3xl text-slate-100">Configure Model</h3>
              <p className="text-sm text-cyan-100">
                {agentName} ({agentId})
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-md bg-slate-900/60 px-3 py-1.5 text-sm text-slate-100"
            >
              Close
            </button>
          </div>

          {loading && !selectedPrimary && !selectableModels.length ? (
            <p className="text-center text-slate-300">Loading models...</p>
          ) : (
            <>
              <div data-model-selector-billing-route={usesHostedCredits ? routePresentation.providerOnly ? 'provider-only' : providerFirst ? 'provider-first' : 'automnia-first' : usesByok ? 'byok' : 'unconfigured'} className={`mb-4 rounded-xl border p-3 ${usesHostedCredits ? 'border-emerald-300/25 bg-emerald-400/[0.07] text-emerald-100' : usesByok ? 'border-sky-300/25 bg-sky-400/[0.07] text-sky-100' : 'border-slate-300/20 bg-slate-950/40 text-slate-200'}`}>
                <p className="text-sm font-semibold">{usesHostedCredits || usesByok ? `${entitlement.tierLabel} — ${routePresentation.routeLabel}` : 'License route not configured'}</p>
                <p className="mt-1 text-xs text-slate-300">{routePresentation.modelDescription}</p>
              </div>
              <div className="mb-4 grid gap-4 sm:grid-cols-[1.2fr_0.8fr]">
                <div className="space-y-2">
                  <h4 className="text-lg font-semibold text-slate-100">{routePresentation.modelLabel}</h4>
                  {routePresentation.managedRoute ? (
                    <div data-model-selector-managed-route className="rounded-lg border border-emerald-300/25 bg-emerald-400/[0.07] px-3 py-3">
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-base font-semibold text-emerald-100">Automnia</span>
                        <span className="rounded-full border border-emerald-300/25 bg-emerald-300/[0.08] px-2 py-1 text-[9px] font-semibold uppercase tracking-[0.12em] text-emerald-200">Subscription Relay</span>
                      </div>
                      <p className="mt-2 text-xs text-slate-300">{routePresentation.managedRouteDescription}</p>
                    </div>
                  ) : <>
                  <p className="text-xs text-slate-300">{routePresentation.modelDescription}</p>
                  <ModelPicker
                    mode="primary"
                    models={selectableModels}
                    selectedIds={selectedPrimary ? [selectedPrimary] : []}
                    fallbackIds={selectedFallbacks}
                    onToggleFallback={toggleFallback}
                    emptyOption={{ label: 'Choose a model...', detail: 'Select a provider to browse its available models.' }}
                    label=""
                    providerAuthStatusFor={(provider) => effectiveAuthStatusForProvider(authProviders, provider)}
                    onProviderAuth={(_, providerStatus) => setAuthModalProvider(providerStatus)}
                    onSelect={(next) => {
                      setSelectedPrimary(next)
                      const provider = next ? providerForModel(next) : ''
                      const providerStatus = provider ? effectiveAuthStatusForProvider(authProviders, provider) : undefined
                      if (providerStatus && !providerStatus.configured) setAuthModalProvider(providerStatus)
                    }}
                  />
                  {selectedModelBrief && (
                    <div className={`rounded-xl border px-3 py-2 text-xs ${
                      selectedModelBrief.tone === 'emerald'
                        ? 'border-emerald-300/25 bg-emerald-400/[0.07] text-emerald-100'
                        : selectedModelBrief.tone === 'amber'
                          ? 'border-amber-300/25 bg-amber-400/[0.07] text-amber-100'
                          : selectedModelBrief.tone === 'violet'
                            ? 'border-violet-300/25 bg-violet-400/[0.07] text-violet-100'
                            : 'border-cyan-300/25 bg-cyan-400/[0.07] text-cyan-100'
                    }`}>
                      <p className="font-semibold">{selectedModelBrief.title}</p>
                      <p className="mt-0.5 text-[11px] text-slate-300">{selectedModelBrief.description}</p>
                      </div>
                  )}
                  {primaryProviderStatus && !primaryProviderStatus.configured && !creditsOnly && (
                    <div role="alert" className="mt-3 rounded-xl border border-amber-300/30 bg-amber-400/[0.08] px-3 py-2 text-xs text-amber-100">
                      <p className="font-semibold">Missing {authLabelForProvider(primaryProvider, primaryProviderStatus)} {authKindForProvider(primaryProviderStatus)}.</p>
                      <p className="mt-1">Connect it before using this model.</p>
                      <button
                        type="button"
                        className="mt-2 rounded-md border border-amber-200/35 bg-amber-200/[0.08] px-2.5 py-1.5 text-[11px] font-semibold text-amber-50"
                        onClick={() => setAuthModalProvider(primaryProviderStatus)}
                      >
                        Connect provider
                      </button>
                    </div>
                  )}
                  </>}
                  {usesHostedCredits && providerFirst && <div data-model-selector-managed-route className="rounded-xl border border-emerald-300/20 bg-emerald-400/[0.05] px-3 py-2">
                    <p className="text-sm font-semibold text-emerald-100">Automnia</p>
                    <p className="mt-1 text-[11px] text-slate-300">{routePresentation.managedRouteDescription}</p>
                  </div>}
                </div>

              </div>

              <div className="mb-4 rounded-xl border border-violet-300/20 bg-violet-950/20 p-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-violet-100">Reasoning Effort</p>
                    <p className="mt-0.5 text-xs text-slate-300">Provider-native effort for this agent.</p>
                  </div>
                  <span className="rounded-full border border-violet-300/25 bg-violet-400/10 px-2.5 py-0.5 text-[11px] font-semibold capitalize text-violet-100">
                    {selectedThinking}
                  </span>
                </div>
                <div className="mt-3 grid grid-cols-4 gap-1.5 sm:grid-cols-7">
                  {thinkingLevels.filter(level => thinkingForOpenClawRuntimeModel(selectedPrimary, level) === level).map((level) => (
                    <button
                      key={level}
                      aria-pressed={selectedThinking === level}
                      type="button"
                      onClick={() => {
                        if (level === 'off') {
                          setThinkingEnabled(false)
                        } else {
                          setThinkingEnabled(true)
                          setThinkingLevel(level)
                        }
                      }}
                      className={`rounded-lg border px-2 py-1.5 text-[11px] font-semibold capitalize transition ${
                        selectedThinking === level
                          ? 'border-violet-300/60 bg-violet-400/15 text-violet-100'
                          : 'border-white/10 bg-slate-950/35 text-slate-400 hover:border-violet-300/30 hover:text-violet-100'
                      }`}
                    >
                      {level}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <FormFeedback tone={statusTone}>{status}</FormFeedback>
                <Button
                  type="button"
                  onClick={handleSave}
                  disabled={!selectedPrimary}
                  loading={saving}
                  variant="primary"
                >
                  Save Configuration
                </Button>
              </div>
            </>
          )}
        </div>
      </div>
      {authModalProvider && (
        <ProviderAuthModal
          isOpen={true}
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
    </>
  )
}
