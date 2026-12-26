// Installed beside the bundled OpenAI extension by openclaw-2026-12.cjs.
import { generateOAuthState, generatePKCE } from '../../plugin-sdk/provider-oauth-runtime.js'
import { OPENAI_CODEX_CLIENT_ID } from './openai-oauth-http.runtime.js'

export async function createOpenAIAuthorizationFlow(originator = 'automnia', redirectUri = 'http://localhost:1455/auth/callback') {
  const { verifier, challenge } = await generatePKCE()
  const state = generateOAuthState()
  const url = new URL('https://auth.openai.com/oauth/authorize')
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: OPENAI_CODEX_CLIENT_ID,
    redirect_uri: redirectUri,
    scope: 'openid profile email offline_access',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
    id_token_add_organizations: 'true',
    codex_cli_simplified_flow: 'true',
    originator,
  }).toString()
  return { url: url.toString(), verifier, state, redirectUri }
}
