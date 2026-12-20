import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import express from 'express'
import {
  parseGatewaySummaryStdout,
  redactSensitiveCommandArgs,
  registerOpenClawCommandRoutes,
  sanitizeSummaryConfigValue,
  stripAnsiCodes,
  type OpenClawCommandRoutesOptions,
} from '../server/routes/openclawCommandRoutes'
import { applyDiagnosticRedactions } from '../src/utils/diagnosticRedaction'

const redactSensitiveText = (value: string) =>
  applyDiagnosticRedactions(stripAnsiCodes(value || ''))

async function withOpenClawCommandServer<T>(
  overrides: Partial<OpenClawCommandRoutesOptions>,
  run: (ctx: {
    baseUrl: string
    gatewayLogs: Array<{ stream: string; message: string }>
    openClawCalls: Array<{ args: string[]; timeoutMs?: number }>
  }) => Promise<T>,
): Promise<T> {
  const gatewayLogs: Array<{ stream: string; message: string }> = []
  const openClawCalls: Array<{ args: string[]; timeoutMs?: number }> = []

  const app = express()
  app.use(express.json())

  const defaultOptions: OpenClawCommandRoutesOptions = {
    activeShifts: () => [{ id: 'shift-1' }],
    getPartyMembers: async () => [{ id: 'hn-architect', name: 'Elena Vasquez' }],
    invalidateRuntimeStatusCache: () => undefined,
    listMissionViews: () => [],
    listPluginControls: async () => ({
      plugins: [],
      configPath: '/tmp/openclaw.json',
      cache: { source: 'openclaw', refreshedAt: 1, refreshing: false },
    }),
    missionFeed: () => [],
    openclawConfigPath: '/tmp/openclaw.json',
    parseOpenClawCommandInput: (input) => input.trim().split(/\s+/).filter(Boolean),
    pluginCommandResult: (args, result) => ({
      command: `openclaw ${args.join(' ')}`,
      code: result.code,
      stdout: result.stdout,
      stderr: result.stderr,
    }),
    pluginCommandString: (args) => `openclaw ${args.join(' ')}`,
    pushGatewayLog: (stream, message) => {
      gatewayLogs.push({ stream, message })
    },
    redactSensitiveText,
    runOpenClaw: async (args, timeoutMs) => {
      openClawCalls.push({ args, timeoutMs })
      return { stdout: '{}', stderr: '', code: 0, elapsedMs: 12 }
    },
    ...overrides,
  }

  registerOpenClawCommandRoutes(app, defaultOptions)
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  try {
    return await run({ baseUrl, gatewayLogs, openClawCalls })
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
  }
}

test('parseGatewaySummaryStdout parses clean, ANSI-wrapped, and diagnostic-prefixed JSON without throwing on non-JSON output', () => {
  assert.deepEqual(parseGatewaySummaryStdout('{"port":3400,"bind":"loopback"}\n'), {
    port: 3400,
    bind: 'loopback',
  })
  assert.deepEqual(
    parseGatewaySummaryStdout('\u001b[33m[warn] ExperimentalWarning\u001b[0m\n{\n  "port": 3401\n}\n'),
    { port: 3401 },
  )
  assert.equal(parseGatewaySummaryStdout('gateway config key is unset'), null)
  assert.equal(parseGatewaySummaryStdout('   '), null)
})

test('sanitizeSummaryConfigValue redacts sensitive nested keys and embedded bearer/API secrets while preserving safe fields', () => {
  const bearerApiKey = 'sk-' + 'abcdefghijklmnop' + 'qrstuvwxyz123456'
  const input = {
    port: 3400,
    bind: '127.0.0.1',
    auth: {
      token: 'oc_live_super_secret_gateway_token_12345',
      signingKey: 'raw-signing-secret',
      emptyToken: '',
      mode: 'local',
    },
    note: `Authorization: Bearer ${bearerApiKey}`,
  }
  const sanitized = sanitizeSummaryConfigValue(input, redactSensitiveText) as Record<string, unknown>
  assert.equal(sanitized.port, 3400)
  assert.equal(sanitized.bind, '127.0.0.1')
  const auth = sanitized.auth as Record<string, unknown>
  assert.equal(auth.token, '[redacted]')
  assert.equal(auth.signingKey, '[redacted]')
  assert.equal(auth.emptyToken, '')
  assert.equal(auth.mode, 'local')
  assert.ok(!String(sanitized.note).includes(bearerApiKey))
})

