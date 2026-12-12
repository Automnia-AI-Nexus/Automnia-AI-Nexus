import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  createGatewayLogService,
  type GatewayLogClient,
  type GatewayLogEntry,
} from '../server/services/gateway/gatewayLogService'

const fixedNow = Date.parse('2026-06-30T08:08:00.000Z')

function redact(value: string) {
  return value
    .replace(/secret-[a-z0-9-]+/giu, '[redacted]')
    .replace(/\btoken=[^\s)]+/giu, 'token=[redacted]')
}

function createService(options: {
  logPath?: string
  stateRoot?: string
  nativeStateRoot?: string
  client?: GatewayLogClient | null
  ledger?: GatewayLogEntry[]
  startedAt?: string | null
  clearedAtMs?: number
  configLogPath?: string
  now?: number
  logTailMaxBytes?: number
} = {}) {
  const ledger = options.ledger ?? []
  const service = createGatewayLogService({
    openClawGatewayLogPath: options.logPath ?? path.join(tmpdir(), 'missing-gateway.log'),
    openClawStateRoot: options.stateRoot ?? path.join(tmpdir(), 'missing-openclaw-state'),
    nativeOpenClawStateRoot: options.nativeStateRoot ?? path.join(tmpdir(), 'missing-native-openclaw-state'),
    controlCenterStartedAtMs: Date.parse('2026-06-30T08:00:00.000Z'),
    readOpenclawConfig: async () => options.configLogPath ? { logging: { file: options.configLogPath } } : null,
    getGatewayClient: () => options.client ?? null,
    appendGatewayLogEntry: (entry) => {
      ledger.push(entry)
    },
    getGatewayLastStartedAt: () => options.startedAt ?? '2026-06-30T08:00:00.000Z',
    getRuntimeMonitorClearedAtMs: () => options.clearedAtMs ?? 0,
    applyDiagnosticRedactions: redact,
    redactSensitiveText: redact,
    stripAnsi: (value) => value,
    now: () => options.now ?? fixedNow,
    includeSharedOpenClawTempLogs: false,
    externalLogCacheMs: 5,
    logTailMaxBytes: options.logTailMaxBytes,
    rpcLogFailureNoticeMs: 1,
  })
  return { ledger, service }
}

test('pushGatewayLog normalizes channel activity and redacts persisted entries', () => {
  const { ledger, service } = createService()

  service.pushGatewayLog('stdout', '[clawtalk] SMS received from operator token=secret-alpha')

  const [entry] = service.getGatewayLogs()
  assert.equal(entry.stream, 'channel')
  assert.equal(entry.channel, 'clawtalk')
  assert.equal(entry.direction, 'inbound')
  assert.match(entry.message, /token=\[redacted]/)
  assert.doesNotMatch(entry.message, /secret-alpha/)
  assert.equal(ledger.length, 1)
  assert.doesNotMatch(ledger[0]?.message ?? '', /secret-alpha/)
})

test('split channel receipts survive UTF-8 boundaries and restart clears stale work', async () => {
  const { gatewayLineReader } = await import('../server/services/gateway/gatewayLifecycleService')
  const { service, ledger } = createService()
  const lines: string[] = []
  const reader = gatewayLineReader(line => { lines.push(line); service.pushGatewayLog('stdout', line) })
  const marker = '[automnia-telegram] '
  const receipt = marker + JSON.stringify({ run: 'run-1', phase: 'received', agentId: 'elena' })
  const work = marker + JSON.stringify({ run: 'run-1', phase: 'working', label: 'Using search' })
  for (const byte of Buffer.from(`✓ ${receipt}\r\n${work}`)) reader.write(Buffer.from([byte]))
  reader.end()
  assert.deepEqual(lines, ['✓ ' + receipt, work])
  assert.equal(ledger[0].direction, 'inbound')
  assert.equal(service.getTelegramWorking()[0].agentId, 'elena')
  service.pushGatewayLog('lifecycle', 'process exited (code=0)')
  assert.deepEqual(service.getTelegramWorking(), [])
})

