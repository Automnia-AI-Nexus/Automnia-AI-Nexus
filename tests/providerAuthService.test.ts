import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  createProviderAuthService,
  refreshGatewayProviderAuth,
  type ProviderAuthOpenClawConfig,
  type GatewayStore,
  type ProviderAuthServiceOptions,
} from '../server/services/providers/providerAuthService'
import { AUTH_ENV_MAP, AUTH_PROVIDER_CATALOG, GOOGLE_ACCOUNT_OAUTH_SCOPES } from '../server/catalogs/providerCatalog'
import {
  canonicalAgentModelId,
  isOpenAiCodexSubscriptionModel,
} from '../server/services/providers/modelCatalogService'

test('Google account sign-in requests only email identity scopes', () => {
  assert.deepEqual(GOOGLE_ACCOUNT_OAUTH_SCOPES, ['openid', 'email'])
})

type HarnessOptions = {
  updateGatewayAuth?: ProviderAuthServiceOptions['updateGatewayAuth']
  refreshGatewayAuth?: ProviderAuthServiceOptions['refreshGatewayAuth']
  authEnvMap?: Record<string, string[]>
  authProviderCatalog?: typeof AUTH_PROVIDER_CATALOG
  config?: ProviderAuthOpenClawConfig
  configuredProviderApiKeyMarker?: (provider: string) => string
  googleOAuthClientStatus?: { available: boolean; missing: string[] }
  googleVertexGcloudStatus?: (options?: { probeGcloud?: boolean }) => unknown
  isGoogleVertexConfigured?: (options?: { probeGcloud?: boolean }) => boolean
  isGoogleVertexLocalOAuthConfigured?: (env?: Record<string, string>, options?: { probeGcloud?: boolean }) => boolean
  stateStore?: Record<string, unknown>
}

function readSavedProfiles<T>(agentDir: string): T {
  const db = new DatabaseSync(path.join(agentDir, 'automnia-auth-profiles.sqlite'), { readOnly: true })
  try {
    const store = db.prepare("SELECT store_json FROM auth_profile_store WHERE store_key = 'primary'").get() as { store_json: string }
    const state = db.prepare("SELECT state_json FROM auth_profile_state WHERE state_key = 'primary'").get() as { state_json: string } | undefined
    return { order: {}, lastGood: {}, ...JSON.parse(store.store_json), ...JSON.parse(state?.state_json ?? '{}') }
  } finally { db.close() }
}

async function writeJson(filePath: string, value: unknown) {
  await mkdir(path.dirname(filePath), { recursive: true })
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf-8')
}