test('redactSensitiveCommandArgs masks inline secret flags, split secret flags, and config set secret values', () => {
  assert.deepEqual(
    redactSensitiveCommandArgs(['gateway', '--token', 'raw-token-999', '--port', '3400'], redactSensitiveText),
    ['gateway', '--token', '[redacted]', '--port', '3400'],
  )
  assert.deepEqual(
    redactSensitiveCommandArgs(['login', '--api-key=my-secret-value'], redactSensitiveText),
    ['login', '--api-key=[redacted]'],
  )
  assert.deepEqual(
    redactSensitiveCommandArgs(['config', 'set', 'gateway.auth.token', 'super-secret-value'], redactSensitiveText),
    ['config', 'set', 'gateway.auth.token', '[redacted]'],
  )
})

test('GET /api/openclaw/summary applies bounded subcommand timeouts, survives non-JSON stdout, and redacts gateway/status/cron secrets', async () => {
  const cronApiKey = 'sk-' + '1234567890' + 'abcdefghijklmnop'
  await withOpenClawCommandServer(
    {
      runOpenClaw: async (args, timeoutMs) => {
        if (args[0] === 'status') {
          assert.equal(timeoutMs, 90_000)
          return { stdout: 'Gateway active | Authorization: Bearer secret-bearer-xyz987654321', stderr: '', code: 0 }
        }
        if (args[0] === 'config') {
          assert.equal(timeoutMs, 30_000)
          return {
            stdout: '[info] loading config\n{"port":3400,"auth":{"token":"gw-secret-token-abc","password":"pw-123"},"host":"127.0.0.1"}',
            stderr: '',
            code: 0,
          }
        }
        assert.equal(timeoutMs, 30_000)
        return { stdout: `job-1 --api-key=${cronApiKey}`, stderr: '', code: 0 }
      },
    },
    async ({ baseUrl }) => {
      const response = await fetch(`${baseUrl}/api/openclaw/summary`)
      assert.equal(response.status, 200)
      const body = await response.json()
      assert.equal(body.ok, true)
      assert.equal(body.data.gateway.port, 3400)
      assert.equal(body.data.gateway.host, '127.0.0.1')
      assert.equal(body.data.gateway.auth.token, '[redacted]')
      assert.equal(body.data.gateway.auth.password, '[redacted]')
      assert.ok(!String(body.data.status).includes('secret-bearer-xyz987654321'))
      assert.ok(!String(body.data.cron).includes(cronApiKey))
    },
  )

  await withOpenClawCommandServer(
    {
      runOpenClaw: async (args) => {
        if (args[0] === 'config') {
          return { stdout: 'WARN: gateway section not configured (plain text)', stderr: '', code: 0 }
        }
        return { stdout: 'ok', stderr: '', code: 0 }
      },
    },
    async ({ baseUrl }) => {
      const response = await fetch(`${baseUrl}/api/openclaw/summary`)
      assert.equal(response.status, 200)
      const body = await response.json()
      assert.equal(body.ok, true)
      assert.equal(body.data.gateway, null)
    },
  )
})