test('Telegram receipts are durable while bounded tool summaries are transient', () => {
  const { service, ledger } = createService()
  const signal = (phase: string, label = '') => service.pushGatewayLog('stdout',
    '[automnia-telegram] ' + JSON.stringify({ run: 'telegram-run', agentId: 'elena', phase, label }))
  signal('received')
  signal('working', 'Using browser')
  assert.equal(service.getTelegramWorking()[0]?.label, 'Using browser')
  assert.deepEqual(ledger.map(entry => entry.direction), ['inbound'])
  signal('working', 'private output token=secret-alpha')
  assert.equal(service.getTelegramWorking()[0]?.label, 'Preparing a response')
  signal('sent')
  assert.deepEqual(service.getTelegramWorking(), [])
  assert.deepEqual(ledger.map(entry => [entry.channel, entry.direction]), [['telegram', 'inbound'], ['telegram', 'outbound']])
  assert.doesNotMatch(JSON.stringify(ledger), /secret-alpha/)
})

test('file descriptor warning floods never reach the gateway ledger, while other errors remain visible', () => {
  const { service, ledger } = createService()
  const warning = '(node:25864) Warning: File descriptor 28 closed but not opened in unmanaged mode'
  assert.equal(service.formatGatewayProcessOutput('[gateway-err]', warning), '')
  service.pushGatewayLog('stderr', `${warning}\nThe gateway failed with EIO`)
  assert.deepEqual(ledger.map((entry) => entry.message), ['The gateway failed with EIO'])
})

test('routine startup trace lines stay out of the activity feed while startup failures remain visible', () => {
  const { service, ledger } = createService()
  service.pushGatewayLog('stderr', '[gateway] startup phase: cli.environment.config-recovery starting total=2854.2ms\nGateway failed to start: database requires repair')
  assert.deepEqual(ledger.map((entry) => entry.message), ['Gateway failed to start: database requires repair'])
})

test('pushGatewayLog turns an invalid OpenAI Codex refresh token into an actionable reconnect error', () => {
  const { service } = createService()

  service.pushGatewayLog(
    'stderr',
    'memory sync failed (watch): Error: OAuth token refresh failed for openai: OpenAI Codex token refresh failed (401): {"code":"invalid_refresh_token"}',
  )

  const [entry] = service.getGatewayLogs()
  assert.equal(entry.level, 'error')
  assert.match(entry.message, /Reconnect OpenAI \/ Codex/i)
  assert.doesNotMatch(entry.message, /invalid_refresh_token/i)
})