async function createHarness(options: HarnessOptions = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'provider-auth-service-'))
  const homeDir = path.join(root, 'home')
  const stateRoot = path.join(root, 'state')
  const localAuthPath = path.join(stateRoot, 'local-auth.json')
  const agentsRoot = path.join(stateRoot, 'agents')
  const stateStore = { ...(options.stateStore || {}) }
  const state = {
    config: options.config || { agents: { list: [] }, plugins: { entries: {} } },
    invalidations: 0,
    bundledProviderPluginCalls: [] as string[],
    openRouterAllowlistCalls: 0,
    openRouterPluginCalls: 0,
    writes: [] as unknown[],
  }

  const service = createProviderAuthService({
    updateGatewayAuth: options.updateGatewayAuth,
    refreshGatewayAuth: options.refreshGatewayAuth,
    authEnvMap: options.authEnvMap || AUTH_ENV_MAP,
    authProviderCatalog: options.authProviderCatalog || AUTH_PROVIDER_CATALOG,
    canonicalAgentModelId,
    configuredProviderApiKeyMarker: options.configuredProviderApiKeyMarker || (() => ''),
    createInitialOpenclawConfig: () => ({ agents: { list: [] }, plugins: { entries: {} } }),
    ensureBundledProviderPluginEnabledForProviderAuth: (config, pluginId) => {
      state.bundledProviderPluginCalls.push(pluginId)
      config.plugins ||= {}
      config.plugins.entries ||= {}
      config.plugins.entries[pluginId] = { enabled: true }
    },
    ensureOpenRouterModelCatalogAllowlist: (config) => {
      state.openRouterAllowlistCalls += 1
      config.agents ||= {}
      config.agents.list ||= []
    },
    ensureOpenRouterPluginEnabledForProviderAuth: (config) => {
      state.openRouterPluginCalls += 1
      config.plugins ||= {}
      config.plugins.entries ||= {}
      config.plugins.entries.openrouter = { enabled: true }
    },
    googleOAuthClientConfigStatus: () => options.googleOAuthClientStatus || ({ available: true, missing: [] }),
    googleVertexGcloudStatus: options.googleVertexGcloudStatus || (() => ({ supported: true, configured: false, missing: ['not configured'] })),
    homeDir,
    invalidateAvailableModelsForAuthChange: () => {
      state.invalidations += 1
    },
    isGoogleVertexConfigured: options.isGoogleVertexConfigured || (() => false),
    isGoogleVertexLocalOAuthConfigured: options.isGoogleVertexLocalOAuthConfigured || (() => false),
    isOpenAiCodexSubscriptionModel,
    isValidAgentId: (agentId) => Boolean(agentId && /^[a-z0-9-]+$/i.test(agentId)),
    localAuthPath,
    localAuthStateKey: 'localAuth',
    openclawAgentFolder: (agentId) => path.join(agentsRoot, agentId, 'agent'),
    readAgentLocalConfigIfPresent: async () => null,
    readControlCenterStateRecord: <T>(stateKey: string) => (stateStore[stateKey] as T | undefined) || null,
    readOpenclawConfig: async () => state.config,
    resolveGoogleProjectId: () => '',
    writeControlCenterStateRecord: (stateKey, value) => {
      stateStore[stateKey] = value
      return true
    },
    writeOpenclawConfig: async (config) => {
      state.config = config as ProviderAuthOpenClawConfig
      state.writes.push(config)
    },
    writePrivateJsonFileAtomically: writeJson,
    writePrivateTextFileAtomically: async (filePath, content) => {
      await mkdir(path.dirname(filePath), { recursive: true })
      await writeFile(filePath, content, 'utf-8')
    },
  })

  return {
    agentsRoot,
    cleanup: () => rm(root, { recursive: true, force: true }),
    homeDir,
    localAuthPath,
    service,
    state,
    stateStore,
  }
}

test('persists API keys to local auth and agent auth profiles without exposing key material in status', async () => {
  const harness = await createHarness({
    config: { agents: { list: [{ id: 'worker-one' }] }, plugins: { entries: {} } },
  })
  try {
    await harness.service.persistProviderAuth('deepseek', 'sk-deepseek-secret')

    assert.equal(harness.state.invalidations, 1)
    assert.equal(harness.service.getLocalAuthEnv().DEEPSEEK_API_KEY, 'sk-deepseek-secret')

    const mainProfile = readSavedProfiles<{
      profiles: Record<string, { type: string; provider: string; key?: string }>
      order: Record<string, string[]>
      lastGood: Record<string, string>
    }>(path.join(harness.agentsRoot, 'main', 'agent'))
    const workerProfile = readSavedProfiles<typeof mainProfile>(path.join(harness.agentsRoot, 'worker-one', 'agent'))
    for (const id of ['main','worker-one']) {
      for (const file of ['auth-profiles.json', 'auth-state.json']) assert.equal(existsSync(path.join(harness.agentsRoot, id, 'agent', file)), false)
    }

    assert.equal(mainProfile.profiles['deepseek:default'].key, 'sk-deepseek-secret')
    assert.equal(workerProfile.profiles['deepseek:default'].key, 'sk-deepseek-secret')
    assert.deepEqual(mainProfile.order.deepseek, ['deepseek:default'])
    assert.equal(mainProfile.lastGood.deepseek, 'deepseek:default')

    const status = harness.service.providerAuthStatus('deepseek')
    const encodedStatus = JSON.stringify(status)
    assert.equal(status.configured, true)
    assert.equal(status.stored, true)
    assert.doesNotMatch(encodedStatus, /sk-deepseek-secret/)
  } finally {
    await harness.cleanup()
  }
})

