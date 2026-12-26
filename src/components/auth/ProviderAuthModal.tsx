import { createPortal } from 'react-dom'
import { XIcon } from '@phosphor-icons/react/dist/csr/X'
import { providerLogoSrc } from '../../utils/providerLogos'
import './provider-auth.css'
import { useEffectEvent, useEffect, useRef, useState } from 'react'
import { useDialogFocus } from '../ui/Dialog'
import { ProviderModelReadinessPanel } from './ProviderModelReadinessPanel'
import { apiErrorMessage } from '../../api/client'
import { providerOAuthExpiryGuidance } from '../../utils/providerOAuthExpiry'
import { providerErrorText } from '../../utils/providerRuntimeError'
import {
  fetchProviderAuthStatuses,
  fetchProviderOAuthSession,
  startProviderOAuthSession,
  submitProviderOAuthManual,
  updateProviderOAuthSettings,
  type AuthProviderStatus,
} from '../../api/providerAuth'

interface ProviderAuthModalProps {
  isOpen: boolean
  provider: string
  envKeys: string[]
  providerStatus?: AuthProviderStatus | null
  onClose: () => void
  onSave: (apiKey: string) => Promise<void>
  onConnected?: (providerStatus?: AuthProviderStatus) => Promise<void> | void
  onOAuthComplete?: (providerStatus?: AuthProviderStatus) => Promise<void> | void
}

const providerLabels: Record<string, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  google: 'Google Gemini',
  'google-vertex': 'Google Vertex AI',
  deepseek: 'DeepSeek',
  opencode: 'OpenCode',
  'opencode-go': 'OpenCode Go',
  'openai-codex': 'OpenAI / Codex',
}

const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms))

export function ProviderAuthModal(props: ProviderAuthModalProps) {
  if (!props.isOpen) return null
  return <ConnectionDialog key={props.provider} {...props} />
}

