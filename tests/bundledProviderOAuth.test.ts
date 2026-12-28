import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { AUTH_PROVIDER_CATALOG, OPENAI_CODEX_OAUTH_REDIRECT_URI, OPENAI_CODEX_OAUTH_SCOPES } from '../server/catalogs/providerCatalog'
import { createProviderSetupService } from '../server/services/providers/providerSetupService'

// Exercise actual dynamic imports after vendor preparation. A mock importer
// cannot detect a removed entrypoint or a renamed export in the next update.
const unused = async (): Promise<never> => { throw new Error('Unexpected credential access in offline test') }
const service = createProviderSetupService({
  workspaceRoot: process.cwd(),
  openClawStateRoot: '',
  processEnv: { TEST_GOOGLE_CLIENT: 'offline-client' },
  googleOAuthClientIdKeys: ['TEST_GOOGLE_CLIENT'],
  googleOAuthClientSecretKeys: [],
  googleProjectIdKeys: [],
  getLocalProviderMode: () => undefined,
  getLocalProviderOAuth: () => undefined,
  localOAuthFromMainAuthProfile: () => null,
  ensureLocalAuthStoreLoaded: async () => undefined,
  persistProviderOAuth: unused,
  refreshGoogleOAuthCredential: unused,
  refreshOpenAICodexOAuthCredential: unused,
})

test('OpenAI discovery resolves its account and catalog SDK in a plain worker without a host loader', async () => {
  const setup = path.resolve('vendor/openclaw/dist/extensions/openai/.setup')
  const chunks = readdirSync(setup)
  const chunk = (prefix: string) => path.join(setup, chunks.find(name => name.startsWith(prefix) && name.endsWith('.mjs'))!)
  const endpointFile = chunk('base-url-')
  const source = readFileSync(endpointFile, 'utf8')
  const alias = source.match(/resolveOpenAICodexModelsEndpoint as (\w+)/)?.[1]
  assert.ok(alias)
  const endpoint = new URL(await (await import(pathToFileURL(endpointFile).href))[alias]())
  assert.equal(endpoint.hostname, 'chatgpt.com')
  assert.equal(endpoint.pathname, '/backend-api/codex/models')
  const catalog = readFileSync(chunk('openai-provider-catalog-'), 'utf8')
  for (const name of ['provider-auth-runtime', 'provider-catalog-shared', 'provider-catalog-live-runtime']) {
    const specifier = '../../../plugin-sdk/' + name + '.js'
    assert.ok(catalog.includes(specifier))
    assert.ok(await import(pathToFileURL(path.resolve(setup, specifier)).href))
  }
})

test('all catalog API keys resolve independently of browser sign-in', async () => {
  for (const [id, { envKeys }] of Object.entries(AUTH_PROVIDER_CATALOG)) {
    for (const key of envKeys) {
      const auth = await service.resolveProviderRequestAuth(id, { [key]: 'offline-key' }, envKeys)
      assert.deepEqual(auth, { type: 'apiKey', value: 'offline-key', source: 'api-key' }, id)
    }
  }
})

for (const [id, { oauth }] of Object.entries(AUTH_PROVIDER_CATALOG)) {
  if (!oauth) continue
  test(`bundled browser sign-in for ${id}`, async () => {
    switch (oauth.provider) {
      case 'openai': {
        const flow = await service.createOpenAICodexAuthorizationFlow('automnia', oauth.redirectUri)
        const next = await service.createOpenAICodexAuthorizationFlow('automnia', oauth.redirectUri)
        const url = new URL(flow.url)
        assert.equal(url.origin + url.pathname, 'https://auth.openai.com/oauth/authorize')
        assert.equal(url.searchParams.get('redirect_uri'), OPENAI_CODEX_OAUTH_REDIRECT_URI)
        assert.equal(flow.redirectUri, OPENAI_CODEX_OAUTH_REDIRECT_URI)
        assert.equal(url.searchParams.get('scope'), OPENAI_CODEX_OAUTH_SCOPES.join(' '))
        assert.equal(url.searchParams.get('originator'), 'automnia')
        assert.ok(url.searchParams.get('client_id'))
        assert.ok(flow.state && flow.state !== next.state)
        assert.equal(url.searchParams.get('state'), flow.state)
        assert.notEqual(flow.verifier, next.verifier)
        assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
        assert.equal(url.searchParams.get('code_challenge'), createHash('sha256').update(flow.verifier).digest('base64url'))
        assert.ok(!flow.url.includes(flow.verifier))
        assert.equal(typeof (await service.importOpenAICodexOAuthModule()).refreshOpenAICodexToken, 'function')
        break
      }
      case 'anthropic': {
        const provider = await service.importAnthropicOAuthModule()
        assert.equal(typeof provider.login, 'function')
        assert.equal(typeof provider.refreshToken, 'function')
        break
      }
      case 'google':
        assert.equal(service.resolveGoogleOAuthClientConfig().clientId, 'offline-client')
        break
      default:
        assert.fail(`Add bundled sign-in coverage for ${id}`)
    }
  })
}