test('account changes invalidate live inference credentials before refreshing usage', async () => {
  const requests: unknown[] = []
  await refreshGatewayProviderAuth({ request: async (method, params) => {
    requests.push([method, params])
    return { refreshed: true }
  } }, 'login')
  assert.deepEqual(requests, [
    ['models.authRefresh', { operation: 'login' }],
    ['models.authStatus', { refresh: true, refreshUsage: true }],
  ])
  await assert.rejects(refreshGatewayProviderAuth({ request: async () => ({ refreshed: false }) }, 'logout'), /did not confirm/)
})

test('switching OpenAI accounts replaces the blocked Gateway login and only its usage state', async () => {
  const id = 'openai:chatgpt-default'
  const key = 'openai:default'
  const block = { blockedReason: 'subscription_limit', blockedUntil: Date.now() + 600_000, blockedSource: 'wham' }
  const keyBlock = { cooldownReason: 'rate_limit', cooldownUntil: Date.now() + 600_000 }
  const shared: GatewayStore = {
    version: 1,
    profiles: { [key]: { type: 'api_key', provider: 'openai', key: 'separate' } },
    usageStats: { [key]: { ...keyBlock } },
    order: { openai: [key] },
  }
  let updates = 0
  const refreshes: string[] = []
  const harness = await createHarness({
    config: { agents: { list: [{ id: 'main' }, { id: 'worker' }] } },
    updateGatewayAuth: async (apply) => { updates++; apply(shared) },
    refreshGatewayAuth: async operation => { refreshes.push(operation) },
  })
  try {
    await harness.service.persistProviderAuth('openai', 'separate')
    await harness.service.persistProviderOAuth('openai', {
      accountId: 'a', accessToken: 'old', refreshToken: 'old-refresh', email: 'old@example.org', idToken: 'old-id',
    })
    shared.usageStats![id] = block
    const dirs = ['main', 'worker'].map((agent) => path.join(harness.agentsRoot, agent, 'agent'))
    for (const dir of dirs) {
      const db = new DatabaseSync(path.join(dir, 'automnia-auth-profiles.sqlite'))
      try {
        db.prepare("UPDATE auth_profile_state SET state_json = ? WHERE state_key = 'primary'")
          .run(JSON.stringify({ version: 1, order: { openai: [id, key] }, usageStats: { [id]: block, [key]: keyBlock } }))
      } finally { db.close() }
    }
    await harness.service.persistProviderOAuth('openai', { accountId: 'a', accessToken: 'refreshed' })
    assert.deepEqual(shared.usageStats![id], block)
    for (const dir of dirs) assert.deepEqual(readSavedProfiles<GatewayStore>(dir).usageStats![id], block)

    await harness.service.persistProviderOAuth('openai', { accountId: 'b', accessToken: 'new' })
    assert.equal(updates, 3)
    assert.deepEqual(refreshes, ['login', 'login'])
    const current = harness.service.getLocalProviderOAuth('openai')!
    assert.equal(current.email, undefined)
    assert.equal(current.idToken, undefined)
    assert.equal(current.refreshToken, undefined)
    for (const store of [shared, ...dirs.map((dir) => readSavedProfiles<GatewayStore>(dir))]) {
      assert.deepEqual(store.profiles[id], { type: 'oauth', provider: 'openai', copyToAgents: true, accountId: 'b', access: 'new' })
      assert.equal(store.usageStats![id], undefined)
      assert.deepEqual(store.usageStats![key], keyBlock)
      assert.equal(store.lastGood?.openai, id)
      assert.deepEqual(store.order?.openai, [id, key])
    }
    await writeJson(path.join(harness.homeDir, '.codex', 'auth.json'), {
      auth_mode: 'chatgpt', tokens: { access_token: 'foreign', refresh_token: 'foreign', account_id: 'a' },
    })
    await harness.service.getAgentAuthEnv('worker')
    assert.equal(existsSync(path.join(dirs[1], 'codex-home', 'auth.json')), false)
    await harness.service.removeProviderAuth('openai')
    assert.deepEqual(refreshes, ['login', 'login', 'logout'])
    assert.equal(shared.profiles[id], undefined)
    assert.deepEqual(shared.order?.openai, [key])
    assert.equal(shared.profiles[key].type, 'api_key')
  } finally { await harness.cleanup() }
})

