import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import express from 'express'
import { AUTOMNIA_OPERATOR_SCOPES, gatewayHasAdminGrant } from '../server/services/gateway/gatewayChatService'
import { registerToolApprovalRoutes } from '../server/routes/toolApprovalRoutes'

test('approval polls report an unavailable Gateway without calling the auto-start request path', async () => {
  const app = express()
  const calls: string[] = []
  registerToolApprovalRoutes(app, {
    validAgent: () => true, configure: async () => {}, interruptAgent: async () => 0, resetAgentContext: () => {},
    request: async (method) => { calls.push(`auto:${method}`); throw new Error('approval poll must not auto-start the Gateway') },
    requestIfGatewayHealthy: async (method) => { calls.push(`passive:${method}`); return null },
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/tool-approvals`)
    assert.equal(response.status, 503)
    assert.deepEqual(calls, ['passive:exec.approval.list'])
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test('tool catalog reads report an offline Gateway without invoking auto-start', async () => {
  const app = express()
  const calls: string[] = []
  registerToolApprovalRoutes(app, {
    validAgent: () => true, configure: async () => {}, interruptAgent: async () => 0, resetAgentContext: () => {},
    request: async (method) => { calls.push(`auto:${method}`); throw new Error('tool catalog read must not auto-start the Gateway') },
    requestIfGatewayHealthy: async (method) => { calls.push(`passive:${method}`); return null },
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/party/agent/brandon/tool-catalog`)
    assert.equal(response.status, 503)
    assert.deepEqual(calls, ['passive:tools.catalog'])
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test('tool catalog reads use the existing Gateway without requesting a lifecycle start', async () => {
  const app = express()
  const catalogRequests: boolean[] = []
  registerToolApprovalRoutes(app, {
    validAgent: () => true, configure: async () => {}, interruptAgent: async () => 0, resetAgentContext: () => {},
    request: async () => { assert.fail('unexpected auto-start request') },
    requestIfGatewayHealthy: async (method, params) => {
      assert.equal(method, 'tools.catalog')
      assert.equal(params.agentId, 'brandon')
      catalogRequests.push(Boolean(params.includePlugins))
      return { groups: [{ id: 'core', tools: [] }, ...(params.includePlugins ? [{ id: 'plugin', tools: [] }] : [])] }
    },
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/party/agent/brandon/tool-catalog`
    const response = await fetch(url)
    assert.equal(response.status, 200)
    const result = await response.json()
    assert.deepEqual(result.data.catalog.groups, [{ id: 'core', tools: [] }])
    const expanded = await fetch(`${url}?includePlugins=true`)
    assert.equal(expanded.status, 200)
    assert.deepEqual((await expanded.json()).data.catalog.groups.map((group: { id: string }) => group.id), ['core', 'plugin'])
    assert.deepEqual(catalogRequests, [false, true])
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test('agent web search status identifies native search without exposing provider secrets', async () => {
  const app = express()
  const calls: string[] = []
  registerToolApprovalRoutes(app, {
    validAgent: (id) => id === 'brandon', configure: async () => {}, interruptAgent: async () => 0, resetAgentContext: () => {},
    request: async () => { throw new Error('status must not auto-start the Gateway') },
    requestIfGatewayHealthy: async (method, params) => {
      calls.push(method)
      assert.deepEqual(params, { agentId: 'brandon' })
      return { enabled: true, route: { kind: 'native', label: 'Native web search' }, providers: [{ apiKey: 'should-not-leak' }] }
    },
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    assert.equal((await fetch(`${base}/api/party/agent/missing/web-search-status`)).status, 404)
    const response = await fetch(`${base}/api/party/agent/brandon/web-search-status`)
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.deepEqual(body.data, { enabled: true, route: { kind: 'native', label: 'Native web search' } })
    assert.doesNotMatch(JSON.stringify(body), /should-not-leak/)
    assert.deepEqual(calls, ['webSearch.status'])
  } finally { await new Promise<void>((resolve) => server.close(() => resolve())) }
})

test('agent web search status reports an offline Gateway without starting it', async () => {
  const app = express()
  registerToolApprovalRoutes(app, {
    validAgent: () => true, configure: async () => {}, interruptAgent: async () => 0, resetAgentContext: () => {},
    request: async () => { throw new Error('status must not auto-start the Gateway') },
    requestIfGatewayHealthy: async () => null,
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/party/agent/brandon/web-search-status`)
    assert.equal(response.status, 503)
    assert.match((await response.json()).error.message, /unavailable/i)
  } finally { await new Promise<void>((resolve) => server.close(() => resolve())) }
})

test('approval polls still read requests from an externally started Gateway', async () => {
  const app = express()
  const calls: string[] = []
  registerToolApprovalRoutes(app, {
    validAgent: () => true, configure: async () => {}, interruptAgent: async () => 0, resetAgentContext: () => {},
    request: async (method) => { calls.push(`auto:${method}`); throw new Error('unexpected auto-start path') },
    requestIfGatewayHealthy: async (method) => {
      calls.push(`passive:${method}`)
      if (method === 'exec.approval.list') return [{ id: 'telegram-pending', request: { agentId: 'telegram-agent', command: 'echo hello' } }]
      if (method === 'exec.approvals.get') return { file: { agents: { 'telegram-agent': { security: 'allowlist', ask: 'on-miss' } } } }
      throw new Error(`unexpected passive Gateway request: ${method}`)
    },
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/tool-approvals`)
    assert.equal(response.status, 200)
    const result = await response.json()
    assert.deepEqual(result.data.pending.map((item: { id: string }) => item.id), ['telegram-pending'])
    assert.deepEqual(calls, ['passive:exec.approval.list', 'passive:exec.approvals.get'])
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test('empty approval polls do not read policy or start extra Gateway RPCs', async () => {
  const app = express()
  const calls: string[] = []
  registerToolApprovalRoutes(app, {
    validAgent: () => true, configure: async () => {}, interruptAgent: async () => 0, resetAgentContext: () => {},
    request: async (method) => {
      calls.push(method)
      if (method === 'exec.approval.list') return []
      throw new Error(`unnecessary Gateway RPC: ${method}`)
    },
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/tool-approvals`)
    assert.equal(response.status, 200)
    const result = await response.json()
    assert.deepEqual(result.data.pending, [])
    assert.deepEqual(calls, ['exec.approval.list'])
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test('stale Full-access approvals are settled, not hidden while waiting forever', async () => {
  const app = express()
  const resolutions: unknown[] = []
  registerToolApprovalRoutes(app, {
    validAgent: () => true, configure: async () => {}, interruptAgent: async () => 0, resetAgentContext: () => {},
    request: async (method, params) => {
      if (method === 'exec.approval.list') return [{ id: 'stale', request: { agentId: 'full' } }, { id: 'visible', request: { agentId: 'ask' } }]
      if (method === 'exec.approvals.get') return { file: { agents: { full: { security: 'full', ask: 'off' }, ask: { security: 'allowlist', ask: 'on-miss' } } } }
      if (method === 'exec.approval.resolve') resolutions.push(params)
      return {}
    },
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/tool-approvals`)
    const result = await response.json()
    assert.deepEqual(resolutions, [{ id: 'stale', decision: 'deny' }])
    assert.deepEqual(result.data.pending.map((item: { id: string }) => item.id), ['visible'])
  } finally { await new Promise<void>((resolve) => server.close(() => resolve())) }
})

for (const stage of ['exec.approval.list', 'exec.approvals.get'] as const) {
  test(`disconnecting an approval poll cancels its ${stage} read and skips later work`, async () => {
    const app = express()
    const calls: string[] = []
    let releaseRead!: (value: unknown) => void
    let markStarted!: () => void
    let markAborted!: () => void
    const started = new Promise<void>((resolve) => { markStarted = resolve })
    const aborted = new Promise<void>((resolve) => { markAborted = resolve })
    registerToolApprovalRoutes(app, {
      validAgent: () => true, configure: async () => {}, interruptAgent: async () => 0, resetAgentContext: () => {},
      request: async (method, _params, options) => {
        calls.push(method)
        if (method === stage) {
          options?.signal?.addEventListener('abort', markAborted, { once: true })
          markStarted()
          // Simulate an RPC transport that resolves despite its caller leaving.
          return new Promise<unknown>((resolve) => { releaseRead = resolve })
        }
        if (method === 'exec.approval.list') return [{ id: 'stale', request: { agentId: 'full' } }]
        if (method === 'exec.approvals.get') return { file: { agents: { full: { security: 'full', ask: 'off' } } } }
        return {}
      },
    })
    const server = app.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const controller = new AbortController()
    const request = fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/tool-approvals`, { signal: controller.signal })
    try {
      await started
      controller.abort()
      await assert.rejects(request)
      const abortObserved = await Promise.race([
        aborted.then(() => true),
        new Promise<false>((resolve) => {
          const timer = setTimeout(() => resolve(false), 1_500)
          timer.unref()
        }),
      ])
      releaseRead(stage === 'exec.approval.list'
        ? [{ id: 'stale', request: { agentId: 'full' } }]
        : { file: { agents: { full: { security: 'full', ask: 'off' } } } })
      await new Promise((resolve) => setImmediate(resolve))
      assert.equal(abortObserved, true, 'the pending read must receive cancellation')
      assert.deepEqual(calls, stage === 'exec.approval.list'
        ? ['exec.approval.list']
        : ['exec.approval.list', 'exec.approvals.get'])
    } finally {
      releaseRead?.({})
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
}

test('a stale-approval denial already sent to the Gateway settles after the poll disconnects', async () => {
  const app = express()
  const calls: string[] = []
  let finishDenial!: () => void
  let markDenialStarted!: () => void
  let markDenialSettled!: () => void
  let markPollAborted!: () => void
  const denialStarted = new Promise<void>((resolve) => { markDenialStarted = resolve })
  const denialSettled = new Promise<void>((resolve) => { markDenialSettled = resolve })
  const pollAborted = new Promise<void>((resolve) => { markPollAborted = resolve })
  let denialSignal: AbortSignal | undefined
  registerToolApprovalRoutes(app, {
    validAgent: () => true, configure: async () => {}, interruptAgent: async () => 0, resetAgentContext: () => {},
    request: async (method, _params, options) => {
      calls.push(method)
      if (method === 'exec.approval.list') {
        options?.signal?.addEventListener('abort', markPollAborted, { once: true })
        return [
          { id: 'stale-1', request: { agentId: 'full' } },
          { id: 'stale-2', request: { agentId: 'full' } },
        ]
      }
      if (method === 'exec.approvals.get') return { file: { agents: { full: { security: 'full', ask: 'off' } } } }
      if (method === 'exec.approval.resolve') {
        denialSignal = options?.signal
        markDenialStarted()
        await new Promise<void>((resolve) => { finishDenial = resolve })
        markDenialSettled()
      }
      return {}
    },
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const controller = new AbortController()
  const request = fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/tool-approvals`, { signal: controller.signal })
  try {
    await denialStarted
    controller.abort()
    await assert.rejects(request)
    await pollAborted
    assert.equal(denialSignal, undefined)
    finishDenial()
    await denialSettled
    await new Promise((resolve) => setImmediate(resolve))
    assert.deepEqual(calls, ['exec.approval.list', 'exec.approvals.get', 'exec.approval.resolve'])
  } finally {
    finishDenial?.()
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test('permission mutation fails closed when the old turn cannot be interrupted', async () => {
  const app = express()
  app.use(express.json())
  let mutated = false
  registerToolApprovalRoutes(app, {
    validAgent: () => true,
    interruptAgent: async () => { throw new Error('Gateway unavailable') },
    configure: async () => { mutated = true },
    resetAgentContext: () => { mutated = true },
    request: async () => { mutated = true; return {} },
  })
  app.use((_error: Error, _req: express.Request, res: express.Response, next: express.NextFunction) => { void next; res.status(503).end() })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/party/agent/brandon/tool-access`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'full' }),
    })
    assert.equal(response.status, 503)
    assert.equal(mutated, false)
  } finally { await new Promise<void>((resolve) => server.close(() => resolve())) }
})

test('approvals validate decisions, preserve other agents, and synchronize host and agent policy', async () => {
  const app = express()
  app.use(express.json())
  const calls: Array<{ method: string; params: Record<string, unknown> }> = []
  registerToolApprovalRoutes(app, {
    interruptAgent: async (agentId) => { calls.push({ method: 'interrupt-agent', params: { agentId } }); return 1 },
    validAgent: (id) => id === 'brandon',
    configure: async (agentId, access) => { calls.push({ method: 'configure', params: { agentId, access } }) },
    resetAgentContext: async (agentId) => { calls.push({ method: 'reset-agent-context', params: { agentId } }); return { sessions: 1, histories: 1 } },
    request: async (method, params) => {
      calls.push({ method, params })
      if (method === 'exec.approval.list') return [{ id: 'pending-1', request: { agentId: 'brandon', command: 'pwd' } }]
      if (method === 'exec.approvals.get') return { hash: 'revision-1', file: { version: 1, agents: { other: { security: 'deny' }, brandon: { allowlist: [{ pattern: '/usr/bin/pwd' }] } } } }
      return { ok: true }
    },
    requestIfGatewayHealthy: async (method, params) => {
      calls.push({ method, params })
      if (method === 'tools.catalog') return { groups: [{ id: 'core', tools: [] }] }
      if (method === 'exec.approval.list') return [{ id: 'pending-1', request: { agentId: 'brandon', command: 'pwd' } }]
      if (method === 'exec.approvals.get') return { hash: 'revision-1', file: { version: 1, agents: { other: { security: 'deny' }, brandon: { allowlist: [{ pattern: '/usr/bin/pwd' }] } } } }
      return null
    },
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const post = (path: string, body: unknown) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  try {
    assert.equal((await fetch(base + '/api/tool-approvals')).status, 200)
    assert.equal((await fetch(base + '/api/party/agent/missing/tool-catalog')).status, 404)
    assert.equal((await fetch(base + '/api/party/agent/brandon/tool-catalog')).status, 200)
    assert.deepEqual(calls.at(-1), { method: 'tools.catalog', params: { agentId: 'brandon', includePlugins: false } })
    assert.equal((await post('/api/tool-approvals/pending-1/resolve', { decision: 'arbitrary' })).status, 400)
    assert.equal(calls.some((c) => c.method === 'exec.approval.resolve'), false)
    for (const decision of ['allow-once', 'allow-always', 'deny']) {
      assert.equal((await post('/api/tool-approvals/pending-1/resolve', { decision })).status, 200)
      assert.deepEqual(calls.at(-1)?.params, { id: 'pending-1', decision })
    }
    const before = calls.length
    assert.equal((await post('/api/party/agent/missing/tool-access', { mode: 'full' })).status, 404)
    assert.equal(calls.length, before)
    for (const mode of ['ask', 'full']) {
      assert.equal((await post('/api/party/agent/brandon/tool-access', { mode })).status, 200)
      const update = calls.findLast((c) => c.method === 'exec.approvals.set')!
      const interruptionIndex = calls.findLastIndex((c) => c.method === 'interrupt-agent')
      const configuration = calls.findLast((c) => c.method === 'configure')!
      const configurationIndex = calls.lastIndexOf(configuration)
      const updateIndex = calls.lastIndexOf(update)
      assert.ok(interruptionIndex < configurationIndex)
      assert.ok(configurationIndex < updateIndex)
      assert.equal(update.params.baseHash, 'revision-1')
      const file = update.params.file as { agents: Record<string, Record<string, unknown>> }
      assert.deepEqual(file.agents.other, { security: 'deny' })
      assert.deepEqual(file.agents.brandon.allowlist, [{ pattern: '/usr/bin/pwd' }])
      assert.equal(file.agents.brandon.ask, mode === 'full' ? 'off' : 'on-miss')
      assert.deepEqual(configuration.params, { agentId: 'brandon', access: { host: 'gateway', security: mode === 'full' ? 'full' : 'allowlist', ask: mode === 'full' ? 'off' : 'on-miss' } })
      assert.deepEqual(calls.at(-1)?.params, { agentId: 'brandon' })
    }
  } finally { await new Promise<void>((resolve) => server.close(() => resolve())) }
})

test('tool-access waits briefly for active turns and returns 409 unless stopActiveTurns is confirmed', async () => {
  const app = express()
  app.use(express.json())
  const calls: string[] = []
  registerToolApprovalRoutes(app, {
    validAgent: (id) => id === 'brandon',
    waitForAgentRunsToFinish: async (_agentId, timeoutMs) => {
      calls.push(`wait:${timeoutMs}`)
      return { drained: false, activeRuns: 2, waitedMs: 3000 }
    },
    interruptAgent: async () => { calls.push('interrupt'); return 2 },
    configure: async () => { calls.push('configure') },
    resetAgentContext: async () => { calls.push('reset'); return { sessions: 1 } },
    request: async (method) => {
      calls.push(method)
      if (method === 'exec.approvals.get') return { hash: 'rev-2', file: { version: 1, agents: {} } }
      return { ok: true }
    },
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  try {
    const conflict = await fetch(`${base}/api/party/agent/brandon/tool-access`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'full' }),
    })
    assert.equal(conflict.status, 409)
    const conflictBody = await conflict.json()
    assert.equal(conflictBody.error.code, 'agent_turn_still_running')
    assert.deepEqual(calls, ['wait:3000'])

    const confirmed = await fetch(`${base}/api/party/agent/brandon/tool-access`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'full', stopActiveTurns: true }),
    })
    assert.equal(confirmed.status, 200)
    assert.deepEqual(calls, ['wait:3000', 'interrupt', 'exec.approvals.get', 'configure', 'exec.approvals.set', 'reset'])
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test('approval revision conflicts are retried with the latest other-agent settings', async () => {
  const app = express()
  app.use(express.json())
  const writes: Array<Record<string, unknown>> = []
  let reads = 0
  let resets = 0
  registerToolApprovalRoutes(app, {
    validAgent: () => true,
    interruptAgent: async () => 0,
    configure: async () => {},
    resetAgentContext: () => { resets++ },
    request: async (method, params) => {
      if (method === 'exec.approvals.get') {
        reads++
        return { hash: `revision-${reads}`, file: { version: 1, agents: { other: { allowlist: [reads === 1 ? 'old' : 'new'] } } } }
      }
      if (method === 'exec.approvals.set') {
        writes.push(params)
        if (writes.length === 1) throw new Error('approval hash conflict')
      }
      return {}
    },
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/party/agent/brandon/tool-access`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'full' }),
    })
    assert.equal(response.status, 200)
    assert.equal(writes.length, 2)
    assert.equal(writes[1].baseHash, 'revision-2')
    const file = writes[1].file as { agents: Record<string, Record<string, unknown>> }
    assert.deepEqual(file.agents.other.allowlist, ['new'])
    assert.equal(file.agents.brandon.ask, 'off')
    assert.equal(resets, 1)
  } finally { await new Promise<void>((resolve) => server.close(() => resolve())) }
})

test('partial permission failures invalidate stale sessions and report the unsynchronized state', async () => {
  const app = express()
  app.use(express.json())
  const calls: string[] = []
  registerToolApprovalRoutes(app, {
    validAgent: () => true,
    interruptAgent: async () => 0,
    configure: async () => { calls.push('configure') },
    resetAgentContext: () => { calls.push('reset') },
    request: async (method) => {
      calls.push(method)
      if (method === 'exec.approvals.get') return { hash: 'revision-1', file: { version: 1, agents: {} } }
      throw new Error('Gateway unavailable')
    },
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/party/agent/brandon/tool-access`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'ask' }),
    })
    assert.equal(response.status, 503)
    assert.match((await response.json()).error.message, /may have changed.*could not be synchronized/i)
    assert.deepEqual(calls, ['exec.approvals.get', 'configure', 'exec.approvals.set', 'reset'])
  } finally { await new Promise<void>((resolve) => server.close(() => resolve())) }
})

test('same-agent permission saves do not interleave config and approval updates', async () => {
  const app = express()
  app.use(express.json())
  const calls: string[] = []
  let release!: () => void
  let started!: () => void
  const blocked = new Promise<void>((resolve) => { release = resolve })
  const configured = new Promise<void>((resolve) => { started = resolve })
  let count = 0
  registerToolApprovalRoutes(app, {
    validAgent: () => true,
    interruptAgent: async () => 0,
    configure: async (_agentId, access) => {
      calls.push(`config:${access.ask}`)
      if (++count === 1) { started(); await blocked }
    },
    resetAgentContext: () => { calls.push('reset') },
    request: async (method, params) => {
      if (method === 'exec.approvals.get') return { hash: 'rev', file: { version: 1, agents: {} } }
      const file = params.file as { agents: Record<string, { ask: string }> }
      calls.push(`approval:${file.agents.brandon.ask}`)
      return {}
    },
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/party/agent/brandon/tool-access`
  const save = (mode: string) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode }) })
  try {
    const first = save('full')
    await configured
    const second = save('ask')
    await new Promise((resolve) => setTimeout(resolve, 25))
    assert.deepEqual(calls, ['config:off'])
    release()
    assert.deepEqual((await Promise.all([first, second])).map((response) => response.status), [200, 200])
    assert.deepEqual(calls, ['config:off', 'approval:off', 'reset', 'config:on-miss', 'approval:on-miss', 'reset'])
  } finally { release(); await new Promise<void>((resolve) => server.close(() => resolve())) }
})

test('Full Access checks admin before interrupting work and rejects mismatched approvals', async () => {
  assert.equal(gatewayHasAdminGrant({ scopes: AUTOMNIA_OPERATOR_SCOPES }), false)
  assert.equal(gatewayHasAdminGrant({ auth: { scopes: ['operator.write'] } }), false)
  const app = express()
  app.use(express.json())
  const calls: string[] = []
  let admin = false
  registerToolApprovalRoutes(app, {
    validAgent: () => true,
    hasGatewayAdminGrant: async () => gatewayHasAdminGrant({ auth: { scopes: admin ? AUTOMNIA_OPERATOR_SCOPES : [] } }),
    interruptAgent: async () => { calls.push('interrupt'); return 0 },
    configure: async () => { calls.push('configure') },
    resetAgentContext: () => { calls.push('reset') },
    request: async (method) => {
      calls.push(method)
      return { hash: 'revision', file: { agents: { demo: { security: 'deny', ask: 'always' } } } }
    },
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const save = () => fetch('http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/party/agent/demo/tool-access', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'full' }),
    })
    assert.equal((await save()).status, 409)
    assert.deepEqual(calls, [])
    admin = true
    assert.equal((await save()).status, 503)
    assert.deepEqual(calls, ['interrupt', 'exec.approvals.get', 'configure', 'exec.approvals.set', 'reset'])
  } finally { await new Promise<void>((resolve) => server.close(() => resolve())) }
})

test('live Full access validates ownership, saves both policies and releases only the reviewed command', async t => {
  const app = express()
  app.use(express.json())
  const calls: string[] = []
  const resolutions: unknown[] = []
  let admin = false
  let saved = false
  const waiter = (id: string, agentId: string, remaining = 60_000) =>
    ({ id, request: { agentId, command: 'node --version' }, expiresAtMs: Date.now() + remaining })
  registerToolApprovalRoutes(app, {
    validAgent: () => true,
    hasGatewayAdminGrant: async () => admin,
    interruptAgent: async () => assert.fail('do not interrupt the turn'),
    waitForAgentRunsToFinish: async () => assert.fail('the turn is waiting for this decision'),
    configure: async (id, access) => {
      assert.equal(id, 'demo')
      assert.equal(access.security, 'full')
      calls.push('configure')
    },
    resetAgentContext: () => { calls.push('reset') },
    request: async (method, params) => {
      calls.push(method)
      if (method === 'exec.approval.list') return [
        waiter('now', 'demo'), waiter('other', 'separate'), waiter('expired', 'demo', -100),
      ]
      if (method === 'exec.approvals.get') return {
        hash: 'initial', file: { agents: saved ? { demo: { security: 'full', ask: 'off' } } : {} },
      }
      if (method === 'exec.approvals.set') {
        assert.equal(params.baseHash, 'initial')
        saved = true
        return { file: params.file }
      }
      if (method === 'exec.approval.resolve') resolutions.push(params)
      return {}
    },
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  const grant = (approvalId: string, mode = 'full') => fetch(base + '/api/party/agent/demo/tool-access', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode, approvalId }),
  })
  assert.equal((await grant('now')).status, 409)
  assert.deepEqual(calls, [])
  admin = true
  assert.equal((await grant('now', 'ask')).status, 400)
  for (const id of ['other', 'expired', 'unknown']) assert.equal((await grant(id)).status, 409)
  assert.deepEqual(calls.splice(0), Array(3).fill('exec.approval.list'))
  assert.equal((await grant('now')).status, 200)
  assert.deepEqual(calls, ['exec.approval.list', 'exec.approvals.get', 'configure', 'exec.approvals.set', 'reset', 'exec.approval.resolve'])
  assert.deepEqual(resolutions, [{ id: 'now', decision: 'allow-once' }])
  const poll = await (await fetch(base + '/api/tool-approvals')).json()
  assert.equal(poll.data.pending[0].fullAccessSaved, true)
  assert.deepEqual(resolutions[1], { id: 'expired', decision: 'deny' })
})
