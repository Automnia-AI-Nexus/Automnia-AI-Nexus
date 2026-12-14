import { apiErrorMessage, apiRequest } from '../../api/client'
import { isSelectableModelId } from '../../utils/modelGrouping'
import { AUTOMNIA_RELAY_MODEL_IDS, AUTOMNIA_RELAY_MODEL_LABELS, automniaRelayModelLabel, isAutomniaCreditsModelId, isAutomniaFrontierModelId, isAutomniaProModelId } from '../../utils/licenseEntitlement'

export interface AvailableModel {
  id: string
  alias: string
  provider: string
  name: string
}

export const isOpenAiCodexSubscriptionModel = (modelId: string) => {
  const [, model = ''] = modelId.trim().split('/')
  return /^gpt-(?:5|6)(?:\.\d+)?(?:-[a-z0-9][a-z0-9.-]*)?$/i.test(model)
}

const AUTOMNIA_MODEL_OPTIONS: AvailableModel[] = AUTOMNIA_RELAY_MODEL_IDS.map((id) => ({
  id,
  alias: AUTOMNIA_RELAY_MODEL_LABELS[id],
  provider: 'automnia-cloud',
  name: AUTOMNIA_RELAY_MODEL_LABELS[id],
}))
const MODEL_SELECTOR_CACHE_MS = 5 * 60 * 1000
const MODEL_SELECTOR_FETCH_TIMEOUT_MS = 8000

let modelSelectorModelsCache: { value: AvailableModel[]; expiresAt: number } | null = null
let modelSelectorModelsRequest: Promise<AvailableModel[]> | null = null

export function cachedModelSelectorModels(allowStale = false) {
  return modelSelectorModelsCache && (allowStale || modelSelectorModelsCache.expiresAt > Date.now()) ? modelSelectorModelsCache.value : null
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

export const isAutomniaPaidTierModel = (modelId: string) =>
  isAutomniaFrontierModelId(modelId) || isAutomniaProModelId(modelId) || modelId === 'automnia-cloud/gemini-4-hydrogen'

export const isAllowedAutomniaHostedModel = (modelId: string, frontierAllowed: boolean) =>
  isAutomniaCreditsModelId(modelId) || (frontierAllowed && isAutomniaPaidTierModel(modelId))

export const mergeSelectedModelOptions = (catalog: AvailableModel[], selectedIds: string[], creditsOnly = false, frontierAllowed = false) => {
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

export async function fetchModelSelectorModels() {
  const cached = cachedModelSelectorModels()
  if (cached) return cached
  if (modelSelectorModelsRequest) return modelSelectorModelsRequest

  modelSelectorModelsRequest = apiRequest<{ models?: unknown; error?: string; detail?: string }>('/api/models/available?background=0', {
    timeoutMs: MODEL_SELECTOR_FETCH_TIMEOUT_MS,
  })
    .then((result) => {
      if (!result.ok) throw new Error(apiErrorMessage(result.error))
      const payload = result.data
      const models = safeAvailableModels(payload.models)
      modelSelectorModelsCache = { value: models, expiresAt: Date.now() + MODEL_SELECTOR_CACHE_MS }
      return models
    })
    .finally(() => {
      modelSelectorModelsRequest = null
    })

  return modelSelectorModelsRequest
}