test('pushGatewayLog converts structured model events into concise human-readable console entries', () => {
  const { service } = createService()

  service.pushGatewayLog('gateway', JSON.stringify({
    subsystem: 'model-fetch',
    time: '2026-06-30T08:01:00.000Z',
    message: '[model-fetch] response provider=google-vertex api=google-vertex model=gemini-3.5-flash status=200 elapsedMs=1299 contentType=text/event-stream',
    traceId: 'trace-private',
  }))

  const [entry] = service.getGatewayLogs()
  assert.equal(entry.message, 'Model response: google vertex / gemini-3.5-flash completed in 1s (HTTP 200; streaming).')
  assert.doesNotMatch(entry.message, /trace-private|\{"subsystem"/)
})

test('pushGatewayLog explains channel delivery policy and Codex harness failures', () => {
  const { service } = createService()

  service.pushGatewayLog('stderr', 'agent produced a long private final reply without calling the configured delivery tool (message_tool_only); response kept private and not delivered to the source channel')
  service.pushGatewayLog('stderr', 'Embedded agent failed before reply: Requested agent harness "codex" is not registered.')

  const messages = service.getGatewayLogs().map((entry) => entry.message).join('\n')
  assert.match(messages, /Reply was withheld by this channel policy/i)
  assert.match(messages, /Automnia will restart the Gateway/i)
})

test('pushGatewayLog presents Telegram agent routing without exposing a chat identifier', () => {
  const { service } = createService()

  service.pushGatewayLog('stdout', '[telegram] Agent route selected: agent=hn-crypto-lead mode=sticky scope=session model=openai/gpt-5.5')

  const [entry] = service.getGatewayLogs()
  assert.equal(entry.message, 'Telegram routed to agent=hn-crypto-lead (sticky selection; session scope; model openai/gpt-5.5).')
  assert.equal(entry.channel, 'telegram')
})

test('pushGatewayLog suppresses torn Pino metadata fragments instead of rendering a JSON blob', () => {
  const { service } = createService()

  service.pushGatewayLog('gateway', '"runtimeVersion":"24.18.1","hostname":"desktop","logLevelName":"INFO"')

  assert.equal(service.getGatewayLogs().length, 0)
})

test('pushGatewayLog retains Telegram send acknowledgements while suppressing harness diagnostics', () => {
  const { ledger, service } = createService()

  service.pushGatewayLog('stderr', 'Codex agent harness session reset hook failed')
  service.pushGatewayLog('stdout', 'agent runtime plugins pre-warmed in 408ms')
  service.pushGatewayLog('stdout', 'telegram sendRichMessage ok chat=secret-phone message=4956')

  assert.equal(service.getGatewayLogs().length, 1)
  assert.equal(ledger.length, 1)
  assert.equal(ledger[0].channel, 'telegram')
  assert.equal(ledger[0].direction, 'outbound')
  assert.doesNotMatch(ledger[0].message, /secret-phone/u)
  assert.equal(service.summarizeGatewayActivity(ledger).outboundCount, 1)
})

test('channel traffic preserves message failures and omits polling diagnostics', async () => {
  const { service, ledger } = createService()
  const entries: GatewayLogEntry[] = [
    { id: -100, timestamp: new Date(fixedNow).toISOString(), channel: 'telegram', direction: 'inbound', stream: 'channel', message: 'Please prepare the report.' },
    { id: -101, timestamp: new Date(fixedNow).toISOString(), channel: 'telegram', direction: 'system', stream: 'channel', level: 'error', message: 'Polling failed: network unavailable' },
    { id: -102, timestamp: new Date(fixedNow).toISOString(), channel: 'webchat', direction: 'inbound', stream: 'channel', message: 'Internal message' },
    { id: -103, timestamp: new Date(fixedNow).toISOString(), channel: 'telegram', direction: 'outbound', stream: 'channel', level: 'error', message: 'Telegram sendMessage failed' },
    { id: -104, timestamp: new Date(fixedNow).toISOString(), channel: 'telegram', direction: 'inbound', stream: 'channel', message: 'Telegram getUpdates timeout' },
  ]
  await service.persistChannelActivityEntries(entries)
  await service.persistChannelActivityEntries(entries)
  assert.deepEqual(ledger.map(entry => entry.id), [-100, -103])
  assert.equal(service.summarizeGatewayActivity(entries).events.length, 2)
})

test('Gateway diagnostics cannot infer a channel from provider or message prose', () => {
  const { service } = createService()
  const diagnostics = [
    service.parseGatewayFileLogLine('Runtime dispatch error while sending a reply to Telegram', 'gateway.log'),
    service.parseGatewayFileLogLine(JSON.stringify({ subsystem: 'gateway/recovery', provider: 'telegram', direction: 'inbound', message: 'In-flight runtime recovery' }), 'gateway.log'),
    service.parseGatewayFileLogLine(JSON.stringify({ subsystem: 'channels/telegram', message: 'Telegram getUpdates timeout' }), 'gateway.log'),
  ].filter((entry): entry is GatewayLogEntry => entry !== null)
  assert.equal(diagnostics.length, 3)
  assert.deepEqual(service.summarizeGatewayActivity(diagnostics).events, [])
  const message = service.parseGatewayFileLogLine(JSON.stringify({ subsystem: 'gateway/channels/my-channel', direction: 'inbound', text: 'Starting a new report.' }), 'gateway.log')
  assert.equal(message?.channel, 'my-channel')
  assert.equal(service.summarizeGatewayActivity([message!]).events.length, 1)
})

test('file event identities stay stable when the tail window grows', async () => {
  let rows = [JSON.stringify({ time: '2026-06-30T08:04:00.000Z', subsystem: 'channels/telegram', direction: 'inbound', message: 'Please prepare the report.' })]
  const { service } = createService({ client: { request: async () => ({ lines: rows }) } })
  const first = await service.readExternalGatewayLogEntries(1)
  rows = [JSON.stringify({ time: '2026-06-30T08:03:00.000Z', message: 'Earlier diagnostic' }), ...rows]
  const expanded = await service.readExternalGatewayLogEntries(2)
  assert.equal(expanded.find(entry => entry.channel === 'telegram')?.id, first[0]?.id)
})

test('structured Telegram messages keep long bodies and may mention internal UI names', () => {
  const { service } = createService()
  const body = `Please fix the webchat layout. ${'Full report details. '.repeat(100)}`
  const entry = service.parseGatewayFileLogLine(JSON.stringify({ time: '2026-06-30T08:04:00.000Z', subsystem: 'channels/telegram', direction: 'inbound', text: body }), '/gateway.log')
  assert.equal(entry?.message, body.trim())
  assert.equal(service.summarizeGatewayActivity([entry!]).events.length, 1)
})

test('history normalization redacts legacy credentials without truncating stored message bodies', () => {
  const { service } = createService()
  const entry = service.normalizeGatewayLedgerEntry({ id: 44, timestamp: new Date(fixedNow).toISOString(), stream: 'channel', channel: 'telegram', direction: 'inbound', message: `${'Full report details. '.repeat(100)} token=secret-legacy` }, 0)
  assert.ok(entry && entry.message.length > 640)
  assert.doesNotMatch(entry.message, /secret-legacy/u)
})

test('pushGatewayLog suppresses routine approval polling diagnostics', () => {
  const { ledger, service } = createService()

  service.pushGatewayLog('stdout', 'Gateway RPC completed: exec.approval.list (229ms).')
  service.pushGatewayLog('stdout', 'Gateway RPC completed: exec.approvals.get (94ms).')

  assert.equal(service.getGatewayLogs().length, 0)
  assert.equal(ledger.length, 0)
})

test('normalizeGatewayLedgerEntry drops previously persisted internal diagnostics', () => {
  const { service } = createService()

  assert.equal(service.normalizeGatewayLedgerEntry({
    id: 7,
    timestamp: '2026-06-30T08:01:00.000Z',
    stream: 'stderr',
    message: 'Codex agent harness session reset hook failed',
  }, 0), null)
})

test('summarizes channel activity with agent ids embedded in session keys', () => {
  const { service } = createService()

  service.pushGatewayLog('gateway', 'message processed: channel=telegram outcome=ok inbound sessionKey=agent:hn-architect:telegram:direct:42')

  const summary = service.summarizeGatewayActivity(service.getGatewayLogs())
  assert.equal(summary.events[0]?.agentId, 'hn-architect')
})

test('keeps WebChat and other internal surfaces out of Channel Traffic', () => {
  const { service } = createService()
  const summary = service.summarizeGatewayActivity([
    {
      id: 1,
      timestamp: '2026-06-30T08:03:00.000Z',
      stream: 'channel',
      channel: 'webchat',
      direction: 'inbound',
      message: 'message processed: channel=webchat outcome=error duration=33412ms',
    },
    {
      id: 2,
      timestamp: '2026-06-30T08:04:00.000Z',
      stream: 'channel',
      channel: 'telegram',
      direction: 'inbound',
      message: 'message processed: channel=telegram outcome=ok inbound',
    },
  ])

  assert.deepEqual(summary.events.map((event) => event.channel), ['telegram'])
})

test('readExternalGatewayLogEntries prefers logs.tail RPC entries', async () => {
  const requests: Array<{ method: string; params: unknown; timeoutMs?: number | null }> = []
  const { service } = createService({
    client: {
      request: async (method, params, rpcOptions) => {
        requests.push({ method, params, timeoutMs: rpcOptions?.timeoutMs })
        return {
          file: 'gateway:logs.tail',
          lines: [
            '[2026-06-30T08:01:00.000Z] [stdout] message processed: channel=telegram outcome=ok inbound token=secret-beta',
            JSON.stringify({
              time: '2026-06-30T08:02:00.000Z',
              subsystem: 'channels/sms',
              direction: 'outbound',
              message: 'SMS reply sent token=secret-gamma',
            }),
          ],
        }
      },
    },
  })

  const entries = await service.readExternalGatewayLogEntries(10)

  assert.equal(requests[0]?.method, 'logs.tail')
  assert.deepEqual(requests[0]?.params, { limit: 40, maxBytes: 250_000 })
  assert.equal(requests[0]?.timeoutMs, 2500)
  assert.equal(entries.length, 2)
  assert.deepEqual(new Set(entries.map((entry) => entry.channel)), new Set(['telegram', 'sms']))
  assert.equal(entries.some((entry) => /secret-/.test(entry.message)), false)
})

test('larger log requests expand cache coverage and concurrent reads share the RPC', async () => {
  let calls = 0
  const lines = Array.from({ length: 50 }, (_, index) => JSON.stringify({ time: new Date(fixedNow + index * 1000).toISOString(), message: `Log ${index}` }))
  const { service } = createService({ client: { request: async () => { calls += 1; await new Promise((resolve) => setTimeout(resolve, 5)); return { lines } } } })
  const first = await Promise.all([service.readExternalGatewayLogEntries(5), service.readExternalGatewayLogEntries(5), service.readExternalGatewayLogEntries(3)])
  assert.equal(calls, 1)
  assert.deepEqual(first.map((entries) => entries.length), [5, 5, 3])
  const expanded = await Promise.all([service.readExternalGatewayLogEntries(20), service.readExternalGatewayLogEntries(15)])
  assert.equal(calls, 2)
  assert.deepEqual(expanded.map((entries) => entries.length), [20, 15])
  assert.equal((await service.readExternalGatewayLogEntries(10)).length, 10)
  assert.equal(calls, 2)
})

test('unchanged file snapshots expand after a smaller initial log request', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'automnia-log-coverage-'))
  try {
    const logPath = path.join(root, 'gateway.log')
    await writeFile(logPath, Array.from({ length: 80 }, (_, index) => JSON.stringify({ time: new Date(fixedNow + index * 1000).toISOString(), message: `Log ${index}` })).join('\n'))
    const { service } = createService({ logPath, stateRoot: root, nativeStateRoot: root })
    assert.equal((await service.readGatewayFileLogEntries(3)).length, 3)
    assert.equal((await service.readGatewayFileLogEntries(40)).length, 40)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('readExternalGatewayLogEntries falls back to file tails and redacts RPC failure logs', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'automnia-gateway-log-'))
  try {
    const logPath = path.join(root, 'gateway.log')
    await writeFile(logPath, [
      '[2026-06-30T08:03:00.000Z] [stdout] message processed: channel=telegram outcome=ok inbound token=secret-delta',
      '(node:1234) [DEP0005] DeprecationWarning: Buffer() is deprecated',
      JSON.stringify({
        time: '2026-06-30T08:04:00.000Z',
        subsystem: 'channels/sms',
        direction: 'outbound',
        message: 'SMS reply sent token=secret-epsilon',
      }),
      '',
    ].join('\n'))
    const { service } = createService({
      logPath,
      client: {
        request: async () => {
          throw new Error('token=secret-rpc unavailable')
        },
      },
    })

    const entries = await service.readExternalGatewayLogEntries(10)
    const warning = service.getGatewayLogs().find((entry) => entry.message.includes('logs.tail unavailable'))

    assert.equal(entries.length, 2)
    assert.equal(entries.some((entry) => /DeprecationWarning/.test(entry.message)), false)
    assert.deepEqual(new Set(entries.map((entry) => entry.channel)), new Set(['telegram', 'sms']))
    assert.ok(warning, 'logs.tail fallback warning should be mirrored into Gateway logs')
    assert.equal(warning?.level, 'warning')
    assert.match(warning?.message ?? '', /token=\[redacted]/)
    assert.doesNotMatch(warning?.message ?? '', /secret-rpc/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('readExternalGatewayLogEntries discards a partial first line from a byte-tail', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'automnia-gateway-tail-'))
  try {
    const logPath = path.join(root, 'gateway.log')
    const completeLine = JSON.stringify({
      time: '2026-06-30T08:04:00.000Z',
      subsystem: 'channels/telegram',
      message: 'message processed: channel=telegram outcome=ok inbound',
    })
    await writeFile(logPath, `${'torn Pino metadata '.repeat(80)}\n${completeLine}\n`)
    const { service } = createService({
      logPath,
      logTailMaxBytes: Buffer.byteLength(completeLine) + 12,
    })

    const entries = await service.readExternalGatewayLogEntries(10)

    assert.equal(entries.length, 1)
    assert.equal(entries[0]?.channel, 'telegram')
    assert.equal(entries[0]?.message, 'message processed: channel=telegram outcome=ok inbound')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('readExternalChannelActivityEntries parses ClawTalk websocket activity', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'automnia-clawtalk-log-'))
  try {
    const stateRoot = path.join(root, 'state')
    const nativeStateRoot = path.join(root, 'native')
    const wsDir = path.join(stateRoot, 'plugins', 'clawtalk')
    await mkdir(wsDir, { recursive: true })
    await mkdir(path.join(nativeStateRoot, 'plugins', 'clawtalk'), { recursive: true })
    await writeFile(path.join(wsDir, 'ws.log'), [
      '2026-06-30T08:05:00.000Z <<< {"event":"sms.received","body":"hello secret-zeta"}',
      '2026-06-30T08:06:00.000Z >>> {"event":"sms.reply.sent","reply":"done"}',
      '2026-06-30T08:07:00.000Z --- heartbeat',
      '',
    ].join('\n'))
    const { service } = createService({ stateRoot, nativeStateRoot })

    const entries = await service.readExternalChannelActivityEntries(10)

    assert.equal(entries.length, 2)
    assert.deepEqual(entries.map((entry) => entry.direction), ['outbound', 'inbound'])
    assert.equal(entries.every((entry) => entry.stream === 'channel' && entry.channel === 'clawtalk'), true)
    assert.match(entries[1]?.message ?? '', /SMS received: hello \[redacted]/)
    assert.doesNotMatch(entries[1]?.message ?? '', /secret-zeta/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('activity helpers filter current-start entries, dedupe noisy rows, and expose plugin ids', () => {
  const { service } = createService({
    startedAt: '2026-06-30T08:00:00.000Z',
    clearedAtMs: Date.parse('2026-06-30T08:02:00.000Z'),
  })
  const entries: GatewayLogEntry[] = [
    {
      id: 1,
      timestamp: '2026-06-30T07:59:00.000Z',
      stream: 'gateway',
      message: 'message processed: channel=telegram inbound',
      channel: 'telegram',
      direction: 'inbound',
    },
    {
      id: 2,
      timestamp: '2026-06-30T08:03:00.000Z',
      stream: 'channel',
      message: 'message processed: channel=telegram inbound',
      channel: 'telegram',
      direction: 'inbound',
      source: 'gateway.log',
    },
    {
      id: 3,
      timestamp: '2026-06-30T08:03:01.000Z',
      stream: 'channel',
      message: 'message processed: channel=telegram inbound',
      channel: 'telegram',
      direction: 'inbound',
      source: 'gateway.log',
    },
    {
      id: 4,
      timestamp: '2026-06-30T08:04:00.000Z',
      stream: 'channel',
      message: 'SMS reply sent',
      channel: 'sms',
      direction: 'outbound',
      source: 'gateway.log',
    },
  ]

  const sinceStart = service.gatewayLogEntriesSinceCurrentStart(entries)
  const deduped = service.dedupeGatewayLogEntries(sinceStart)
  const summary = service.summarizeGatewayActivity(deduped)
  const pluginIds = service.runtimeLoadedPluginIdsFromGatewayLogs([
    {
      id: 5,
      timestamp: '2026-06-30T08:05:00.000Z',
      stream: 'stdout',
      message: 'http server listening (3 plugins: clawtalk, telegram, bad id!)',
    },
  ])

  assert.deepEqual(sinceStart.map((entry) => entry.id), [2, 3, 4])
  assert.deepEqual(deduped.map((entry) => entry.id), [4, 3])
  assert.equal(summary.active, true)
  assert.equal(summary.inboundCount, 1)
  assert.equal(summary.outboundCount, 1)
  assert.equal(summary.sourcePath, 'gateway.log')
  assert.deepEqual(Array.from(pluginIds), ['clawtalk', 'telegram'])
})
