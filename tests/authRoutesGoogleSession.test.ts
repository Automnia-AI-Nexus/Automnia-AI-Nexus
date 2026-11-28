import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import express from 'express'
import type { AddressInfo } from 'node:net'
import { registerAuthRoutes } from '../server/routes/authRoutes'
import { createSessionTokenStore } from '../server/sessionTokenStore'
import type { AccountAuthService } from '../server/services/auth/accountAuthService'
import type { ProviderOAuthSession } from '../server/services/providers/oauthCallbackService'

test('overlapping completed Google OAuth polls perform one provider login and issue one session token', async (t) => {
  const session: ProviderOAuthSession = {
    id: 'google-session',
    provider: 'google',
    purpose: 'provider',
    authorizationUrl: 'https://example.test/authorize',
    status: 'complete',
    createdAt: new Date(0).toISOString(),
    completedAt: new Date(1).toISOString(),
  }
  let loginCalls = 0
  let releaseLogin: (() => void) | undefined
  let signalLoginStarted: (() => void) | undefined
  const loginStarted = new Promise<void>((resolve) => { signalLoginStarted = resolve })
  const accountAuth = {
    loginWithGoogle: async () => {
      loginCalls += 1
      signalLoginStarted?.()
      await new Promise<void>((resolve) => { releaseLogin = resolve })
      return { accountId: 'account-1', email: 'user@example.test' }
    },
  } as unknown as AccountAuthService
  const sessionTokens = createSessionTokenStore({ maxSessions: 4 })
  const app = express()
  let requestCount = 0
  let signalBothRequests: (() => void) | undefined
  const bothRequestsReachedServer = new Promise<void>((resolve) => { signalBothRequests = resolve })
  app.use((req, _res, next) => {
    if (req.path === '/api/auth/account/google/session/google-session') {
      requestCount += 1
      if (requestCount === 2) signalBothRequests?.()
    }
    next()
  })
  registerAuthRoutes(app, {
    authToken: 'local-launch-token',
    sessionTokens,
    accountAuth,
    oauthSessions: new Map([[session.id, session]]),
    getLocalProviderOAuth: () => ({ accessToken: 'local-google-credential' }),
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
  })
  const address = server.address() as AddressInfo
  const url = `http://127.0.0.1:${address.port}/api/auth/account/google/session/${session.id}`
  const read = async () => {
    const response = await fetch(url)
    assert.equal(response.status, 200)
    const body = await response.json() as { ok?: boolean; data?: { token?: string; status?: string } }
    assert.equal(body.ok, true)
    return body.data || {}
  }

  const first = read()
  await loginStarted
  const second = read()
  await bothRequestsReachedServer
  releaseLogin?.()
  const [firstResult, secondResult] = await Promise.all([first, second])

  assert.equal(loginCalls, 1)
  assert.equal(sessionTokens.size(), 1)
  assert.equal(firstResult.status, 'complete')
  assert.equal(secondResult.status, 'complete')
  assert.equal(firstResult.token, secondResult.token)
})