test('a failed Gateway write does not report a successful account change', async () => {
  const harness = await createHarness({
    stateStore: { localAuth: { providers: { openai: { oauth: { accountId: 'a', accessToken: 'old' } } } } },
    updateGatewayAuth: async () => { throw new Error('Gateway store unavailable') },
  })
  try {
    await assert.rejects(harness.service.persistProviderOAuth('openai', { accountId: 'b', accessToken: 'new' }), /Gateway store unavailable/)
    assert.equal(harness.service.getLocalProviderOAuth('openai')?.accountId, 'a')
    assert.equal(harness.state.invalidations, 0)
  } finally { await harness.cleanup() }
})

test('persists OpenAI Codex OAuth into OpenAI-compatible auth profile and removes legacy records', async () => {
  const harness = await createHarness()
  try {
    const authPath = path.join(harness.agentsRoot, 'main', 'agent', 'auth-profiles.json')
    await writeJson(authPath, {
      version: 1,
      profiles: {
        'openai-codex:legacy': { type: 'oauth', provider: 'openai-codex', access: 'legacy-access' },
      },
      order: { 'openai-codex': ['openai-codex:legacy'] },
      lastGood: { 'openai-codex': 'openai-codex:legacy' },
    })

    await harness.service.persistProviderOAuth('openai', {
      accessToken: 'codex-access-token',
      refreshToken: 'codex-refresh-token',
      expiresAt: 1782826384447,
      accountId: 'acct_123',
    })

    assert.doesNotMatch(await readFile(authPath, 'utf8'), /codex-access-token|codex-refresh-token/)
    assert.equal(existsSync(path.join(path.dirname(authPath), 'auth-state.json')), false)
    const profile = readSavedProfiles<{
      profiles: Record<string, { type: string; provider: string; access?: string; refresh?: string; accountId?: string }>
      order: Record<string, string[]>
      lastGood: Record<string, string>
    }>(path.dirname(authPath))

    assert.equal(profile.profiles['openai-codex:legacy'], undefined)
    assert.equal(profile.profiles['openai:chatgpt-default'].provider, 'openai')
    assert.equal(profile.profiles['openai:chatgpt-default'].access, 'codex-access-token')
    assert.equal(profile.profiles['openai:chatgpt-default'].refresh, 'codex-refresh-token')
    assert.equal(profile.profiles['openai:chatgpt-default'].accountId, 'acct_123')
    assert.deepEqual(profile.order.openai, ['openai:chatgpt-default'])
    assert.equal(profile.lastGood.openai, 'openai:chatgpt-default')

    const status = harness.service.providerAuthStatus('openai')
    assert.equal(status.oauth.configured, true)
    assert.equal(status.oauth.accountId, 'acct_123')
    assert.equal(status.oauth.refreshAvailable, true)
    assert.doesNotMatch(JSON.stringify(status), /codex-access-token|codex-refresh-token/)
  } finally {
    await harness.cleanup()
  }
})