test('POST /api/openclaw/command blocks control characters and redacts secrets from gateway logs, command result, and cliError', async () => {
  await withOpenClawCommandServer(
    {
      runOpenClaw: async (args) => {
        // Real underlying CLI still receives unredacted args so legitimate operator commands work
        assert.deepEqual(args, ['config', 'set', 'gateway.auth.token', 'my-raw-gateway-secret'])
        return {
          stdout: 'Saved token Bearer sk-secretstdouttoken1234567890',
          stderr: 'Debug api_key=sk-secretstderrtoken1234567890',
          code: 0,
          elapsedMs: 25,
        }
      },
      listPluginControls: async () => {
        throw new Error('plugin refresh failed: Authorization: Bearer sk-pluginerrorsecret1234567890')
      },
    },
    async ({ baseUrl, gatewayLogs }) => {
      const controlCharRes = await fetch(`${baseUrl}/api/openclaw/command`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command: 'status\u0000--json' }),
      })
      assert.equal(controlCharRes.status, 400)
      assert.equal((await controlCharRes.json()).error.code, 'invalid_payload')

      const okRes = await fetch(`${baseUrl}/api/openclaw/command`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command: 'config set gateway.auth.token my-raw-gateway-secret' }),
      })
      assert.equal(okRes.status, 200)
      const body = await okRes.json()
      assert.equal(body.ok, true)

      const serializedResponse = JSON.stringify(body)
      assert.ok(!serializedResponse.includes('my-raw-gateway-secret'))
      assert.ok(!serializedResponse.includes('sk-secretstdouttoken1234567890'))
      assert.ok(!serializedResponse.includes('sk-secretstderrtoken1234567890'))
      assert.ok(!serializedResponse.includes('sk-pluginerrorsecret1234567890'))

      const combinedLogs = gatewayLogs.map((entry) => entry.message).join('\n')
      assert.ok(!combinedLogs.includes('my-raw-gateway-secret'))
      assert.ok(!combinedLogs.includes('sk-secretstdouttoken1234567890'))
      assert.ok(!combinedLogs.includes('sk-secretstderrtoken1234567890'))
    },
  )
})

