import { useEffect, useId, useMemo, useState } from 'react'
import { useLicense } from '../../context/useLicense'
import type { OpenClawAgent } from '../../types/nexus'
import { isAutomniaCreditsModelSelectionRoute, isAutomniaFrontierEligibleTier } from '../../utils/licenseEntitlement'
import { groupAvailableModels } from '../../utils/modelGrouping'
import { cachedModelSelectorModels, fetchModelSelectorModels, mergeSelectedModelOptions } from '../party/modelSelectorCatalog'

export function CronModelField({ agent, saved, value, disabled, onChange }: {
  agent?: OpenClawAgent
  saved: string
  value: string
  disabled: boolean
  onChange: (id: string) => void
}) {
  const { license } = useLicense()
  const hint = useId()
  const [catalog, setCatalog] = useState(() => cachedModelSelectorModels(true) || [])
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [attempt, retry] = useState(0)
  useEffect(() => {
    let active = true
    void fetchModelSelectorModels().then(models => {
      if (!active) return
      setCatalog(models)
      setStatus('ready')
    }).catch(() => { if (active) setStatus('error') })
    return () => { active = false }
  }, [attempt])

  const groups = useMemo(() => {
    const configured = [agent?.effectiveModel, agent?.model].flatMap(model =>
      model ? [model.primary, ...(model.fallbacks || [])].filter((id): id is string => !!id) : [])
    const models = mergeSelectedModelOptions(catalog, configured,
      isAutomniaCreditsModelSelectionRoute(license), isAutomniaFrontierEligibleTier(license?.tier))
    return groupAvailableModels(models)
  }, [agent, catalog, license])
  // Keep older or unavailable choices visible without silently changing the job.
  const extra = [...new Set([saved, value])].filter(id => id && !groups.some(group => group.models.some(model => model.id === id)))
  return <div className="gw-cron-model">
    <label className="gw-field">Model
      <select value={value} disabled={disabled} onChange={event => onChange(event.target.value)}
        aria-describedby={hint} title={value || 'Use agent default'}>
        <option value="">Use agent default</option>
        {extra.map(id => <option key={id} value={id}>{id}{id === saved ? ' (current)' : ''}</option>)}
        {groups.map(group => <optgroup key={group.key} label={group.label}>
          {group.models.map(model => <option key={model.id} value={model.id}>
            {model.alias || model.name || model.id} · {group.label}
          </option>)}
        </optgroup>)}
      </select>
    </label>
    <small id={hint}>{status === 'loading' ? 'Loading available models…'
      : status === 'error' ? 'Couldn’t load the full model list. '
        : value ? 'Applies only to future runs of this job.' : 'Follows the agent’s default model on each run.'}
      {status === 'error' && <button type="button" disabled={disabled} onClick={() => {
        setStatus('loading')
        retry(n => n + 1)
      }}>Retry</button>}
    </small>
  </div>
}