test('OpenAI auth persistence keeps Automnia auth data out of OpenClaw agent databases', async () => {
  const harness = await createHarness({
    config: { agents: { list: [{ id: 'first-codex-agent' }] }, plugins: { entries: {} } },
  })
  const mainAgentDir = path.join(harness.agentsRoot, 'main', 'agent')
  const mainAgentDatabasePath = path.join(mainAgentDir, 'openclaw-agent.sqlite')
  try {
    await mkdir(mainAgentDir, { recursive: true })
    const legacyDatabase = new DatabaseSync(mainAgentDatabasePath)
    legacyDatabase.exec(`
      CREATE TABLE schema_meta (
        meta_key TEXT NOT NULL PRIMARY KEY,
        role TEXT NOT NULL,
        schema_version INTEGER NOT NULL,
        agent_id TEXT,
        app_version TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE auth_profile_store (
        store_key TEXT NOT NULL PRIMARY KEY,
        store_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      INSERT INTO schema_meta VALUES ('primary', 'agent', 38, 'main', NULL, 1, 1);
      PRAGMA user_version = 38;
    `)
    legacyDatabase.prepare(`
      INSERT INTO auth_profile_store (store_key, store_json, updated_at)
      VALUES ('primary', ?, 1)
    `).run(JSON.stringify({
      version: 1,
      profiles: {
        'deepseek:default': { type: 'api_key', provider: 'deepseek', key: 'legacy-deepseek-key' },
      },
    }))
    legacyDatabase.close()

    await harness.service.persistProviderOAuth('openai', {
      accessToken: 'codex-access-token',
      refreshToken: 'codex-refresh-token',
      accountId: 'codex-account',
    })

    const mainDatabase = new DatabaseSync(mainAgentDatabasePath, { readOnly: true })
    try {
      const metadata = mainDatabase.prepare("SELECT schema_version FROM schema_meta WHERE meta_key = 'primary'").get() as { schema_version: number }
      const userVersion = mainDatabase.prepare('PRAGMA user_version').get() as { user_version: number }
      const legacyStoreRow = mainDatabase.prepare("SELECT store_json FROM auth_profile_store WHERE store_key = 'primary'").get() as { store_json: string }
      assert.equal(metadata.schema_version, 38)
      assert.equal(userVersion.user_version, 38)
      assert.match(legacyStoreRow.store_json, /legacy-deepseek-key/)
    } finally {
      mainDatabase.close()
    }

    const firstAgentDir = path.join(harness.agentsRoot, 'first-codex-agent', 'agent')
    const firstAgentOpenClawDatabase = path.join(firstAgentDir, 'openclaw-agent.sqlite')
    const firstAgentAutomniaDatabase = path.join(firstAgentDir, 'automnia-auth-profiles.sqlite')
    assert.equal(existsSync(firstAgentOpenClawDatabase), false)
    assert.equal(existsSync(firstAgentAutomniaDatabase), true)

    const isolatedDatabase = new DatabaseSync(firstAgentAutomniaDatabase, { readOnly: true })
    try {
      const storeRow = isolatedDatabase.prepare("SELECT store_json FROM auth_profile_store WHERE store_key = 'primary'").get() as { store_json: string }
      const tables = isolatedDatabase.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>
      const store = JSON.parse(storeRow.store_json) as { profiles: Record<string, { access?: string; refresh?: string }> }
      assert.equal(store.profiles['openai:chatgpt-default'].access, 'codex-access-token')
      assert.equal(store.profiles['openai:chatgpt-default'].refresh, 'codex-refresh-token')
      assert.equal(tables.some((table) => table.name === 'schema_meta'), false)
    } finally {
      isolatedDatabase.close()
    }

    const persistedMainProfile = readSavedProfiles<{
      profiles: Record<string, { key?: string; access?: string }>
    }>(mainAgentDir)
    assert.equal(existsSync(path.join(mainAgentDir, 'auth-profiles.json')), false)
    assert.equal(persistedMainProfile.profiles['deepseek:default'].key, 'legacy-deepseek-key')
    assert.equal(persistedMainProfile.profiles['openai:chatgpt-default'].access, 'codex-access-token')
  } finally {
    await harness.cleanup()
  }
})

test('removes provider credentials from local auth and propagated auth profiles', async () => {
  const harness = await createHarness({
    config: { agents: { list: [{ id: 'worker-one' }] }, plugins: { entries: {} } },
  })
  try {
    await harness.service.persistProviderAuth('deepseek', 'sk-deepseek-secret')
    await harness.service.removeProviderAuth('deepseek')

    assert.equal(harness.service.getLocalAuthEnv().DEEPSEEK_API_KEY, undefined)
    assert.equal(harness.state.invalidations, 2)

    const mainProfile = readSavedProfiles<{
      profiles: Record<string, unknown>
      order: Record<string, string[]>
      lastGood: Record<string, string>
    }>(path.join(harness.agentsRoot, 'main', 'agent'))
    assert.equal(mainProfile.profiles['deepseek:default'], undefined)
    assert.deepEqual(mainProfile.order.deepseek, [])
    assert.equal(mainProfile.lastGood.deepseek, undefined)

    const status = harness.service.providerAuthStatus('deepseek')
    assert.equal(status.configured, false)
    assert.equal(status.stored, false)
  } finally {
    await harness.cleanup()
  }
})

