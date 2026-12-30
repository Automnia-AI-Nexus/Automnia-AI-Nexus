import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createLicenseService,
  resolveLicenseTrafficGate,
  type LicenseServiceOptions,
  type LicenseStatus,
} from '../server/services/license/licenseService'

function createHarness(options: {
  responses?: Array<Record<string, unknown>>
  failuresByRequest?: Record<number, 'network' | 'service_unavailable'>
} = {}) {
  const values = new Map<string, unknown>()
  const requests: Array<{ url: string; body: Record<string, unknown> }> = []
  const responses = [...(options.responses || [])]
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    requests.push({
      url: String(input),
      body: JSON.parse(String(init?.body || '{}')) as Record<string, unknown>,
    })
    const failure = options.failuresByRequest?.[requests.length]
    if (failure === 'network') throw new Error('simulated network failure')
    if (failure === 'service_unavailable') {
      return new Response(JSON.stringify({ ok: false, error: 'simulated provisioner outage' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    const next = responses.shift() || { ok: true, active: true, mode: 'hosted_credits' }
    return new Response(JSON.stringify(next), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }) as typeof globalThis.fetch

  const service = createLicenseService({
    read: <T>(key: string) => (values.get(key) as T | undefined) || null,
    write: (key: string, value: unknown) => {
      values.set(key, value)
      return true
    },
    remove: (key: string) => values.delete(key),
    apiUrl: 'https://provisioner.example.test/',
    fetch,
    now: () => new Date('2026-08-11T12:00:00.000Z'),
  } satisfies LicenseServiceOptions)

  return { service, values, requests }
}

test('hosted speech requires an account and sends audio with account proof to the provisioner', async () => {
  const values = new Map<string, unknown>()
  let captured: { url: string; init?: RequestInit } | undefined
  const service = createLicenseService({
    read: <T>(key: string) => (values.get(key) as T | undefined) || null,
    write: (key, value) => { values.set(key, value); return true },
    remove: (key) => values.delete(key),
    apiUrl: 'https://provisioner.example.test/',
    fetch: async (input, init) => {
      captured = { url: String(input), init }
      return Response.json({ ok: true, text: 'Bonjour.', model: 'chirp_3' })
    },
  })
  const bytes = new Uint8Array([1, 2, 3])
  await assert.rejects(service.transcribeGoogleSpeech({ bytes }), { statusCode: 409 })
  assert.equal(captured, undefined)

  service.adoptRemoteAccount({ email: 'customer@example.test', tier: 'pro', mode: 'hosted_credits' }, 'AUT-TEST-SPEECH')
  const result = await service.transcribeGoogleSpeech({ bytes, language: 'fr', vocabulary: 'Jean, Automnia', location: 'eu' })
  assert.deepEqual(result, { text: 'Bonjour.', model: 'chirp_3', provider: 'google' })
  assert.equal(captured?.url, 'https://provisioner.example.test/api/speech/transcribe')
  assert.deepEqual(captured?.init?.body, bytes)
  const headers = new Headers(captured?.init?.headers)
  assert.equal(headers.get('X-Automnia-Email'), 'customer@example.test')
  assert.equal(headers.get('X-Automnia-License-Key'), 'AUT-TEST-SPEECH')
  assert.equal(headers.get('X-Speech-Location'), 'eu')
  assert.equal(headers.get('X-Speech-Vocabulary'), encodeURIComponent('Jean, Automnia'))
})

test('persists the provisioner-confirmed hosted-credit balance on activation and successful relay usage', async () => {
  const harness = createHarness({
    responses: [{
      ok: true,
      active: true,
      email: 'customer@example.test',
      tier: 'pro',
      mode: 'hosted_credits',
      creditBalance: 2_000,
      activatedAt: '2026-08-01T00:00:00.000Z',
    }],
  })

  const activated = await harness.service.activate({ email: 'customer@example.test', licenseKey: 'AUT-TEST-0001' })
  assert.equal(activated.creditBalance, 2_000)
  assert.equal(activated.usagePriority, 'automnia_only')
  assert.equal(activated.byokAllowed, true)
  assert.equal(activated.creditBalanceUpdatedAt, '2026-08-11T12:00:00.000Z')
  assert.equal(harness.requests[0]?.url, 'https://provisioner.example.test/api/activate')
  assert.deepEqual(harness.requests[0]?.body, { email: 'customer@example.test', licenseKey: 'AUT-TEST-0001' })

  const updated = harness.service.recordHostedCreditBalance(1_731)
  assert.equal(updated?.creditBalance, 1_731)
  assert.equal(updated?.creditBalanceUpdatedAt, '2026-08-11T12:00:00.000Z')
  assert.equal(harness.service.getStatus().creditBalance, 1_731)

  const stored = harness.values.get('license:activation') as Record<string, unknown>
  assert.equal(stored.licenseKey, 'AUT-TEST-0001')
  assert.equal(stored.creditBalance, 1_731)
})

test('replaces a legacy local key with the provisioner canonical account key', async () => {
  const harness = createHarness({
    responses: [{
      ok: true,
      active: true,
      email: 'customer@example.test',
      tier: 'pro',
      mode: 'hosted_credits',
      permanentAccess: true,
      canonicalLicenseKey: 'AUT-CANONICAL-0001',
      creditBalance: 2_000,
    }],
  })

  await harness.service.activate({ email: 'customer@example.test', licenseKey: 'AUT-LEGACY-0001' })
  const stored = harness.values.get('license:activation') as Record<string, unknown>
  assert.equal(stored.licenseKey, 'AUT-CANONICAL-0001')
})

test('Google account adoption persists the returned canonical license key', () => {
  const harness = createHarness()

  harness.service.adoptRemoteAccount({
    active: true,
    email: 'customer@example.test',
    tier: 'starter',
    mode: 'hosted_credits',
    planPriceCents: 1_999,
    byokAllowed: false,
    permanentAccess: false,
    subscriptionStatus: 'active',
    creditBalance: 100_000,
  }, 'AUT-CLOUD-CANONICAL-0001')

  const stored = harness.values.get('license:activation') as Record<string, unknown>
  assert.equal(stored.licenseKey, 'AUT-CLOUD-CANONICAL-0001')
  assert.equal(stored.tier, 'starter')
  assert.equal(stored.creditBalance, 100_000)
})

test('persists hosted usage priority across balance updates and provisioner refreshes', async () => {
  const harness = createHarness({
    responses: [
      { ok: true, active: true, email: 'customer@example.test', tier: 'pro', mode: 'hosted_credits', creditBalance: 500 },
      // The provisioner may still report its legacy Automnia-first default.
      // A refresh must not overwrite the explicit desktop preference.
      { ok: true, active: true, email: 'customer@example.test', tier: 'pro', mode: 'hosted_credits', usagePriority: 'automnia_first', creditBalance: 700 },
    ],
  })
  await harness.service.activate({ email: 'customer@example.test', licenseKey: 'AUT-TEST-PRIORITY' })

  const providerFirst = harness.service.setUsagePriority('provider_first', 'openai/gpt-5.6-sol')
  assert.equal(providerFirst.usagePriority, 'provider_first')
  assert.equal(providerFirst.preferredProviderModel, 'openai/gpt-5.6-sol')
  assert.equal(harness.service.getActiveRelayCredentials()?.usagePriority, 'provider_first')
  assert.equal(harness.service.recordHostedCreditBalance(450)?.usagePriority, 'provider_first')
  assert.equal(harness.service.getStatus().preferredProviderModel, 'openai/gpt-5.6-sol')
  assert.equal((await harness.service.refresh()).usagePriority, 'provider_first')
  assert.equal(harness.service.getStatus().preferredProviderModel, 'openai/gpt-5.6-sol')
  assert.equal(harness.service.getStatus().creditBalance, 700)
})

test('persists provider-only routing across refresh without exposing hosted relay credentials', async () => {
  const provisioner = { ok: true, active: true, tier: 'pro', mode: 'hosted_credits', planPriceCents: 4999, creditBalance: 0, usagePriority: 'automnia_only' }
  const harness = createHarness({ responses: [provisioner, provisioner] })
  await harness.service.activate({ email: 'customer@example.test', licenseKey: 'AUT-TEST-PRIORITY' })
  assert.equal(harness.service.getStatus().permanentAccess, false)
  assert.equal(harness.service.getStatus().usagePriority, 'automnia_only')
  assert.equal(harness.service.getTrafficGate().providerAccessAllowed, true)
  assert.equal(harness.service.getTrafficGate().blocked, true)
  assert.equal(harness.service.setUsagePriority('byok_only').usagePriority, 'byok_only')
  assert.equal((await harness.service.refresh()).usagePriority, 'byok_only')
  assert.equal(harness.service.getActiveRelayCredentials(), null)
  assert.equal(harness.service.getTrafficGate().providerAccessAllowed, true)
  assert.equal(harness.service.getTrafficGate().blocked, false)
})

test('locks the $19.99 Starter subscription to Automnia credits', async () => {
  const harness = createHarness({
    responses: [{
      ok: true,
      active: true,
      email: 'customer@example.test',
      tier: 'starter',
      mode: 'hosted_credits',
      planPriceCents: 1_999,
      byokAllowed: true,
      permanentAccess: true,
      usagePriority: 'provider_first',
      creditBalance: 1_000,
    }],
  })

  const activated = await harness.service.activate({ email: 'customer@example.test', licenseKey: 'AUT-TEST-STARTER' })
  assert.equal(activated.planPriceCents, 1_999)
  assert.equal(activated.byokAllowed, false)
  assert.equal(activated.permanentAccess, false)
  assert.equal(activated.usagePriority, 'automnia_only')
  assert.equal(harness.service.isUsagePriorityLocked(), true)
  assert.equal(harness.service.setUsagePriority('provider_first').usagePriority, 'automnia_only')
  assert.equal(harness.service.getActiveRelayCredentials()?.usagePriority, 'automnia_only')

  const higherPricedStarter = createHarness({
    responses: [{ ok: true, active: true, email: 'customer@example.test', tier: 'starter', mode: 'hosted_credits', planPriceCents: 2_999, byokAllowed: true }],
  })
  const higherPricedStatus = await higherPricedStarter.service.activate({ email: 'customer@example.test', licenseKey: 'AUT-TEST-STARTER-HIGHER' })
  assert.equal(higherPricedStatus.usagePriority, 'automnia_only')
  assert.equal(higherPricedStatus.byokAllowed, false)
  assert.equal(higherPricedStatus.permanentAccess, false)
  assert.equal(higherPricedStarter.service.isUsagePriorityLocked(), true)
  assert.equal(higherPricedStarter.service.setUsagePriority('provider_first').usagePriority, 'automnia_only')
})

test('preserves permanent BYOK and Frontier access for the Automnia Frontier tier', async () => {
  const harness = createHarness({
    responses: [{
      ok: true,
      active: true,
      email: 'customer@example.test',
      tier: 'frontier',
      mode: 'hosted_credits',
      byokAllowed: true,
      permanentAccess: true,
      usagePriority: 'provider_first',
      creditBalance: 1_000,
    }],
  })

  const activated = await harness.service.activate({ email: 'customer@example.test', licenseKey: 'AUT-TEST-FRONTIER' })
  assert.equal(activated.byokAllowed, true)
  assert.equal(activated.permanentAccess, true)
  assert.equal(activated.usagePriority, 'provider_first')
  assert.equal(harness.service.isAutomniaFrontierTier(), true)
  assert.equal(harness.service.isAutomniaFrontierAccessAllowed(), true)
  assert.equal(harness.service.isUsagePriorityLocked(), false)
})

test('allows Pro and Enterprise accounts to select Automnia Frontier', async () => {
  for (const tier of ['pro', 'enterprise']) {
    const harness = createHarness({
      responses: [{
        ok: true,
        active: true,
        email: 'customer@example.test',
        tier,
        mode: 'hosted_credits',
        byokAllowed: true,
        permanentAccess: true,
        creditBalance: 1_000,
      }],
    })
    await harness.service.activate({ email: 'customer@example.test', licenseKey: `AUT-TEST-FRONTIER-${tier.toUpperCase()}` })
    assert.equal(harness.service.isAutomniaFrontierTier(), false, tier)
    assert.equal(harness.service.isAutomniaFrontierAccessAllowed(), true, tier)
  }
})

test('keeps a managed priority when the account changes between permanent and hosted modes', async () => {
  const harness = createHarness({
    responses: [
      { ok: true, active: true, email: 'customer@example.test', tier: 'founding_beta_byok', mode: 'byok' },
      { ok: true, active: true, email: 'customer@example.test', tier: 'pro', mode: 'hosted_credits', creditBalance: 700 },
    ],
  })

  await harness.service.activate({ email: 'customer@example.test', licenseKey: 'AUT-TEST-MODE-SWITCH' })
  assert.equal(harness.service.getStatus().usagePriority, 'provider_first')

  const refreshed = await harness.service.refresh()
  assert.equal(refreshed.mode, 'hosted_credits')
  assert.equal(refreshed.usagePriority, 'provider_first')
})

test('locks credit-refill access to Automnia credits even when the payload claims provider access', async () => {
  const harness = createHarness({
    responses: [{
      ok: true,
      active: true,
      email: 'customer@example.test',
      tier: 'credit_pack_topup',
      mode: 'hosted_credits',
      byokAllowed: true,
      permanentAccess: true,
      usagePriority: 'provider_first',
      creditBalance: 1_000,
    }],
  })

  const activated = await harness.service.activate({ email: 'customer@example.test', licenseKey: 'AUT-TEST-REFILL' })
  assert.equal(activated.byokAllowed, false)
  assert.equal(activated.permanentAccess, false)
  assert.equal(activated.usagePriority, 'automnia_only')
  assert.equal(harness.service.isUsagePriorityLocked(), true)
  assert.equal(harness.service.setUsagePriority('provider_first').usagePriority, 'automnia_only')
})

test('does not invent or accept malformed hosted-credit balances', async () => {
  const harness = createHarness({
    responses: [{ ok: true, active: true, mode: 'hosted_credits', creditBalance: 90 }],
  })
  await harness.service.activate({ email: 'customer@example.test', licenseKey: 'AUT-TEST-0002' })

  assert.equal(harness.service.recordHostedCreditBalance(Number.NaN), null)
  assert.equal(harness.service.recordHostedCreditBalance(-1), null)
  assert.equal(harness.service.getStatus().creditBalance, 90)
})

test('refresh reconciles a balance changed outside the desktop app without exposing the license key', async () => {
  const harness = createHarness({
    responses: [
      { ok: true, active: true, email: 'customer@example.test', tier: 'pro', mode: 'hosted_credits', creditBalance: 100 },
      { ok: true, active: true, email: 'customer@example.test', tier: 'pro', mode: 'hosted_credits', creditBalance: 450 },
    ],
  })
  await harness.service.activate({ email: 'customer@example.test', licenseKey: 'AUT-TEST-0003' })

  const refreshed = await harness.service.refresh()
  assert.equal(refreshed.creditBalance, 450)
  assert.equal(refreshed.creditBalanceUpdatedAt, '2026-08-11T12:00:00.000Z')
  assert.equal('licenseKey' in refreshed, false)
  assert.equal(harness.requests.length, 2)
  assert.deepEqual(harness.requests[1]?.body, { email: 'customer@example.test', licenseKey: 'AUT-TEST-0003' })
})

test('refresh retries transient relay-license transport failures before reporting success', async () => {
  const harness = createHarness({
    responses: [
      { ok: true, active: true, email: 'customer@example.test', tier: 'pro', mode: 'hosted_credits', creditBalance: 100 },
      { ok: true, active: true, email: 'customer@example.test', tier: 'pro', mode: 'hosted_credits', creditBalance: 125 },
    ],
    failuresByRequest: { 2: 'network', 3: 'service_unavailable' },
  })
  await harness.service.activate({ email: 'customer@example.test', licenseKey: 'AUT-TEST-RETRY' })

  const refreshed = await harness.service.refresh()
  assert.equal(refreshed.creditBalance, 125)
  assert.equal(harness.requests.length, 4)
})

test('allows pooled relay balances on a BYOK account without changing its access mode', async () => {
  const harness = createHarness({
    responses: [{ ok: true, active: true, email: 'customer@example.test', tier: 'founding_beta_byok', mode: 'byok', creditBalance: 999 }],
  })
  await harness.service.activate({ email: 'customer@example.test', licenseKey: 'AUT-TEST-0004' })

  assert.equal(harness.service.recordHostedCreditBalance(1)?.creditBalance, 1)
  assert.equal(harness.service.getStatus().mode, 'byok')
  assert.equal(harness.service.getStatus().usagePriority, 'automnia_only')
  assert.equal(harness.service.getStatus().creditBalance, 1)
  assert.equal(harness.service.setUsagePriority('automnia_only').usagePriority, 'automnia_only')
})

test('exposes the Automnia relay as a selectable fallback for permanent BYOK tiers', async () => {
  const harness = createHarness({
    responses: [{ ok: true, active: true, email: 'customer@example.test', tier: 'byok', mode: 'byok', creditBalance: 250 }],
  })
  await harness.service.activate({ email: 'customer@example.test', licenseKey: 'AUT-TEST-BYOK-PRIORITY' })

  assert.equal(harness.service.getActiveRelayCredentials()?.usagePriority, 'automnia_only')
  assert.equal(harness.service.setUsagePriority('automnia_only').usagePriority, 'automnia_only')
  assert.equal(harness.service.getActiveRelayCredentials()?.mode, 'hosted_credits')
  assert.equal(harness.service.setUsagePriority('provider_first').usagePriority, 'provider_first')
  assert.equal(harness.service.getActiveRelayCredentials()?.usagePriority, 'provider_first')
  assert.equal(harness.service.setUsagePriority('automnia_first_with_provider_fallback').usagePriority, 'automnia_first_with_provider_fallback')
  assert.equal(harness.service.getActiveRelayCredentials()?.usagePriority, 'automnia_first_with_provider_fallback')
})

test('defaults an upgraded BYOK account with carried-over hosted credits to Automnia first while keeping every route editable', async () => {
  const harness = createHarness({
    responses: [
      { ok: true, active: true, email: 'customer@example.test', tier: 'starter', mode: 'hosted_credits', creditBalance: 500_000 },
      { ok: true, active: true, email: 'customer@example.test', tier: 'byok', mode: 'byok', creditBalance: 500_000 },
    ],
  })

  await harness.service.activate({ email: 'customer@example.test', licenseKey: 'AUT-TEST-STARTER-BYOK' })
  const upgraded = await harness.service.refresh()
  assert.equal(upgraded.mode, 'byok')
  assert.equal(upgraded.creditBalance, 500_000)
  assert.equal(upgraded.usagePriority, 'automnia_only')
  assert.equal(harness.service.isUsagePriorityLocked(), false)

  for (const priority of ['provider_first', 'automnia_first_with_provider_fallback', 'automnia_only'] as const) {
    assert.equal(harness.service.setUsagePriority(priority).usagePriority, priority)
  }
})

test('forwards and returns the Help Assistant session for grounded follow-up questions', async () => {
  const harness = createHarness({
    responses: [
      { ok: true, active: true, email: 'customer@example.test', tier: 'pro', mode: 'hosted_credits', creditBalance: 500 },
      { ok: true, grounded: true, answerText: 'Use Agents → Agent files.', sessionName: 'projects/test/locations/global/collections/default_collection/dataStores/automnia-knowledge/sessions/help-123' },
    ],
  })

  await harness.service.activate({ email: 'customer@example.test', licenseKey: 'AUT-TEST-KNOWLEDGE-SESSION' })
  const answer = await harness.service.answerKnowledge('Where are agent files?', 'projects/test/locations/global/collections/default_collection/dataStores/automnia-knowledge/sessions/help-123')

  assert.equal(answer.answerText, 'Use Agents → Agent files.')
  assert.equal(answer.sessionName, 'projects/test/locations/global/collections/default_collection/dataStores/automnia-knowledge/sessions/help-123')
  assert.deepEqual(harness.requests[1]?.body, {
    email: 'customer@example.test',
    licenseKey: 'AUT-TEST-KNOWLEDGE-SESSION',
    query: 'Where are agent files?',
    sessionName: 'projects/test/locations/global/collections/default_collection/dataStores/automnia-knowledge/sessions/help-123',
  })
})

test('returns only a provisioner-configured HTTPS Shopify checkout URL', async () => {
  const harness = createHarness({
    responses: [{ ok: true, checkoutUrl: 'https://billing.example.test/products/automnia-cloud' }],
  })

  const checkout = await harness.service.getSubscriptionCheckout()
  assert.deepEqual(checkout, { checkoutUrl: 'https://billing.example.test/products/automnia-cloud' })
  assert.equal(harness.requests[0]?.url, 'https://provisioner.example.test/api/commerce/checkout')
  assert.deepEqual(harness.requests[0]?.body, {})
})

function gateStatus(overrides: Partial<LicenseStatus> = {}): LicenseStatus {
  return {
    active: true,
    email: 'customer@example.test',
    tier: 'starter',
    mode: 'hosted_credits',
    planPriceCents: 1_999,
    byokAllowed: false,
    permanentAccess: false,
    subscriptionStatus: 'active',
    usagePriority: 'automnia_only',
    creditBalance: 100,
    creditBalanceUpdatedAt: '2026-08-11T12:00:00.000Z',
    activatedAt: '2026-08-01T00:00:00.000Z',
    verifiedAt: '2026-08-11T12:00:00.000Z',
    ...overrides,
  }
}

test('traffic gate keeps Starter/refill accounts on Automnia and blocks exhausted or unverified balances', () => {
  const available = resolveLicenseTrafficGate(gateStatus())
  assert.equal(available.creditsOnly, true)
  assert.equal(available.providerAccessAllowed, false)
  assert.equal(available.localAiAllowed, false)
  assert.equal(available.messageTrafficAllowed, true)

  const exhausted = resolveLicenseTrafficGate(gateStatus({ creditBalance: 0 }))
  assert.equal(exhausted.blocked, true)
  assert.equal(exhausted.blockCode, 'credits_exhausted')
  assert.match(exhausted.blockMessage || '', /credits are exhausted/i)

  const unverified = resolveLicenseTrafficGate(gateStatus({ creditBalance: null }))
  assert.equal(unverified.blocked, true)
  assert.equal(unverified.blockCode, 'credit_balance_unverified')

  const priceOnlyStarter = resolveLicenseTrafficGate(gateStatus({ tier: null, planPriceCents: 1_999 }))
  assert.equal(priceOnlyStarter.creditsOnly, true)
  assert.equal(priceOnlyStarter.providerAccessAllowed, false)
})

test('permanent BYOK Pro access bypasses hosted-credit exhaustion without enabling Starter/refill bypasses', () => {
  const gate = resolveLicenseTrafficGate(gateStatus({
    tier: 'pro',
    mode: 'byok',
    byokAllowed: true,
    permanentAccess: true,
    creditBalance: 0,
  }))
  assert.equal(gate.creditsOnly, false)
  assert.equal(gate.providerAccessAllowed, true)
  assert.equal(gate.localAiAllowed, true)
  assert.equal(gate.messageTrafficAllowed, true)
  assert.equal(gate.creditState, 'not_required')
})

test('independent devices converge on pooled usage without reactivating or changing local routes', async () => {
  const account = { ok: true, active: true, email: 'shared@example.test', mode: 'hosted_credits', tier: 'pro', billingUnitVersion: 2 }
  const responses = [
    { ...account, creditBalance: 365, creditUsageBaseline: 1000 },
    { ...account, creditBalance: 0, creditUsageBaseline: 1000 },
    { ...account, creditBalance: 150, creditUsageBaseline: 1250 },
  ]
  const first = createHarness({ responses })
  const second = createHarness({ responses })
  first.service.adoptRemoteAccount({ ...account, creditBalance: 700, creditUsageBaseline: 2000 }, 'device-a')
  second.service.adoptRemoteAccount({ ...account, creditBalance: 365 }, 'device-b')
  first.service.setUsagePriority('provider_first', 'openai/local-choice')
  for (const snapshot of responses) {
    for (const { service } of [first, second]) {
      const status = await service.syncUsage()
      assert.equal(status.creditBalance, snapshot.creditBalance)
      assert.equal(service.getStatus().creditUsageBaseline, snapshot.creditUsageBaseline)
      assert.equal('licenseKey' in status, false)
    }
  }
  assert.equal(first.service.getStatus().preferredProviderModel, 'openai/local-choice')
  assert.equal(first.service.getStatus().usagePriority, 'provider_first')
  assert.equal(second.service.getStatus().usagePriority, 'automnia_only')
  assert.deepEqual(first.requests[0], {
    url: 'https://provisioner.example.test/api/verify', body: { email: account.email, licenseKey: 'device-a' },
  })
})

test('usage checks coalesce, tolerate outages and reject stale or mismatched account data', async () => {
  const account = { ok: true, active: true, email: 'shared@example.test', mode: 'hosted_credits', billingUnitVersion: 2, creditBalance: 300, creditUsageBaseline: 1000 }
  const { service, requests } = createHarness({
    responses: [{ ...account, email: 'other@example.test' }, { ...account, creditBalance: 9999 }, account, account],
    failuresByRequest: { 1: 'network' },
  })
  service.adoptRemoteAccount({ ...account, creditBalance: 500 }, 'test')
  await Promise.all([service.syncUsage(), service.syncUsage()])
  assert.equal(requests.length, 1)
  assert.equal((await service.syncUsage()).creditBalance, 500)
  assert.equal((await service.syncUsage()).creditBalance, 500)
  const checking = service.syncUsage()
  service.recordHostedCreditBalance(250)
  assert.equal((await checking).creditBalance, 250)
  const signingOut = service.syncUsage()
  service.deactivate()
  assert.equal((await signingOut).active, false)
  assert.equal((await service.syncUsage()).creditBalance, null)
  assert.equal(requests.length, 5)
})
