import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { readAgentFullAccess } from '../../api/agentToolAccess'
import { installOpenClawPlugin, pluginRequestError, searchOpenClawPlugins, type PluginSearchResult } from '../../api/plugins'
import { useAuth } from '../../context/useAuth'
import { explicitlyRequested, legacyOffer, liveInstallOffers, requiresCapabilityConsent, resolvePluginOffer, type PluginOffer } from '../../shared/pluginOffers'
import type { AgentResponse } from '../../types/nexus'
import { CapabilityConsent } from '../plugins/CapabilityConsent'

type Stage = 'checking' | 'review' | 'countdown' | 'installing' | 'consent' | 'declined' | 'installed' | 'error'
const installing = new Set<string>()

export function PluginRequests({ entry }: { entry: AgentResponse }) {
  const { account } = useAuth()
  const legacy = useMemo(() => !entry.pluginOffers?.length && legacyOffer(entry.response), [entry.pluginOffers, entry.response])
  const offers = legacy ? [legacy] : entry.pluginOffers
  return offers?.map(offer => {
    const key = ['automnia.plugin', account?.accountId, entry.agentId, entry.id, offer.id, offer.name].join(':')
    return <InstallCard key={key} storageKey={key} entry={entry} offer={offer} />
  }) ?? null
}

function InstallCard({ entry, offer, storageKey }: { entry: AgentResponse; offer: PluginOffer; storageKey: string }) {
  const [stage, setStage] = useState<Stage>(() => {
    try { if (localStorage.getItem(storageKey) === 'declined') return 'declined' } catch { /* storage unavailable */ }
    return 'checking'
  })
  const [plugin, setPlugin] = useState<PluginSearchResult>()
  const [detail, setDetail] = useState('')
  const [seconds, setSeconds] = useState(5)
  const card = useRef<HTMLElement>(null)
  const { agentId, prompt } = entry

  useEffect(() => {
    if (stage !== 'checking') return
    const controller = new AbortController()
    const { signal } = controller
    void (async () => {
      const result = await searchOpenClawPlugins(offer.name, 20, signal)
      if (signal.aborted) return
      const row = resolvePluginOffer(offer, result.results || [])
      if (!row) throw new Error('Could not confirm a unique ClawHub package. Review the publisher in Plugins.')
      setPlugin(row)
      if (row.installed) return setStage('installed')
      const since = liveInstallOffers.get(offer)
      if (since && !entry.job && offer.pluginId && explicitlyRequested(prompt, row)
        && await readAgentFullAccess(agentId).catch(() => false) && Date.now() - since < 60000 && !signal.aborted) {
        liveInstallOffers.delete(offer)
        setStage('countdown')
      } else if (!signal.aborted) setStage('review')
    })().catch(error => {
      if (signal.aborted) return
      setDetail(pluginRequestError(error))
      setStage('error')
    })
    return () => controller.abort()
  }, [stage, offer, prompt, agentId, entry.job])

  const install = useCallback(async (row: PluginSearchResult, acceptCapabilities = false) => {
    if (installing.has(row.installSpec)) {
      setDetail('Installation already in progress. Check again in a moment.')
      setStage('error')
      return
    }
    installing.add(row.installSpec)
    setStage('installing')
    try {
      const result = await installOpenClawPlugin({
        spec: row.installSpec, pluginId: row.id, pin: true, enable: true, restart: true, acceptCapabilities,
      })
      setDetail(result.activationBlocked?.message || (result.plugin?.needsSetup || result.plugin?.enabled === false
        ? 'Finish setup in Plugins.' : result.restart?.scheduled ? 'Gateway restart scheduled.' : ''))
      setStage('installed')
    } catch (error) {
      if (!acceptCapabilities && requiresCapabilityConsent(error)) {
        setStage('consent')
      } else {
        setDetail(pluginRequestError(error))
        setStage('error')
      }
    } finally {
      installing.delete(row.installSpec)
    }
  }, [])

  // Only count visible time. Leaving chat or losing focus cancels automatic approval.
  useEffect(() => {
    if (stage !== 'countdown' || !plugin || !card.current) return
    let active = true
    let visible = false
    let remaining = 5
    const cancel = () => { active = false; setStage('review') }
    const observer = new IntersectionObserver(([item]) => {
      if (visible && item.intersectionRatio < 0.8) cancel()
      visible = item.intersectionRatio >= 0.8
    }, { threshold: 0.8 })
    observer.observe(card.current)
    window.addEventListener('blur', cancel)
    const timer = window.setInterval(async () => {
      if (!visible || !document.hasFocus() || document.hidden) return cancel()
      if (--remaining > 0) return setSeconds(remaining)
      window.clearInterval(timer)
      const full = await readAgentFullAccess(agentId).catch(() => false)
      if (!active) return
      if (full && visible && document.hasFocus() && !document.hidden) void install(plugin)
      else cancel()
    }, 1000)
    return () => {
      active = false
      window.clearInterval(timer)
      window.removeEventListener('blur', cancel)
      observer.disconnect()
    }
  }, [agentId, install, plugin, stage])

  const decline = () => {
    liveInstallOffers.delete(offer)
    try { localStorage.setItem(storageKey, 'declined') } catch { /* session only */ }
    setStage('declined')
  }
  const review = stage === 'review' || stage === 'countdown'
  const message = {
    checking: 'Checking ClawHub…',
    review: 'Installing can restart the gateway. Account connections require separate setup.',
    countdown: 'Full Access · Installing in ' + seconds + 's. Decline to cancel.',
    installing: 'Installing from ClawHub…',
    consent: '',
    declined: 'Installation declined.',
    installed: 'Installed. ' + detail,
    error: detail,
  }[stage]
  return (
    <section ref={card} className="plugin-card" data-stage={stage} aria-label={offer.name + ' plugin'}>
      <div className="plugin-heading">
        <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 5h5a3 3 0 1 1 6 0h5v5a3 3 0 1 0 0 6v4H4v-4a3 3 0 1 0 0-6Z" />
        </svg>
        <div>
          <small>ClawHub{plugin ? plugin.verified ? ' · Verified' : ' · Community' : ''}</small>
          <strong>{offer.name}{plugin?.version && <span>v{plugin.version}</span>}</strong>
        </div>
      </div>
      {plugin && stage !== 'declined' && stage !== 'consent' && <code>{plugin.packageName}</code>}
      {review && plugin?.description && <p>{plugin.description.slice(0, 240)}</p>}
      {message && <p role="status">{message}</p>}
      {stage === 'consent' && plugin && <CapabilityConsent spec={plugin.installSpec}
        onDecline={decline} onAccept={() => void install(plugin, true)} />}
      {review && plugin && <div className="plugin-actions">
        <button type="button" onClick={decline}>Decline</button>
        {stage === 'review' && <button type="button" data-primary onClick={() => void install(plugin)}>Approve &amp; install</button>}
      </div>}
      {(stage === 'error' || stage === 'installed') && <div className="plugin-actions">
        {stage === 'error' && <button type="button" onClick={() => { setDetail(''); setStage('checking') }}>Check again</button>}
        <button type="button" onClick={() => window.dispatchEvent(new CustomEvent('automnia:navigate', { detail: 'plugins' }))}>Open Plugins</button>
      </div>}
    </section>
  )
}