test('subsequent saves preserve other profiles and do not re-import a removed credential', async () => {
  const harness = await createHarness()
  const dir = path.join(harness.agentsRoot, 'main', 'agent')
  try {
    const legacy = path.join(dir, 'auth-profiles.json')
    await writeJson(legacy, { profiles: {
      'deepseek:default': { type: 'api_key', provider: 'deepseek', key: 'old' },
      'custom:default': { type: 'api_key', provider: 'custom', key: 'keep' },
    } })
    await writeJson(path.join(dir, 'auth-state.json'), { usageStats: { 'custom:default': { lastUsed: 47 } } })
    const before = await readFile(legacy)
    await harness.service.persistProviderAuth('deepseek', 'replacement')
    await harness.service.removeProviderAuth('deepseek')
    await harness.service.persistProviderAuth('anthropic', 'other')
    const store = readSavedProfiles<{ profiles: Record<string, { key: string }>, usageStats: Record<string, unknown> }>(dir)
    assert.equal(store.profiles['deepseek:default'], undefined)
    assert.equal(store.profiles['custom:default'].key, 'keep')
    assert.deepEqual(store.usageStats['custom:default'], { lastUsed: 47 })
    assert.deepEqual(await readFile(legacy), before)
  } finally { await harness.cleanup() }
})

test('corrupt sidecar blocks overwrites without taking down the Gateway environment', async () => {
  const harness = await createHarness()
  const dir = path.join(harness.agentsRoot, 'main', 'agent')
  try {
    await mkdir(dir, { recursive: true })
    const file = path.join(dir, 'automnia-auth-profiles.sqlite')
    await writeFile(file, 'unreadable')
    assert.doesNotThrow(() => harness.service.getLocalAuthEnv())
    await assert.rejects(harness.service.persistProviderAuth('deepseek', 'replacement'))
    assert.equal(await readFile(file, 'utf8'), 'unreadable')
  } finally { await harness.cleanup() }
})

test('reports missing credential states for API-key, OAuth, and Vertex providers without leaking credential markers', async () => {
  const authEnvMap = {
    ...AUTH_ENV_MAP,
    anthropic: ['AUTOMNIA_TEST_MISSING_ANTHROPIC_API_KEY'],
    deepseek: ['AUTOMNIA_TEST_MISSING_DEEPSEEK_API_KEY'],
    google: ['AUTOMNIA_TEST_MISSING_GOOGLE_API_KEY'],
  }
  const harness = await createHarness({
    authEnvMap,
    configuredProviderApiKeyMarker: (provider) =>
      provider === 'deepseek' ? 'SecretRef:sk-deepseek-should-not-leak' : '',
    googleOAuthClientStatus: {
      available: false,
      missing: ['Set AUTOMNIA_GOOGLE_OAUTH_CLIENT_ID', 'Set AUTOMNIA_GOOGLE_OAUTH_CLIENT_SECRET'],
    },
    googleVertexGcloudStatus: () => ({
      supported: true,
      installed: false,
      authenticated: false,
      configured: false,
      projectId: '',
      missing: [
        'Install Google Cloud CLI: https://cloud.google.com/sdk/docs/install',
        'Set a Google Cloud project with gcloud config set project YOUR_PROJECT_ID.',
      ],
    }),
  })
  try {
    const anthropicStatus = harness.service.providerAuthStatus('anthropic')
    assert.equal(anthropicStatus.configured, false)
    assert.equal(anthropicStatus.stored, false)
    assert.equal(anthropicStatus.apiKey.configured, false)
    assert.equal(anthropicStatus.oauth.supported, true)
    assert.equal(anthropicStatus.oauth.available, true)

    const deepSeekStatus = harness.service.providerAuthStatus('deepseek')
    assert.equal(deepSeekStatus.configured, true)
    assert.equal(deepSeekStatus.stored, false)
    assert.equal(deepSeekStatus.apiKey.configConfigured, true)
    assert.doesNotMatch(JSON.stringify(deepSeekStatus), /sk-deepseek-should-not-leak|SecretRef/)

    const googleStatus = harness.service.providerAuthStatus('google')
    assert.equal(googleStatus.configured, false)
    assert.equal(googleStatus.apiKey.configured, false)
    assert.equal(googleStatus.oauth.supported, true)
    assert.equal(googleStatus.oauth.available, false)
    assert.deepEqual(googleStatus.oauth.missing, [
      'Set AUTOMNIA_GOOGLE_OAUTH_CLIENT_ID',
      'Set AUTOMNIA_GOOGLE_OAUTH_CLIENT_SECRET',
    ])

    const vertexStatus = harness.service.providerAuthStatus('google-vertex')
    assert.equal(vertexStatus.configured, false)
    assert.equal(vertexStatus.stored, false)
    assert.equal(vertexStatus.gcloud.configured, false)
    assert.ok(vertexStatus.gcloud.missing.some((entry: string) => entry.includes('Install Google Cloud CLI')))
  } finally {
    await harness.cleanup()
  }
})