test('POST /api/openclaw/telegram/settings/apply forwards only the selected diff and reports a pending managed restart', async () => {
  let applied: { settings: Record<string, unknown>; changedKeys: string[] } | null = null
  await withOpenClawCommandServer(
    {
      applyTelegramSettings: async (settings, changedKeys) => {
        applied = { settings, changedKeys }
        return {
          ok: true,
          restartPending: true,
          detail: 'Telegram settings were saved; a managed Gateway restart is queued.',
          elapsedMs: 420,
        }
      },
    },
    async ({ baseUrl }) => {
      const response = await fetch(`${baseUrl}/api/openclaw/telegram/settings/apply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings: { streamingMode: 'partial', unrelated: 'ignored' }, changedKeys: ['streamingMode'] }),
      })
      assert.equal(response.status, 200)
      const body = await response.json()
      assert.equal(body.ok, true)
      assert.equal(body.data.ok, true)
      assert.equal(body.data.restartPending, true)
      assert.equal(body.data.command.code, 0)
      assert.match(body.data.command.output, /managed Gateway restart is queued/)
      assert.equal(body.data.command.elapsedMs, 420)
      assert.deepEqual(applied, {
        settings: { streamingMode: 'partial', unrelated: 'ignored' },
        changedKeys: ['streamingMode'],
      })
    },
  )
})

test('POST /api/openclaw/telegram/settings/apply validates changed keys and redacts failed apply details', async () => {
  let applyCalls = 0
  const rawToken = 'telegram-token-12345678901234567890'
  await withOpenClawCommandServer(
    {
      applyTelegramSettings: async () => {
        applyCalls += 1
        return { ok: false, detail: `Gateway config patch failed: Authorization: Bearer ${rawToken}`, elapsedMs: 900 }
      },
    },
    async ({ baseUrl }) => {
      const invalid = await fetch(`${baseUrl}/api/openclaw/telegram/settings/apply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings: { streamingMode: 'partial' }, changedKeys: [] }),
      })
      assert.equal(invalid.status, 400)
      assert.equal((await invalid.json()).error.code, 'invalid_payload')
      assert.equal(applyCalls, 0)

      const response = await fetch(`${baseUrl}/api/openclaw/telegram/settings/apply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings: { streamingMode: 'partial' }, changedKeys: ['streamingMode'] }),
      })
      assert.equal(response.status, 200)
      const body = await response.json()
      assert.equal(body.data.ok, false)
      assert.equal(body.data.command.code, 1)
      assert.ok(!JSON.stringify(body).includes(rawToken))
      assert.match(body.data.command.output, /\[redacted\]/)
      assert.equal(applyCalls, 1)
    },
  )
})

test('Gateway preferences reject unknown values and stale writes and read back the saved choices', async () => {
  const writes: unknown[] = []
  await withOpenClawCommandServer({
    agentPreferences: async update => {
      if (update) writes.push(update)
      return update ? { hash: 'new', config: update.patch } : { hash: 'old', config: { tools: { toolSearch: false } } }
    },
  }, async ({ baseUrl }) => {
    const url = baseUrl + '/api/openclaw/agent-preferences'
    const post = (hash: string, changes: Record<string, unknown>) => fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hash, changes }),
    })
    const { data } = await (await fetch(url)).json()
    const changes = { 'tools.toolSearch.mode': 'directory', 'agents.defaults.subagents.delegationMode': 'prefer', 'cron.skipMissedJobs': true }
    assert.equal((await post(data.hash, { 'tools.toolSearch.mode': 'invalid' })).status, 400)
    assert.equal((await post('stale', changes)).status, 409)
    const saved = await (await post(data.hash, changes)).json()
    assert.deepEqual(writes, [{ hash: 'old', patch: { tools: { toolSearch: { enabled: false, mode: 'directory' } }, agents: { defaults: { subagents: { delegationMode: 'prefer' } } }, cron: { skipMissedJobs: true } } }])
    assert.equal(saved.data.hash, 'new')
    for (const [path, value] of Object.entries(changes)) {
      assert.equal(saved.data.fields.find((field: {path: string}) => field.path === path)?.value, value)
    }
  })
})

test('elevation uses exact channel sender IDs and does not change who can DM or approve', async () => {
  const writes: unknown[] = []
  const config = { channels: { telegram: { allowFrom: ['*'] }, discord: {}, slack: {} } }
  await withOpenClawCommandServer({
    agentPreferences: async update => {
      if (update) writes.push(update.patch)
      return { hash: 'rev', config: { ...config, ...update?.patch } }
    },
  }, async ({ baseUrl }) => {
    const url = baseUrl + '/api/openclaw/agent-preferences'
    const post = (changes: Record<string, unknown>) => fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hash: 'rev', changes }),
    })
    const telegram = 'tools.elevated.allowFrom.telegram'
    const initial = await (await fetch(url)).json()
    assert.equal(initial.data.fields.find((v: { path: string }) => v.path === telegram).value, '')
    for (const input of ['*', '-10012', 'username:alice', '123, *', 'id:123', '0', null, true, ['123']]) {
      assert.equal((await post({ [telegram]: input })).status, 400)
    }
    for (const key of ['__proto__', 'constructor', 'missing', 'telegram.foo']) {
      assert.equal((await post({ ['tools.elevated.allowFrom.' + key]: '123' })).status, 400)
    }
    const response = await post({ [telegram]: '123, 456, 123', 'tools.elevated.allowFrom.slack': 'U01234',
      'tools.elevated.enabled': true, 'commands.text': true })
    assert.equal(response.status, 200)
    const { data } = await response.json()
    assert.equal(data.fields.find((v: { path: string }) => v.path === telegram).value, '123, 456')
    assert.deepEqual(writes, [{ tools: { elevated: { enabled: true, allowFrom: {
      telegram: ['id:123', 'id:456'], slack: ['id:U01234'],
    } } }, commands: { text: true }, agents: { defaults: { elevatedDefault: 'off' } } }])
    assert.equal((await post({ [telegram]: '' })).status, 200)
    assert.deepEqual(writes[1], { tools: { elevated: { allowFrom: { telegram: [] } } } })
  })
})
