import type { OpenClawAgent } from '../../types/nexus'
import { automniaRelayModelLabel } from '../../utils/licenseEntitlement'

function configuredModelLabel(modelId: string) {
  const trimmed = modelId.trim()
  return trimmed.toLowerCase().startsWith('automnia-cloud/')
    ? automniaRelayModelLabel(trimmed)
    : trimmed
}

export function AgentResponseModelDetails({ model }: { model?: OpenClawAgent['model'] }) {
  const primary = model?.primary?.trim()
  const fallbacks = (model?.fallbacks || []).map((id) => id.trim()).filter(Boolean)
  const fallbackLabel = !model
    ? 'Unavailable'
    : fallbacks.length
      ? fallbacks.map(configuredModelLabel).join(' → ')
      : 'None configured'

  return (
    <div className="dy-command-message-model-configuration" aria-label="Current agent model configuration">
      <div className="dy-command-message-model-configuration__item">
        <span>Configured model</span>
        <strong>{primary ? configuredModelLabel(primary) : 'Unavailable'}</strong>
      </div>
      <div className="dy-command-message-model-configuration__item">
        <span>Configured fallbacks</span>
        <strong>{fallbackLabel}</strong>
      </div>
    </div>
  )
}