test('exposes one shared Google OAuth connection for Vertex while requiring a project for readiness', async () => {
  const harness = await createHarness({
    googleVertexGcloudStatus: () => ({
      supported: true,
      installed: false,
      authenticated: true,
      configured: false,
      missing: ['Set a Google Cloud project.'],
    }),
    isGoogleVertexLocalOAuthConfigured: (_env, options) => options?.probeGcloud !== true,
  })
  try {
    await harness.service.persistProviderOAuth('google', {
      accessToken: 'google-access-token',
      refreshToken: 'google-refresh-token',
      email: 'operator@example.test',
      projectId: 'vertex-project',
      expiresAt: Date.now() + 3_600_000,
    })

    const vertexStatus = harness.service.providerAuthStatus('google-vertex')
    assert.equal(vertexStatus.oauth.supported, true)
    assert.equal(vertexStatus.oauth.configured, true)
    assert.equal(vertexStatus.oauth.email, 'operator@example.test')
    assert.equal(vertexStatus.oauth.projectId, 'vertex-project')
    assert.equal(vertexStatus.configured, true)
    assert.doesNotMatch(JSON.stringify(vertexStatus), /google-access-token|google-refresh-token/)
  } finally {
    await harness.cleanup()
  }
})

test('updates the Google OAuth Vertex project without requiring another sign-in', async () => {
  const harness = await createHarness()
  try {
    await harness.service.persistProviderOAuth('google', {
      accessToken: 'google-access-token',
      refreshToken: 'google-refresh-token',
      projectId: 'old-project',
    })

    await harness.service.updateProviderOAuthSettings('google-vertex', { projectId: 'new-project' })

    const status = harness.service.providerAuthStatus('google')
    assert.equal(status.oauth.projectId, 'new-project')
    assert.equal(status.oauth.configured, true)
    assert.doesNotMatch(JSON.stringify(status), /google-access-token|google-refresh-token/)
  } finally {
    await harness.cleanup()
  }
})

test('openrouter saves enable plugin/catalog repair and missing Codex models report connect-provider status', async () => {
  const harness = await createHarness()
  try {
    const missingCodex = harness.service.modelAuthProblem('openai/gpt-5.3-codex-spark')
    assert.equal(missingCodex?.provider, 'openai')
    assert.equal(missingCodex?.providerStatus.oauth.supported, true)

    await harness.service.persistProviderAuth('openrouter', 'sk-openrouter-secret')

    assert.equal(harness.state.openRouterPluginCalls, 1)
    assert.equal(harness.state.openRouterAllowlistCalls, 1)
    assert.equal(harness.state.writes.length, 1)
    assert.equal(harness.state.config.plugins?.entries?.openrouter?.enabled, true)
    assert.equal(harness.service.isProviderConfigured('openrouter'), true)
  } finally {
    await harness.cleanup()
  }
})

