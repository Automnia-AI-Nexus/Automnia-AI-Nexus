import { startTransition, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { apiErrorMessage, apiRequest } from '../api/client'
import {
  LICENSE_STATUS_UPDATED_EVENT,
  mergeHostedCreditBalance,
  type HostedCreditBalanceUpdate,
} from '../utils/licenseEntitlement'
import { useAuth } from './useAuth'
import { usageBaseline } from '../utils/usageRemaining'
import { AUTOMNIA_BILLING_UNIT_VERSION } from '../utils/creditDisplay'
import { LicenseContext, type HostedUsagePriority, type LicenseInfo } from './licenseContextValue'

const EMPTY_LICENSE: LicenseInfo = {
  active: false,
  email: null,
  tier: null,
  mode: null,
  planPriceCents: null,
  byokAllowed: false,
  permanentAccess: false,
  subscriptionStatus: null,
  usagePriority: null,
  creditBalance: null,
  creditBalanceUpdatedAt: null,
  activatedAt: null,
  verifiedAt: null,
}

// Older running servers return the confirmed balance without its starting value.
// Keep an account-scoped baseline across refreshes until the server supplies it.
function withUsageBaseline(license: LicenseInfo): LicenseInfo {
  if (!license.active || !license.email) return license
  // v1 baselines were allowed to contain raw token counts. A new key forces
  // the first post-conversion read to establish a baseline in compact credits.
  const key = `automnia.usage-baseline.v2:${license.email.trim().toLowerCase()}`
  let previous: { balance?: number; baseline?: number } = {}
  try { previous = JSON.parse(localStorage.getItem(key) || localStorage.getItem(`${key}:${license.activatedAt || ''}`) || '{}') || {} } catch { /* Storage may be unavailable. */ }
  const baseline = license.billingUnitVersion === AUTOMNIA_BILLING_UNIT_VERSION
    && typeof license.creditUsageBaseline === 'number' && Number.isFinite(license.creditUsageBaseline)
    ? license.creditUsageBaseline
    : usageBaseline(license.creditBalance, previous.balance, previous.baseline)
  try {
    if (license.creditBalance !== null) localStorage.setItem(key, JSON.stringify({ balance: license.creditBalance, baseline }))
  } catch { /* The current session can still display its confirmed balance. */ }
  return { ...license, creditUsageBaseline: baseline }
}

export function LicenseProvider({ children }: { children: ReactNode }) {
  const { isAuthenticated, token } = useAuth()
  const [license, setLicense] = useState<LicenseInfo | null>(null)
  const [checking, setChecking] = useState(() => isAuthenticated)
  const [licenseActivationRequested, setLicenseActivationRequested] = useState(false)
  const statusReadSequenceRef = useRef(0)
  const pendingRead = useRef<{ blocking: boolean; signal?: AbortSignal } | null>(null)
  const pendingBalance = useRef<HostedCreditBalanceUpdate | null>(null)

  const readStatus = useCallback(async ({
    signal,
    syncUsage = false,
    blocking = false,
    clearOnError = false,
  }: {
    signal?: AbortSignal
    syncUsage?: boolean
    blocking?: boolean
    clearOnError?: boolean
  } = {}) => {
    // A focus event must never supersede startup and strand the loading gate.
    if (!blocking && pendingRead.current && !pendingRead.current.signal?.aborted) return
    const read = { blocking, signal }
    pendingRead.current = read
    const sequence = statusReadSequenceRef.current + 1
    statusReadSequenceRef.current = sequence
    if (blocking) pendingBalance.current = null
    if (blocking) setChecking(true)
    try {
      const result = await apiRequest<LicenseInfo>(syncUsage ? '/api/license/status?sync=usage' : '/api/license/status', { signal, timeoutMs: 8_000 })
      const valid = result.ok && typeof result.data?.active === 'boolean'
      const next = valid ? result.data : EMPTY_LICENSE
      if (!signal?.aborted && sequence === statusReadSequenceRef.current && (valid || clearOnError)) {
        const update = blocking ? pendingBalance.current : null
        const current = update && typeof update.creditBalance === 'number'
          ? mergeHostedCreditBalance(next, update.creditBalance, update.creditBalanceUpdatedAt || new Date().toISOString())
          : next
        setLicense(withUsageBaseline(current || next))
      }
      return next
    } catch (error) {
      if (!signal?.aborted && clearOnError && sequence === statusReadSequenceRef.current) setLicense(EMPTY_LICENSE)
      throw error
    } finally {
      if (pendingRead.current === read) {
        pendingRead.current = null
        if (blocking && !signal?.aborted) setChecking(false)
      }
    }
  }, [])

  useEffect(() => {
    if (license) withUsageBaseline(license)
  }, [license])

  useEffect(() => {
    if (!isAuthenticated || !token) return

    const controller = new AbortController()
    // Open from local state immediately, then reconcile with the account
    // without blocking startup on a network connection.
    const reconcile = () => {
      if (!controller.signal.aborted && document.visibilityState === 'visible') {
        void readStatus({ signal: controller.signal, syncUsage: true }).catch(() => undefined)
      }
    }
    void readStatus({ signal: controller.signal, blocking: true, clearOnError: true })
      .then(status => { if (status?.active) reconcile() })
      .catch(() => undefined)
    const interval = window.setInterval(reconcile, 60_000)
    window.addEventListener('online', reconcile)
    window.addEventListener('focus', reconcile)
    document.addEventListener('visibilitychange', reconcile)
    return () => {
      controller.abort()
      window.clearInterval(interval)
      window.removeEventListener('online', reconcile)
      window.removeEventListener('focus', reconcile)
      document.removeEventListener('visibilitychange', reconcile)
    }
  }, [isAuthenticated, readStatus, token])

  useEffect(() => {
    if (!isAuthenticated || !token) return
    const onHostedCreditUpdate = (event: Event) => {
      const detail = (event as CustomEvent<HostedCreditBalanceUpdate>).detail
      if (
        detail &&
        typeof detail.creditBalance === 'number' &&
        Number.isFinite(detail.creditBalance) &&
        detail.creditBalance >= 0
      ) {
        // The relay response is newer than any status request already in
        // flight. Invalidate those reads so an older cached balance cannot
        // overwrite the confirmed post-turn balance when it finishes later.
        if (pendingRead.current?.blocking) {
          pendingBalance.current = detail
          return
        }
        statusReadSequenceRef.current += 1
        startTransition(() => {
          setLicense((current) => mergeHostedCreditBalance(
            current,
            detail.creditBalance,
            detail.creditBalanceUpdatedAt || new Date().toISOString(),
          ))
        })
        return
      }
      // Backward-compatible events reconcile silently. They must never put
      // the mounted app back into its blocking startup state.
      void readStatus({ blocking: false, clearOnError: false }).catch(() => undefined)
    }
    window.addEventListener(LICENSE_STATUS_UPDATED_EVENT, onHostedCreditUpdate)
    return () => window.removeEventListener(LICENSE_STATUS_UPDATED_EVENT, onHostedCreditUpdate)
  }, [isAuthenticated, readStatus, token])

  const activate = useCallback(async (email: string, licenseKey: string) => {
    const result = await apiRequest<LicenseInfo>('/api/license/activate', {
      method: 'POST',
      timeoutMs: 20_000,
      body: { email, licenseKey },
    })
    if (!result.ok) throw new Error(apiErrorMessage(result.error))
    statusReadSequenceRef.current += 1
    setLicense(withUsageBaseline(result.data))
  }, [])

  const refresh = useCallback(async () => {
    const result = await apiRequest<LicenseInfo>('/api/license/refresh', {
      method: 'POST',
      // The server retries transient provisioner failures before returning a
      // definitive refresh result. Keep the client request alive long enough
      // to receive that result instead of surfacing a false timeout.
      timeoutMs: 40_000,
      body: {},
    })
    if (!result.ok) throw new Error(apiErrorMessage(result.error))
    
    statusReadSequenceRef.current += 1
    setLicense(withUsageBaseline(result.data))
    setLicenseActivationRequested(false)
    return result.data
  }, [])

  const setUsagePriority = useCallback(async (usagePriority: HostedUsagePriority, preferredProviderModel?: string | null) => {
    const result = await apiRequest<LicenseInfo>('/api/license/usage-priority', {
      method: 'POST',
      // Route changes wait for authenticated Gateway confirmation. A restart
      // is used only when OpenClaw cannot hot-reload the route safely.
      timeoutMs: 60_000,
      body: { usagePriority, ...(preferredProviderModel !== undefined ? { preferredProviderModel } : {}) },
    })
    if (!result.ok) throw new Error(apiErrorMessage(result.error))
    statusReadSequenceRef.current += 1
    setLicense(withUsageBaseline(result.data))
    return result.data
  }, [])

  const openSubscriptionCheckout = useCallback(async () => {
    const result = await apiRequest<{ checkoutUrl: string }>('/api/license/checkout', {
      method: 'POST',
      timeoutMs: 12_000,
      body: {},
    })
    if (!result.ok) throw new Error(apiErrorMessage(result.error))
    try {
      const parsed = new URL(result.data.checkoutUrl)
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new Error('Checkout service returned an invalid URL.')
    } catch (error) {
      throw new Error(error instanceof Error ? error.message : 'Checkout service returned an invalid URL.')
    }
    const checkoutWindow = window.open(result.data.checkoutUrl, '_blank', 'noopener,noreferrer')
    if (!checkoutWindow) throw new Error('Your browser blocked the checkout window. Allow pop-ups for Automnia AI Nexus and try again.')
  }, [])

  const requestLicenseActivation = useCallback(() => setLicenseActivationRequested(true), [])
  const dismissLicenseActivation = useCallback(() => setLicenseActivationRequested(false), [])
  const contextValue = useMemo(() => ({
    // Do not render the manual activation screen during the first render
    // after Google/password login, before the imported local license status
    // has been read from the loopback server.
    checking: isAuthenticated && Boolean(token) ? checking || license === null : false,
    license: isAuthenticated && token ? license : null,
    isLicensed: isAuthenticated && Boolean(token) && license?.active === true,
    activate,
    refresh,
    setUsagePriority,
    openSubscriptionCheckout,
    requestLicenseActivation,
    dismissLicenseActivation,
    licenseActivationRequested,
  }), [
    activate,
    checking,
    dismissLicenseActivation,
    isAuthenticated,
    license,
    licenseActivationRequested,
    openSubscriptionCheckout,
    refresh,
    requestLicenseActivation,
    setUsagePriority,
    token,
  ])

  return (
    <LicenseContext.Provider value={contextValue}>
      {children}
    </LicenseContext.Provider>
  )
}