function ConnectionDialog({ provider, envKeys, providerStatus, onClose, onSave, onConnected, onOAuthComplete }: ProviderAuthModalProps) {
  const isGoogleVertex = provider === 'google-vertex'
  const isGoogleProvider = provider === 'google' || isGoogleVertex
  const [apiKey, setApiKey] = useState('')
  const [apiKeyOpen, setApiKeyOpen] = useState(() => Boolean(providerStatus?.oauth?.supported && !providerStatus.oauth.available && envKeys.length))
  const [projectDraft, setProjectDraft] = useState<string>()
  const [showModels, setShowModels] = useState(false)
  const alive = useRef(true)
  const request = useRef(0)
  const [status, setStatus] = useState('')
  const dialogRootRef = useRef<HTMLDivElement>(null)
  const dialogPanelRef = useRef<HTMLDivElement>(null)
  const [saving, setSaving] = useState(false)
  const [oauthBusy, setOauthBusy] = useState(false)
  const [authorizationUrl, setAuthorizationUrl] = useState('')
  const [manualCode, setManualCode] = useState('')
  const [manualPrompt, setManualPrompt] = useState('')
  const [manualSessionId, setManualSessionId] = useState('')
  const [manualSubmitting, setManualSubmitting] = useState(false)
  const [liveProviderStatus, setLiveProviderStatus] = useState<AuthProviderStatus | null>(null)
  const [gcloudRefreshing, setGcloudRefreshing] = useState(false)
  const [copiedCommand, setCopiedCommand] = useState('')

  const activeProviderStatus = liveProviderStatus || providerStatus
  const detected = activeProviderStatus?.gcloud?.projectId || activeProviderStatus?.oauth?.projectId || ''
  const projectId = activeProviderStatus?.gcloud?.projectFromEnvironment ? detected : projectDraft ?? detected
  const validProject = !projectId.trim() || /^[a-zA-Z0-9][a-zA-Z0-9.:-]*$/.test(projectId.trim())
  const label = isGoogleVertex
    ? 'Google Vertex AI'
    : provider === 'google'
      ? 'Gemini'
      : activeProviderStatus?.label || providerLabels[provider] || provider
  const readinessProvider = provider === 'openai-codex' || provider === 'codex' ? 'openai' : provider

  async function refreshProviderStatus(announce = false, expectedProject?: string) {
    const id = ++request.current
    setGcloudRefreshing(true)
    try {
      const result = await fetchProviderAuthStatuses({ refresh: true, timeoutMs: 30_000 })
      if (!alive.current || id !== request.current) return
      if (!result.ok) throw new Error(apiErrorMessage(result.error))
      const next = result.data.providers?.find(entry => entry.provider === provider)
      if (!next) throw new Error('Connection status unavailable.')
      setLiveProviderStatus(next)
      const effective = next.gcloud?.projectId || next.oauth?.projectId
      if (expectedProject && effective !== expectedProject) {
        setStatus(effective ? `Project mismatch. Automnia is using ${effective}. Check your environment settings.` : 'Project not detected. Check the ID and retry.')
        return
      }
      if (expectedProject) setProjectDraft(undefined)
      if (!next.configured || (isGoogleVertex && !effective)) {
        if (announce) setStatus(isGoogleVertex && !effective ? 'Add a project to finish setup.' : 'No connection detected. Check your sign-in and retry.')
        return
      }
      if (announce) setStatus(expectedProject ? 'Project saved.' : 'Connection detected.')
      if (announce || !providerStatus?.configured) await onConnected?.(next)
      return next
    } catch (error) {
      if (alive.current && id === request.current) setStatus(`Refresh failed. ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      if (alive.current && id === request.current) setGcloudRefreshing(false)
    }
  }

  // Refresh once per dialog. Editor callbacks and status updates must not reset the form.
  const detect = useEffectEvent(() => { if (isGoogleVertex) void refreshProviderStatus() })
  useEffect(() => {
    alive.current = true
    detect()
    return () => { alive.current = false }
  }, [])
  useDialogFocus({ open: true, rootRef: dialogRootRef, panelRef: dialogPanelRef, onClose, preventClose: saving })

  const oauth = activeProviderStatus?.oauth
  const oauthSupported = Boolean(oauth?.supported)
  const oauthReady = Boolean(oauth?.available)
  const oauthMissing = oauth?.missing?.filter(Boolean) || []
  const oauthState = providerOAuthExpiryGuidance(oauth?.expiresAt, oauth?.refreshAvailable)
  const subscriptionAuth = activeProviderStatus?.subscriptionAuth
  const gcloud = activeProviderStatus?.gcloud
  const gcloudMissing = gcloud?.missing?.filter(Boolean) || []
  const hasApiKeyAuth = envKeys.length > 0
  const gcloudCredentialLabel = gcloud?.credentialSource === 'application-default'
    ? 'Application Default Credentials'
    : gcloud?.credentialSource === 'gcloud'
      ? 'Google Cloud CLI sign-in'
      : gcloud?.credentialSource === 'environment'
        ? 'environment access token'
        : gcloud?.credentialSource === 'local-oauth'
          ? 'local Google OAuth'
          : ''

  const handleSave = async () => {
    if (busy || !apiKey.trim()) return
    setSaving(true)
    setStatus('')
    try {
      await onSave(apiKey.trim())
      if (!alive.current) return
      setApiKey('')
      setStatus('Saved. Verifying provider readiness...')
      await refreshProviderStatus(true)
    } catch (error) {
      setStatus(`Failed to save: ${error}`)
    } finally {
      setSaving(false)
    }
  }

  const pollOAuthSession = async (sessionId: string) => {
    for (let attempt = 0; attempt < 90; attempt += 1) {
      await sleep(1500)
      if (!alive.current) return
      const result = await fetchProviderOAuthSession(provider, sessionId, { timeoutMs: 10_000 })
      if (!alive.current) return
      if (!result.ok) throw new Error(apiErrorMessage(result.error))
      const data = result.data
      if (data.authorizationUrl) setAuthorizationUrl(data.authorizationUrl)
      if (data.manualInputRequired) {
        setManualSessionId(sessionId)
        setManualPrompt(data.manualPrompt || 'Paste the authorization code or full redirect URL.')
      }
      if (data.status === 'complete') {
        const next = data.providerStatus?.provider === provider ? data.providerStatus : undefined
        if (next) setLiveProviderStatus(next)
        if (isGoogleVertex || !next?.configured) {
          const verified = await refreshProviderStatus(true, isGoogleVertex ? projectId.trim() : undefined)
          if (verified && alive.current) await onOAuthComplete?.(verified)
        } else {
          setStatus('Connected.')
          await onConnected?.(next)
          if (alive.current) await onOAuthComplete?.(next)
        }
        return
      }
      if (data.status === 'error') throw new Error(providerErrorText(data.error || 'OAuth failed.'))
    }
    throw new Error('OAuth timed out before the browser callback completed.')
  }

  const handleOAuth = async () => {
    if (busy || !validProject) return
    setOauthBusy(true)
    setStatus('')
    setAuthorizationUrl('')
    setManualCode('')
    setManualPrompt('')
    setManualSessionId('')
    try {
      const result = await startProviderOAuthSession(provider, {
        projectId: projectId.trim() || undefined,
        timeoutMs: 20_000,
      })
      if (!alive.current) return
      if (!result.ok) throw new Error(apiErrorMessage(result.error))
      const data = result.data
      if (!data.ok || !data.sessionId) {
        throw new Error('Could not start OAuth.')
      }
      if (data.authorizationUrl) setAuthorizationUrl(data.authorizationUrl)
      setStatus(data.openedBrowser ? 'Finish sign-in in your browser.' : 'Open the sign-in link to continue.')
      if (!data.openedBrowser && data.authorizationUrl) window.open(data.authorizationUrl, '_blank', 'noopener,noreferrer')
      await pollOAuthSession(data.sessionId)
    } catch (error) {
      setStatus(`Sign-in failed. ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setOauthBusy(false)
      setManualSessionId('')
      setManualCode('')
      setAuthorizationUrl('')
    }
  }

  const handleManualSubmit = async () => {
    if (!manualSessionId || !manualCode.trim()) return
    setManualSubmitting(true)
    setStatus('')
    try {
      const result = await submitProviderOAuthManual(provider, manualSessionId, manualCode.trim())
      if (!result.ok) throw new Error(apiErrorMessage(result.error))
      setManualCode('')
      setManualPrompt('')
      setManualSessionId('')
      setStatus('Finishing sign-in…')
    } catch (error) {
      setStatus(`Sign-in failed. ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setManualSubmitting(false)
    }
  }

  const copyCommand = async (command: string) => {
    try {
      await navigator.clipboard.writeText(command)
      setCopiedCommand(command)
      window.setTimeout(() => setCopiedCommand((current) => current === command ? '' : current), 1800)
    } catch {
      setStatus('Copy was unavailable. Select the command and copy it manually.')
    }
  }

  const statusTone = /failed|error|expired|reconnect required|not reporting|mismatch|not detected|no connection/i.test(status)
    ? 'error'
    : /connected|ready|saved|submitted/i.test(status)
      ? 'success'
      : 'info'
  const ready = Boolean(activeProviderStatus?.configured && (!isGoogleVertex || detected))
  const busy = oauthBusy || saving || gcloudRefreshing
  const keyMode = hasApiKeyAuth && (!oauthSupported || apiKeyOpen)
  const projectChanged = Boolean(projectId.trim() && projectId.trim() !== detected)
  const logo = providerLogoSrc(provider)
  const googleAdcSetupUrl = oauth?.docs || 'https://cloud.google.com/docs/authentication/provide-credentials-adc'

  const handleProjectSave = async () => {
    const nextProjectId = projectId.trim()
    if (!nextProjectId || !validProject || busy) return
    setSaving(true)
    setStatus('')
    try {
      const result = await updateProviderOAuthSettings(provider, { projectId: nextProjectId })
      if (!result.ok) throw new Error(apiErrorMessage(result.error))
      if (alive.current) await refreshProviderStatus(true, nextProjectId)
    } catch (error) {
      setStatus(`Project save failed: ${error}`)
    } finally {
      setSaving(false)
    }
  }

  const selectMethod = (key: boolean) => {
    setApiKeyOpen(key)
    setApiKey('')
    setStatus('')
  }
  const command = (value: string) => <div className="pa-command">
    <code>{value}</code><button type="button" onClick={() => copyCommand(value)}>{copiedCommand === value ? 'Copied' : 'Copy'}</button>
  </div>
  const projectField = <label className="pa-field">
    Project ID {gcloud?.projectFromEnvironment ? '· From environment' : !isGoogleVertex ? '· Optional' : ''}
    <input type="text" readOnly={gcloud?.projectFromEnvironment} value={projectId} disabled={saving || oauthBusy}
      onChange={event => { setProjectDraft(event.target.value); setStatus('') }} placeholder="my-cloud-project" spellCheck={false} autoComplete="off" aria-invalid={!validProject} />
    {!validProject && <small role="alert">Enter the project ID without spaces or a URL.</small>}
  </label>
  const saveProject = projectChanged && <button type="button" className="pa-primary" onClick={handleProjectSave} disabled={busy || !validProject}>Save project</button>
  const account = isGoogleVertex
    ? gcloud?.credentialSource === 'local-oauth' ? oauth?.email : gcloud?.account
    : oauth?.email || oauth?.accountId
  const projectOnly = isGoogleVertex && projectChanged && (gcloud?.authenticated || oauth?.configured || !oauthReady)
  return createPortal(<div className="pa-overlay" ref={dialogRootRef}>
    <div ref={dialogPanelRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="provider-auth-title" id="provider-connection" className="pa-dialog dy-surface-enter">
      <header>
        {logo && <img src={logo} alt="" width="32" height="32" />}
        <div>
          <h3 id="provider-auth-title">{ready ? 'Manage' : 'Connect'} {label}</h3>
          <p className="pa-state" data-ready={ready}>{ready ? account || 'Connected' : gcloudRefreshing ? 'Checking connection…' : isGoogleVertex && (gcloud?.authenticated || oauth?.configured) ? 'Project needed' : 'Not connected'}</p>
        </div>
        <button type="button" aria-label="Close provider connection dialog" disabled={saving} onClick={onClose}><XIcon size={17} /></button>
      </header>
      {hasApiKeyAuth && oauthSupported && <div className="pa-method" role="group" aria-label="Connection method">
        <button type="button" disabled={busy} aria-pressed={!keyMode} onClick={() => selectMethod(false)}>Browser sign-in</button>
        <button type="button" disabled={busy} aria-pressed={keyMode} onClick={() => selectMethod(true)}>API key</button>
      </div>}
      {keyMode ? <form onSubmit={event => { event.preventDefault(); void handleSave() }}>
        <label className="pa-field">{label} API key
          <input type="password" autoComplete="new-password" value={apiKey} disabled={saving} placeholder="Paste your API key" onChange={event => setApiKey(event.target.value)} />
        </label>
        <div className="pa-row"><small>Saved on this device.</small>{activeProviderStatus?.apiKeyUrl && <a href={activeProviderStatus.apiKeyUrl} target="_blank" rel="noreferrer">Get API key ↗</a>}</div>
        <button type="submit" className="pa-primary" disabled={busy || !apiKey.trim()}>{saving ? 'Saving…' : 'Save API key'}</button>
      </form> : <div className="pa-stack">
        {isGoogleVertex && <>
          <div className="pa-row"><strong>Google Cloud project</strong><a href="https://console.cloud.google.com/cloud-resource-manager" target="_blank" rel="noreferrer">Find project ↗</a></div>
          {projectField}
          {gcloudCredentialLabel && <small>{gcloudCredentialLabel}{gcloud?.location && ` · ${gcloud.location}`}</small>}
          {projectOnly && saveProject}
        </>}

        {oauth?.configured && oauthState.tone === 'rose' && <p role="alert">{oauthState.label}</p>}
        {oauthSupported && !oauthReady && <p>{oauthMissing[0] || 'Browser sign-in unavailable.'}</p>}
        {oauthSupported && oauthReady && !ready && !oauthBusy && <p>Sign in through your browser, then return here to finish connecting.</p>}
        {oauthSupported && oauthReady && <button type="button" className={ready || projectOnly ? 'pa-secondary' : 'pa-primary'}
          title="Sign in in your browser." disabled={busy || !validProject} aria-busy={oauthBusy} onClick={handleOAuth}>
          {oauthBusy ? 'Waiting for sign-in…' : oauth?.configured ? 'Change login' : isGoogleProvider ? 'Continue with Google' : provider === 'openai' ? 'Continue with ChatGPT' : provider === 'anthropic' ? 'Continue with Claude' : `Continue with ${label}`}
        </button>}
        {authorizationUrl && <a href={authorizationUrl} target="_blank" rel="noreferrer">Reopen sign-in ↗</a>}
        {manualSessionId && <form onSubmit={event => { event.preventDefault(); void handleManualSubmit() }}>
          <label className="pa-field">{manualPrompt}<textarea aria-label="Authorization code or redirect URL" rows={2} value={manualCode} autoComplete="off" onChange={event => setManualCode(event.target.value)} /></label>
          <button type="submit" className="pa-primary" disabled={manualSubmitting || !manualCode.trim()}>Finish sign-in</button>
        </form>}
        {!oauthSupported && !gcloud && !subscriptionAuth && <p>Check provider setup for connection options.</p>}
      </div>}
      {status && <p role={statusTone === 'error' ? 'alert' : 'status'}>{status}</p>}
      <div className="pa-extras">
        {isGoogleProvider && !isGoogleVertex && !keyMode && <details><summary>Google Cloud project</summary>{projectField}{oauth?.configured && saveProject}</details>}
        {isGoogleVertex && <details><summary>Use Cloud CLI or ADC</summary>
          {gcloudMissing[0] && <p>{gcloudMissing[0]}</p>}
          {!gcloud?.installed && gcloud?.installUrl && <a href={gcloud.installUrl} target="_blank" rel="noreferrer">Install Cloud CLI ↗</a>}
          {gcloud?.setupScript && command(gcloud.setupScript.command)}
          {gcloud?.commands?.length ? command(gcloud.commands.join('\n')) : null}
          <a href={googleAdcSetupUrl} target="_blank" rel="noreferrer">Credential setup ↗</a>
        </details>}
        {subscriptionAuth?.supported && <details><summary>{subscriptionAuth.label || 'Subscription sign-in'}{subscriptionAuth.configured && ' · Connected'}</summary>
          {!subscriptionAuth.configured && subscriptionAuth.setupCommand && command(subscriptionAuth.setupCommand)}
          {subscriptionAuth.docs && <a href={subscriptionAuth.docs} target="_blank" rel="noreferrer">Subscription help ↗</a>}
        </details>}
        {oauth?.configured && <details><summary>Account details</summary>
          {oauth.email && <p>{oauth.email}</p>}{oauth.accountId && <p>{oauth.accountId}</p>}
          <p>{oauthState.message}</p>
        </details>}
        <details onToggle={event => setShowModels(event.currentTarget.open)}>
          <summary>Model availability</summary>
          {showModels && <ProviderModelReadinessPanel open provider={readinessProvider} providerLabel={label} authenticationConfigured={activeProviderStatus?.configured} />}
        </details>
      </div>
      <footer className="pa-row">
        <button type="button" onClick={() => refreshProviderStatus(true)} disabled={busy}>{gcloudRefreshing ? 'Checking…' : 'Refresh connection'}</button>
        {activeProviderStatus?.docs && <a href={activeProviderStatus.docs} target="_blank" rel="noreferrer">Provider help ↗</a>}
      </footer>
    </div>
  </div>, document.body)
}