test('meta saves enable the bundled provider plugin before model use', async () => {
  const harness = await createHarness()
  try {
    await harness.service.persistProviderAuth('meta', 'meta-api-secret')

    assert.deepEqual(harness.state.bundledProviderPluginCalls, ['meta'])
    assert.equal(harness.state.writes.length, 1)
    assert.equal(harness.state.config.plugins?.entries?.meta?.enabled, true)
    assert.equal(harness.service.isProviderConfigured('meta'), true)
  } finally {
    await harness.cleanup()
  }
})

test('blocks unconfigured model providers while allowing configured and optional-auth selections', async () => {
  const authEnvMap = {
    ...AUTH_ENV_MAP,
    deepseek: ['AUTOMNIA_TEST_MISSING_DEEPSEEK_API_KEY'],
    openai: ['AUTOMNIA_TEST_MISSING_OPENAI_API_KEY'],
  }
  const harness = await createHarness({ authEnvMap })
  try {
    const missingDeepSeek = harness.service.modelAuthProblem('deepseek/deepseek-v4-pro')
    assert.equal(missingDeepSeek?.provider, 'deepseek')
    assert.equal(missingDeepSeek?.providerStatus.configured, false)
    assert.equal(missingDeepSeek?.providerStatus.apiKey.configured, false)

    const optionalLocalModel = harness.service.modelAuthProblem('ollama/llama3.2')
    assert.equal(optionalLocalModel, null)

    await harness.service.persistProviderAuth('deepseek', 'sk-deepseek-secret')
    assert.equal(harness.service.modelAuthProblem('deepseek/deepseek-v4-pro'), null)

    const missingCodex = harness.service.modelAuthProblem('openai/gpt-5.3-codex-spark')
    assert.equal(missingCodex?.provider, 'openai')

    await harness.service.persistProviderAuth('openai', 'sk-openai-secret')
    assert.equal(harness.service.modelAuthProblem('openai/gpt-5.3-codex-spark'), null)
  } finally {
    await harness.cleanup()
  }
})

test('saves an ADC project across restarts without creating a Google login', async () => {
  const harness = await createHarness()
  try {
    await harness.service.updateProviderOAuthSettings('google-vertex', { projectId: ' example-project ' })
    const restarted = await createHarness({ stateStore: harness.stateStore })
    try {
      await restarted.service.ensureLocalAuthStoreLoaded()
      assert.equal(restarted.service.getLocalProviderAuth('google-vertex')?.projectId, 'example-project')
      assert.equal(restarted.service.getLocalProviderOAuth('google'), undefined)
      assert.equal(restarted.service.providerAuthStatus('google-vertex').configured, false)
      await assert.rejects(restarted.service.updateProviderOAuthSettings('google-vertex', { projectId: 'not a project' }))
    } finally { await restarted.cleanup() }
  } finally { await harness.cleanup() }
})

test('reconnecting republishes the selected account and a queued refresh cannot restore a stale login', async () => {
  const shared: GatewayStore = { version: 1, profiles: {} }
  const published: string[] = []
  const harness = await createHarness({
    config: { agents: { entries: { alpha: {}, beta: {} } } },
    updateGatewayAuth: async apply => { apply(shared) },
    refreshGatewayAuth: async operation => { published.push(operation) },
  })
  try {
    const persist = harness.service.persistProviderOAuth
    await persist('openai', { accountId: 'a', accessToken: 'one' }, 'login')
    await persist('openai', { accountId: 'a', accessToken: 'two' }, 'login')
    await Promise.all([
      persist('openai', { accountId: 'b', accessToken: 'three' }, 'login'),
      persist('openai', { accountId: 'a', accessToken: 'late' }, 'refresh'),
    ])
    assert.deepEqual(published, ['login', 'login', 'login'])
    assert.equal(harness.service.getLocalProviderOAuth('openai')?.accountId, 'b')
    for (const agent of ['main', 'alpha', 'beta']) {
      const saved = readSavedProfiles<GatewayStore>(path.join(harness.agentsRoot, agent, 'agent'))
      assert.deepEqual(saved.profiles['openai:chatgpt-default'], shared.profiles['openai:chatgpt-default'])
    }
  } finally { await harness.cleanup() }
})
