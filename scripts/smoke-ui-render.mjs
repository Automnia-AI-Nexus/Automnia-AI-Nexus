import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const repoRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)))
const distDir = path.resolve(process.env.AUTOMNIA_UI_SMOKE_DIST_DIR || path.join(repoRoot, 'dist'))
const outputDir = path.resolve(process.env.AUTOMNIA_UI_SMOKE_OUTPUT_DIR || path.join(repoRoot, 'output', 'playwright'))
const tmpDir = path.join(repoRoot, '.tmp')
// Concurrent smoke runs must not overwrite each other's preload and fixture URL.
const runnerAppDir = path.join(tmpDir, `ui-smoke-electron-app-${process.pid}`)
const runnerPath = path.join(runnerAppDir, 'main.cjs')
const runnerPreloadPath = path.join(runnerAppDir, 'preload.cjs')
const electronPath = require('electron')
const uiSmokeLaunchToken = 'ui-smoke-launch-token'
const uiSmokeSessionToken = 'ui-smoke-session-token'

const mimeTypes = new Map([
  ['.css', 'text/css; charset=utf-8'],
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
  ['.webp', 'image/webp'],
  ['.woff2', 'font/woff2'],
])

function sendJson(response, status, payload) {
  response.writeHead(status, {
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json; charset=utf-8',
  })
  response.end(JSON.stringify(payload))
}

function assertBuildExists() {
  if (!existsSync(path.join(distDir, 'index.html'))) {
    throw new Error('Missing dist/index.html. Run npm run build:client before npm run smoke:ui.')
  }
}

function uiSmokeRuntimeStatus() {
  const now = new Date().toISOString()
  const earlier = new Date(Date.now() - 60000).toISOString()
  const gatewayActivityEvents = Array.from({ length: 24 }, (_, index) => ({
    id: 1000 + index,
    timestamp: new Date(Date.now() - index * 1000).toISOString(),
    channel: index % 2 ? 'telegram' : 'discord',
    direction: index % 3 === 0 ? 'inbound' : index % 3 === 1 ? 'outbound' : 'system',
    message: `UI smoke Gateway activity ${index + 1}`,
    level: 'info',
    source: 'ui-smoke',
    agentId: `smoke-agent-${(index % 4) + 1}`,
  }))
  const cronJobs = Array.from({ length: 20 }, (_, index) => ({
    id: `ui-smoke-job-${index + 1}`,
    name: `UI smoke automated job ${index + 1}`,
    agent: `smoke-agent-${(index % 4) + 1}`,
    every: '15m',
    durationMinutes: 60,
    message: `Run bounded Gateway smoke job ${index + 1}.`,
    cronId: `ui-smoke-cron-${index + 1}`,
    startedAt: earlier,
    nextRunAt: new Date(Date.now() + (index + 1) * 60000).toISOString(),
    source: 'openclaw',
    status: 'active',
  }))
  const doctorRun = {
    id: 'ui-smoke-doctor-run',
    startedAt: earlier,
    endedAt: now,
    ok: false,
    summary: 'Doctor completed with 1 warning.',
    checks: [
      {
        id: 'openclaw-doctor-lint',
        label: 'OpenClaw Doctor lint',
        ok: false,
        severity: 'warning',
        evidence: '1 warning/error finding: warning plugin core/doctor/plugin-config (plugins.entries.sms.config): stale plugin config remains.',
        repairAction: 'Run OpenClaw Doctor repair or inspect plugin config.',
        findings: [
          {
            checkId: 'core/doctor/plugin-config',
            category: 'plugin',
            severity: 'warning',
            message: 'stale plugin config remains.',
            path: 'plugins.entries.sms.config',
            fixHint: 'Run openclaw doctor --fix to quarantine invalid plugin config.',
            guidedAction: {
              kind: 'plugin_inspect',
              label: 'Inspect sms plugin',
              detail: 'Use manifest/dependency diagnostics before changing plugin config; run Doctor repair only for stale config or dependency recovery findings.',
              command: ['openclaw', 'plugins', 'inspect', 'sms', '--json'],
              surface: 'plugins',
              allowsDoctorRepair: true,
            },
          },
        ],
      },
    ],
  }
  return {
    ok: true,
    generatedAt: now,
    runtime: {
      ok: true,
      current: 'ui-smoke',
      expected: 'ui-smoke',
      embedded: true,
      bin: 'ui-smoke-openclaw',
      node: process.execPath,
      severity: 'info',
      message: 'UI smoke runtime stub is healthy.',
    },
    gateway: {
      state: 'running',
      healthy: true,
      processRunning: true,
      pid: 4242,
      port: 58288,
      restartCount: 0,
      restartScheduled: false,
      ensureInFlight: false,
      lastStartedAt: now,
      lastHealthyAt: now,
      lastExitAt: null,
      lastExitCode: null,
      lastRestartAt: now,
      lastRestartReason: 'ui smoke gateway restart',
      lastRestartOutcome: 'succeeded',
      recentRestarts: [
        { at: now, eventAt: now, reason: 'ui smoke gateway restart', outcome: 'succeeded' },
        { at: earlier, eventAt: earlier, reason: 'ui smoke gateway failed restart', outcome: 'failed' },
      ],
      restartDiagnostics: {
        severity: 'warning',
        needsAttention: true,
        summary: '1 recent restart failure; active work 2, queued 1; latest stability warning: ui smoke queue pressure',
        recentAttempts: 2,
        recentFailures: 1,
        failureStreak: 0,
        latestOutcome: 'succeeded',
        latestReason: 'ui smoke gateway restart',
        latestAt: now,
        activeWork: 2,
        queuedWork: 1,
        repairAction: 'Inspect active Gateway work before forcing a restart.',
      },
      uptimeMs: 120000,
      logs: [
        { id: 1, timestamp: now, stream: 'gateway', message: 'UI smoke gateway ready.', level: 'info', source: 'ui-smoke' },
      ],
      activity: {
        active: true,
        lastEventAt: now,
        sourcePath: 'ui-smoke',
        inboundCount: 8,
        outboundCount: 8,
        systemCount: 8,
        events: gatewayActivityEvents,
      },
      stability: {
        available: true,
        source: 'diagnostics.stability',
        generatedAt: now,
        count: 1,
        dropped: 0,
        lastSeq: 1,
        summary: {
          byType: { ready: 1 },
          active: 0,
          waiting: 0,
          queued: 0,
          maxQueueDepth: 0,
          warningCount: 0,
          latestEventType: 'ready',
          latestEventAt: now,
          recentWarnings: [],
        },
        events: [],
      },
      chat: {
        activeRuns: 0,
        activeObservers: 0,
        oldestRunAgeMs: 0,
        oldestObserverAgeMs: 0,
      },
    },
    sessions: [],
    activeRuns: [],
    recentRuns: [],
    plugins: {
      enabledCount: 0,
      totalCount: 0,
      all: [],
      enabled: [],
      communication: [],
      cache: { source: 'ui-smoke', refreshedAt: Date.now(), refreshing: false },
    },
    shifts: {
      activeCount: cronJobs.length,
      active: cronJobs,
    },
    missions: {
      activeCount: 0,
      active: [],
    },
    diagnostics: {
      doctor: {
        lastRun: doctorRun,
        recent: [doctorRun],
        warningCount: 1,
        errorCount: 0,
        lastRunAt: now,
      },
    },
  }
}

function isInside(parent, candidate) {
  const relative = path.relative(parent, candidate)
  return Boolean(relative) && !relative.startsWith('..') && !path.isAbsolute(relative)
}

async function fileForRequest(requestUrl) {
  const url = new URL(requestUrl || '/', 'http://127.0.0.1')
  const rawPath = decodeURIComponent(url.pathname)
  const normalizedPath = rawPath === '/' ? '/index.html' : rawPath
  const candidate = path.normalize(path.join(distDir, normalizedPath))

  if (!isInside(distDir, candidate) && candidate !== path.join(distDir, 'index.html')) {
    return { status: 403, filePath: null }
  }

  if (existsSync(candidate) && (await stat(candidate)).isFile()) {
    return { status: 200, filePath: candidate }
  }

  if (!path.extname(candidate)) {
    return { status: 200, filePath: path.join(distDir, 'index.html') }
  }

  return { status: 404, filePath: null }
}

async function readRequestBody(request) {
  const chunks = []
  for await (const chunk of request) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks).toString('utf8')
}

function startStaticServer() {
  let gatewayFixtureJobs = uiSmokeRuntimeStatus().shifts.active
  const gatewayFixtureEdits = []
  const gatewayHistory = Array.from({ length: 150 }, (_, index) => ({
    id: 9000 + index,
    timestamp: new Date(Date.now() - index * 90_000).toISOString(),
    stream: 'channel',
    channel: index % 3 === 2 ? 'discord' : 'telegram',
    direction: index % 2 ? 'outbound' : 'inbound',
    message: index === 0 ? 'Your morning briefing is ready. Revenue is up 12% this week, all scheduled checks passed, and there are three items waiting for review.\n\nOpen the workspace report for the full breakdown.' : index === 1 ? 'telegram sendRichMessage ok chat=[redacted] message=4956' : index === 65 ? 'Quarterly revenue report: the archived update is ready for review.' : ['Please summarize today’s priority updates.', 'The scheduled workspace health check finished successfully.', 'The report has been saved and shared with your connected channel.', 'Inbox review completed. No urgent items need attention.'][index % 4],
  }))
  let responsiveGatewayState = 'running'
  let responsiveGatewayReadyAt = null
  let approvalPending = process.env.AUTOMNIA_UI_APPROVAL_FIXTURE === '1'
  const approvalRace = process.env.AUTOMNIA_UI_APPROVAL_RACE_FIXTURE === '1'
  let approvalPollCount = 0
  let heldApprovalPoll = null
  let staleApprovalPollReleased = false
  let approvalFailureRemaining = process.env.AUTOMNIA_UI_APPROVAL_RACE_FAILURE === '1'
  const agentTurnStreamStats = { opened: 0, closed: 0 }
  const chatModelMenuFixture = process.env.AUTOMNIA_UI_CHAT_MODEL_MENU_FIXTURE === '1'
  const chatModelAgents = [
    { id: 'chat-model-openai', name: 'OpenAI Fixture', isDefault: true, model: { primary: 'openai/gpt-6.2-sol', fallbacks: ['openai/gpt-6.2-astra'] } },
    { id: 'hn-researcher', name: 'Gemini Fixture', model: { primary: 'google/gemini-4-hydrogen', fallbacks: [] } },
  ]
  const initialChatModel = structuredClone(chatModelAgents[0].model)
  let chatModelMenuTurn = null
  let activityFixtureStream = null
  const runtimeMonitorClearStats = { calls: 0, failures: 0, failNext: false }
  const gatewayRestartStats = { calls: 0 }
  const server = createServer(async (request, response) => {
    try {
      const requestUrl = new URL(request.url || '/', 'http://127.0.0.1')
      const requestPath = requestUrl.pathname
      if (process.env.AUTOMNIA_UI_PACKAGE_FIXTURE === '1' && requestPath.startsWith('/api/party/resources/')) {
        const documents = { 'SOUL.md': 'Check assumptions.', 'AGENTS.md': 'Review the launch plan.' }
        const file = requestPath.split('/')[5]
        sendJson(response, 200, requestUrl.searchParams.has('package') ? { documents, skills: [] }
          : file ? { file, content: documents[file], revision: 'fixture' } : { files: Object.keys(documents) })
        return
      }
      if (process.env.AUTOMNIA_UI_CHAT_HISTORY === '1') {
        if (requestPath === '/api/openclaw/chat-title') {
          const { subject } = JSON.parse(await readRequestBody(request))
          ;(agentTurnStreamStats.titles ??= []).push(subject)
          return sendJson(response, 200, { ok: true, data: { title: /^review the launch budget$/i.test(subject) ? 'Check the launch budget' : subject } })
        }
        if (requestPath === '/api/openclaw/agent-turn/sessions/clear') return sendJson(response, 200, { ok: true })
        if (requestPath === '/api/missions/start') {
          agentTurnStreamStats.scheduled = JSON.parse(await readRequestBody(request)).party
          return sendJson(response, 409, { error: 'Fixture captured schedule' })
        }
      }
      if (requestPath === '/api/workboard/tasks' && request.method === 'GET') {
        const fixtureTask = { description: '', status: 'open', missionId: null, assignedAgentId: 'fixture-agent', leaseOwnerAgentId: null, leaseExpiresAt: null, lastHeartbeatAt: null, claimedFiles: [], comments: [], createdAt: '', updatedAt: '' }
        const tasks = [{ ...fixtureTask, id: 'ui-smoke-task', title: 'Review accessibility', dependsOn: [] }, { ...fixtureTask, id: 'ui-smoke-dependent', title: 'Ship improvements', dependsOn: ['ui-smoke-task'] }]
        if (process.env.AUTOMNIA_UI_SMOKE_MANY_TASKS === '1') tasks.push(...Array.from({ length: 120 }, (_, index) => ({ ...fixtureTask, id: `ui-many-${index}`, title: `Fixture task ${String(index).padStart(3, '0')}`, dependsOn: [] })))
        sendJson(response, 200, { tasks })
        return
      }
      if (process.env.AUTOMNIA_UI_ACTIVITY_FIXTURE === '1' && requestPath === '/api/ui-smoke/activity-progress') {
        if (!activityFixtureStream || activityFixtureStream.destroyed || activityFixtureStream.writableEnded) {
          sendJson(response, 503, { ok: false })
          return
        }
        const status = requestUrl.searchParams.get('status')
        const name = (requestUrl.searchParams.get('name') || 'Agent').slice(0, 100)
        const text = status === 'second'
          ? 'is checking the completed changes carefully.'
          : status === 'prefix'
            ? `${name}-backed review is running.`
            : status === 'name-only'
              ? name
              : 'is reviewing the requested changes carefully.'
        activityFixtureStream.write(`event: progress\ndata: ${JSON.stringify({ transport: 'gateway-chat', text, agent: 'hn-commander', runId: 'ui-smoke-run', liveTokens: true })}\n\n`)
        sendJson(response, 200, { ok: true })
        return
      }
      if ((process.env.AUTOMNIA_UI_ACTIVITY_FIXTURE === '1' || process.env.AUTOMNIA_UI_AGENTS_REFINEMENT === '1') && requestPath === '/api/ui-smoke/activity-finish') {
        if (!activityFixtureStream || activityFixtureStream.destroyed || activityFixtureStream.writableEnded) {
          sendJson(response, 503, { ok: false })
          return
        }
        const stream = activityFixtureStream
        activityFixtureStream = null
        stream.end('event: final\ndata: {"ok":true,"reply":"Fixture completed.","code":0,"streaming":{"transport":"gateway-chat","liveTokens":true}}\n\n')
        sendJson(response, 200, { ok: true })
        return
      }
      if (process.env.AUTOMNIA_UI_RESPONSE_POLISH === '1' && requestPath === '/api/ui-smoke/response-polish') {
        if (!activityFixtureStream || activityFixtureStream.destroyed || activityFixtureStream.writableEnded) {
          sendJson(response, 503, { ok: false })
          return
        }
        const stream = activityFixtureStream
        const phase = requestUrl.searchParams.get('phase')
        const longValue = 'readable code '.repeat(12).trimEnd()
        const patch = ['--- a/src/client.ts', '+++ b/src/client.ts', '@@ -8,2 +8,2 @@', ' const enabled = true', '-const title = "Draft"', `+const title = "${longValue}"`].join('\n')
        const answer = process.env.AUTOMNIA_UI_RICH_CHAT === '1'
          ? '## Review\n\n- [x] Checked assets\n- [ ] Awaiting approval\n\n> [!NOTE]\n> Kept the original file.\n\n![Fixture image](./fixtures/sample.png)\n\n[Preview audio](https://example.com/sample.mp3)'
          : process.env.AUTOMNIA_UI_CHAT_REFERENCE_FIXTURE === '1'
          ? 'The layout and response flow are ready.\n\n- Progress and tool calls stay in conversation order.\n- Command output opens beneath the selected step.\n- Completed work stays in the activity history.\n\nThe checks passed. You can inspect the command and file change above.'
          : `Updated the client title. ✅${' The change is scoped to the title.'.repeat(22)}\n\n\`\`\`diff\n-old title\n+new title\n\`\`\``
        const write = (event, payload) => stream.write(`event: ${event}\ndata: ${JSON.stringify({ transport: 'gateway-chat', runId: 'ui-smoke-run', liveTokens: true, ...payload })}\n\n`)
        if (phase === 'tools') {
          if (process.env.AUTOMNIA_UI_CHAT_REFERENCE_FIXTURE === '1') write('commentary', { itemId: 'reference-intro', text: 'I’m checking the layout and response flow, then I’ll verify the result.' })
          write('status', { message: 'Executing command: npm run lint', activityType: 'command.started', toolId: 'lint', toolName: 'exec', command: 'npm run lint', toolInput: JSON.stringify({ command: 'npm run lint' }) })
          write('status', { message: 'Editing src/client.ts', activityType: 'file.patching', toolId: 'edit', toolName: 'apply_patch', toolInput: JSON.stringify({ patch }) })
        } else if (phase === 'delta') {
          write('status', { message: 'Lint finished', activityType: 'command.finished', toolId: 'lint', toolName: 'exec', state: 'completed', toolOutput: JSON.stringify({ status: 'Lint passed', warnings: 0 }) })
          write('status', { message: 'Edit finished', activityType: 'tool.finished', toolId: 'edit', toolName: 'apply_patch', state: 'completed' })
          write('delta', { text: 'Updated the client title. ✅' })
        } else if (phase === 'final') {
          write('final', { ok: true, code: 0, reply: answer, streaming: { transport: 'gateway-chat', liveTokens: true } })
          activityFixtureStream = null
          stream.end()
        }
        sendJson(response, 200, { ok: true })
        return
      }
      if (process.env.AUTOMNIA_UI_APPROVAL_FIXTURE === '1' && requestPath === '/api/ui-smoke/approval-reset') {
        approvalPending = true
        approvalPollCount = 0
        heldApprovalPoll = null
        staleApprovalPollReleased = false
        approvalFailureRemaining = process.env.AUTOMNIA_UI_APPROVAL_RACE_FAILURE === '1'
        sendJson(response, 200, { ok: true })
        return
      }
      if (process.env.AUTOMNIA_UI_APPROVAL_FIXTURE === '1' && requestPath === '/api/tool-approvals') {
        approvalPollCount += 1
        const pending = approvalPending
          ? [{ id: 'fixture-approval', expiresAtMs: Date.now() + 60000, request: { agentId: 'smoke-agent-1', command: approvalRace ? 'first fixture command' : 'fixture command' } }]
          : []
        if (approvalRace) pending.push({ id: 'fixture-approval-next', expiresAtMs: Date.now() + 60000, request: { agentId: 'smoke-agent-1', command: 'second fixture command' } })
        if (approvalRace && approvalPollCount === 2 && approvalPending) {
          heldApprovalPoll = { response, pending }
          return
        }
        sendJson(response, 200, { pending })
        return
      }
      if (approvalRace && requestPath === '/api/ui-smoke/approval-race') {
        sendJson(response, 200, { held: Boolean(heldApprovalPoll), released: staleApprovalPollReleased })
        return
      }
      if (process.env.AUTOMNIA_UI_APPROVAL_FIXTURE === '1' && requestPath === '/api/tool-approvals/fixture-approval/resolve') {
        const fail = approvalFailureRemaining
        approvalFailureRemaining = false
        if (!fail) approvalPending = false
        sendJson(response, fail ? 503 : 200, fail ? { ok: false, error: { message: 'Approval could not be saved.' } } : { ok: true })
        if (heldApprovalPoll) {
          const held = heldApprovalPoll
          heldApprovalPoll = null
          setTimeout(() => {
            if (held.response.destroyed || held.response.writableEnded) return
            sendJson(held.response, 200, { pending: held.pending })
            staleApprovalPollReleased = true
          }, 300)
        }
        return
      }
      if (requestPath === '/api/auth/login') {
        sendJson(response, 200, { token: uiSmokeSessionToken })
        return
      }
      if (requestPath === '/api/auth/status') {
        const authorization = request.headers.authorization || ''
        sendJson(response, 200, {
          authenticated: authorization === `Bearer ${uiSmokeSessionToken}` || authorization === `Bearer ${uiSmokeLaunchToken}`,
        })
        return
      }
      if (requestPath === '/api/license/status') {
        sendJson(response, 200, {
          active: true,
          email: 'ui-smoke@example.com',
          tier: 'pro',
          mode: chatModelMenuFixture ? 'byok' : 'hosted_credits',
          byokAllowed: true,
          subscriptionStatus: 'active',
          usagePriority: chatModelMenuFixture ? 'byok_only' : 'automnia_first',
          creditBalance: 1000,
          ...(process.env.AUTOMNIA_UI_CHAT_HISTORY === '1' && { billingUnitVersion: 2, creditUsageBaseline: 2000 }),
          creditBalanceUpdatedAt: new Date().toISOString(),
          activatedAt: new Date().toISOString(),
          verifiedAt: new Date().toISOString(),
        })
        return
      }
      if (requestPath === '/api/missions/projection') {
        sendJson(response, 200, { missions: [], reports: [], feed: [] })
        return
      }
      if (requestPath === '/api/party/overview') {
        sendJson(response, 200, { party: chatModelMenuFixture ? chatModelAgents : [] })
        return
      }
      if (chatModelMenuFixture && requestPath === '/api/ui-smoke/reset-model' && request.method === 'POST') {
        chatModelAgents[0].model = structuredClone(initialChatModel)
        chatModelMenuTurn = null
        sendJson(response, 200, { ok: true })
        return
      }
      if (chatModelMenuFixture && requestPath === '/api/models/available') {
        const models = [
          ['openai/gpt-6.2-sol', 'openai', 'GPT-6.2 Sol'],
          ['openai/gpt-6.2-astra', 'openai', 'GPT-6.2 Astra'],
          ['google/gemini-4-hydrogen', 'google', 'Gemini 4 Hydrogen'],
          ['google/gemini-4-carbon', 'google', 'Gemini 4 Carbon'],
        ].map(([id, provider, name]) => ({ id, provider, name, alias: name }))
        sendJson(response, 200, { models })
        return
      }
      const chatModelAgent = chatModelMenuFixture && chatModelAgents.find((agent) => requestPath === `/api/party/agent/${agent.id}/model`)
      if (chatModelAgent && request.method === 'POST') {
        chatModelAgent.model = JSON.parse(await readRequestBody(request))
        sendJson(response, 200, { ok: true, model: chatModelAgent.model })
        return
      }
      if (chatModelMenuFixture && requestPath === '/api/ui-smoke/chat-model-menu') {
        sendJson(response, 200, { turn: chatModelMenuTurn, model: chatModelAgents[0].model })
        return
      }
      if (requestPath === '/api/openclaw/runtime/status' || requestPath === '/api/openclaw/runtime/summary') {
        const status = uiSmokeRuntimeStatus()
        if (process.env.AUTOMNIA_UI_RESPONSIVE_CHAT_FIXTURE === '1') {
          status.gateway.state = responsiveGatewayState
          status.gateway.healthy = responsiveGatewayState === 'running'
          status.gateway.restartScheduled = responsiveGatewayState === 'restarting'
          if (responsiveGatewayReadyAt) {
            status.gateway.readiness = { reachable: true, coreReady: true, ready: true, failing: [] }
            status.gateway.startup = { timeline: [{ phase: 'healthy', status: 'completed', timestamp: responsiveGatewayReadyAt, elapsedMs: 23000 }] }
          }
        }
        sendJson(response, 200, status)
        return
      }
      if (requestPath === '/api/doctor/run' && request.method === 'POST') {
        sendJson(response, 200, { ok: true, data: uiSmokeRuntimeStatus().diagnostics.doctor.lastRun })
        return
      }
      if (process.env.AUTOMNIA_UI_RESPONSIVE_CHAT_FIXTURE === '1' && requestPath === '/api/ui-smoke/responsive-gateway') {
        const state = requestUrl.searchParams.get('state')
        if (['running', 'starting', 'restarting', 'stopped'].includes(state)) {
          responsiveGatewayState = state
          responsiveGatewayReadyAt = state === 'running' ? new Date().toISOString() : null
        }
        sendJson(response, 200, { state: responsiveGatewayState })
        return
      }
      if (requestPath === '/api/openclaw/runtime/activity') {
        const scope = requestUrl.searchParams.get('scope')
        if (scope === 'work') {
          const registry = process.env.AUTOMNIA_UI_AGENTS_REFINEMENT === '1'
          sendJson(response, 200, {
            working: registry ? [
              { agentId: 'hn-architect', channel: 'telegram', label: 'Running git status' },
              { agentId: 'hn-coordinator', channel: 'cron', label: 'Using read' },
              { agentId: 'hn-crypto-lead', channel: 'slack', label: 'Thinking' },
            ] : [],
            runningCronAgents: registry ? ['hn-coordinator'] : [],
          })
          return
        }
        let entries = scope === 'channels' ? gatewayHistory : uiSmokeRuntimeStatus().gateway.logs
        for (const field of ['channel', 'direction']) { const value = requestUrl.searchParams.get(field); if (value) entries = entries.filter(entry => entry[field] === value) }
        const query = requestUrl.searchParams.get('query')?.toLowerCase()
        if (query) entries = entries.filter(entry => entry.message.toLowerCase().includes(query))
        const limit = Math.max(1, Math.min(100, Number(requestUrl.searchParams.get('limit')) || 48))
        const offset = Number((requestUrl.searchParams.get('before') || 's:0').slice(2)) || 0
        const working = chatModelMenuFixture && scope === 'channels' && !offset ? [
          { run: 'tg1', channel: 'telegram', agentId: 'chat-model-openai', label: 'Running git status', updatedAt: Date.now(), tools: ['Using read', 'Running git status'] },
          { run: 'sl1', channel: 'slack', agentId: 'chat-model-gemini', label: 'Thinking', updatedAt: Date.now(), tools: [] },
        ] : []
        sendJson(response, 200, { generatedAt: new Date().toISOString(), storage: 'durable-ledger', working, entries: entries.slice(offset, offset + limit), nextCursor: entries.length > offset + limit ? `s:${offset + limit}` : null })
        return
      }
      if (requestPath === '/api/ui-smoke/gateway-workspace-reset') {
        gatewayFixtureJobs = uiSmokeRuntimeStatus().shifts.active
        gatewayFixtureEdits.length = 0
        sendJson(response, 200, { ok: true })
        return
      }
      if (requestPath === '/api/ui-smoke/gateway-workspace-edits') {
        sendJson(response, 200, { edits: gatewayFixtureEdits })
        return
      }
      if (requestPath === '/api/shifts/update' && request.method === 'POST') {
        const patch = JSON.parse(await readRequestBody(request))
        gatewayFixtureEdits.push(patch)
        const job = gatewayFixtureJobs.find(entry => entry.id === patch.shiftId)
        if (job && patch.scheduleKind === 'at') job.nextRunAt = patch.schedule
        if (job) { for (const field of ['name', 'message', 'timezone', 'scheduleKind']) if (patch[field] !== undefined) job[field] = patch[field]; if (patch.schedule !== undefined) { job.every = patch.schedule; job.scheduleLabel = patch.schedule } }
        sendJson(response, 200, { shiftId: patch.shiftId, cronId: job?.cronId, shift: job || null })
        return
      }
      if (requestPath === '/api/shifts/start' && request.method === 'POST') {
        const input = JSON.parse(await readRequestBody(request))
        if (!input.calendar || !input.agent || !input.idempotencyKey || !input.timezone || input.message.length < 5) {
          sendJson(response, 400, { error: 'Invalid calendar task' })
          return
        }
        const job = {
          ...input, id: input.idempotencyKey, cronId: 'cron-' + input.idempotencyKey, every: input.schedule, scheduleLabel: input.schedule,
          source: 'control-center', status: 'active', startedAt: new Date().toISOString(), durationMinutes: 0, endsAt: null,
          nextRunAt: input.scheduleKind === 'at' ? input.schedule : new Date(Date.now() + 3600000).toISOString(),
        }
        gatewayFixtureJobs.push(job)
        sendJson(response, 200, { shift: job })
        return
      }
      if (process.env.AUTOMNIA_UI_RICH_CHAT === '1' && requestPath === '/api/files/agent-artifact/preview') {
        const bytes = readFileSync(path.join(distDir, 'brand', 'automnia-ai-nexus-logo-transparent-cropped.png'))
        response.writeHead(200, { 'Content-Type': 'image/png' })
        response.end(bytes)
        return
      }
      if (process.env.AUTOMNIA_UI_RICH_CHAT === '1' && requestPath === '/api/plugins/search') {
        sendJson(response, 200, { results: requestUrl.searchParams.get('q') === 'calendar'
          ? [{ id: 'demo-calendar', installSpec: 'clawhub:demo-calendar', name: 'Calendar fixture', source: 'clawhub', installed: false }] : [] })
        return
      }
      if (process.env.AUTOMNIA_UI_RICH_CHAT === '1' && requestPath === '/api/plugins') {
        sendJson(response, 200, { plugins: [{
          id: 'fixture-tools', name: 'Fixture tools', description: 'Tools for the desktop fixture.', distribution: 'installed', installed: true,
          origin: 'npm', status: 'loaded', enabled: true, configuredEnabled: true, runtimeLoaded: true, category: 'tools',
          commands: ['fixture'], providers: [], channels: [], missingDependencies: [], configFields: [], guidance: [],
          needsSetup: false, restartRequired: false, capabilities: { toggle: true, update: true, inspect: true, configure: true },
        }] })
        return
      }
      if (requestPath === '/api/shifts/run' && request.method === 'POST') {
        const body = JSON.parse(await readRequestBody(request))
        sendJson(response, 200, { shiftId: body.shiftId, status: 'completed' })
        return
      }
      if (requestPath === '/api/shifts/runs') {
        const known = gatewayFixtureJobs.some(job => job.cronId === requestUrl.searchParams.get('cronId'))
        sendJson(response, 200, known ? [{ runAtMs: Date.now() - 60_000, status: 'ok', durationMs: 2400, deliveryStatus: 'delivered', error: '' }] : [])
        return
      }
      if (requestPath === '/api/shifts/stop' && request.method === 'POST') {
        const body = JSON.parse(await readRequestBody(request))
        gatewayFixtureJobs = gatewayFixtureJobs.filter(entry => entry.id !== body.shiftId)
        sendJson(response, 200, { shiftId: body.shiftId })
        return
      }
      if (requestPath === '/api/shifts') {
        sendJson(response, 200, { shifts: gatewayFixtureJobs })
        return
      }
      if (requestPath === '/api/shifts/defaults') {
        sendJson(response, 200, {
          defaults: {
            every: '15m',
            durationMinutes: 60,
            message: 'UI smoke heartbeat.',
            thinking: 'off',
            timeoutSeconds: 720,
          },
        })
        return
      }
      if (requestPath === '/api/openclaw/clawtalk-console/stream') {
        response.writeHead(200, {
          'Cache-Control': 'no-store',
          'Content-Type': 'text/event-stream; charset=utf-8',
        })
        if (process.env.AUTOMNIA_UI_CLAWTALK_FAILURE_FIXTURE === '1') {
          const common = { source: 'clawtalk', clawTalkRunId: 'ui-smoke-partial-failure', agentId: 'hn-commander', prompt: 'Interrupted ClawTalk response' }
          const events = [
            { ...common, id: 'ui-claw-delta', event: 'delta', text: 'A useful partial answer.' },
            { ...common, id: 'ui-claw-error', event: 'error', message: 'The connection was interrupted.' },
            { ...common, id: 'ui-claw-final', event: 'final', ok: false, reply: 'The connection was interrupted.' },
          ]
          response.end(events.map((event) => `event: ${event.event}\ndata: ${JSON.stringify(event)}\n\n`).join(''))
          return
        }
        response.end('event: ui-smoke\ndata: {}\n\n')
        return
      }
      if (requestPath === '/api/ui-smoke/agent-turn-stream-stats') {
        sendJson(response, 200, agentTurnStreamStats)
        return
      }
      if (requestPath === '/api/ui-smoke/runtime-monitor-clear-stats') {
        sendJson(response, 200, runtimeMonitorClearStats)
        return
      }
      if (requestPath === '/api/ui-smoke/gateway-restart-stats') {
        sendJson(response, 200, gatewayRestartStats)
        return
      }
      if (requestPath === '/api/ui-smoke/runtime-monitor-clear-mode') {
        runtimeMonitorClearStats.failNext = requestUrl.searchParams.get('mode') === 'fail'
        sendJson(response, 200, { ok: true, failNext: runtimeMonitorClearStats.failNext })
        return
      }
      if (requestPath === '/api/openclaw/runtime/monitor/clear') {
        if (request.method !== 'POST') {
          sendJson(response, 405, { error: 'method_not_allowed' })
          return
        }
        runtimeMonitorClearStats.calls += 1
        if (runtimeMonitorClearStats.failNext) {
          runtimeMonitorClearStats.failNext = false
          runtimeMonitorClearStats.failures += 1
          sendJson(response, 503, {
            error: 'ui_smoke_monitor_clear_failed',
            detail: 'simulated Clean Slate failure',
          })
          return
        }
        sendJson(response, 200, {
          ok: true,
          clearedAt: new Date().toISOString(),
          cleared: {
            gatewayLogs: 3,
            gatewayLogTailSnapshots: 2,
            recentRuns: 4,
          },
          activeRuns: 1,
          sessionLockCleanup: {
            scanned: 5,
            removed: 1,
            errors: 0,
          },
        })
        return
      }
      if (requestPath === '/api/openclaw/runtime/gateway/restart') {
        if (request.method !== 'POST') {
          sendJson(response, 405, { error: 'method_not_allowed' })
          return
        }
        gatewayRestartStats.calls += 1
        sendJson(response, 200, {
          ok: true,
          restart: {
            restarted: true,
            detail: 'ui smoke gateway restart accepted',
          },
          gateway: {
            healthy: true,
            processRunning: true,
          },
        })
        return
      }
      if (requestPath === '/api/openclaw/agent-turn/stream') {
        const requestBody = await readRequestBody(request)
        if (process.env.AUTOMNIA_UI_CHAT_HISTORY === '1') {
          const { sessionKey, priorWork } = JSON.parse(requestBody)
          ;(agentTurnStreamStats.recall ??= []).push(priorWork || '')
          ;(agentTurnStreamStats.sessions ??= []).push(sessionKey)
          response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' })
          for (const phase of ['started', 'finished']) {
            const step = { message: 'Checking budget', activityType: 'command.' + phase, toolId: 'audit', toolName: 'exec', command: 'private-command' }
            response.write('event: status\ndata: ' + JSON.stringify(step) + '\n\n')
          }
          response.end('event: final\ndata: {"ok":true,"code":0,"reply":"Review complete.","streaming":{"transport":"gateway-chat","liveTokens":true}}\n\n')
          return
        }
        if (process.env.AUTOMNIA_UI_AGENTS_REFINEMENT === '1') agentTurnStreamStats.agent = JSON.parse(requestBody).agent
        if (chatModelMenuFixture) {
          const { agent, thinking } = JSON.parse(requestBody)
          chatModelMenuTurn = { agent, thinking }
        }
        if (process.env.AUTOMNIA_UI_CHAT_TEAM === '1' && /Automnia team sequential/.test(requestBody)) {
          const step = (agentTurnStreamStats.steps || 0) % 3 + 1
          agentTurnStreamStats.steps = step
          const linked = step === 1 || requestBody.includes('Verified stage ' + (step - 1))
          const reply = 'Working in usage…\nPreparing the workspace.\n' + (linked ? 'Verified stage ' : 'Lost handoff ') + step
          response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' })
          response.end('event: final\ndata: ' + JSON.stringify({ ok: true, code: 0, reply, streaming: { transport: 'gateway-chat', liveTokens: true } }) + '\n\n')
          return
        }
        if (/redacted failed command/i.test(requestBody)) {
          const redactedFailure = 'Gateway transport error: simulated Command Console failure. Gateway unavailable while dispatching the command. api_key=[redacted] Authorization=[redacted] [redacted-email] [redacted-phone] %USERPROFILE%\\AppData\\Local\\Automnia\\secret.txt Cookie=[redacted]'
          response.writeHead(200, {
            'Cache-Control': 'no-cache, no-transform',
            'Content-Type': 'text/event-stream; charset=utf-8',
            'X-Accel-Buffering': 'no',
          })
          response.write(': connected\n\n')
          response.write('event: status\ndata: {"transport":"gateway-chat","mode":"progress","label":"OpenClaw session","message":"Command accepted; opening the Gateway-backed OpenClaw session.","agent":"hn-commander","sessionKey":"agent:hn-commander:control-center:redacted-failure","runId":"ui-smoke-redacted-failure","liveTokens":true}\n\n')
          response.write('event: progress\ndata: {"transport":"gateway-chat","text":"Runtime ready; dispatching through Gateway chat.","agent":"hn-commander","sessionKey":"agent:hn-commander:control-center:redacted-failure","runId":"ui-smoke-redacted-failure","liveTokens":true}\n\n')
          response.write(`event: error\ndata: ${JSON.stringify({ message: redactedFailure, failureKind: 'gateway_disconnect', transport: 'gateway-chat', liveTokens: false })}\n\n`)
          response.write(`event: final\ndata: ${JSON.stringify({ ok: false, reply: redactedFailure, stderr: redactedFailure, code: 1, failureKind: 'gateway_disconnect', streaming: { transport: 'gateway-chat', liveTokens: false } })}\n\n`)
          response.end()
          return
        }
        if (/missing provider auth/i.test(requestBody)) {
          response.writeHead(200, {
            'Cache-Control': 'no-cache, no-transform',
            'Content-Type': 'text/event-stream; charset=utf-8',
            'X-Accel-Buffering': 'no',
          })
          response.write(': connected\n\n')
          response.write('event: error\ndata: {"message":"Missing auth for deepseek. Connect this provider before retrying.","failureKind":"auth_missing","transport":"gateway-chat","agent":"hn-commander","modelId":"deepseek/deepseek-v4-pro"}\n\n')
          response.write('event: final\ndata: {"ok":false,"reply":"Missing auth for deepseek. Connect this provider before retrying.","code":401,"failureKind":"auth_missing","provider":"deepseek","modelId":"deepseek/deepseek-v4-pro","streaming":{"transport":"gateway-chat","liveTokens":true,"modelId":"deepseek/deepseek-v4-pro","provider":"deepseek"}}\n\n')
          response.end()
          return
        }
        agentTurnStreamStats.opened += 1
        response.writeHead(200, {
          'Cache-Control': 'no-cache, no-transform',
          'Content-Type': 'text/event-stream; charset=utf-8',
          'X-Accel-Buffering': 'no',
        })
        response.write(': connected\n\n')
        response.write('event: status\ndata: {"transport":"gateway-chat","mode":"progress","label":"OpenClaw session","message":"UI smoke accepted the live chat run.","agent":"hn-commander","sessionKey":"agent:hn-commander:control-center:ui-smoke","runId":"ui-smoke-run","liveTokens":true}\n\n')
        if (process.env.AUTOMNIA_UI_RESPONSIVE_CHAT_FIXTURE === '1') {
          const reply = 'Your compact workspace is ready.\n\n' + 'The conversation stays readable as the window narrows. '.repeat(12)
            + '\n\n```text\n' + 'long-line-'.repeat(24) + '\n```'
          response.write(`event: delta\ndata: ${JSON.stringify({ text: reply })}\n\n`)
          response.end(`event: final\ndata: ${JSON.stringify({ ok: true, code: 0, reply, streaming: { transport: 'gateway-chat', liveTokens: true } })}\n\n`)
          return
        }
        if (chatModelMenuFixture || process.env.AUTOMNIA_UI_AGENT_FINAL_STALL_FIXTURE === '1') {
          response.write('event: delta\ndata: {"text":"Partial answer."}\n\n')
          response.write('event: final\ndata: {"ok":true,"reply":"Complete answer from final.","streaming":{"transport":"gateway-chat","liveTokens":true}}\n\n')
          response.write('event: delta\ndata: {"text":" Late text must be ignored."}\n\n')
        } else if (process.env.AUTOMNIA_UI_AGENTS_REFINEMENT === '1') {
          activityFixtureStream = response
          response.write('event: delta\ndata: {"text":"Private streaming answer"}\n\n')
          response.write('event: progress\ndata: {"text":"Working on the answer","transport":"gateway-chat"}\n\n')
          response.write('event: delta\ndata: {"text":" continued"}\n\n')
        } else if (process.env.AUTOMNIA_UI_ACTIVITY_FIXTURE === '1') activityFixtureStream = response
        else response.write('event: progress\ndata: {"transport":"gateway-chat","text":"UI smoke keeps this run active so the stop control can render. api_key=sk-ui-smoke-secret-123456 +15555550123 user@example.com","agent":"hn-commander","runId":"ui-smoke-run","liveTokens":true}\n\n')
        const keepAlive = setInterval(() => {
          response.write(': keepalive\n\n')
        }, 1000)
        let closed = false
        response.once('close', () => {
          if (closed) return
          closed = true
          agentTurnStreamStats.closed += 1
          if (activityFixtureStream === response) activityFixtureStream = null
          clearInterval(keepAlive)
          response.end()
        })
        return
      }
      if (requestPath === '/api/party/recruit/templates' || requestPath === '/api/party/recruit/templates/academic-geographer') {
        const template = {
          id: 'academic-geographer', slug: 'geographer', name: 'Geographer', emoji: '🗺️',
          division: 'academic', divisionLabel: 'Academic', color: '#059669', relativePath: 'academic/academic-geographer.md',
          description: 'Expert in physical and human geography, climate systems, cartography, and spatial analysis.',
          defaults: { agentId: 'geographer', name: 'Geographer', role: 'Physical and human geography', behaviorProfile: 'researcher', capabilities: { research: true } },
          documents: [{ file: 'IDENTITY.md', content: '# Geographer' }],
        }
        sendJson(response, 200, requestPath.endsWith('/templates') ? {ok:true, templates:[template]} : {ok:true,template})
        return
      }
      if (requestPath.startsWith('/api/')) {
        sendJson(response, 404, {
          error: 'ui_smoke_static_api_stub',
          detail: `${request.method || 'GET'} ${requestPath} is not served by the static UI smoke harness.`,
        })
        return
      }

      const { status, filePath } = await fileForRequest(request.url)
      if (!filePath) {
        response.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' })
        response.end(status === 403 ? 'Forbidden' : 'Not found')
        return
      }

      response.writeHead(200, {
        'Cache-Control': 'no-store',
        'Content-Type': mimeTypes.get(path.extname(filePath)) || 'application/octet-stream',
      })
      createReadStream(filePath).pipe(response)
    } catch (error) {
      response.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
      response.end(error instanceof Error ? error.message : String(error))
    }
  })

  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (!address || typeof address === 'string') {
        reject(new Error('Could not allocate local smoke-test server port.'))
        return
      }
      resolve({ server, url: `http://127.0.0.1:${address.port}` })
    })
  })
}

function writeElectronRunner() {
  mkdirSync(runnerAppDir, { recursive: true })
  mkdirSync(outputDir, { recursive: true })
  writeFileSync(path.join(runnerAppDir, 'package.json'), JSON.stringify({
    name: 'automnia-ui-smoke',
    private: true,
    main: 'main.cjs',
  }, null, 2), 'utf8')
  writeFileSync(runnerPreloadPath, String.raw`
const { contextBridge } = require('electron')

contextBridge.exposeInMainWorld('automniaDesktop', {
  bootstrapControlCenterSession: () => ${JSON.stringify(uiSmokeSessionToken)},
})
`, 'utf8')
  writeFileSync(runnerPath, String.raw`
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const targetUrl = process.env.AUTOMNIA_UI_SMOKE_URL
const outputDir = process.env.AUTOMNIA_UI_SMOKE_OUTPUT_DIR
if (!targetUrl || !outputDir) {
  throw new Error('AUTOMNIA_UI_SMOKE_URL and AUTOMNIA_UI_SMOKE_OUTPUT_DIR are required.')
}
const checks = [
  { label: 'desktop', width: 1440, height: 1000 },
  { label: 'scaled-1080p', width: 1536, height: 816 },
  { label: 'compact-desktop', width: 1280, height: 720 },
  { label: 'wide', width: 2048, height: 1152 },
  { label: 'mobile', width: 390, height: 844 },
]

app.commandLine.appendSwitch('disable-background-timer-throttling')
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('disable-gpu')
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion,HardwareMediaKeyHandling')
app.commandLine.appendSwitch('no-sandbox')
fs.mkdirSync(path.join(outputDir, 'electron-user-data'), { recursive: true })
app.setPath('userData', path.join(outputDir, 'electron-user-data'))

process.on('uncaughtException', (error) => {
  console.error(error && error.stack ? error.stack : String(error))
  app.exit(1)
})
process.on('unhandledRejection', (error) => {
  console.error(error && error.stack ? error.stack : String(error))
  app.exit(1)
})

app.on('window-all-closed', (event) => {
  event.preventDefault()
})

function bitmapStats(image) {
  const bitmap = image.toBitmap()
  let sampled = 0
  let nonBlank = 0
  const step = Math.max(4, Math.floor(bitmap.length / 2000 / 4) * 4)
  for (let index = 0; index < bitmap.length; index += step) {
    const blue = bitmap[index]
    const green = bitmap[index + 1]
    const red = bitmap[index + 2]
    const alpha = bitmap[index + 3]
    sampled += 1
    if (alpha > 0 && (red > 12 || green > 12 || blue > 12)) nonBlank += 1
  }
  return { sampled, nonBlank, nonBlankRatio: sampled ? nonBlank / sampled : 0 }
}

async function inspectLayoutOnly(window, viewport) {
  const inspectChat = [
    '(async () => {',
    '  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))',
    "  for (let i = 0; i < 50 && !document.querySelector('.dy-chat-profile'); i++) await wait(100)",
    "  const active = document.querySelector('#nexus-nav-chat')?.getAttribute('aria-current') === 'page'",
    "  const textarea = document.querySelector('#nexus-workspace-chat .dy-command-textarea')",
    "  const profiles = [...document.querySelectorAll('#nexus-workspace-chat .dy-chat-profile')]",
    "  const avatar = profiles[1]?.querySelector('.dy-chat-profile__avatar')",
    "  const avatarRect = avatar?.getBoundingClientRect()",
    "  const chat = document.querySelector('#nexus-workspace-chat [data-chat-panel=true]')",
    "  const chatRect = chat?.getBoundingClientRect()",
    "  const composerRect = textarea?.getBoundingClientRect()",
    "  const name = profiles[1]?.querySelector('.dy-chat-profile__name')?.getBoundingClientRect()",
    "  const role = profiles[1]?.querySelector('.dy-chat-profile__role')?.getBoundingClientRect()",
    "  const titleClear = Boolean(name && role && name.bottom <= role.top + 1 && !chat.querySelector('.dy-command-console__title'))",
    "  profiles[1]?.click(); await wait(120)",
    "  const selected = profiles[1]?.getAttribute('aria-pressed') === 'true'",
    "  if (textarea) { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(textarea, ''); textarea.dispatchEvent(new Event('input', { bubbles: true })); await wait(150) }",
    "  document.querySelector('.dy-chat-starters button')?.click(); await wait(100)",
    "  const starterFilled = textarea?.value === 'Help me understand '",
    "  const warningOverlays = [...document.querySelectorAll('[role=alert]')].filter(el => el.textContent.includes('Approval controls unavailable')).length",
    "  if (textarea) { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(textarea, 'Keep this draft across navigation'); textarea.dispatchEvent(new Event('input', { bubbles: true })) }",
    "  return { starterFilled, titleClear, warningOverlays, metrics: ['#automnia-main', '#nexus-workspace-chat', '.dy-chat-workspace'].map(sel => { const el=document.querySelector(sel); const r=el?.getBoundingClientRect(); const c=el && getComputedStyle(el); return { sel, top:r?.top, bottom:r?.bottom, height:r?.height, minHeight:c?.minHeight, padding:c?.padding, margin:c?.margin, overflow:c?.overflow } }), chatClass: chat?.className, chatStyle: chat?.getAttribute('style'), chatPosition: chat ? getComputedStyle(chat).position : '', profileRects: profiles.map(p => { const r = p.getBoundingClientRect(); return { x:r.x, y:r.y, w:r.width, h:r.height, display:getComputedStyle(p).display } }), active, profileCount: profiles.length, selected, avatarWidth: avatarRect?.width || 0, avatarHeight: avatarRect?.height || 0, avatarRadius: avatar ? getComputedStyle(avatar).borderRadius : '', chatRect: chatRect && { left: chatRect.left, right: chatRect.right, top: chatRect.top, bottom: chatRect.bottom }, composerRect: composerRect && { top: composerRect.top, bottom: composerRect.bottom }, viewport: { width: innerWidth, height: innerHeight }, shellOverflow: Math.max(0, document.documentElement.scrollWidth - innerWidth) }",
    '})()',
  ].join('\n')
  const chat = await window.webContents.executeJavaScript(inspectChat)
  window.showInactive()
  await new Promise(resolve => setTimeout(resolve, 200))
  fs.writeFileSync(path.join(outputDir, 'chat-' + viewport.label + '.png'), (await window.webContents.capturePage()).toPNG())
  const registry = await window.webContents.executeJavaScript([
    '(async () => {',
    '  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))',
    "  document.querySelector('#nexus-nav-agents')?.click()",
    "  for (let i = 0; i < 50 && !document.querySelector('[data-agent-view-choice]'); i++) await wait(100)",
    "  ;[...document.querySelectorAll('[data-agent-view-choice]')].find(button => button.textContent.trim() === 'Detailed')?.click()",
    '  await wait(300)',
    "  const grid = document.querySelector('[data-agent-grid-mode=grid10]')",
    "  const cards = [...(grid?.querySelectorAll('[data-agent-card=true]') || [])]",
    "  const bounds = cards.map(card => { const rect = card.getBoundingClientRect(); const actions = card.querySelector('.agent-card-actions')?.getBoundingClientRect(); return { width: rect.width, height: rect.height, actionsBottom: actions?.bottom || 0, bottom: rect.bottom } })",
    "  return { grid: Boolean(grid), overflow: grid ? Math.max(0, grid.scrollWidth - grid.clientWidth) : -1, bounds, hasChat: Boolean(document.querySelector('#nexus-workspace-agents [data-chat-panel=true]:not([hidden])')?.closest('.dy-chat-workspace:not([hidden])')) }",
    '})()',
  ].join('\n'))
  await new Promise(resolve => setTimeout(resolve, 200))
  fs.writeFileSync(path.join(outputDir, 'registry-detailed-' + viewport.label + '.png'), (await window.webContents.capturePage()).toPNG())
  const draft = await window.webContents.executeJavaScript([
    '(async () => {',
    "  document.querySelector('#nexus-nav-chat')?.click()",
    '  await new Promise(resolve => setTimeout(resolve, 300))',
    "  return document.querySelector('#nexus-workspace-chat .dy-command-textarea')?.value || ''",
    '})()',
  ].join('\n'))
  const ok = chat.active && chat.profileCount >= 2 && chat.selected && chat.starterFilled && chat.titleClear && chat.warningOverlays === 0 && chat.avatarWidth > 0
    && Math.abs(chat.avatarWidth - chat.avatarHeight) <= 1 && chat.avatarRadius === '50%'
    && chat.shellOverflow <= 1 && chat.chatRect && chat.chatRect.right <= chat.viewport.width + 1
    && chat.chatRect.bottom <= chat.viewport.height + 1
    && chat.composerRect && chat.composerRect.bottom <= chat.viewport.height + 1
    && registry.grid && !registry.hasChat && registry.overflow <= 1 && registry.bounds.length > 0
    && registry.bounds.every(card => card.width > 0 && card.height > 0 && card.actionsBottom <= card.bottom + 1)
    && draft === 'Keep this draft across navigation'
  window.destroy()
  return { label: viewport.label, ok: Boolean(ok), chat, registry, draftPreserved: draft === 'Keep this draft across navigation' }
}

async function inspectActivityNameBoundary(window, viewport) {
  const result = await window.webContents.executeJavaScript([
    '(async () => {',
    '  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))',
    "  document.documentElement.dataset.duiMotion = 'reduced'; window.dispatchEvent(new Event('automnia:ui-settings-applied'))",
    "  document.querySelector('#nexus-nav-chat')?.click(); await wait(500)",
    "  document.querySelectorAll('.dy-chat-profile')[1]?.click(); await wait(300)",
    "  const textarea = document.querySelector('textarea[aria-label=\"Command console message\"]')",
    "  const send = document.querySelector('button[aria-label=\"Send message\"]')",
    "  if (!textarea || !send) return { attempted:false, reason:'missing composer' }",
    "  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(textarea, 'Activity name boundary test')",
    "  textarea.dispatchEvent(new Event('input', { bubbles:true })); await wait(150); send.click()",
    "  for (let i=0; i<60 && !document.querySelector('.dy-work-timeline__announcement'); i++) await wait(100)",
    "  const announcement = document.querySelector('.dy-work-timeline__announcement')",
    "  const name = document.querySelector('.dy-chat-profile[aria-pressed=\"true\"] .dy-chat-profile__name')?.textContent.trim() || ''",
    "  if (!name) return { attempted:false, reason:'activity agent missing' }",
    "  const path = '/api/ui-smoke/activity-progress?name=' + encodeURIComponent(name) + '&status='",
    "  const prefixResponse = await fetch(path + 'prefix', { method:'POST' }); await wait(200)",
    "  const expected = name + '-backed review is running.'",
    "  const prefixText = announcement?.textContent.trim().slice(name.length).trim() || ''",
    "  const prefixPreserved = prefixText === expected && announcement?.textContent.trim() === name + ' ' + expected",
    "  const emptyResponse = await fetch(path + 'name-only', { method:'POST' }); await wait(200)",
    "  const fallbackText = announcement?.textContent.trim().slice(name.length).trim() || ''",
    "  const fallbackVisible = fallbackText === 'is working' && announcement?.textContent.trim() === name + ' is working'",
    '  return { attempted:true, prefixSent:prefixResponse.ok, emptySent:emptyResponse.ok, name, prefixText, prefixPreserved, fallbackText, fallbackVisible }',
    '})()',
  ].join('\n'))
  window.destroy()
  return { label: viewport.label, ok: Boolean(result.attempted && result.prefixSent && result.emptySent && result.prefixPreserved && result.fallbackVisible), activityName: result }
}

async function inspectChatModelMenu(window, viewport) {
  window.webContents.setBackgroundThrottling(false)
  const thinking = await window.webContents.executeJavaScript([
    '(async () => {',
    '  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))',
    '  const waitFor = async find => { for (let i = 0; i < 150; i++) { const result = find(); if (result) return result; await wait(100) } return null }',
    "  const monitor = await waitFor(() => document.querySelector('#nexus-nav-monitor')); monitor?.click()",
    "  const gateway = await waitFor(() => document.querySelector('#monitor-tab-gateway')); gateway?.click()",
    "  const activity = await waitFor(() => document.querySelector('.gw-layout .gw-work-trail summary')); if (!activity) return {ok:false,reason:'No live channel tools'}",
    "  activity.click(); await wait(200)",
    "  const trail = document.querySelector('.gw-layout .gw-work-trail[open] ol'); const live = document.querySelector('.gw-layout .gw-telegram-working')",
    "  if (!trail?.textContent.includes('Running git status') || !live?.textContent.includes('Slack') || !live?.textContent.includes('OpenAI Fixture') || live.closest('[inert]')) return {ok:false,reason:'Channel monitor unavailable', work: live?.textContent}",
    "  const nav = await waitFor(() => document.querySelector('#nexus-nav-chat')); nav?.click()",
    "  const profile = await waitFor(() => [...document.querySelectorAll('.dy-chat-profile')].find(button => button.textContent.includes('OpenAI Fixture')))",
    "  if (profile?.getAttribute('aria-pressed') !== 'true') profile?.click()",
    '  await wait(150)',
    "  const fullscreen = await waitFor(() => document.querySelector('button[aria-label=\"Open full-screen chat\"]')); fullscreen?.click()",
    "  await waitFor(() => document.querySelector('[data-chat-fullscreen=\"true\"]')); await wait(150)",
    "  if (document.querySelector('button[aria-label=\"Open channel activity\"]')) return {ok:false,reason:'Duplicate channel button'}",
    "  const trigger = await waitFor(() => document.querySelector('button[aria-label=\"Model and thinking level for OpenAI Fixture\"]')); trigger?.click()",
    "  const slider = await waitFor(() => document.querySelector('[aria-label=\"Thinking level\"][role=dialog] input[type=range]')); const panel = slider?.closest('[role=dialog]')",
    "  if (!slider) return { ok: false, reason: 'missing thinking slider' }",
    "  const openedFirst = !document.querySelector('[aria-label=\"Select model\"][role=dialog]') && !panel.closest('[inert]') && slider.getAttribute('aria-valuetext') === 'Automatic'",
    "  const dots = () => [...panel.querySelectorAll('.dy-chat-model-menu__ticks span')]",
    "  const widths = () => dots().map(dot => dot.querySelector('i').getBoundingClientRect().width)",
    "  const setLevel = async value => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(slider, String(value)); slider.dispatchEvent(new Event('input', { bubbles: true })); await waitFor(() => dots()[value]?.dataset.state === 'current'); const current = panel.querySelector('.dy-chat-model-menu__ticks span[data-state=current]'); const animating = getComputedStyle(current).animationName !== 'none'; await Promise.allSettled(dots().flatMap(dot => [dot, dot.querySelector('i')].flatMap(element => element.getAnimations().map(animation => animation.finished)))); await wait(30); return animating }",
    "  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.duiMotion === 'reduced'",
    '  const dotChecks = []',
    '  const dotDetails = []',
    '  const animations = []',
    '  for (const index of [0, Number(slider.max), 2, 5]) {',
    '    animations.push(await setLevel(index))',
    '    const currentDots = dots(); const sizes = widths()',
    "    dotDetails.push({ index, sizes, states: currentDots.map(dot => dot.dataset.state), radii: currentDots.map(dot => getComputedStyle(dot.querySelector('i')).borderRadius), shadows: currentDots.map(dot => getComputedStyle(dot.querySelector('i')).boxShadow) })",
    "    dotChecks.push(currentDots.length === Number(slider.max) + 1 && currentDots.every((dot, i) => dot.dataset.state === (i === index ? 'current' : i < index ? 'passed' : 'pending') && getComputedStyle(dot.querySelector('i')).borderRadius === '50%' && (i <= index ? getComputedStyle(dot.querySelector('i')).boxShadow !== 'none' && (!i || sizes[i] > sizes[i - 1]) : getComputedStyle(dot.querySelector('i')).boxShadow === 'none' && Math.abs(sizes[i] - sizes[index + 1]) < 0.05)) && Math.max(...sizes) < 9)",
    '  }',
    '  const before = widths(); await setLevel(6); const after = widths()',
    '  const previousSizesRetained = before.slice(0, 6).every((size, index) => Math.abs(size - after[index]) < 0.05)',
    "  const previousMotion = document.documentElement.dataset.duiMotion; document.documentElement.dataset.duiMotion = 'reduced'; await setLevel(4)",
    "  const reducedCurrent = panel.querySelector('.dy-chat-model-menu__ticks span[data-state=current]'); const reducedMotionRespected = getComputedStyle(reducedCurrent).animationName === 'none' && getComputedStyle(reducedCurrent.querySelector('i')).transitionProperty === 'none'",
    "  if (previousMotion === undefined) delete document.documentElement.dataset.duiMotion; else document.documentElement.dataset.duiMotion = previousMotion",
    '  await setLevel(5); await wait(300)',
    "  const finalSizes = widths(); const finalStateRestored = dots()[5].dataset.state === 'current' && finalSizes[5] > finalSizes[4]",
    '  const motionCheck = reducedMotion ? animations.every(value => !value) : animations.slice(1).every(Boolean)',
    "  const sliderStyle = getComputedStyle(slider); const transparentSlider = sliderStyle.backgroundColor === 'rgba(0, 0, 0, 0)' && sliderStyle.backgroundImage === 'none' && sliderStyle.boxShadow === 'none'",
    "  const sample = document.createElement('span'); sample.style.background = 'var(--glass-surface)'; panel.append(sample)",
    "  const surface = getComputedStyle(sample); const actual = getComputedStyle(panel)",
    "  const glassPanel = (surface.backgroundImage !== 'none' || surface.backgroundColor !== 'rgba(0, 0, 0, 0)') && actual.backgroundImage === surface.backgroundImage && actual.backgroundColor === surface.backgroundColor; sample.remove()",
    "  return { ok: openedFirst && glassPanel && transparentSlider && dotChecks.every(Boolean) && previousSizesRetained && reducedMotionRespected && finalStateRestored && motionCheck && slider.getAttribute('aria-valuetext') === 'High', openedFirst, glassPanel, transparentSlider, dotChecks, dotDetails: dotChecks.every(Boolean) ? undefined : dotDetails, previousSizesRetained, reducedMotionRespected, finalStateRestored, motionCheck, animations, value: slider.getAttribute('aria-valuetext') }",
    '})()',
  ].join('\n'))
  await window.webContents.invalidate()
  await new Promise((resolve) => setTimeout(resolve, 150))
  fs.writeFileSync(path.join(outputDir, 'chat-thinking-' + viewport.label + '.png'), (await window.webContents.capturePage()).toPNG())
  const openAi = await window.webContents.executeJavaScript([
    '(async () => {',
    '  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))',
    "  document.querySelector('.dy-chat-model-menu__switch')?.click(); await wait(150)",
    "  const list = document.querySelector('[aria-label=\"Select model\"][role=dialog]'); if (!list) return { ok: false, reason: 'missing model list' }",
    "  for (let i = 0; i < 25 && list.querySelector('[aria-busy=true]'); i++) await wait(100)",
    "  const choices = [...list.querySelectorAll('.dy-chat-model-menu__list button')].map(button => button.textContent.trim())",
    "  const selectedRow = list.querySelector('button[aria-pressed=true]'); const selected = selectedRow?.textContent.trim()",
    "  const key = (el, key) => el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))",
    "  key(list.querySelector('input'), 'ArrowDown'); key(document.activeElement, 'End'); const moves = document.activeElement?.title === 'openai/gpt-6.2-astra'; key(document.activeElement, 'Home'); key(document.activeElement, 'ArrowUp'); const keyboard = moves && document.activeElement === list.querySelector('input')",
    "  const sample = document.createElement('span'); sample.style.background = 'var(--glass-hover)'; list.append(sample)",
    "  const selectedTint = getComputedStyle(sample).backgroundColor; sample.remove()",
    "  const highlightedRow = selectedRow && selectedTint !== 'rgba(0, 0, 0, 0)' && getComputedStyle(selectedRow).backgroundColor === selectedTint",
    "  const bounds = list.getBoundingClientRect(); const fits = bounds.left >= 0 && bounds.top >= 0 && bounds.right <= innerWidth && bounds.bottom <= innerHeight",
    "  return { ok: choices.join('|') === 'GPT-6.2 Sol|GPT-6.2 Astra' && selected === 'GPT-6.2 Sol' && fits && highlightedRow && keyboard, choices, selected, fits, highlightedRow, keyboard }",
    '})()',
  ].join('\n'))
  await window.webContents.invalidate()
  await new Promise((resolve) => setTimeout(resolve, 150))
  fs.writeFileSync(path.join(outputDir, 'chat-models-' + viewport.label + '.png'), (await window.webContents.capturePage()).toPNG())
  const geminiAndSend = await window.webContents.executeJavaScript([
    '(async () => {',
    '  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))',
    "  document.querySelector('.dy-chat-model-menu__list button[title=\"openai/gpt-6.2-astra\"]')?.click(); await wait(175)",
    "  const hint = document.querySelector('.dy-chat-composer-hint'); const saved = /astra/i.test(hint?.textContent || '') && hint.textContent.includes('High') && hint.getAttribute('aria-expanded') === 'false'",
    "  const draft = document.querySelector('.dy-command-textarea'); const send = document.querySelector('button[aria-label=\"Send message\"]')",
    "  if (!draft || !send) return { ok: false, reason: 'missing composer' }",
    "  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(draft, 'Thinking menu fixture')",
    "  draft.dispatchEvent(new Event('input', { bubbles: true })); await wait(150); send.click()",
    "  let posted; for (let i = 0; i < 35; i++) { posted = await fetch('/api/ui-smoke/chat-model-menu').then(r => r.json()); if (posted.turn) break; await wait(100) }",
    "  const other = [...document.querySelectorAll('.dy-chat-profile')].find(button => button.textContent.includes('Gemini Fixture')); other?.click(); await wait(150)",
    "  document.querySelector('button[aria-label=\"Model and thinking level for Gemini Fixture\"]')?.click(); await wait(150)",
    "  const independent = document.querySelector('.dy-chat-model-menu input')?.getAttribute('aria-valuetext') === 'Automatic'",
    "  document.querySelector('.dy-chat-model-menu__switch')?.click(); await wait(175)",
    "  const choices = [...document.querySelectorAll('.dy-chat-model-menu__list button')].map(button => button.textContent.trim())",
    "  document.querySelector('button[aria-label=\"Back to thinking level\"]')?.click(); await wait(100)",
    "  const wentBack = Boolean(document.querySelector('.dy-chat-model-menu input[type=range]'))",
    "  return { ok: Boolean(saved && independent && wentBack && choices.join('|') === 'Gemini 4 Hydrogen|Gemini 4 Carbon' && posted.turn?.agent === 'chat-model-openai' && posted.turn.thinking === 'high' && posted.model.primary === 'openai/gpt-6.2-astra' && posted.model.fallbacks.length === 0), saved, independent, wentBack, choices, posted }",
    '})()',
  ].join('\n'))
  window.destroy()
  return { label: viewport.label, ok: thinking.ok && openAi.ok && geminiAndSend.ok, thinking, openAi, geminiAndSend }
}

async function inspectAgentFinalOnStalledStream(window, viewport) {
  const result = await window.webContents.executeJavaScript([
    '(async () => {',
    '  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))',
    "  document.querySelector('#nexus-nav-chat')?.click(); await wait(500)",
    "  document.querySelector('.au-recipient-toggle')?.click(); await wait(150)",
    "  document.querySelectorAll('.dy-chat-profile')[1]?.click(); await wait(300)",
    "  const textarea = document.querySelector('textarea[aria-label=\"Command console message\"]')",
    "  const send = document.querySelector('button[aria-label=\"Send message\"]')",
    "  if (!textarea || !send) return { attempted:false, reason:'missing composer' }",
    "  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(textarea, 'Final on stalled stream test')",
    "  textarea.dispatchEvent(new Event('input', { bubbles:true })); await wait(150); send.click()",
    "  let message; for (let i = 0; i < 70; i++) { message = [...document.querySelectorAll('.dy-command-message')].find(node => node.textContent.includes('Complete answer from final.')); if (message) break; await wait(100) }",
    "  const body = message?.querySelector('.dy-command-message-body')?.textContent || ''",
    "  const header = message?.querySelector('.dy-command-message-header')",
    "  const replyHeader = { agentName: header?.querySelector('.dy-command-agent-name')?.textContent.trim() || '', timestamp: header?.querySelector('time')?.dateTime || '', hasCopyButton: Boolean(header?.querySelector('button.dy-response-copy')) }",
    "  const visibleResponses = [...document.querySelectorAll('.dy-command-message')].map(node => ({ state: node.dataset.messageState || '', body: node.querySelector('.dy-command-message-body')?.textContent || '' }))",
    "  return { attempted:true, found: Boolean(message), state: message?.dataset.messageState || '', body, stopped: !document.querySelector('.dy-command-stop-run'), visibleResponses, replyHeader }",
    '})()',
  ].join('\n'))
  const bookmarks = await window.webContents.executeJavaScript([
    '(async () => {',
    '  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))',
    "  const button = (root, label) => [...root.querySelectorAll('button')].find(node => node.textContent.trim() === label)",
    "  const message = document.querySelector('.dy-command-message[data-message-state=complete]')",
    "  const trigger = document.querySelector('.au-chat-actions button[aria-label=Bookmarks]')",
    "  const work = message?.querySelector('.dy-work-timeline'); if (!work || !trigger) return { ok: false, reason: 'missing activity or bookmark controls' }",
    "  const heading = work.querySelector('.dy-work-timeline__heading')",
    "  const noBookmarkWhenClosed = !work.open && !work.querySelector('.dy-response-bookmark')",
    "  heading.click(); await wait(100)",
    "  const details = work.querySelector('.dy-work-timeline__body > .dy-chat-response-details:last-child')",
    "  const bookmarkWhenOpen = Boolean(details && !details.querySelector('summary') && details.querySelector('.dy-response-bookmark button')?.getClientRects().length)",
    "  heading.click(); await wait(50)",
    "  const previousBookmarks = localStorage.getItem('automnia-bookmarks-v1')",
    "  localStorage.setItem('automnia-bookmarks-v1', JSON.stringify([{ id: 'response:ui-smoke', kind: 'response', sourceId: 'ui-smoke', title: 'Previously saved response', text: 'Complete answer from final.', savedAt: new Date().toISOString() }])); window.dispatchEvent(new Event('automnia:bookmarks-changed')); await wait(75)",
    '  trigger.focus(); trigger.click(); await wait(100)',
    "  const dialog = [...document.querySelectorAll('[role=dialog]')].find(node => node.textContent.includes('Saved bookmarks'))",
    "  if (!dialog) return { ok: false, reason: 'bookmark dialog did not open' }",
    "  const search = dialog.querySelector('input[aria-label=\"Search bookmarks\"]'); const type = dialog.querySelector('select[aria-label=\"Bookmark type\"]'); const searchFocused = document.activeElement === search",
    "  type.value = 'mission'; type.dispatchEvent(new Event('change', { bubbles: true })); await wait(75)",
    "  const filtered = dialog.textContent.includes('0 of 1 bookmark') && dialog.textContent.includes('No bookmarks match these filters.')",
    "  button(dialog, 'Clear filters')?.click(); await wait(75); const cleared = type.value === '' && document.activeElement === search",
    "  dialog.querySelector('.bookmark-card')?.click(); await wait(75); const detailFocused = document.activeElement === dialog.querySelector('h3') && dialog.textContent.includes('Complete answer from final.')",
    "  const note = dialog.querySelector('textarea'); if (!note) return { ok: false, searchFocused, filtered, cleared, detailFocused }",
    "  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(note, '  Follow up tomorrow  '); note.dispatchEvent(new Event('input', { bubbles: true })); await wait(75)",
    "  button(dialog, 'Save note')?.click(); await wait(75); const noteSaved = note.value === 'Follow up tomorrow' && button(dialog, 'Save note')?.disabled && dialog.textContent.includes('Note saved.')",
    "  button(dialog, 'Back to bookmarks')?.click(); await wait(75); const rowFocused = document.activeElement === dialog.querySelector('.bookmark-card')",
    "  dialog.querySelector('.bookmark-card')?.click(); await wait(75); button(dialog, 'Remove bookmark')?.click(); await wait(75); const removed = !dialog.querySelector('.bookmark-card')",
    "  button(dialog, 'Undo removal')?.click(); await wait(75); const restored = Boolean(dialog.querySelector('.bookmark-card')) && JSON.parse(localStorage.getItem('automnia-bookmarks-v1') || '[]').some(entry => entry.note === 'Follow up tomorrow')",
    "  dialog.querySelector('[aria-label=\"Close dialog\"]')?.click(); await wait(75); const triggerFocused = document.activeElement === trigger",
    "  if (previousBookmarks === null) localStorage.removeItem('automnia-bookmarks-v1'); else localStorage.setItem('automnia-bookmarks-v1', previousBookmarks); window.dispatchEvent(new Event('automnia:bookmarks-changed'))",
    '  return { ok: noBookmarkWhenClosed && bookmarkWhenOpen && searchFocused && filtered && cleared && detailFocused && noteSaved && rowFocused && removed && restored && triggerFocused, noBookmarkWhenClosed, bookmarkWhenOpen, searchFocused, filtered, cleared, detailFocused, noteSaved, rowFocused, removed, restored, triggerFocused }',
    '})()',
  ].join('\n'))
  const chatRefinements = await window.webContents.executeJavaScript([
    '(async () => {',
    '  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))',
    "  document.querySelector('button[aria-label=\"Open full-screen chat\"]')?.click(); await wait(200)",
    "  const chat = document.querySelector('[data-chat-fullscreen=true]'); const draft = chat?.querySelector('.dy-command-textarea'); const trigger = chat?.querySelector('button[aria-label=\"Recent prompts\"]')",
    "  if (!draft || !trigger || trigger.disabled) return { ok: false, reason: 'missing prompt history controls' }",
    "  const setValue = (element, value) => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set.call(element, value); element.dispatchEvent(new Event('input', { bubbles: true })) }",
    "  const key = (element, key, options = {}) => element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options }))",
    "  const dated = Boolean(chat.querySelector('.dy-chat-day time')?.dateTime && chat.querySelector('.dy-chat-reply-time')?.dateTime)",
    "  setValue(draft, 'Preserve this draft'); await wait(75)",
    "  key(draft, 'ArrowUp', { altKey: true }); await wait(75); const recalled = draft.value === 'Final on stalled stream test'",
    "  key(draft, 'ArrowDown', { altKey: true }); await wait(75); const restored = draft.value === 'Preserve this draft'",
    "  const nativeUndo = key(draft, 'z', { ctrlKey: true }) && draft.value === 'Preserve this draft'",
    "  trigger.focus(); trigger.click(); await wait(100)",
    "  const dialog = document.querySelector('.dy-chat-recent-dialog'); const search = dialog?.querySelector('input'); const focused = search && document.activeElement === search && !dialog.closest('[inert]')",
    "  if (!focused) return { ok: false, dated, recalled, restored, nativeUndo, reason: 'history search did not receive focus' }",
    "  setValue(search, 'Fínal'); await wait(75); const entries = [...dialog.querySelectorAll('.dy-chat-recent-item')]; const matched = entries.length === 1 && entries[0].textContent.includes('Final on stalled stream test')",
    "  const bounds = dialog.getBoundingClientRect(); const fits = bounds.left >= 0 && bounds.right <= innerWidth + 1 && bounds.top >= 0 && bounds.bottom <= innerHeight + 1",
    "  entries[0]?.click(); await wait(120); const insertedText = draft.value.split(String.fromCharCode(10)).join('|') === 'Preserve this draft||Final on stalled stream test'; const insertionFocus = document.activeElement === draft; const closed = !dialog.isConnected",
    "  return { ok: !!(dated && recalled && restored && nativeUndo && matched && closed && insertedText && insertionFocus && fits), dated, recalled, restored, nativeUndo, matched, closed, insertedText, insertionFocus, fits }",
    '})()',
  ].join('\n'))
  await window.webContents.invalidate()
  await new Promise((resolve) => setTimeout(resolve, 150))
  fs.writeFileSync(path.join(outputDir, 'agent-chat-polish-' + viewport.label + '.png'), (await window.webContents.capturePage()).toPNG())
  window.destroy()
  const replyHeaderOk = Boolean(result.replyHeader?.agentName && result.replyHeader.timestamp && !result.replyHeader.hasCopyButton)
  return { label: viewport.label, ok: Boolean(result.attempted && result.found && result.state === 'complete' && result.stopped && !result.body.includes('Late text') && replyHeaderOk && bookmarks.ok && chatRefinements.ok), agentFinalOnStalledStream: result, bookmarks, chatRefinements }
}

async function inspectClawTalkFailure(window, viewport) {
  const result = await window.webContents.executeJavaScript([
    '(async () => {',
    '  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))',
    "  document.querySelector('#nexus-nav-chat')?.click(); await wait(500)",
    "  document.querySelectorAll('.dy-chat-profile')[1]?.click()",
    "  let message; for (let i = 0; i < 80; i++) { message = [...document.querySelectorAll('.dy-command-message')].find(node => node.textContent.includes('The connection was interrupted.')); if (message) break; await wait(100) }",
    "  const body = message?.querySelector('.dy-command-message-body')?.textContent || ''",
    "  return { found: Boolean(message), state: message?.dataset.messageState || '', body, errorCount: body.split('The connection was interrupted.').length - 1, partialCount: body.split('A useful partial answer.').length - 1 }",
    '})()',
  ].join('\n'))
  window.destroy()
  return { label: viewport.label, ok: Boolean(result.found && result.state === 'blocked' && result.errorCount === 1 && result.partialCount === 1), clawTalkFailure: result }
}

async function inspectActivityAnnouncement(window, viewport) {
  const result = await window.webContents.executeJavaScript([
    '(async () => {',
    '  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))',
    '  if (' + JSON.stringify(process.env.AUTOMNIA_UI_ACTIVITY_INITIAL_MOTION === 'app') + ") { document.documentElement.dataset.duiMotion = 'reduced'; window.dispatchEvent(new Event('automnia:ui-settings-applied')) }",
    "  document.querySelector('#nexus-nav-chat')?.click(); await wait(500)",
    "  document.querySelectorAll('.dy-chat-profile')[1]?.click(); await wait(300)",
    "  const textarea = document.querySelector('textarea[aria-label=\"Command console message\"]')",
    "  const send = document.querySelector('button[aria-label=\"Send message\"]')",
    "  if (!textarea || !send) return { attempted:false, reason:'missing composer' }",
    "  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(textarea, 'Activity announcement test')",
    "  textarea.dispatchEvent(new Event('input', { bubbles:true })); await wait(150); send.click()",
    "  for (let i=0; i<60 && !document.querySelector('.dy-command-stop-run'); i++) await wait(100)",
    "  let response = await fetch('/api/ui-smoke/activity-progress?status=first', { method:'POST' })",
    "  if (!response.ok) return { attempted:false, reason:'fixture stream missing', status:response.status }",
    "  for (let i=0; i<30 && !document.querySelector('.dy-work-timeline__announcement'); i++) await wait(50)",
    "  const announcement = document.querySelector('.dy-work-timeline__announcement')",
    "  const thinking = document.querySelector('.dy-work-timeline--live .dy-work-timeline__signal')",
    "  if (!announcement) return { attempted:false, reason:'activity announcement missing' }",
    '  await wait(120)',
    "  const initialAnnouncement = announcement.textContent.trim()",
    "  const initialFull = initialAnnouncement.endsWith('is reviewing the requested changes carefully.')",
    '  if (' + JSON.stringify(Boolean(process.env.AUTOMNIA_UI_ACTIVITY_INITIAL_MOTION)) + ') {',
    '    const firstText = announcement.textContent.trim(); await wait(180); const firstStable = announcement.textContent.trim() === firstText',
    "    const nextResponse = await fetch('/api/ui-smoke/activity-progress?status=second', { method:'POST' }); await wait(120)",
    "    const secondFull = announcement.textContent.trim().endsWith('is checking the completed changes carefully.')",
    '    return { attempted:true, initialReduced:{ initialFull, firstStable, secondFull, nextSent:nextResponse.ok } }',
    '  }',
    '  const changes = []',
    '  const observer = new MutationObserver(() => changes.push(announcement.textContent.trim()))',
    '  observer.observe(announcement, { subtree:true, childList:true, characterData:true })',
    '  await wait(400)',
    "  const firstAnnouncementStable = changes.length === 0 && announcement.textContent.trim() === initialAnnouncement",
    "  response = await fetch('/api/ui-smoke/activity-progress?status=second', { method:'POST' })",
    "  for (let i=0; i<30 && !announcement.textContent.trim().endsWith('is checking the completed changes carefully.'); i++) await wait(50)",
    '  await wait(400); observer.disconnect()',
    "  const finalAnnouncement = announcement.textContent.trim()",
    '  let motion = null',
    '  if (' + JSON.stringify(process.env.AUTOMNIA_UI_ACTIVITY_MOTION_FIXTURE === '1') + ') {',
    "    document.documentElement.dataset.duiMotion = 'reduced'; window.dispatchEvent(new Event('automnia:ui-settings-applied'))",
    '    await wait(120)',
    "    const appReducedCurrent = announcement.textContent.trim().endsWith('is checking the completed changes carefully.')",
    "    await fetch('/api/ui-smoke/activity-progress?status=first', { method:'POST' }); await wait(120)",
    "    const appReducedNext = announcement.textContent.trim().endsWith('is reviewing the requested changes carefully.')",
    "    document.documentElement.dataset.duiMotion = 'standard'; window.dispatchEvent(new Event('automnia:ui-settings-applied'))",
    "    await fetch('/api/ui-smoke/activity-progress?status=second', { method:'POST' }); await wait(180)",
    "    const appStandardResumed = announcement.textContent.trim().endsWith('is checking the completed changes carefully.')",
    '    motion = { appReducedCurrent, appReducedNext, appStandardResumed }',
    '  }',
    "  return { attempted:true, progressSent:response.ok, initialAnnouncement, initialFull, thinkingVisible:Boolean(thinking), firstAnnouncementStable, finalAnnouncement, changes, motion }",
    '})()',
  ].join('\n'))
  if (result.initialReduced) {
    window.destroy()
    const initial = result.initialReduced
    return { label: viewport.label, ok: Boolean(initial.initialFull && initial.firstStable && initial.secondFull && initial.nextSent), activityAnnouncement: result }
  }
  if (result.motion) {
    await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
    await new Promise((resolve) => setTimeout(resolve, 120))
    result.motion.osReducedCurrent = await window.webContents.executeJavaScript("document.querySelector('.dy-work-timeline__announcement')?.textContent.trim().endsWith('is checking the completed changes carefully.') || false")
    result.motion.osReducedNext = await window.webContents.executeJavaScript([
      '(async () => {',
      "  await fetch('/api/ui-smoke/activity-progress?status=first', { method:'POST' })",
      '  await new Promise(resolve => setTimeout(resolve, 120))',
      "  return document.querySelector('.dy-work-timeline__announcement')?.textContent.trim().endsWith('is reviewing the requested changes carefully.') || false",
      '})()',
    ].join('\n'))
    await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] })
    await new Promise((resolve) => setTimeout(resolve, 120))
    result.motion.osStandardResumed = await window.webContents.executeJavaScript([
      '(async () => {',
      "  await fetch('/api/ui-smoke/activity-progress?status=second', { method:'POST' })",
      '  await new Promise(resolve => setTimeout(resolve, 180))',
      "  return document.querySelector('.dy-work-timeline__announcement')?.textContent.trim().endsWith('is checking the completed changes carefully.') || false",
      '})()',
    ].join('\n'))
    result.motion.finishedCleanly = await window.webContents.executeJavaScript([
      '(async () => {',
      "  const response = await fetch('/api/ui-smoke/activity-finish', { method:'POST' })",
      "  for (let i=0; i<50 && document.querySelector('.dy-work-timeline__announcement'); i++) await new Promise(resolve => setTimeout(resolve, 50))",
      "  return response.ok && !document.querySelector('.dy-work-timeline__announcement')",
      '})()',
    ].join('\n'))
  }
  window.destroy()
  const ok = result.attempted && result.progressSent && result.initialFull && result.thinkingVisible && result.firstAnnouncementStable
    && result.initialAnnouncement.endsWith('is reviewing the requested changes carefully.')
    && result.finalAnnouncement.endsWith('is checking the completed changes carefully.')
    && result.changes.length === 1
    && (!result.motion || (result.motion.appReducedCurrent && result.motion.appReducedNext && result.motion.appStandardResumed
      && result.motion.osReducedCurrent && result.motion.osReducedNext && result.motion.osStandardResumed && result.motion.finishedCleanly))
  return { label: viewport.label, ok: Boolean(ok), activityAnnouncement: result }
}

async function inspectThemeConsistency(window, viewport) {
  window.webContents.setBackgroundThrottling(false)
  const results = []
  for (const [page, selector] of [
    ['chat', '.dy-command-console[data-chat-panel=true]'],
    ['agents', '[data-dui-panel=agent-registry]'],
    ['monitor', '[data-dui-panel=monitor]'],
    ['plugins', '[data-dui-panel=plugins]'],
    ['settings', '[data-ui-revision=settings-v2]'],
    ['chat', '.dy-command-console[data-chat-panel=true]'],
  ]) {
    const result = await window.webContents.executeJavaScript([
      '(async () => {',
      '  const page = ' + JSON.stringify(page) + '; const selector = ' + JSON.stringify(selector),
      '  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))',
      "  document.getElementById('nexus-nav-' + page)?.click()",
      '  let root; for (let i=0; i<70 && !root; i++) { await wait(50); root = document.querySelector(selector) }',
      "  if (!root) return { page, ok:false, reason:'missing workspace' }",
      '  await wait(150)',
      "  const host = document.createElement('div'); host.style.cssText='position:absolute;left:-10000px;top:0;pointer-events:none'; root.append(host)",
      "  host.innerHTML = '<button class=\"dui-button dui-button--variant-quiet\">Quiet</button><button class=\"dui-icon-button dui-icon-button--variant-quiet\" aria-label=\"Quiet icon\">+</button><button class=\"dui-button dui-button--variant-primary\">Primary</button><input class=\"dui-input\" aria-label=\"Theme field\" />'",
      "  const [quiet, icon, primary, field] = host.children; const styles = [...host.children].map(element => { const style=getComputedStyle(element); return { background:style.backgroundColor, image:style.backgroundImage, color:style.color } })",
      "  const transparent = [quiet,icon].every(element => getComputedStyle(element).backgroundColor === 'rgba(0, 0, 0, 0)' && getComputedStyle(element).backgroundImage === 'none')",
      "  const mintPrimary = getComputedStyle(primary).backgroundColor === 'rgb(164, 212, 197)' && getComputedStyle(primary).color === 'rgb(21, 50, 42)'",
      "  const neutralField = getComputedStyle(field).backgroundColor === 'rgb(35, 39, 41)' && getComputedStyle(field).backgroundImage === 'none'",
      "  const tokens = getComputedStyle(document.documentElement); const singlePalette = tokens.getPropertyValue('--horizon-text').trim() === tokens.getPropertyValue('--text-primary').trim() && tokens.getPropertyValue('--dui-bg').trim() === tokens.getPropertyValue('--surface-0').trim()",
      '  host.remove(); return { page, ok:transparent && mintPrimary && neutralField && singlePalette, transparent, mintPrimary, neutralField, singlePalette, styles }',
      '})()',
    ].join('\n'))
    results.push(result)
    window.webContents.invalidate()
    await new Promise(resolve => setTimeout(resolve, 180))
    fs.writeFileSync(path.join(outputDir, 'theme-' + page + '-' + viewport.label + '.png'), (await window.webContents.capturePage()).toPNG())
    await window.webContents.executeJavaScript("document.documentElement.dataset.duiTheme='white'")
    await new Promise(resolve => setTimeout(resolve, 250))
    result.whiteFits = await window.webContents.executeJavaScript("getComputedStyle(document.body).backgroundColor==='rgb(255, 255, 255)' && document.documentElement.scrollWidth <= innerWidth + 1")
    result.ok = result.ok && result.whiteFits
    fs.writeFileSync(path.join(outputDir, 'white-' + page + '-' + viewport.label + '.png'), (await window.webContents.capturePage()).toPNG())
    await window.webContents.executeJavaScript("document.documentElement.dataset.duiTheme='dark'")
  }
  const preferences = await window.webContents.executeJavaScript([
    '(() => {',
    '  const root = document.documentElement; const previous = {...root.dataset}; const checks = []',
    "  const primary = document.createElement('button'); primary.className='dui-button dui-button--variant-primary'; primary.style.setProperty('transition','none','important'); document.body.append(primary)",
    "  for (const [mode, color] of [['reference','rgb(164, 212, 197)'], ['no-blue','rgb(194, 204, 199)'], ['ember','rgb(224, 191, 136)'], ['green','rgb(161, 212, 179)']]) { root.dataset.duiAccentMode=mode; checks.push({mode, ok:getComputedStyle(primary).backgroundColor===color}) }",
    "  primary.remove(); const field=document.createElement('input'); field.className='dui-input'; field.style.setProperty('transition','none','important'); document.body.append(field)",
    "  for (const [mode,color] of [['graphite','rgb(35, 39, 41)'], ['obsidian','rgb(22, 26, 28)'], ['warm','rgb(48, 43, 38)']]) { root.dataset.duiFormChrome=mode; checks.push({mode,ok:getComputedStyle(field).backgroundColor===color}) }",
    "  root.dataset.duiHighContrast='true'; checks.push({mode:'high-contrast',ok:getComputedStyle(root).getPropertyValue('--surface-1').trim()==='#171b1d'})",
    '  field.remove(); for (const key of Object.keys(root.dataset)) if (!(key in previous)) delete root.dataset[key]; Object.assign(root.dataset,previous)',
    '  return checks',
    '})()',
  ].join('\n'))
  preferences.push(await window.webContents.executeJavaScript([
    '(async () => {',
    '  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))',
    '  const click = async selector => { for(let i=0;i<40;i++){const el=document.querySelector(selector); if(el){el.click();await wait(180);return}await wait(50)} throw Error(selector) }',
    "  await click('#nexus-nav-settings'); await click('[data-settings-section=appearance]')",
    "  const toggle='[data-setting-label^=White] input'; await click(toggle)",
    "  const active=document.documentElement.dataset.duiTheme==='white' && getComputedStyle(document.body).backgroundColor==='rgb(255, 255, 255)' && JSON.parse(localStorage.getItem('automnia-ui-settings-v1')).whiteTheme",
    "  await click(toggle); return {mode:'white-theme', ok:active && document.documentElement.dataset.duiTheme==='dark'}",
    '})()',
  ].join('\n')))
  window.destroy()
  return { label:viewport.label, ok:results.every(result => result.ok) && preferences.every(result => result.ok), theme:results, preferences }
}

async function inspectChatReference(window, viewport) {
  window.webContents.setBackgroundThrottling(false)
  const result = await window.webContents.executeJavaScript([
    '(async () => {',
    '  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))',
    '  const until = async probe => { for (let i=0;i<100;i++) { const value=probe(); if(value) return value; await wait(50) } }',
    "  const phase = name => fetch('/api/ui-smoke/response-polish?phase='+name,{method:'POST'})",
    "  const chatNav = await until(() => document.querySelector('#nexus-nav-chat')); chatNav?.click(); await until(() => document.querySelector('.dy-command-textarea')); document.querySelectorAll('.dy-chat-profile')[1]?.click(); await wait(200)",
    "  const input=await until(()=>document.querySelector('.dy-command-textarea')); if(!input) return {ok:false,reason:'missing composer'}",
    "  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Verify the conversation response flow'); input.dispatchEvent(new Event('input',{bubbles:true})); await wait(100); document.querySelector('button[aria-label=\"Send message\"]')?.click()",
    "  if(!await until(()=>document.querySelector('.dy-work-timeline--live'))) return {ok:false,reason:'missing live turn'}",
    "  await phase('tools'); const live = document.querySelector('.dy-work-timeline--live'); const list = document.querySelector('.dy-command-messages')",
    "  const update = await until(()=>document.querySelector('.au-live-update [data-revealing=false]')); if (!update) return {ok:false,reason:'missing public progress'}",
    "  const atBottom = () => { const turn = document.querySelector('.dy-chat-turn'); return Math.abs(turn.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom + parseFloat(getComputedStyle(list).paddingBottom)) < 2 }",
    "  const belowTools = live.getBoundingClientRect().bottom <= update.getBoundingClientRect().top && update.textContent.includes('response flow') && atBottom()",
    "  live.querySelector('summary').click(); const command = await until(()=>live.querySelector('.dy-work-group[data-kind=commands] .dy-work-step')); if(!command) return {ok:false,reason:'missing command'}",
    "  command.querySelector('summary').click(); await wait(100); await phase('delta')",
    "  const outputVisible = !!await until(()=>command.textContent.includes('Lint passed') && command.dataset.status==='done')",
    "  const reply = await until(()=>document.querySelector('.dy-command-message-body [data-streaming=true]')); const ordered = !!reply && !document.querySelector('.au-live-update') && live.compareDocumentPosition(reply) & Node.DOCUMENT_POSITION_FOLLOWING",
    "  live.querySelector('summary').click(); await wait(800); const fits=document.documentElement.scrollWidth<=innerWidth && atBottom()",
    "  return {ok:Boolean(belowTools && outputVisible && ordered && fits),belowTools,outputVisible,ordered:Boolean(ordered),fits}",
    '})()',
  ].join('\n'))
  window.showInactive()
  await window.webContents.executeJavaScript("document.querySelector('.dy-command-message')?.scrollIntoView({block:'start'})")
  window.webContents.invalidate()
  await new Promise(resolve=>setTimeout(resolve,350))
  fs.writeFileSync(path.join(outputDir,'reference-live-'+viewport.label+'.png'),(await window.webContents.capturePage()).toPNG())
  const completed = await window.webContents.executeJavaScript([
    '(async () => {',
    '  const wait = ms => new Promise(resolve=>setTimeout(resolve,ms))',
    "  const list=document.querySelector('.dy-command-messages'); const filler=document.createElement('div'); filler.style.height='1800px'; list.prepend(filler)",
    "  list.scrollTop=list.scrollHeight; list.dispatchEvent(new Event('scroll')); await wait(200)",
    "  list.dispatchEvent(new WheelEvent('wheel',{deltaY:-400,bubbles:true})); list.scrollTop=0; list.dispatchEvent(new Event('scroll')); await wait(300)",
    "  const jump=document.querySelector('.dy-command-jump-latest__button'); const arrow=jump?.querySelector('svg')",
    "  await fetch('/api/ui-smoke/response-polish?phase=final',{method:'POST'})",
    "  for(let i=0;i<100 && !document.querySelector('.dy-command-message[data-message-state=complete]');i++) await wait(50)",
    "  const entry=document.querySelector('.dy-command-message[data-message-state=complete]'); if(!entry) return {ok:false,reason:'missing final'}",
    "  const motionOff=jump?.closest('.dy-command-jump-latest')?.dataset.reducedMotion==='true'",
    "  const bounced=arrow?.getAnimations().some(animation=>animation.effect.getKeyframes().some(frame=>frame.transform?.includes('translateY')))",
    "  const signalled=Boolean(arrow && list.scrollTop<5 && (motionOff ? !bounced : bounced)); filler.remove(); jump?.click()",
    "  const feedSettled=!entry.querySelector('.au-live-update'); const history=entry.querySelector('.dy-work-timeline'); const compact=!history.open; history.querySelector('summary').click(); await wait(150)",
    "  const tools=history.querySelectorAll('.dy-work-step').length; const narration=history.querySelectorAll('.dy-work-timeline__commentary').length; const saved=Boolean(sessionStorage.getItem('automnia:chat-activity-history:v1')); return {ok:signalled&&feedSettled&&compact&&tools===2&&narration===1&&saved,signalled,feedSettled,compact,tools,narration,saved}",
    '})()',
  ].join('\n'))
  await window.webContents.executeJavaScript("document.querySelector('.dy-command-message[data-message-state=complete]')?.scrollIntoView({block:'start'})")
  window.webContents.invalidate()
  await new Promise(resolve=>setTimeout(resolve,350))
  fs.writeFileSync(path.join(outputDir,'reference-history-'+viewport.label+'.png'),(await window.webContents.capturePage()).toPNG())
  window.destroy()
  return {label:viewport.label,ok:result.ok&&completed.ok,live:result,completed}
}

async function inspectResponsePolish(window, viewport) {
  window.webContents.setBackgroundThrottling(false)
  const result = await window.webContents.executeJavaScript([
    '(async () => {',
    '  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))',
    '  const until = async probe => { for (let i = 0; i < 65; i++) { const value = probe(); if (value) return value; await wait(40) } }',
    "  const phase = name => fetch('/api/ui-smoke/response-polish?phase=' + name, { method:'POST' })",
    "  const chatNav = await until(() => document.querySelector('#nexus-nav-chat')); chatNav?.click(); await until(() => document.querySelector('.dy-command-textarea')); document.querySelectorAll('.dy-chat-profile')[1]?.click(); await wait(200)",
    "  const textarea = await until(() => document.querySelector('.dy-command-textarea')); const send = document.querySelector('button[aria-label=\"Send message\"]'); if (!textarea || !send) return { reason:'missing composer' }",
    "  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(textarea, 'Response presentation fixture'); textarea.dispatchEvent(new Event('input', { bubbles:true })); await wait(150); send.click()",
    "  const live = await until(() => document.querySelector('.dy-work-timeline--live')); if (!live) return { reason:'missing live timeline' }; live.querySelector('summary').click()",
    "  if (!(await phase('tools')).ok) return { reason:'tool frames unavailable' }",
    "  const diff = await until(() => document.querySelector('.dy-reply-file .dy-reply-diff')); if (!diff) return { reason:'tool diff missing', timeline:live.textContent.slice(0, 250) }",
    "  const added = diff.querySelector('[data-kind=add]'); const removed = diff.querySelector('[data-kind=remove]'); const style = node => node ? getComputedStyle(node).backgroundColor : ''; const numbered = [...added?.querySelectorAll('.dy-reply-diff__line') || []].some(node => node.textContent === '9')",
    "  const signs = added?.querySelector('.dy-reply-diff__sign')?.textContent === '+' && removed?.querySelector('.dy-reply-diff__sign')?.textContent === '−' && style(added) !== style(removed) && numbered",
    "  const pending = Boolean(document.querySelector('.dy-reply-file .dy-code-changes__action[data-change=active]'))",
    "  const command = live.querySelector('.dy-work-group[data-kind=commands] .dy-work-step'); command?.querySelector('summary')?.click(); await wait(100)",
    "  const commandReady = Boolean(command?.open && command.querySelector('[aria-label=\"Copy command\"]') && command.textContent.includes('npm run lint'))",
    "  const controls = [...command?.querySelectorAll('.dy-reply-wrap, .dy-reply-copy-detail') || []]; const transparentControls = controls.length >= 2 && controls.every(button => { const css = getComputedStyle(button); return css.backgroundColor === 'rgba(0, 0, 0, 0)' && css.backgroundImage === 'none' && css.boxShadow === 'none' && parseFloat(css.fontSize) <= 11.5 })",
    "  const compactCode = parseFloat(getComputedStyle(command.querySelector('.dy-reply-code__text code')).fontSize) <= 11.5",
    "  const replySelector = '.dy-command-message-body .dy-command-response-markdown[data-streaming=true]'",
    "  let typingAnimation = false; const observeTyping = new MutationObserver(() => { if (document.querySelector(replySelector)?.dataset.revealing === 'true') typingAnimation = true })",
    "  observeTyping.observe(document.querySelector('.dy-command-messages'), { childList:true, attributes:true, attributeFilter:['data-revealing'], subtree:true })",
    "  if (!(await phase('delta')).ok) { observeTyping.disconnect(); return { reason:'delta unavailable' } }",
    "  const partial = await until(() => document.querySelector(replySelector)); const liveText = Boolean(await until(() => partial?.textContent.includes('Updated the client title. ✅') && live.textContent.includes('Writing response'))); observeTyping.disconnect()",
    "  const output = command?.querySelector('[aria-label=Output]'); const commandDone = Boolean(command?.open && command.dataset.status === 'done' && output?.textContent.includes('Lint passed') && output.textContent.includes(String.fromCharCode(10)) && command.querySelector('[aria-label=\"Copy output\"]'))",
    "  const applied = Boolean(document.querySelector('.dy-reply-file .dy-code-changes__action[data-change=modified]'))",
    "  const lastParagraph = partial?.querySelector('p'); const caretCleared = Boolean(lastParagraph && partial.dataset.revealing === 'false' && ['none','normal'].includes(getComputedStyle(lastParagraph,'::after').content))",
    "  document.documentElement.dataset.duiMotion = 'reduced'; await wait(80); const motionOff = Boolean(lastParagraph && getComputedStyle(lastParagraph, '::after').animationName === 'none' && getComputedStyle(lastParagraph).animationName === 'none')",
    "  if (!(await phase('final')).ok) return { reason:'final unavailable' }",
    "  const final = await until(() => document.querySelector('.dy-command-message[data-message-state=complete]')); const finalDiff = final?.querySelector('.dy-reply-markdown .dy-reply-diff__row[data-kind=add]'); const completed = !!finalDiff && finalDiff.textContent.includes('new title') && final.textContent.includes('The change is scoped to the title.') && !final.querySelector('.dy-command-response-markdown[data-streaming=true]')",
    "  const keptOpen = live.isConnected && live.open && command?.open && !live.classList.contains('dy-work-timeline--live'); const bounded = diff.scrollWidth > diff.clientWidth && document.documentElement.scrollWidth <= innerWidth + 1",
    "  const measure = selector => document.querySelector(selector)?.getBoundingClientRect()",
    "  const main = measure('.au-chat-reading'), row = measure('.dy-command-composer__row'), turn = measure('.dy-chat-turn'), day = measure('.dy-chat-day')",
    "  const aligned = Boolean(row && turn && day && final && [turn, day, final.getBoundingClientRect()].every(rect => Math.abs(rect.left - row.left) < 2 && Math.abs(rect.right - row.right) < 2))",
    "  const responsive = Boolean(main && row && row.width >= (main.width > 1100 ? Math.min(900, main.width * 0.56) : main.width * 0.66) && row.width <= main.width - 16 && Math.abs((row.left - main.left) - (main.right - row.right)) < 2)",
    "  const composer = document.querySelector('.dy-command-textarea'); const setDraft = value => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(composer, value); composer.dispatchEvent(new Event('input', { bubbles:true })) }",
    "  const emptyHeight = composer.clientHeight; setDraft(Array(40).fill('A line in a long draft').join(String.fromCharCode(10))); await wait(100)",
    "  const longHeight = composer.clientHeight; const draftScrolls = longHeight > emptyHeight && composer.scrollHeight > longHeight && getComputedStyle(composer).overflowY === 'auto'",
    "  setDraft(''); await wait(100); const clearedHeight = composer.clientHeight; const draftShrinks = Math.abs(clearedHeight - emptyHeight) <= 1",
    "  const widths = Object.fromEntries(Object.entries({ main, row, turn, day, reply: final?.getBoundingClientRect(), scroll: measure('.dy-command-messages') }).map(([key, rect]) => [key, { left: rect?.left, width: rect?.width }]))",
    "  const wrap = final?.querySelector('.dy-reply-file button[aria-label=\"Wrap diff lines\"]'); wrap?.click(); await wait(100)",
    "  const wrappedDiff = Boolean(wrap?.getAttribute('aria-pressed') === 'true' && diff.scrollWidth <= diff.clientWidth + 1 && getComputedStyle(diff.querySelector('.dy-reply-diff__row code')).whiteSpace === 'pre-wrap')",
    "  const identity = final?.querySelector('.dy-command-message-identity')?.getBoundingClientRect(); const clock = final?.querySelector('.dy-command-message-runtime')?.getBoundingClientRect(); const header = final?.querySelector('.dy-command-message-header')?.getBoundingClientRect(); const context = final?.querySelector('.dy-command-agent-context')",
    "  const groupedHeader = Boolean(identity && clock && header && context && clock.top >= header.top - 1 && clock.bottom <= header.bottom + 1 && identity.right <= clock.left + 1 && parseFloat(getComputedStyle(context).fontSize) >= 12)",
    "  const timestamp = final?.querySelector('.dy-chat-reply-time'); const tidyTime = Boolean(timestamp?.dateTime && timestamp.title && parseFloat(getComputedStyle(timestamp).fontSize) <= 11.5 && getComputedStyle(timestamp).fontVariantNumeric.includes('tabular-nums'))",
    '  return { ok: Boolean(signs && pending && commandReady && transparentControls && compactCode && tidyTime && typingAnimation && caretCleared && liveText && commandDone && applied && motionOff && completed && keptOpen && bounded && aligned && responsive && draftScrolls && draftShrinks && wrappedDiff && groupedHeader), signs, pending, commandReady, transparentControls, compactCode, tidyTime, typingAnimation, caretCleared, liveText, commandDone, applied, motionOff, completed, keptOpen, bounded, aligned, responsive, draftScrolls, draftShrinks, wrappedDiff, groupedHeader, widths, emptyHeight, longHeight, clearedHeight }',
    '})()',
  ].join('\n'))
  window.showInactive()
  await new Promise((resolve) => setTimeout(resolve, 200))
  fs.writeFileSync(path.join(outputDir, 'response-polish-' + viewport.label + '.png'), (await window.webContents.capturePage()).toPNG())
  window.destroy()
  return { label: viewport.label, ...result }
}

async function inspectScrollOnly(window, viewport) {
  const result = await window.webContents.executeJavaScript([
    '(async () => {',
    '  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))',
    "  document.querySelector('#nexus-nav-chat')?.click(); await wait(500)",
    "  document.querySelectorAll('.dy-chat-profile')[1]?.click(); await wait(300)",
    "  const textarea = document.querySelector('textarea[aria-label=\"Command console message\"]')",
    "  const send = document.querySelector('button[aria-label=\"Send message\"]')",
    "  if (!textarea || !send) return { attempted:false, reason:'missing composer' }",
    "  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(textarea, 'Scroll preservation test')",
    "  textarea.dispatchEvent(new Event('input', { bubbles:true })); await wait(150); send.click()",
    "  for (let i=0; i<50 && !document.querySelector('.dy-command-stop-run'); i++) await wait(100)",
    "  const running = Boolean(document.querySelector('.dy-command-stop-run'))",
    "  const list = document.querySelector('.dy-command-messages')",
    "  if (!list || !running) return { attempted:false, reason:'active turn not established', running }",
    "  const filler = document.createElement('div'); filler.style.height='1800px'; filler.setAttribute('aria-hidden','true'); list.append(filler)",
    "  list.scrollTop = list.scrollHeight; list.dispatchEvent(new Event('scroll')); await wait(150)",
    "  list.dispatchEvent(new WheelEvent('wheel', { deltaY:-400, bubbles:true })); list.scrollTop=0; list.dispatchEvent(new Event('scroll'))",
    "  await wait(1100); filler.style.height='2000px'; await wait(350)",
    "  const stayedInHistory = list.scrollTop < 5",
    "  const latest = document.querySelector('.dy-command-jump-latest button') || document.querySelector('button.dy-command-jump-latest')",
    "  const transcript = list.getBoundingClientRect(); const latestBounds = latest?.getBoundingClientRect(); const clearsTranscript = latestBounds && latestBounds.top >= transcript.bottom - 1",
    "  const composerBounds = document.querySelector('.dy-command-composer__row')?.getBoundingClientRect(); const centeredAboveComposer = Boolean(latestBounds && composerBounds && Math.abs((latestBounds.left + latestBounds.right - composerBounds.left - composerBounds.right) / 2) < 1 && latestBounds.bottom <= composerBounds.top)",
    "  document.documentElement.dataset.duiMotion='reduced'; window.dispatchEvent(new Event('automnia:ui-settings-applied')); await wait(75)",
    "  const reducedMotion = latest?.closest('.dy-command-jump-latest')?.dataset.reducedMotion === 'true'",
    "  latest?.click(); await wait(2200)",
    "  const returnedToLatest = list.scrollHeight - list.clientHeight - list.scrollTop < 4",
    "  const focusedTranscript = document.activeElement === list; const scrollTop = list.scrollTop, maxScrollTop = list.scrollHeight - list.clientHeight; filler.remove(); return { attempted:true, stayedInHistory, returnedToLatest, reducedMotion, clearsTranscript, centeredAboveComposer, focusedTranscript, scrollTop, maxScrollTop }",
    '})()',
  ].join('\n'))
  window.destroy()
  return { label: viewport.label, ok: Boolean(result.attempted && result.stayedInHistory && result.returnedToLatest && result.reducedMotion && result.clearsTranscript && result.centeredAboveComposer && result.focusedTranscript), ...result }
}

async function inspectApprovalOnly(window, viewport) {
  const result = await window.webContents.executeJavaScript([
    '(async () => {',
    '  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))',
    "  for (let i = 0; i < 50 && !document.querySelector('[aria-label=\"Tool approval\"]'); i++) await wait(100)",
    "  const panel = document.querySelector('[aria-label=\"Tool approval\"]')",
    "  const deny = [...(panel?.querySelectorAll('button') || [])].find(button => button.textContent.trim() === 'Deny')",
    "  const showedRequest = Boolean(panel && panel.textContent.includes('fixture command') && deny)",
    "  const race = " + JSON.stringify(process.env.AUTOMNIA_UI_APPROVAL_RACE_FIXTURE === '1'),
    "  const failOnce = " + JSON.stringify(process.env.AUTOMNIA_UI_APPROVAL_RACE_FAILURE === '1'),
    '  if (race) {',
    '    let held = false',
    "    for (let i = 0; i < 60 && !held; i++) { held = (await fetch('/api/ui-smoke/approval-race').then(res => res.json())).held; if (!held) await wait(100) }",
    '    if (!held || !deny) return { showedRequest, held, nextVisible: false, staleRejected: false, released: false }',
    '    deny.click()',
    '    if (failOnce) {',
    '      let errorShown = false',
    "      for (let i = 0; i < 40 && !errorShown; i++) { errorShown = Boolean(document.querySelector('[aria-label=\"Tool approval\"] [role=\"alert\"]')?.textContent.includes('Approval could not be saved.')); if (!errorShown) await wait(50) }",
    '      let released = false',
    "      for (let i = 0; i < 50 && !released; i++) { released = (await fetch('/api/ui-smoke/approval-race').then(res => res.json())).released; if (!released) await wait(50) }",
    '      await wait(200)',
    "      const current = document.querySelector('[aria-label=\"Tool approval\"]')",
    "      const failurePreserved = errorShown && Boolean(current?.textContent.includes('first fixture command'))",
    "      const retry = [...(current?.querySelectorAll('button') || [])].find(button => button.textContent.trim() === 'Deny')",
    '      retry?.click()',
    '      let nextVisible = false',
    "      for (let i = 0; i < 40 && !nextVisible; i++) { nextVisible = Boolean(document.querySelector('[aria-label=\"Tool approval\"]')?.textContent.includes('second fixture command')); if (!nextVisible) await wait(50) }",
    '      return { showedRequest, held, released, failurePreserved, nextVisible, staleRejected: nextVisible }',
    '    }',
    "    let nextVisible = false",
    "    for (let i = 0; i < 30 && !nextVisible; i++) { nextVisible = Boolean(document.querySelector('[aria-label=\"Tool approval\"]')?.textContent.includes('second fixture command')); if (!nextVisible) await wait(50) }",
    '    let released = false',
    "    for (let i = 0; i < 50 && !released; i++) { released = (await fetch('/api/ui-smoke/approval-race').then(res => res.json())).released; if (!released) await wait(50) }",
    '    await wait(200)',
    "    const currentText = document.querySelector('[aria-label=\"Tool approval\"]')?.textContent || ''",
    "    return { showedRequest, held, nextVisible, released, staleRejected: currentText.includes('second fixture command') && !currentText.includes('first fixture command') }",
    '  }',
    '  deny?.click()',
    "  for (let i = 0; i < 50 && document.querySelector('[aria-label=\"Tool approval\"]'); i++) await wait(100)",
    "  return { showedRequest, dismissed: !document.querySelector('[aria-label=\"Tool approval\"]') }",
    '})()',
  ].join('\n'))
  window.destroy()
  const race = process.env.AUTOMNIA_UI_APPROVAL_RACE_FIXTURE === '1'
  const failOnce = process.env.AUTOMNIA_UI_APPROVAL_RACE_FAILURE === '1'
  const ok = race
    ? result.showedRequest && result.held && result.nextVisible && result.released && result.staleRejected && (!failOnce || result.failurePreserved)
    : result.showedRequest && result.dismissed
  return { label: viewport.label, ok: Boolean(ok), approval: result }
}

async function inspectRecruitMarkdownEditor(window, viewport) {
  const inspectScript = [
    "(() => {",
    "  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))",
    "  const waitFor = async (predicate, timeout = 5000) => {",
    "    const started = Date.now()",
    "    while (Date.now() - started < timeout) {",
    "      const value = predicate()",
    "      if (value) return value",
    "      await wait(100)",
    "    }",
    "    return null",
    "  }",
    "  const centerY = (element) => {",
    "    const rect = element ? element.getBoundingClientRect() : null",
    "    return rect ? rect.top + (rect.height / 2) : null",
    "  }",
    "  return (async () => {",
    "    const trigger = document.querySelector('button[data-tone=\"recruit\"]')",
    "    if (!trigger) return { present: false, reason: 'recruit-trigger-missing' }",
    "    trigger.click()",
    "    const modal = await waitFor(() => document.querySelector('[data-dui-modal=\"recruit-agent\"]'))",
    "    if (!modal) return { present: false, reason: 'recruit-modal-missing' }",
    "    let submitCount = 0",
    "    modal.querySelector('form').addEventListener('submit', () => { submitCount += 1 })",
    "    const nextStep = async () => {",
    "      const next = await waitFor(() => {",
    "        const candidate = modal.querySelector('.dui-recruit-primary')",
    "        return candidate && !candidate.disabled ? candidate : null",
    "      }, 5000)",
    "      if (!next) return false",
    "      const beforeStep = modal.querySelector('.dui-recruit-wizard')?.getAttribute('data-step') || ''",
    "      next.click()",
    "      const advanced = await waitFor(() => (modal.querySelector('.dui-recruit-wizard')?.getAttribute('data-step') || '') !== beforeStep, 1200)",
    "      if (!advanced && !next.disabled) next.click()",
    "      await wait(180)",
    "      return Boolean(advanced || (modal.querySelector('.dui-recruit-wizard')?.getAttribute('data-step') || '') !== beforeStep)",
    "    }",
    "    if (!await nextStep()) return { present: false, reason: 'recruit-first-step-next-missing' }",
    "    const nameInput = modal.querySelector('input[placeholder=\"Nova Builder\"]')",
    "    if (!nameInput) return { present: false, reason: 'recruit-name-input-missing', modalText: modal.innerText.slice(0, 260) }",
    "    if (nameInput) {",
    "      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(nameInput, 'Smoke Agent')",
    "      nameInput.dispatchEvent(new Event('input', { bubbles: true }))",
    "      nameInput.dispatchEvent(new Event('change', { bubbles: true }))",
    "      nameInput.blur()",
    "    }",
    "    await wait(80)",
    "    const continueButton = modal.querySelector('.dui-recruit-primary'); const labelNode = Array.from(continueButton.childNodes).find(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim())",
    "    const labelRange = document.createRange(); if (labelNode) labelRange.selectNodeContents(labelNode)",
    "    if (!labelNode || labelRange.getClientRects().length !== 1 || continueButton.scrollWidth > continueButton.clientWidth + 1) return {present:false, reason:'recruit-footer-label-does-not-fit'}",
    "    const profileAdvanced = modal.querySelector('.dui-recruit-advanced')",
    "    if (profileAdvanced && !profileAdvanced.open) profileAdvanced.querySelector('summary').click()",
    "    const classTrigger = await waitFor(() => modal.querySelector('.dui-recruit-choice-trigger'), 1500)",
    "    if (!classTrigger) return { present: false, reason: 'recruit-class-choice-missing' }",
    "    classTrigger.scrollIntoView({block:'center'}); classTrigger.focus()",
    "    classTrigger.dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowDown', bubbles:true, cancelable:true}))",
    "    let classPopup = await waitFor(() => modal.querySelector('.dui-recruit-select-popup'), 1200)",
    "    if (!classPopup) return { present:false, reason:'recruit-class-keyboard-open-failed', trigger:classTrigger.outerHTML }",
    "    await wait(800)",
    "    const options = Array.from(classPopup.querySelectorAll('[role=option]'))",
    "    if (options.length < 2) return { present:false, reason:'recruit-class-options-missing', popup:classPopup.outerHTML }",
    "    const popupRect = classPopup.getBoundingClientRect(); const modalRect = modal.getBoundingClientRect()",
    "    if (popupRect.left < modalRect.left - 1 || popupRect.right > modalRect.right + 1 || popupRect.top < modalRect.top - 1 || popupRect.bottom > modalRect.bottom + 1) return { present:false, reason:'recruit-class-popup-clipped', popupRect:popupRect.toJSON(), modalRect:modalRect.toJSON() }",
    "    const nextOption = options.find(option => option.getAttribute('aria-selected') !== 'true' && option.getAttribute('aria-disabled') !== 'true')",
    "    const nextLabel = nextOption?.querySelector('strong')?.textContent?.trim() || ''",
    "    if (!nextOption || !nextLabel) return { present:false, reason:'recruit-class-choice-unavailable' }",
    "    const selectedOption = options.find(option => option.getAttribute('aria-selected') === 'true') || options[0]",
    "    selectedOption.focus(); selectedOption.dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowDown', bubbles:true, cancelable:true}))",
    "    await waitFor(() => document.activeElement === nextOption, 1500)",
    "    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true, cancelable:true}))",
    "    await waitFor(() => classTrigger.textContent.includes(nextLabel), 1500)",
    "    if (!classTrigger.textContent.includes(nextLabel)) return { present:false, reason:'recruit-class-selection-not-saved', nextLabel, current:classTrigger.textContent }",
    "    classTrigger.focus(); classTrigger.dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowDown', bubbles:true, cancelable:true})); await wait(120)",
    "    if (!modal.querySelector('.dui-recruit-select-popup')) return {present:false, reason:'recruit-class-reopen-failed'}",
    "    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true, cancelable:true})); await wait(120)",
    "    if (!modal.isConnected || classTrigger.hasAttribute('data-popup-open') || !classTrigger.textContent.includes(nextLabel)) return {present:false, reason:'recruit-class-escape-or-draft-failed'}",
    "    if (!await nextStep()) return { present: false, reason: 'recruit-profile-step-next-missing', modalText: modal.innerText.slice(0, 320), inputValue: nameInput.value }",
    "    const accessTrigger = modal.querySelector('.dui-recruit-choice-trigger')",
    "    if (!accessTrigger) return { present:false, reason:'recruit-access-choice-missing' }",
    "    accessTrigger.scrollIntoView({block:'center'}); accessTrigger.focus(); accessTrigger.dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowDown', bubbles:true, cancelable:true}))",
    "    const accessPopup = await waitFor(() => modal.querySelector('.dui-recruit-select-popup'), 1200)",
    "    const accessOption = accessPopup && Array.from(accessPopup.querySelectorAll('[role=option]')).find(option => option.getAttribute('aria-selected') !== 'true' && option.getAttribute('aria-disabled') !== 'true')",
    "    const accessLabel = accessOption?.querySelector('strong')?.textContent?.trim() || ''",
    "    if (!accessOption || !accessLabel) return { present:false, reason:'recruit-access-options-missing' }",
    "    accessOption.click(); await wait(120)",
    "    if (!accessTrigger.textContent.includes(accessLabel)) return { present:false, reason:'recruit-access-selection-not-saved' }",
    "    if (!await nextStep()) return { present: false, reason: 'recruit-runtime-step-next-missing', modalText: modal.innerText.slice(0, 320) }",
    "    const openInstructions = async () => { const details = modal.querySelector('.dui-recruit-instructions'); if (details && !details.open) details.querySelector('summary').click(); return await waitFor(() => modal.querySelector('.dui-recruit-code-input'), 1500) }",
    "    await openInstructions()",
    "    const input = modal ? modal.querySelector('.dui-recruit-code-input') : null",
    "    const preview = modal ? modal.querySelector('.dui-recruit-code-preview') : null",
    "    const editor = modal ? modal.querySelector('.dui-recruit-code-editor') : null",
    "    const firstTab = modal ? modal.querySelector('.dui-recruit-file-tabs button[data-md-tone]') : null",
    "    if (!modal || !input || !preview || !editor || !firstTab) {",
    "      return { present: false, reason: 'recruit-markdown-controls-missing', modalText: modal.innerText.slice(0, 420) }",
    "    }",
    "    input.focus()",
    "    const editedContent = input.value + '\\nSmoke review: preserve my operating-file edits.\\n'",
    "    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, editedContent)",
    "    input.dispatchEvent(new Event('input', { bubbles: true }))",
    "    await wait(120)",
    "    modal.querySelector('.dui-recruit-secondary').click()",
    "    await wait(120)",
    "    if (!await nextStep()) return { present: false, reason: 'recruit-return-to-files-failed' }",
    "    await openInstructions()",
    "    const editsPreserved = modal.querySelector('.dui-recruit-code-input')?.value === editedContent",
    "    const reviewRequiresExplicitRecruit = submitCount === 0 && modal.querySelector('.dui-recruit-wizard')?.getAttribute('data-step') === '4' && /Recruit agent/i.test(modal.querySelector('.dui-recruit-primary')?.textContent || '')",
    "    modal.querySelector('.dui-recruit-code-input')?.focus()",
    "    await wait(120)",
    "    const currentInput = modal.querySelector('.dui-recruit-code-input')",
    "    const currentPreview = modal.querySelector('.dui-recruit-code-preview')",
    "    const currentEditor = modal.querySelector('.dui-recruit-code-editor')",
    "    const currentTab = modal.querySelector('.dui-recruit-file-tabs button[data-md-tone]')",
    "    const inputStyle = getComputedStyle(currentInput)",
    "    const previewStyle = getComputedStyle(currentPreview)",
    "    const editorStyle = getComputedStyle(currentEditor)",
    "    const beforeStyle = getComputedStyle(currentTab, '::before')",
    "    const icon = currentTab.querySelector('.dui-recruit-file-tab__icon')",
    "    const name = currentTab.querySelector('.dui-recruit-file-tab__name')",
    "    const type = currentTab.querySelector('.dui-recruit-file-tab__type')",
    "    const centers = [icon, name, type].filter(element => element?.getBoundingClientRect().height).map(centerY)",
    "    const centerSpread = centers.length ? Math.max(...centers) - Math.min(...centers) : null",
    "    return {",
    "      present: true,",
    "      reviewRequiresExplicitRecruit,",
    "      editsPreserved,",
    "      activeFile: firstTab.textContent.replace(/\\s+/g, ' ').trim(),",
    "      inputBackgroundColor: inputStyle.backgroundColor,",
    "      inputBackgroundImage: inputStyle.backgroundImage,",
    "      inputTextFillColor: inputStyle.webkitTextFillColor,",
    "      previewColor: previewStyle.color,",
    "      editorBackgroundColor: editorStyle.backgroundColor,",
    "      editorBorderColor: editorStyle.borderColor,",
    "      pseudoBeforeContent: beforeStyle.content,",
    "      pseudoBeforeDisplay: beforeStyle.display,",
    "      tabGridTemplateColumns: getComputedStyle(currentTab).gridTemplateColumns,",
    "      tabChildCenterSpread: centerSpread === null ? null : Math.round(centerSpread * 100) / 100,",
    "      iconRect: icon ? { width: Math.round(icon.getBoundingClientRect().width), height: Math.round(icon.getBoundingClientRect().height) } : null,",
    "      typeRect: type ? { width: Math.round(type.getBoundingClientRect().width), height: Math.round(type.getBoundingClientRect().height) } : null,",
    "    }",
    "  })()",
    "})()",
  ].join('\n')
  const inspectionPromise = window.webContents.executeJavaScript(inspectScript)
  for (let i = 0; i < 80; i += 1) {
    if (await window.webContents.executeJavaScript("Boolean(document.querySelector('.dui-recruit-select-popup'))")) {
      fs.writeFileSync(path.join(outputDir, 'ui-recruit-select-' + viewport.label + '.png'), (await window.webContents.capturePage()).toPNG())
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  const inspection = await inspectionPromise
  await window.webContents.executeJavaScript("document.querySelector('[data-dui-modal=\\\"recruit-agent\\\"] .dui-recruit-close')?.click()")
  await new Promise((resolve) => setTimeout(resolve, 120))
  return inspection
}

async function inspectHelpAssistant(window) {
  const inspectScript = [
    "(() => {",
    "  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))",
    "  const waitFor = async (predicate, timeout = 3000) => {",
    "    const started = Date.now()",
    "    while (Date.now() - started < timeout) {",
    "      const value = predicate()",
    "      if (value) return value",
    "      await wait(50)",
    "    }",
    "    return null",
    "  }",
    "  return (async () => {",
    "    const trigger = document.querySelector('button[data-tone=\"help\"]')",
    "    if (!trigger) return { attempted: false, reason: 'help-trigger-missing' }",
    "    trigger.click()",
    "    const panel = await waitFor(() => document.querySelector('.dui-help-panel'))",
    "    const input = panel ? panel.querySelector('textarea[aria-label=\"Ask Automnia Assistant\"]') : null",
    "    const welcome = panel ? panel.querySelector('.dui-help-welcome') : null",
    "    const close = panel ? panel.querySelector('button[aria-label=\"Close Automnia Assistant\"]') : null",
    "    const overlay = document.querySelector('.dui-help-overlay')",
    "    input?.focus()",
    "    if (input) {",
    "      const valueSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set",
    "      valueSetter?.call(input, 'Keep the assistant open while I type.')",
    "      input.dispatchEvent(new Event('input', { bubbles: true }))",
    "    }",
    "    await wait(1200)",
    "    overlay?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))",
    "    await wait(80)",
    "    const result = {",
    "      attempted: true,",
    "      panelPresent: Boolean(panel),",
    "      inputPresent: Boolean(input),",
    "      welcomePresent: Boolean(welcome),",
    "      closePresent: Boolean(close),",
    "      draftValue: input ? input.value : '',",
    "      remainsOpenAfterTyping: Boolean(document.querySelector('.dui-help-panel')),",
    "      remainsOpenAfterBackdropPress: Boolean(document.querySelector('.dui-help-panel')),",
    "      panelText: panel ? panel.innerText.replace(/\\s+/g, ' ').trim() : '',",
    "    }",
    "    close?.click()",
    "    await wait(80)",
    "    return { ...result, closed: !document.querySelector('.dui-help-panel') }",
    "  })()",
    "})()",
  ].join('\n')
  return window.webContents.executeJavaScript(inspectScript)
}

async function inspectWorkspaceNavigation(window) {
  const tabScript = [
    "(() => {",
    "  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))",
    "  const waitFor = async (predicate, timeout = 5000) => {",
    "    const started = Date.now()",
    "    while (Date.now() - started < timeout) {",
    "      const value = predicate()",
    "      if (value) return value",
    "      await wait(100)",
    "    }",
    "    return null",
    "  }",
    "  const summarizePanel = (panel) => {",
    "    const panelRect = panel ? panel.getBoundingClientRect() : null",
    "    const panelText = panel ? panel.innerText.replace(/\\s+/g, ' ').trim() : ''",
    "    return {",
    "      panelTextLength: panelText.length,",
    "      panelTextSample: panelText.slice(0, 180),",
    "      panelRect: panelRect ? { width: Math.round(panelRect.width), height: Math.round(panelRect.height) } : null,",
    "      activeLoaders: panel ? panel.querySelectorAll('[class*=\"animate-pulse\"]').length : 0,",
    "    }",
    "  }",
    "  const inspectCommandConsole = (panel) => {",
    "    const commandConsole = panel ? panel.querySelector('[data-dui-panel=\"command-console\"]') : null",
    "    const textarea = commandConsole ? commandConsole.querySelector('textarea') : null",
    "    const sendButton = commandConsole ? commandConsole.querySelector('button[aria-label=\"Send message\"]') : null",
    "    const attachButton = commandConsole ? commandConsole.querySelector('button[aria-label=\"Add files\"]') : null",
    "    const stopButton = commandConsole ? commandConsole.querySelector('button.dy-command-stop-run') : null",
    "    const busyIndicator = commandConsole ? commandConsole.querySelector('.dy-command-busy') : null",
    "    const busyStatus = commandConsole ? commandConsole.querySelector('.dy-command-busy-status') : null",
    "    const traceChip = commandConsole ? commandConsole.querySelector('button.dy-command-message-chip.is-trace') : null",
    "    const evidencePreview = commandConsole ? commandConsole.querySelector('.dy-command-evidence-preview') : null",
    "    const activityTimeline = commandConsole ? commandConsole.querySelector('.dy-work-timeline--live') : null",
    "    const activityTimelineStatus = activityTimeline ? activityTimeline.querySelector('.dy-work-timeline__announcement') : null",
    "    const thinkingDots = activityTimeline ? activityTimeline.querySelector('.dy-work-timeline__thinking-dots') : null",
    "    const conversationSearchButton = commandConsole ? commandConsole.querySelector('button[aria-label=\"Search conversation\"]') : null",
    "    const conversationSearchPanel = commandConsole ? commandConsole.querySelector('#agent-chat-history-search') : null",
    "    const visibleText = commandConsole ? commandConsole.innerText.replace(/\\s+/g, ' ').trim() : ''",
    "    const messages = commandConsole ? commandConsole.querySelector('.dy-command-messages') : null",
    "    const messagesRect = messages ? messages.getBoundingClientRect() : null",
    "    const stopRect = stopButton ? stopButton.getBoundingClientRect() : null",
    "    return {",
    "      present: Boolean(commandConsole),",
    "      textLength: commandConsole ? commandConsole.innerText.replace(/\\s+/g, ' ').trim().length : 0,",
    "      hasTextarea: Boolean(textarea),",
    "      textareaAriaLabel: textarea ? textarea.getAttribute('aria-label') || '' : '',",
    "      textareaPlaceholder: textarea ? textarea.getAttribute('placeholder') || '' : '',",
    "      sendButtonPresent: Boolean(sendButton),",
    "      stopInComposer: Boolean(stopButton?.closest('.dy-command-composer__actions') && !textarea?.value),",
    "      attachButtonPresent: Boolean(attachButton),",
    "      conversationSearchButtonPresent: Boolean(conversationSearchButton),",
    "      conversationSearchExpanded: conversationSearchButton ? conversationSearchButton.getAttribute('aria-expanded') || '' : '',",
    "      conversationSearchPanelPresent: Boolean(conversationSearchPanel),",
    "      stopButtonPresent: Boolean(stopButton),",
    "      stopButtonAriaLabel: stopButton ? stopButton.getAttribute('aria-label') || '' : '',",
    "      stopButtonText: stopButton ? stopButton.textContent.replace(/\\s+/g, ' ').trim() : '',",
    "      stopButtonRect: stopRect ? { width: Math.round(stopRect.width), height: Math.round(stopRect.height) } : null,",
    "      busyIndicatorText: busyIndicator ? busyIndicator.textContent.replace(/\\s+/g, ' ').trim() : '',",
    "      busyStatusRole: busyStatus ? busyStatus.getAttribute('role') || '' : '',",
    "      busyStatusAriaLive: busyStatus ? busyStatus.getAttribute('aria-live') || '' : '',",
    "      busyStatusAriaLabel: busyStatus ? busyStatus.getAttribute('aria-label') || '' : '',",
    "      traceChipPresent: Boolean(traceChip),",
    "      traceChipTagName: traceChip ? traceChip.tagName : '',",
    "      traceChipText: traceChip ? traceChip.textContent.replace(/\\s+/g, ' ').trim() : '',",
    "      traceChipTitle: traceChip ? traceChip.getAttribute('title') || '' : '',",
    "      traceChipAriaLabel: traceChip ? traceChip.getAttribute('aria-label') || '' : '',",
    "      evidencePreviewPresent: Boolean(evidencePreview),",
    "      evidencePreviewOpen: evidencePreview ? Boolean(evidencePreview.open) : false,",
    "      evidencePreviewAriaLabel: evidencePreview ? evidencePreview.getAttribute('aria-label') || '' : '',",
    "      evidenceSummaryText: evidencePreview ? evidencePreview.querySelector('summary')?.textContent.replace(/\\s+/g, ' ').trim() || '' : '',",
    "      activityTimelinePresent: Boolean(activityTimeline),",
    "      activityTimelineStatusRole: activityTimelineStatus ? activityTimelineStatus.getAttribute('role') || '' : '',",
    "      activityTimelineAriaLive: activityTimelineStatus ? activityTimelineStatus.getAttribute('aria-live') || '' : '',",
    "      activityTimelineStatusText: activityTimelineStatus ? activityTimelineStatus.textContent.replace(/\\s+/g, ' ').trim() : '',",
    "      thinkingDotsPresent: Boolean(thinkingDots),",
    "      thinkingDotsCount: thinkingDots ? thinkingDots.querySelectorAll('i').length : 0,",
    "      gatewayAcceptedVisible: /Gateway accepted the live chat run\\./.test(visibleText),",
    "      runTraceVisible: /\\brun\\s+ui-smoke-run\\b/i.test(visibleText),",
      "      messagesRole: messages ? messages.getAttribute('role') || '' : '',",
    "      messagesAriaLive: messages ? messages.getAttribute('aria-live') || '' : '',",
    "      messagesAriaRelevant: messages ? messages.getAttribute('aria-relevant') || '' : '',",
    "      messagesAriaLabel: messages ? messages.getAttribute('aria-label') || '' : '',",
    "      messagesRect: messagesRect ? { width: Math.round(messagesRect.width), height: Math.round(messagesRect.height) } : null,",
    "    }",
    "  }",
    "  const inspectAgentLayout = (panel) => {",
    "    const workspace = panel ? panel.querySelector('.dy-agents-workspace') : null",
    "    const party = panel ? panel.querySelector('.dy-active-party-pane') : null",
    "    const registry = panel ? panel.querySelector('.agent-registry-pane') : null",
    "    const consolePane = panel ? panel.querySelector('.dy-chat-workspace') : null",
    "    const rect = (element) => {",
    "      const value = element ? element.getBoundingClientRect() : null",
    "      return value ? { left: Math.round(value.left), top: Math.round(value.top), right: Math.round(value.right), bottom: Math.round(value.bottom), width: Math.round(value.width), height: Math.round(value.height) } : null",
    "    }",
    "    const workspaceStyle = workspace ? getComputedStyle(workspace) : null",
    "    return {",
    "      viewportWidth: window.innerWidth,",
    "      gridTemplateColumns: workspaceStyle ? workspaceStyle.gridTemplateColumns : '',",
    "      gridTemplateAreas: workspaceStyle ? workspaceStyle.gridTemplateAreas : '',",
    "      workspaceRect: rect(workspace),",
    "      partyRect: rect(party),",
    "      registryRect: rect(registry),",
    "      consoleRect: rect(consolePane),",
    "      chatTitleRect: rect(consolePane?.querySelector('.dy-chat-profile__name')),",
    "      chatRoleRect: rect(consolePane?.querySelector('.dy-chat-profile__role')),",
    "      chatActionsRect: rect(consolePane?.querySelector('.au-history-tools')),",
    "    }",
    "  }",
    "  const inspectMonitorTabs = async () => {",
    "    const monitorTabs = Array.from(document.querySelectorAll('[role=\"tab\"][id^=\"monitor-tab-\"]'))",
    "    const monitorResults = []",
    "    for (const monitorTab of monitorTabs) {",
    "      monitorTab.click()",
    "      await wait(700)",
    "      if (monitorTab.id === 'monitor-tab-gateway' && !document.querySelector('.dy-gateway-panel .gw-event')) {",
    "        document.querySelector('.dy-gateway-restart-button')?.click()",
    "        await waitFor(() => document.querySelectorAll('.dy-gateway-panel .gw-event').length === 50, 5000)",
    "      }",
    "      const controls = monitorTab.getAttribute('aria-controls')",
    "      const panel = controls ? document.getElementById(controls) : null",
    "      if (monitorTab.id === 'monitor-tab-gateway') {",
    "        if (!document.querySelector('.dy-doctor-report-toggle')) document.querySelector('.dy-monitor-doctor-button')?.click()",
    "        const report = await waitFor(() => document.querySelector('.dy-doctor-report-toggle'), 2500)",
    "        if (report?.getAttribute('aria-expanded') === 'false') { report.click(); await wait(150) }",
    "      }",
    "      monitorResults.push({",
    "        id: monitorTab.id,",
    "        label: monitorTab.textContent.replace(/\\s+/g, ' ').trim(),",
    "        controls,",
    "        selected: monitorTab.getAttribute('aria-selected') === 'true',",
    "        ...summarizePanel(panel),",
    "        gatewayRestartButtonPresent: Boolean(document.querySelector('.dy-gateway-restart-button')),",
    "        gatewayRestartButtonDisabled: document.querySelector('.dy-gateway-restart-button')?.disabled === true,",
    "        gatewayRestartButtonTitle: document.querySelector('.dy-gateway-restart-button')?.getAttribute('title') || '',",
    "        gatewayRestartButtonText: document.querySelector('.dy-gateway-restart-button')?.textContent.replace(/\\s+/g, ' ').trim() || '',",
    "        gatewayRuntimeStripPresent: Boolean(document.querySelector('.dy-gateway-summary-card')),",
    "        gatewayRuntimeStripText: document.querySelector('.dy-gateway-summary-card')?.textContent.replace(/\\s+/g, ' ').trim() || '',",
    "        doctorFindingListPresent: Boolean(document.querySelector('.dy-doctor-report__finding-list')),",
    "        doctorFindingText: document.querySelector('.dy-doctor-report__finding-list')?.textContent.replace(/\\s+/g, ' ').trim() || '',",
    "        gatewayActivityRowCount: document.querySelectorAll('.dy-gateway-panel .gw-event').length,",
    "        gatewayCronCardCount: document.querySelectorAll('.dy-gateway-panel [data-cron-job]').length,",
    "        gatewayCronPageText: document.querySelector('.dy-gateway-panel .gw-page-indicator')?.textContent.replace(/\\s+/g, ' ').trim() || '',",
    "        gatewayPanelAnimation: document.querySelector('.dy-gateway-panel') ? getComputedStyle(document.querySelector('.dy-gateway-panel')).animationName : '',",
    "        gatewayPanelFilter: document.querySelector('.dy-gateway-panel') ? getComputedStyle(document.querySelector('.dy-gateway-panel')).filter : '',",
    "        gatewayPanelBackdropFilter: document.querySelector('.dy-gateway-panel') ? getComputedStyle(document.querySelector('.dy-gateway-panel')).backdropFilter : '',",
    "        gatewayLiveDotAnimation: document.querySelector('.dy-gateway-panel .gw-live-state i') ? getComputedStyle(document.querySelector('.dy-gateway-panel .gw-live-state i')).animationName : '',",
      "      })",
    "    }",
    "    const performanceTab = monitorResults.find((tab) => tab.id === 'monitor-tab-performance')",
    "    document.querySelector('#monitor-tab-performance')?.click()",
    "    await wait(150)",
    "    const performancePanel = document.getElementById('monitor-panel-performance')",
    "    const performanceOpenAgentsButton = Array.from(performancePanel?.querySelectorAll('button') || []).find((button) => button.textContent.trim() === 'Open Agents')",
    "    const reportsButton = Array.from(performancePanel?.querySelectorAll('button') || []).find((button) => button.textContent.trim() === 'View mission reports')",
    "    reportsButton?.click()",
    "    const report = await waitFor(() => performancePanel?.querySelector('[data-dui-panel=\"mission-report\"]'), 2000)",
    "    if (performanceTab) { performanceTab.emptyStateOpenAgentsPresent = Boolean(performanceOpenAgentsButton); performanceTab.reportBrowserAvailable = Boolean(report?.querySelector('button[aria-haspopup=\"dialog\"]') && report.textContent.includes('No completed missions yet.')) }",
    "    performanceOpenAgentsButton?.click()",
    "    const agentsNavigationOk = Boolean(await waitFor(() => document.querySelector('#nexus-nav-agents')?.getAttribute('aria-current') === 'page', 3000))",
    "    if (performanceTab) performanceTab.emptyStateOpenAgentsNavigates = agentsNavigationOk",
    "    return monitorResults",
    "  }",
    "  return (async () => {",
    "    const navItems = Array.from(document.querySelectorAll('button[id^=\"nexus-nav-\"]'))",
    "    const results = []",
    "    for (const navItem of navItems) {",
      "      navItem.click()",
    "      const workspaceId = 'nexus-workspace-' + navItem.id.replace('nexus-nav-', '')",
    "      await waitFor(() => {",
    "        const panel = document.getElementById(workspaceId)",
    "        return panel && panel.innerText.replace(/\\s+/g, ' ').trim().length > 80 ? panel : null",
    "      }, 5000)",
    "      await wait(150)",
    "      const panel = document.getElementById(workspaceId)",
    "      const result = {",
    "        id: navItem.id,",
    "        label: navItem.textContent.replace(/\\s+/g, ' ').trim(),",
    "        workspaceId,",
    "        selected: navItem.getAttribute('aria-current') === 'page',",
    "        ...summarizePanel(panel),",
    "      }",
    "      if (navItem.id === 'nexus-nav-chat') {",
    "        result.commandConsole = inspectCommandConsole(panel)",
    "        result.agentLayout = inspectAgentLayout(panel)",
    "      }",
    "      if (navItem.id === 'nexus-nav-agents') result.registryOnly = Boolean(panel?.querySelector('[data-dui-panel=\"agent-registry\"]')) && !panel?.querySelector('.dy-chat-workspace:not([hidden])')",
    "      if (navItem.id === 'nexus-nav-monitor') result.monitorTabs = await inspectMonitorTabs()",
    "      results.push(result)",
    "    }",
    "    if (navItems[0]) {",
      "      navItems[0].click()",
    "      await waitFor(() => document.getElementById('nexus-workspace-chat')?.innerText.replace(/\\s+/g, ' ').trim().length > 80, 5000)",
    "      await wait(300)",
    "    }",
    "    return results",
    "  })()",
    "})()",
  ].join('\n')
  return window.webContents.executeJavaScript(tabScript)
}

async function inspectAgentChatMode(window) {
  const script = [
    "(() => {",
    "  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))",
    "  const waitFor = async (predicate, timeout = 5000) => {",
    "    const started = Date.now()",
    "    while (Date.now() - started < timeout) {",
    "      const value = predicate()",
    "      if (value) return value",
    "      await wait(50)",
    "    }",
    "    return null",
    "  }",
    "  return (async () => {",
    "    const commandConsole = document.querySelector('[data-dui-panel=\"command-console\"]')",
    "    const firstTargetName = commandConsole?.querySelector('.dy-command-target-chip strong')?.textContent?.trim() || ''",
    "    const profiles = [...commandConsole.querySelectorAll('.dy-chat-profile[data-agent-id]')]",
    "    const selectedProfile = () => profiles.find(button => button.querySelector('.dy-chat-profile__name')?.textContent.trim() === firstTargetName) || profiles[0]",
    "    const agentOption = selectedProfile()?.querySelector('.dy-chat-profile__name')",
    "    selectedProfile()?.click()",
    "    const directTargetSelected = Boolean(agentOption && await waitFor(() => selectedProfile()?.getAttribute('aria-pressed') === 'true'))",
    "    const previousOverflow = document.body.style.overflow",
    "    let openButton = commandConsole?.querySelector('button[aria-label=\"Open full-screen chat\"]')",
    "    if (commandConsole?.dataset.compactPanel && commandConsole.dataset.compactPanel !== 'tools') {",
    "      commandConsole.querySelector('[aria-controls=chat-tools]')?.click()",
    "      openButton = await waitFor(() => Array.from(commandConsole.querySelectorAll('button')).find(button => button.getAttribute('aria-label') === 'Open full-screen chat' && button.offsetWidth))",
    "    }",
    "    openButton?.focus()",
    "    openButton?.click()",
    "    const fullScreenPanel = await waitFor(() => document.querySelector('[data-chat-fullscreen=\"true\"]'))",
    "    await wait(80)",
    "    const textarea = fullScreenPanel?.querySelector('textarea[aria-label=\"Command console message\"]')",
    "    const fullScreenRect = fullScreenPanel?.getBoundingClientRect()",
    "    const fullScreenStyle = fullScreenPanel ? getComputedStyle(fullScreenPanel) : null",
    "    const fullScreenPosition = fullScreenStyle ? (fullScreenStyle.getPropertyValue('position') || fullScreenStyle.position || '') : ''",
    "    const fullScreenComputedDisplay = fullScreenStyle?.display || ''",
    "    const fullScreenInlineStyle = fullScreenPanel?.getAttribute('style') || ''",
    "    const fullscreenRuleMatches = fullScreenPanel?.matches('html.dui-pro-overhaul .dy-command-console--fullscreen') || false",
    "    const fullscreenRuleText = Array.from(document.styleSheets).flatMap((sheet) => { try { return Array.from(sheet.cssRules || []).filter((rule) => rule.selectorText?.includes('.dy-command-console--fullscreen')).map((rule) => rule.cssText) } catch { return [] } }).slice(0, 3)",
    "    const textareaFocused = Boolean(textarea && document.activeElement === textarea)",
    "    const activeElementAfterOpen = document.activeElement ? { tag: document.activeElement.tagName, ariaLabel: document.activeElement.getAttribute('aria-label'), className: document.activeElement.className } : null",
    "    let sidebar = fullScreenPanel?.querySelector('.dy-chat-profiles')",
    "    const recipients = fullScreenPanel?.querySelector('.au-recipient-toggle')",
    "    if (recipients) { recipients.click(); await wait(150); sidebar = fullScreenPanel.querySelector('.dy-chat-profiles') }",
    "    const sidebarRect = sidebar?.getBoundingClientRect()",
    "    if (recipients) { recipients.click(); await wait(120) }",
    "    const chatMainRect = fullScreenPanel?.querySelector('.dy-command-console__fullscreen-main')?.getBoundingClientRect()",
    "    const bodyScrollLocked = document.body.style.overflow === 'hidden'",
    "    const editorButton = fullScreenPanel?.querySelector('button.dy-command-console__agent-settings')",
    "    const agentSettingsEnabled = Boolean(editorButton && !editorButton.disabled)",
    "    const expectedAgentName = agentOption?.textContent.trim() || ''",
    "    editorButton?.click()",
    "    const editorProfile = await waitFor(() => document.querySelector('[data-editor-panel=\"profile\"]'))",
    "    const editorAgentName = document.querySelector('[data-editor-header] h2')?.textContent?.trim() || ''",
    "    const settingsOpenedForSelectedAgent = Boolean(editorProfile && expectedAgentName && editorAgentName === expectedAgentName)",
    "    document.querySelector('button[aria-label=\"Close agent settings\"]')?.click()",
    "    await waitFor(() => !document.querySelector('[data-editor-panel=\"profile\"]'))",
    "    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))",
    "    await waitFor(() => document.querySelector('[data-chat-fullscreen=\"false\"]'))",
    "    await wait(80)",
    "    const focusRestoreButton = document.querySelector('.dy-command-console[data-compact-panel] [aria-controls=chat-tools]') || document.querySelector('button[aria-label=\"Open full-screen chat\"]')",
    "    const result = {",
    "      attempted: Boolean(commandConsole && agentOption && openButton),",
    "      directTargetSelected,",
    "      selectedAgentId: selectedProfile()?.dataset.agentId || '',",
    "      selectedProfilePressed: selectedProfile()?.getAttribute('aria-pressed') || '',",
    "      fullScreenOpened: Boolean(fullScreenPanel),",
    "      fullScreenRect: fullScreenRect ? { left: fullScreenRect.left, top: fullScreenRect.top, width: fullScreenRect.width, height: fullScreenRect.height } : null,",
    "      viewportRect: { width: window.innerWidth, height: window.innerHeight },",
    "      fullScreenClassName: fullScreenPanel?.className || '',",
    "      fullScreenInlineStyle,",
    "      fullScreenConnected: Boolean(fullScreenPanel?.isConnected),",
    "      fullScreenParent: fullScreenPanel?.parentElement?.tagName || '',",
    "      documentClassName: document.documentElement.className,",
    "      fullScreenViewport: Boolean(fullScreenRect && Math.abs(fullScreenRect.width - window.innerWidth) <= 1 && Math.abs(fullScreenRect.height - window.innerHeight) <= 1),",
    "      fullScreenPosition,",
    "      fullScreenComputedDisplay,",
    "      fullscreenRuleMatches,",
    "      fullscreenRuleText,",
    "      fullScreenComputed: fullScreenStyle ? { position: fullScreenStyle.getPropertyValue('position'), width: fullScreenStyle.getPropertyValue('width'), height: fullScreenStyle.getPropertyValue('height'), display: fullScreenStyle.getPropertyValue('display'), visibility: fullScreenStyle.getPropertyValue('visibility') } : null,",
    "      leftAgentPanelVisible: Boolean(sidebar && sidebarRect && sidebarRect.width > 0 && sidebarRect.height > 0 && chatMainRect && sidebarRect.top >= chatMainRect.top),",
    "      sidebarRect: sidebarRect ? { left: sidebarRect.left, right: sidebarRect.right, width: sidebarRect.width } : null,",
    "      chatMainRect: chatMainRect ? { left: chatMainRect.left, right: chatMainRect.right, width: chatMainRect.width } : null,",
    "      activeElementAfterOpen,",
    "      leftAgentCount: sidebar?.querySelectorAll('.dy-chat-profile:not(.dy-chat-profile--party)').length || 0,",
    "      escapedMonitorContainment: Boolean(fullScreenPanel && !fullScreenPanel.closest('.dy-agent-console-pane')),",
    "      textareaFocused,",
    "      bodyScrollLocked,",
    "      agentSettingsEnabled,",
    "      settingsOpenedForSelectedAgent,",
    "      fullScreenClosedWithEscape: Boolean(document.querySelector('[data-chat-fullscreen=\"false\"]')),",
    "      bodyScrollRestored: document.body.style.overflow === previousOverflow,",
    "      focusReturnedToLauncher: Boolean(focusRestoreButton && document.activeElement === focusRestoreButton),",
    "    }",
    "    return result",
    "  })()",
    "})()",
  ].join('\n')
  return window.webContents.executeJavaScript(script)
}

async function seedRunningCommandConsole(window) {
  const seedScript = [
    "(() => {",
    "  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))",
    "  const waitFor = async (predicate, timeout = 5000) => {",
    "    const started = Date.now()",
    "    while (Date.now() - started < timeout) {",
    "      const value = predicate()",
    "      if (value) return value",
    "      await wait(100)",
    "    }",
    "    return null",
    "  }",
    "  return (async () => {",
    "    const commandConsole = document.querySelector('[data-dui-panel=\"command-console\"]')",
    "    commandConsole?.querySelector('.dy-chat-profile[data-agent-id]')?.click()",
    "    await wait(120)",
    "    const textarea = commandConsole?.querySelector('textarea[aria-label=\"Command console message\"]')",
    "    if (!commandConsole || !textarea) {",
    "      return { attempted: false, reason: 'command-console-controls-missing' }",
    "    }",
    "    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set",
    "    const setDraft = value => { const field = commandConsole.querySelector('.dy-command-textarea'); setter.call(field, value); field.dispatchEvent(new Event('input', { bubbles: true })) }",
    "    const idleArrow = commandConsole.querySelector('.dy-command-send:disabled svg path')?.getAttribute('d')",
    "    setDraft('/')",
    "    if (!await waitFor(() => commandConsole.querySelectorAll('.chat-shortcuts button').length >= 10)) throw new Error('Missing local chat commands')",
    "    setDraft('/status')",
    "    const statusButton = await waitFor(() => commandConsole.querySelector('.dy-command-send:enabled'))",
    "    statusButton?.click()",
    "    const note = await waitFor(() => commandConsole.querySelector('.chat-command-result'))",
    "    if (!note?.textContent.includes('Gateway')) throw new Error('Local status command failed')",
    "    note.querySelector('button').click()",
    "    setDraft('UI smoke: keep a Command Console run active.')",
    "    const sendButton = await waitFor(() => commandConsole.querySelector('button[aria-label=\"Send message\"]:enabled'), 3000)",
    "    if (!sendButton) return { attempted: false, reason: 'send-button-stayed-disabled' }",
    "    sendButton.click()",
    "    const composerStop = () => commandConsole.querySelector('.dy-command-composer__actions .dy-command-stop-run')",
    "    if (!await waitFor(composerStop)) throw new Error('Expected Stop in the empty composer')",
    "    setDraft('Steer the active reply')",
    "    const steer = await waitFor(() => commandConsole.querySelector('.dy-command-send:enabled'))",
    "    if (!idleArrow || steer?.querySelector('svg path')?.getAttribute('d') !== idleArrow || !commandConsole.querySelector('.dy-command-target-bar .dy-command-stop-run') || composerStop()) throw new Error('Expected the same Send arrow and Stop at the top while drafting')",
    "    setDraft('')",
    "    const stopButton = await waitFor(composerStop)",
    "    const busyIndicator = commandConsole.querySelector('.dy-command-busy')",
    "    const busyStatus = commandConsole.querySelector('.dy-command-busy-status')",
    "    const rect = stopButton ? stopButton.getBoundingClientRect() : null",
    "    return {",
    "      attempted: true,",
    "      stopButtonPresent: Boolean(stopButton),",
    "      stopButtonAriaLabel: stopButton ? stopButton.getAttribute('aria-label') || '' : '',",
    "      stopButtonText: stopButton ? stopButton.textContent.replace(/\\s+/g, ' ').trim() : '',",
    "      stopButtonRect: rect ? { width: Math.round(rect.width), height: Math.round(rect.height) } : null,",
    "      busyIndicatorText: busyIndicator ? busyIndicator.textContent.replace(/\\s+/g, ' ').trim() : '',",
    "      busyStatusRole: busyStatus ? busyStatus.getAttribute('role') || '' : '',",
    "      busyStatusAriaLive: busyStatus ? busyStatus.getAttribute('aria-live') || '' : '',",
    "      busyStatusAriaLabel: busyStatus ? busyStatus.getAttribute('aria-label') || '' : '',",
    "    }",
    "  })()",
    "})()",
  ].join('\n')
  return window.webContents.executeJavaScript(seedScript)
}

async function stopRunningCommandConsole(window) {
  const stopScript = [
    "(() => {",
    "  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))",
    "  const readStats = async () => {",
    "    const response = await fetch('/api/ui-smoke/agent-turn-stream-stats', { cache: 'no-store' })",
    "    return response.json()",
    "  }",
    "  const waitFor = async (predicate, timeout = 5000) => {",
    "    const started = Date.now()",
    "    while (Date.now() - started < timeout) {",
    "      const value = await predicate()",
    "      if (value) return value",
    "      await wait(100)",
    "    }",
    "    return null",
    "  }",
    "  return (async () => {",
    "    const commandConsole = document.querySelector('[data-dui-panel=\"command-console\"]')",
    "    const stopButton = commandConsole ? commandConsole.querySelector('button.dy-command-stop-run') : null",
    "    const beforeStats = await readStats().catch(() => ({ opened: 0, closed: 0 }))",
    "    if (!commandConsole || !stopButton) {",
    "      return { attempted: false, reason: 'stop-button-missing', beforeStats }",
    "    }",
    "    stopButton.click()",
    "    const closedStats = await waitFor(async () => {",
    "      const stats = await readStats().catch(() => null)",
    "      return stats && stats.closed > beforeStats.closed ? stats : null",
    "    }, 5000)",
    "    const cleared = await waitFor(() => !commandConsole.querySelector('.dy-command-busy'), 5000)",
    "    const afterStats = await readStats().catch(() => closedStats || beforeStats)",
    "    const statusText = commandConsole.innerText.replace(/\\s+/g, ' ').trim()",
    "    return {",
    "      attempted: true,",
    "      clicked: true,",
    "      beforeStats,",
    "      afterStats,",
    "      streamClosed: Boolean(closedStats),",
    "      busyCleared: Boolean(cleared),",
    "      stopButtonPresentAfterClick: Boolean(commandConsole.querySelector('button.dy-command-stop-run')),",
    "      statusTextSample: statusText.slice(0, 220),",
    "    }",
    "  })()",
    "})()",
  ].join('\n')
  return window.webContents.executeJavaScript(stopScript)
}

async function seedMissingProviderAuthCommandConsole(window) {
  const authMissingScript = [
    "(() => {",
    "  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))",
    "  const waitFor = async (predicate, timeout = 5000) => {",
    "    const started = Date.now()",
    "    while (Date.now() - started < timeout) {",
    "      const value = predicate()",
    "      if (value) return value",
    "      await wait(100)",
    "    }",
    "    return null",
    "  }",
    "  return (async () => {",
    "    const agentsNavItem = document.querySelector('#nexus-nav-chat')",
    "    if (agentsNavItem) {",
    "      agentsNavItem.click()",
    "      await wait(500)",
    "    }",
    "    const commandConsole = document.querySelector('[data-dui-panel=\"command-console\"]')",
    "    const textarea = commandConsole ? commandConsole.querySelector('textarea[aria-label=\"Command console message\"]') : null",
    "    commandConsole?.querySelector('.dy-chat-profile[data-agent-id]')?.click()",
    "    await wait(120)",
    "    if (!commandConsole || !textarea) {",
    "      return { attempted: false, reason: 'command-console-controls-missing' }",
    "    }",
    "    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set",
    "    if (setter) setter.call(textarea, 'UI smoke: trigger missing provider auth.')",
    "    else textarea.value = 'UI smoke: trigger missing provider auth.'",
    "    textarea.dispatchEvent(new Event('input', { bubbles: true }))",
    "    const sendButton = await waitFor(() => commandConsole.querySelector('button[aria-label=\"Send message\"]:enabled'), 3000)",
    "    if (!sendButton) return { attempted: false, reason: 'send-button-stayed-disabled' }",
    "    sendButton.click()",
    "    const cta = await waitFor(() => Array.from(commandConsole.querySelectorAll('.dy-command-response-cta')).find((element) => /Connect provider/.test(element.textContent || '')), 5000)",
    "    const message = cta ? cta.closest('.dy-command-message') : null",
    "    const failureKind = message?.dataset.failureKind?.replaceAll('_', ' ') || ''",
    "    const body = message ? message.querySelector('.dy-command-message-body') : null",
    "    const rect = cta ? cta.getBoundingClientRect() : null",
    "    return {",
    "      attempted: true,",
    "      authMissingCtaPresent: Boolean(cta),",
    "      authMissingCtaText: cta ? cta.textContent.replace(/\\s+/g, ' ').trim() : '',",
    "      authMissingFailureKind: failureKind,",
    "      authMissingBodyText: body ? body.textContent.replace(/\\s+/g, ' ').trim() : '',",
    "      authMissingMessageState: message ? message.getAttribute('data-message-state') || '' : '',",
    "      authMissingMessageTransport: message ? message.getAttribute('data-message-transport') || '' : '',",
    "      authMissingCtaRect: rect ? { width: Math.round(rect.width), height: Math.round(rect.height) } : null,",
    "    }",
    "  })()",
    "})()",
  ].join('\n')
  return window.webContents.executeJavaScript(authMissingScript)
}

async function seedRedactedFailedCommandConsole(window) {
  const failedCommandScript = [
    "(() => {",
    "  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))",
    "  const waitFor = async (predicate, timeout = 5000) => {",
    "    const started = Date.now()",
    "    while (Date.now() - started < timeout) {",
    "      const value = predicate()",
    "      if (value) return value",
    "      await wait(100)",
    "    }",
    "    return null",
    "  }",
    "  return (async () => {",
    "    const agentsNavItem = document.querySelector('#nexus-nav-chat')",
    "    if (agentsNavItem) {",
    "      agentsNavItem.click()",
    "      await wait(500)",
    "    }",
    "    const commandConsole = document.querySelector('[data-dui-panel=\"command-console\"]')",
    "    const textarea = commandConsole ? commandConsole.querySelector('textarea[aria-label=\"Command console message\"]') : null",
    "    commandConsole?.querySelector('.dy-chat-profile[data-agent-id]')?.click()",
    "    await wait(120)",
    "    if (!commandConsole || !textarea) {",
    "      return { attempted: false, reason: 'command-console-controls-missing' }",
    "    }",
    "    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set",
    "    if (setter) setter.call(textarea, 'UI smoke: trigger redacted failed command.')",
    "    else textarea.value = 'UI smoke: trigger redacted failed command.'",
    "    textarea.dispatchEvent(new Event('input', { bubbles: true }))",
    "    const sendButton = await waitFor(() => commandConsole.querySelector('button[aria-label=\"Send message\"]:enabled'), 3000)",
    "    if (!sendButton) return { attempted: false, reason: 'send-button-stayed-disabled' }",
    "    sendButton.click()",
    "    const cta = await waitFor(() => Array.from(commandConsole.querySelectorAll('.dy-command-response-cta')).find((element) => /Restart gateway/.test(element.textContent || '')), 5000)",
    "    const message = cta ? cta.closest('.dy-command-message') : null",
    "    const failureKind = message?.dataset.failureKind?.replaceAll('_', ' ') || ''",
    "    const body = message ? message.querySelector('.dy-command-message-body') : null",
    "    const bodyText = body ? body.textContent.replace(/\\s+/g, ' ').trim() : ''",
    "    const ctaText = cta ? cta.textContent.replace(/\\s+/g, ' ').trim() : ''",
    "    const rect = cta ? cta.getBoundingClientRect() : null",
    "    const rawLeakPattern = /(sk-ui-smoke-failed-command|ui-smoke-bearer-secret|leak@example\\.com|555[)\\s.-]*010[\\s.-]*1280|automnia_session|Users\\\\UiSmoke)/i",
    "    const markerPatterns = [/api_key=\\[redacted\\]/i, /Authorization=\\[redacted\\]/i, /\\[redacted-email\\]/i, /\\[redacted-phone\\]/i, /(?:%USERPROFILE%|~)\\\\AppData\\\\Local\\\\Automnia\\\\secret\\.txt/i, /Cookie=\\[redacted\\]/i]",
    "    return {",
    "      attempted: true,",
    "      redactedFailureCtaPresent: Boolean(cta),",
    "      redactedFailureCtaText: ctaText,",
    "      redactedFailureFailureKind: failureKind,",
    "      redactedFailureBodyText: bodyText,",
    "      redactedFailureMessageState: message ? message.getAttribute('data-message-state') || '' : '',",
    "      redactedFailureMessageTransport: message ? message.getAttribute('data-message-transport') || '' : '',",
    "      redactedFailureMarkersPresent: markerPatterns.every((pattern) => pattern.test(bodyText)),",
    "      redactedFailureRawLeakAbsent: !rawLeakPattern.test(bodyText + ' ' + ctaText),",
    "      redactedFailureCtaRect: rect ? { width: Math.round(rect.width), height: Math.round(rect.height) } : null,",
    "    }",
    "  })()",
    "})()",
  ].join('\n')
  return window.webContents.executeJavaScript(failedCommandScript)
}

async function cleanSlateMonitor(window, mode = 'success') {
  const cleanSlateScript = [
    "(() => {",
    "  const mode = " + JSON.stringify(mode),
    "  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))",
    "  const readStats = async () => {",
    "    const response = await fetch('/api/ui-smoke/runtime-monitor-clear-stats', { cache: 'no-store' })",
    "    return response.json()",
    "  }",
    "  const setMode = async () => {",
    "    const response = await fetch('/api/ui-smoke/runtime-monitor-clear-mode?mode=' + encodeURIComponent(mode), { method: 'POST' })",
    "    return response.json().catch(() => null)",
    "  }",
    "  const waitFor = async (predicate, timeout = 5000) => {",
    "    const started = Date.now()",
    "    while (Date.now() - started < timeout) {",
    "      const value = await predicate()",
    "      if (value) return value",
    "      await wait(100)",
    "    }",
    "    return null",
    "  }",
    "  return (async () => {",
    "    const monitorNavItem = document.querySelector('#nexus-nav-monitor')",
    "    if (!monitorNavItem) return { attempted: false, reason: 'monitor-nav-missing' }",
    "    monitorNavItem.click()",
    "    await wait(700)",
    "    const monitorPanel = document.querySelector('[data-dui-panel=\"monitor\"]')",
    "    const cleanButton = Array.from(document.querySelectorAll('button.dy-monitor-tool-button')).find((button) => /Clean Slate|Cleaning|Cleared/i.test(button.textContent || ''))",
    "    const beforeStats = await readStats().catch(() => ({ calls: 0 }))",
    "    if (!monitorPanel || !cleanButton) {",
    "      return { attempted: false, reason: 'clean-slate-button-missing', beforeStats }",
    "    }",
    "    const modeResult = await setMode().catch(() => null)",
    "    const buttonTitle = cleanButton.getAttribute('title') || ''",
    "    cleanButton.click()",
    "    const statusSelector = mode === 'fail' ? '[role=\"alert\"]' : '[role=\"status\"]'",
    "    const statusPattern = mode === 'fail' ? /Clean Slate failed:/ : /Clean Slate complete\\./",
    "    const status = await waitFor(() => Array.from(monitorPanel.querySelectorAll(statusSelector)).find((element) => statusPattern.test(element.textContent || '')), 5000)",
    "    const afterStats = await readStats().catch(() => beforeStats)",
    "    const statusText = status ? status.textContent.replace(/\\s+/g, ' ').trim() : ''",
    "    return {",
      "      attempted: true,",
      "      clicked: true,",
      "      mode,",
      "      modeResult,",
      "      endpointCalled: afterStats.calls > beforeStats.calls,",
      "      beforeStats,",
      "      afterStats,",
      "      buttonTitle,",
      "      statusPresent: Boolean(status),",
      "      statusRole: status ? status.getAttribute('role') || '' : '',",
      "      statusAriaLive: status ? status.getAttribute('aria-live') || '' : '',",
      "      statusText,",
      "      successTextStillPresent: /Clean Slate complete\\./.test(monitorPanel.textContent || ''),",
    "    }",
    "  })()",
    "})()",
  ].join('\n')
  return window.webContents.executeJavaScript(cleanSlateScript)
}

async function restartGatewayFromToolbar(window) {
  const restartScript = [
    "(() => {",
    "  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))",
    "  const readStats = async () => {",
    "    const response = await fetch('/api/ui-smoke/gateway-restart-stats', { cache: 'no-store' })",
    "    return response.json()",
    "  }",
    "  const waitFor = async (predicate, timeout = 5000) => {",
    "    const started = Date.now()",
    "    while (Date.now() - started < timeout) {",
    "      const value = await predicate()",
    "      if (value) return value",
    "      await wait(100)",
    "    }",
    "    return null",
    "  }",
    "  return (async () => {",
    "    const monitorNavItem = document.querySelector('#nexus-nav-monitor')",
    "    if (!monitorNavItem) return { attempted: false, reason: 'monitor-nav-missing' }",
    "    monitorNavItem.click()",
    "    await wait(700)",
    "    const button = document.querySelector('.dy-gateway-restart-button')",
    "    const beforeStats = await readStats().catch(() => ({ calls: 0 }))",
    "    if (!button) return { attempted: false, reason: 'restart-button-missing', beforeStats }",
    "    const buttonTitle = button.getAttribute('title') || ''",
    "    const buttonText = button.textContent.replace(/\\s+/g, ' ').trim()",
    "    button.click()",
    "    const afterStats = await waitFor(async () => {",
    "      const stats = await readStats().catch(() => beforeStats)",
    "      return stats.calls > beforeStats.calls ? stats : null",
    "    }, 5000) || beforeStats",
    "    return {",
    "      attempted: true,",
    "      clicked: true,",
    "      endpointCalled: afterStats.calls > beforeStats.calls,",
    "      beforeStats,",
    "      afterStats,",
    "      buttonTitle,",
    "      buttonText,",
    "    }",
    "  })()",
    "})()",
  ].join('\n')
  return window.webContents.executeJavaScript(restartScript)
}

async function inspectVoiceSettingsPreview(window, viewport) {
  const section = await window.webContents.executeJavaScript([
    '(async () => {',
    '  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))',
    "  document.querySelector('#nexus-nav-settings')?.click()",
    "  for (let attempt = 0; attempt < 60 && !document.querySelector('[data-dui-panel=\"settings\"]'); attempt++) await wait(50)",
    "  const panel = document.querySelector('[data-dui-panel=\"settings\"]')",
    "  panel?.querySelector('[data-settings-section=\"voice\"]')?.click(); await wait(300)",
    "  const microphone = panel?.querySelector('[data-setting-label=\"Allow microphone use in Automnia\"]')",
    "  const checkbox = microphone?.querySelector('input[type=\"checkbox\"]')",
    "  const microphoneCard = microphone?.closest('.dui-settings-card')",
    "  const deviceSelect = microphoneCard?.querySelector('select')",
    "  const microphoneTestButton = [...(microphoneCard?.querySelectorAll('button') || [])].find(button => button.textContent.includes('Test microphone'))",
    "  let microphoneToggleWorks = false",
    "  if (checkbox && deviceSelect && microphoneTestButton) {",
    "    if (checkbox.checked) { checkbox.click(); await wait(120) }",
    "    const disabledWhileOff = !checkbox.checked && deviceSelect.disabled && microphoneTestButton.disabled",
    "    checkbox.click(); await wait(180)",
    "    microphoneToggleWorks = disabledWhileOff && checkbox.checked && !deviceSelect.disabled && !microphoneTestButton.disabled",
    "  }",
    "  microphone?.scrollIntoView({ block: 'center' }); await wait(80)",
    "  const rect = microphone?.getBoundingClientRect()",
    '  return {',
    '    panelPresent: Boolean(panel),',
    "    voiceSectionPresent: Boolean(panel?.querySelector('#settings-section-voice')),",
    "    microphoneTogglePresent: Boolean(microphone?.querySelector('input[type=\"checkbox\"]')),",
    "    microphoneToggleWorks,",
    "    microphoneVisible: Boolean(rect && rect.top < window.innerHeight && rect.bottom > 0),",
    "    reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,",
    '    viewportWidth: window.innerWidth,',
    '    scrollWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),',
    '  }',
    '})()',
  ].join('\n'))
  const focusSetup = await window.webContents.executeJavaScript([
    '(() => {',
    "  const input = document.querySelector('[data-setting-label=\"Allow microphone use in Automnia\"] input[type=\"checkbox\"]')",
    "  const focusable = Array.from(document.querySelectorAll('a[href], button, input:not([type=\"hidden\"]), select, textarea, [tabindex]'))",
    "    .filter(element => element.tabIndex >= 0 && !element.matches(':disabled') && element.getClientRects().length > 0)",
    '  const inputIndex = focusable.indexOf(input)',
    '  const previous = inputIndex > 0 ? focusable[inputIndex - 1] : null',
    '  previous?.focus({ preventScroll: true })',
    '  return { prepared: Boolean(previous && document.activeElement === previous), previousTag: previous?.tagName || null }',
    '})()',
  ].join('\n'))
  window.show()
  window.focus()
  if (window.webContents.debugger.isAttached()) {
    await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
    await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
  } else {
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'TAB' })
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'TAB' })
  }
  const focus = await window.webContents.executeJavaScript([
    '(() => {',
    "  const input = document.querySelector('[data-setting-label=\"Allow microphone use in Automnia\"] input[type=\"checkbox\"]')",
    '  const indicator = input?.nextElementSibling',
    '  return {',
    '    inputFocused: Boolean(input && document.activeElement === input),',
    '    pageFocused: document.hasFocus(),',
    "    keyboardFocusVisible: Boolean(input?.matches(':focus-visible')),",
    "    focusRingWidth: indicator ? getComputedStyle(indicator).outlineWidth : '0px',",
    "    focusRingStyle: indicator ? getComputedStyle(indicator).outlineStyle : 'none',",
    "    focusRingColor: indicator ? getComputedStyle(indicator).outlineColor : 'transparent',",
    "    focusRingOffset: indicator ? getComputedStyle(indicator).outlineOffset : '0px',",
    "    forcedColorsActive: window.matchMedia('(forced-colors: active)').matches,",
    "    forcedColorsRingUsesSystemText: (() => { if (!indicator || !window.matchMedia('(forced-colors: active)').matches) return false; const probe = document.createElement('span'); probe.style.color = 'CanvasText'; document.body.append(probe); const expected = getComputedStyle(probe).color; probe.remove(); return getComputedStyle(indicator).outlineColor === expected })(),",
    '  }',
    '})()',
  ].join('\n'))
  focus.focusRingVisible = focus.focusRingStyle !== 'none' && focus.focusRingWidth !== '0px'
  await new Promise((resolve) => setTimeout(resolve, 80))
  const screenshotPath = path.join(outputDir, 'ui-settings-voice-' + viewport.label + '.png')
  fs.writeFileSync(screenshotPath, (await window.webContents.capturePage()).toPNG())
  const telegram = await window.webContents.executeJavaScript([
    '(async () => {',
    '  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))',
    "  const panel = document.querySelector('[data-dui-panel=\"settings\"]')",
    "  panel?.querySelector('[data-settings-section=\"telegram\"]')?.click()",
    '  await wait(320)',
    "  const ids = panel?.querySelector('[data-setting-label=\"Trusted Telegram user IDs\"] input')",
    "  const policy = panel?.querySelector('[data-setting-label=\"Direct-message access\"] select')",
    '  const field = ids?.closest("[data-setting-label]")',
    '  const originalIds = ids?.value || ""',
    '  const originalPolicy = policy?.value || "pairing"',
    '  const setText = (value) => { const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; setter.call(ids, value); ids.dispatchEvent(new Event("input", { bubbles: true })) }',
    '  const setPolicy = (value) => { const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set; setter.call(policy, value); policy.dispatchEvent(new Event("change", { bubbles: true })) }',
    '  let policySwitchKeepsIds = false',
    '  let publicModeExplained = false',
    '  let legacyUsernameExplained = false',
    '  let pairingModeExplained = false',
    '  if (ids && policy) {',
    '    setText("123456789")',
    '    await wait(50)',
    '    setPolicy("open")',
    '    await wait(50)',
    '    publicModeExplained = Boolean(field && /anyone can message/i.test(field.textContent || ""))',
    '    const visibleOpenIds = panel.querySelector("[data-setting-label=\\\"Trusted Telegram user IDs\\\"] input")?.value',
    '    setText("@old_name")',
    '    await wait(50)',
    '    legacyUsernameExplained = Boolean(field && /OpenClaw ignores legacy @username/i.test(field.textContent || ""))',
    '    setText("123456789")',
    '    await wait(50)',
    '    setPolicy("pairing")',
    '    await wait(50)',
    '    pairingModeExplained = Boolean(field && /IDs listed here are trusted directly/i.test(field.textContent || ""))',
    '    const visiblePairedIds = panel.querySelector("[data-setting-label=\\\"Trusted Telegram user IDs\\\"] input")?.value',
    '    policySwitchKeepsIds = visibleOpenIds === "123456789" && visiblePairedIds === "123456789"',
    '    setText(originalIds)',
    '    await wait(30)',
    '    setPolicy(originalPolicy)',
    '    await wait(50)',
    '  }',
    '  panel?.querySelector("[data-setting-label=\\\"Trusted Telegram user IDs\\\"] input")?.scrollIntoView({ block: "center" })',
    '  await wait(50)',
    '  const currentIds = panel?.querySelector("[data-setting-label=\\\"Trusted Telegram user IDs\\\"] input")',
    '  const currentPolicy = panel?.querySelector("[data-setting-label=\\\"Direct-message access\\\"] select")',
    '  const idsRect = currentIds?.getBoundingClientRect()',
    '  const policyRect = currentPolicy?.getBoundingClientRect()',
    '  return {',
    '    sectionPresent: Boolean(panel?.querySelector("#settings-section-telegram")),',
    '    trustedIdsPresent: Boolean(currentIds),',
    '    accessPolicyPresent: Boolean(currentPolicy),',
    '    policySwitchKeepsIds,',
    '    publicModeExplained,',
    '    legacyUsernameExplained,',
    '    pairingModeExplained,',
    '    controlsVisible: Boolean(idsRect && policyRect && idsRect.width > 0 && idsRect.top >= 0 && idsRect.bottom <= window.innerHeight && idsRect.right <= window.innerWidth + 1 && policyRect.width > 0 && policyRect.right <= window.innerWidth + 1),',
    '    viewportWidth: window.innerWidth,',
    '    scrollWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),',
    '  }',
    '})()'
  ].join('\n'))
  const telegramScreenshotPath = path.join(outputDir, 'ui-settings-telegram-' + viewport.label + '.png')
  fs.writeFileSync(telegramScreenshotPath, (await window.webContents.capturePage()).toPNG())
  const reducedMotionExpected = process.env.AUTOMNIA_UI_SMOKE_REDUCED_MOTION === '1'
  const forcedColorsExpected = process.env.AUTOMNIA_UI_SMOKE_FORCED_COLORS === '1'
  const ok = section.panelPresent && section.voiceSectionPresent && section.microphoneTogglePresent
    && section.microphoneToggleWorks && section.microphoneVisible && (!reducedMotionExpected || section.reducedMotion) && section.scrollWidth <= section.viewportWidth + 1
    && focusSetup.prepared && focus.inputFocused && focus.focusRingVisible
    && telegram.sectionPresent && telegram.trustedIdsPresent && telegram.accessPolicyPresent
    && telegram.policySwitchKeepsIds && telegram.publicModeExplained && telegram.legacyUsernameExplained && telegram.pairingModeExplained && telegram.controlsVisible
    && telegram.scrollWidth <= telegram.viewportWidth + 1
    && (!forcedColorsExpected || (focus.forcedColorsActive && focus.forcedColorsRingUsesSystemText))
  return { ok: Boolean(ok), ...section, ...focusSetup, ...focus, telegram, screenshotPath, telegramScreenshotPath }
}

async function inspectViewport(viewport) {
  const failures = []
  const consoleErrors = []
  if (process.env.AUTOMNIA_UI_APPROVAL_FIXTURE === '1') {
    await fetch(new URL('/api/ui-smoke/approval-reset', targetUrl), { method: 'POST' })
  }
  if (process.env.AUTOMNIA_UI_CHAT_MODEL_MENU_FIXTURE === '1') {
    await fetch(new URL('/api/ui-smoke/reset-model', targetUrl), { method: 'POST' })
  }
  const window = new BrowserWindow({
    width: viewport.width,
    height: viewport.height,
    show: false,
    backgroundColor: '#030303',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      // Keep Clean Slate and other persisted preferences local to this viewport.
      partition: 'fixture-' + viewport.label,
      offscreen: process.env.AUTOMNIA_UI_RESPONSE_POLISH === '1' || process.env.AUTOMNIA_UI_THEME_FIXTURE === '1' || process.env.AUTOMNIA_UI_AGENT_CALENDAR === '1' || process.env.AUTOMNIA_UI_CHAT_HISTORY === '1',
      preload: path.join(__dirname, 'preload.cjs'),
      sandbox: true,
    },
  })

  window.webContents.on('did-fail-load', (_event, code, description, validatedUrl, isMainFrame) => {
    if (isMainFrame) failures.push({ code, description, url: validatedUrl })
  })
  window.webContents.on('render-process-gone', (_event, details) => {
    failures.push({ code: 'render-process-gone', description: details.reason })
  })

  await window.loadURL(targetUrl)
  const reducedMotionEmulated = process.env.AUTOMNIA_UI_SMOKE_REDUCED_MOTION === '1'
  const forcedColorsEmulated = process.env.AUTOMNIA_UI_SMOKE_FORCED_COLORS === '1'
  const activityFixture = process.env.AUTOMNIA_UI_ACTIVITY_FIXTURE === '1'
  if (reducedMotionEmulated || forcedColorsEmulated || activityFixture) {
    window.webContents.debugger.attach('1.3')
    const features = []
    if (reducedMotionEmulated) features.push({ name: 'prefers-reduced-motion', value: 'reduce' })
    else if (activityFixture) features.push({ name: 'prefers-reduced-motion', value: 'no-preference' })
    if (forcedColorsEmulated) features.push({ name: 'forced-colors', value: 'active' })
    await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
      features,
    })
  }
  await new Promise((resolve) => setTimeout(resolve, 1200))
  // Use the actual sign-in form against the isolated fixture API. Desktop launch
  // tokens no longer sign users into their Automnia account automatically.
  await window.webContents.executeJavaScript([
    "(async () => {",
    "    const email = document.querySelector('input[type=\"email\"]')",
    "    const password = document.querySelector('input[type=\"password\"]')",
    "    if (!email || !password) return",
    "    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set",
    "    setValue.call(email, 'ui-smoke@example.com'); email.dispatchEvent(new Event('input', { bubbles: true }))",
    "    setValue.call(password, 'fixture-password-only'); password.dispatchEvent(new Event('input', { bubbles: true }))",
    "    await new Promise((resolve) => setTimeout(resolve, 100))",
    "    const submit = Array.from(document.querySelectorAll('button')).find((button) => button.textContent.trim() === 'Sign in')",
    "    submit?.click()",
    "  })()"
  ].join('\n'))
  await new Promise((resolve) => setTimeout(resolve, 1200))
  if (process.env.AUTOMNIA_UI_PACKAGE_FIXTURE === '1') {
    const { inspectAgentExport } = require(${JSON.stringify(path.join(repoRoot, 'scripts/lib/agent-export-smoke.cjs'))})
    return inspectAgentExport(window, { outputDir, viewport })
  }
  if (process.env.AUTOMNIA_UI_CHAT_HISTORY === '1') {
    const { inspectChatHistory } = require(${JSON.stringify(path.join(repoRoot, 'scripts/lib/chat-history-smoke.cjs'))})
    return inspectChatHistory(window, { outputDir, viewport })
  }
  if (process.env.AUTOMNIA_UI_GATEWAY_WORKSPACE === '1') {
    const { inspectGatewayWorkspace } = require(${JSON.stringify(path.join(repoRoot, 'scripts/lib/gateway-workspace-smoke.cjs'))})
    return inspectGatewayWorkspace(window, { outputDir, viewport })
  }
  if (process.env.AUTOMNIA_UI_AGENT_CALENDAR === '1') {
    const { inspectAgentCalendar } = require(${JSON.stringify(path.join(repoRoot, 'scripts/lib/agent-calendar-smoke.cjs'))})
    return inspectAgentCalendar(window, { outputDir, viewport })
  }
  if (process.env.AUTOMNIA_UI_RICH_CHAT === '1') {
    const { inspectRichChat } = require(${JSON.stringify(path.join(repoRoot, 'scripts/lib/rich-chat-smoke.cjs'))})
    return inspectRichChat(window, { viewport, outputDir })
  }
  if (process.env.AUTOMNIA_UI_AGENTS_REFINEMENT === '1') {
    const { inspectAgentsWorkspace } = require(${JSON.stringify(path.join(repoRoot, 'scripts/lib/agents-workspace-smoke.cjs'))})
    return inspectAgentsWorkspace(window, { outputDir, viewport })
  }
  if (process.env.AUTOMNIA_UI_RESPONSIVE_CHAT_FIXTURE === '1') {
    const { inspectResponsiveChat } = require(${JSON.stringify(path.join(repoRoot, 'scripts/lib/responsive-chat-smoke.cjs'))})
    return inspectResponsiveChat(window, { outputDir, targetUrl })
  }
  if (process.env.AUTOMNIA_UI_APPROVAL_FIXTURE === '1') return inspectApprovalOnly(window, viewport)
  if (process.env.AUTOMNIA_UI_CLAWTALK_FAILURE_FIXTURE === '1') return inspectClawTalkFailure(window, viewport)
  if (process.env.AUTOMNIA_UI_CHAT_MODEL_MENU_FIXTURE === '1') return inspectChatModelMenu(window, viewport)
  if (process.env.AUTOMNIA_UI_THEME_FIXTURE === '1') return inspectThemeConsistency(window, viewport)
  if (process.env.AUTOMNIA_UI_AGENT_FINAL_STALL_FIXTURE === '1') return inspectAgentFinalOnStalledStream(window, viewport)
  if (activityFixture && process.env.AUTOMNIA_UI_ACTIVITY_NAME_FIXTURE === '1') return inspectActivityNameBoundary(window, viewport)
  if (activityFixture && process.env.AUTOMNIA_UI_CHAT_REFERENCE_FIXTURE === '1') return inspectChatReference(window, viewport)
  if (activityFixture && process.env.AUTOMNIA_UI_RESPONSE_POLISH === '1') return inspectResponsePolish(window, viewport)
  if (activityFixture) return inspectActivityAnnouncement(window, viewport)
  if (process.env.AUTOMNIA_UI_SCROLL_ONLY === '1') return inspectScrollOnly(window, viewport)
  if (process.env.AUTOMNIA_UI_LAYOUT_ONLY === '1') return inspectLayoutOnly(window, viewport)
  const commandConsoleStopSeed = await seedRunningCommandConsole(window)

  const inspectScript = [
    "(() => {",
    "  const root = document.querySelector('#root')",
    "  const main = document.querySelector('#automnia-main')",
    "  const workspaceContext = document.querySelector('.dy-workspace-context')",
    "  const rootRect = root ? root.getBoundingClientRect() : null",
    "  const mainRect = main ? main.getBoundingClientRect() : null",
    "  const workspaceContextRect = workspaceContext ? workspaceContext.getBoundingClientRect() : null",
    "  const text = document.body.innerText.replace(/\\s+/g, ' ').trim()",
    "  const workspaceNavItems = Array.from(document.querySelectorAll('button[id^=\"nexus-nav-\"]')).map((element) => element.textContent.replace(/\\s+/g, ' ').trim()).filter(Boolean)",
    "  const buttons = Array.from(document.querySelectorAll('button')).filter((button) => {",
    "    const rect = button.getBoundingClientRect()",
    "    return rect.width > 0 && rect.height > 0",
    "  }).length",
    "  const brokenImages = Array.from(document.images).filter((image) => image.complete && image.naturalWidth === 0).map((image) => image.getAttribute('src') || image.currentSrc)",
    "  const scrollWidth = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth)",
    "  return {",
    "    title: document.title,",
    "    textLength: text.length,",
    "    textSample: text.slice(0, 220),",
    "    rootRect: rootRect ? { width: Math.round(rootRect.width), height: Math.round(rootRect.height) } : null,",
    "    mainRect: mainRect ? { left: Math.round(mainRect.left), right: Math.round(mainRect.right), width: Math.round(mainRect.width), height: Math.round(mainRect.height) } : null,",
    "    workspaceContextRect: workspaceContextRect ? { left: Math.round(workspaceContextRect.left), right: Math.round(workspaceContextRect.right), width: Math.round(workspaceContextRect.width), height: Math.round(workspaceContextRect.height) } : null,",
    "    workspaceNavItems,",
    "    visibleButtonCount: buttons,",
    "    brokenImages,",
    "    viewport: { width: window.innerWidth, height: window.innerHeight },",
    "    horizontalOverflowPx: Math.max(0, scrollWidth - window.innerWidth),",
    "  }",
    "})()",
  ].join('\n')
  const dom = await window.webContents.executeJavaScript(inspectScript)
  const workspaceNavigation = await inspectWorkspaceNavigation(window)
  window.showInactive()
  await new Promise((resolve) => setTimeout(resolve, 150))
  const monitorIcons = await window.webContents.executeJavaScript([
    '(async () => {',
    '  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))',
    "  document.querySelector('#nexus-nav-monitor')?.click(); let icons = []",
    "  for (let i = 0; i < 80 && icons.length < 4; i++) { await pause(50); icons = Array.from(document.querySelectorAll('.dy-monitor-tab-list svg.dy-phosphor')) }",
    "  const visible = icons.filter(icon => { const rect = icon.getBoundingClientRect(), path = icon.querySelector('path'); return rect.width > 0 && rect.height > 0 && path && getComputedStyle(path).fill !== 'none' && getComputedStyle(path).stroke === 'none' }).length",
    '  return { ok: icons.length === 4 && visible === 4, total: icons.length, visible }',
    '})()',
  ].join('\n'))
  const settingsIcons = await window.webContents.executeJavaScript([
    '(async () => {',
    '  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))',
    "  document.querySelector('#nexus-nav-settings')?.click()",
    '  let panel',
    "  for (let i = 0; i < 80 && !panel; i++) { await pause(50); panel = document.querySelector('[data-ui-revision=\"settings-v2\"]') }",
    "  if (!panel) return { ok: false, reason: 'settings did not open' }",
    "  const icons = Array.from(panel.querySelectorAll('.dui-settings-nav button svg.dy-settings-glyph'))",
    "  const visibleIcons = icons.filter(icon => { const rect = icon.getBoundingClientRect(); const path = icon.querySelector('path'); return rect.width > 0 && rect.height > 0 && path && getComputedStyle(path).fill !== 'none' && getComputedStyle(path).stroke === 'none' }).length",
    "  const voice = panel.querySelector('[data-settings-section=\"voice\"]'); const categories = panel.querySelector('.dui-settings-compact-nav'); const compact = Boolean(categories?.offsetWidth); if (compact) { categories.value = 'voice'; categories.dispatchEvent(new Event('change', { bubbles: true })) } else voice?.click(); await pause(100)",
    "  const voiceDetails = Array.from(panel.querySelectorAll('.dui-settings-voice-mode small')); const voiceGroup = panel.querySelector('.dui-settings-field:has(.dui-settings-voice-mode)'); const voiceColumns = voiceGroup ? getComputedStyle(voiceGroup).gridTemplateColumns : ''; const voiceDetailsFit = voiceDetails.length === 2 && voiceDetails.every(detail => getComputedStyle(detail).whiteSpace === 'normal' && detail.scrollWidth <= detail.clientWidth + 1)",
    "  const voiceSelected = voice?.getAttribute('data-active') === 'true'; const search = panel.querySelector('input[aria-label=\"Search settings\"]'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(search, 'micrôphone'); search.dispatchEvent(new Event('input', { bubbles: true })); await pause(250)",
    "  const matches = panel.querySelectorAll('[data-search-match=\"true\"]').length; const fields = panel.querySelectorAll('[data-setting-label]').length; const searchValue = search.value; const clear = panel.querySelector('button[aria-label=\"Clear settings search\"]'); clear?.click(); await pause(100); const restored = search.value === '' && document.activeElement === search",
    "  return { ok: icons.length === 11 && icons.length === panel.querySelectorAll('.dui-settings-nav button[data-settings-section]').length && (compact ? categories.options.length === icons.length && categories.value === 'voice' : visibleIcons === icons.length) && voiceSelected && voiceDetailsFit && [1, 2].includes(voiceColumns.trim().split(/\\s+/).length) && matches > 0 && restored, total: icons.length, visibleIcons, voiceSelected, voiceDetailsFit, voiceColumns, matches, fields, searchValue, restored }",
    '})()',
  ].join('\n'))
  await new Promise((resolve) => setTimeout(resolve, 200))
  fs.writeFileSync(path.join(outputDir, 'ui-settings-' + viewport.label + '.png'), (await window.webContents.capturePage()).toPNG())
  const missionLayout = await window.webContents.executeJavaScript([
    '(async () => {',
    "  window.dispatchEvent(new CustomEvent('automnia:navigate', { detail: 'missions' }))",
    '  const started = Date.now()',
    "  while (!document.querySelector('[data-dui-panel=\"missions\"] .dui-mission-stage') && Date.now() - started < 5000) await new Promise(resolve => setTimeout(resolve, 100))",
    "  const stage = document.querySelector('[data-dui-panel=\"missions\"] .dui-mission-stage')",
    "  const objective = stage?.querySelector('textarea[aria-label=\"Mission objective\"]')",
    "  const missionHeader = document.querySelector('.dui-missions-page-head')",
    "  const missionHeaderActions = missionHeader?.querySelector('.dui-missions-page-actions')",
    "  const missionHeaderControls = Array.from(missionHeaderActions?.children || [])",
    '  const missionHeaderRect = missionHeader?.getBoundingClientRect()',
    '  const missionHeaderActionsVisible = Boolean(missionHeaderRect && missionHeaderControls.length === 2 && missionHeaderControls.every((el) => { const rect = el.getBoundingClientRect(); return rect.width > 0 && rect.left >= -1 && rect.right <= window.innerWidth + 1 && rect.left >= missionHeaderRect.left - 1 && rect.right <= missionHeaderRect.right + 1 && el.scrollWidth <= el.clientWidth + 1 }))',
    "  const missionTemplateTexts = Array.from(stage?.querySelectorAll('.dui-template-copy strong, .dui-template-copy small') || [])",
    '  const missionTemplateTextFits = missionTemplateTexts.length >= 10 && missionTemplateTexts.every((el) => el.scrollWidth <= el.clientWidth + 1)',
    "  const missionTile = stage?.querySelector('.dui-template-tile')",
    '  const missionTileDurations = missionTile ? getComputedStyle(missionTile).transitionDuration.split(\',\').map(value => parseFloat(value) * (value.includes(\'ms\') ? 1 : 1000)) : []',
    '  const missionReducedMotion = matchMedia(\'(prefers-reduced-motion: reduce)\').matches || document.documentElement.dataset.duiMotion === \'reduced\'',
    '  const missionTileMotionOk = Boolean(missionTileDurations.length && (missionReducedMotion ? missionTileDurations.every(value => value <= 1.1) : missionTileDurations.some(value => value >= 120 && value <= 180)))',
    "  const grids = Array.from(stage?.querySelectorAll('.dui-template-strip, .dui-segment-grid--organized, .dui-type-grid--organized') || [])",
    "  const sections = Array.from(stage?.querySelectorAll('.dui-mission-main > .dui-card') || []).map(el => el.getBoundingClientRect())",
    '  return { present: Boolean(stage && objective), headerActionsVisible: missionHeaderActionsVisible, templateTextFits: missionTemplateTextFits, tileTransitionMs: missionTileDurations, reducedMotion: missionReducedMotion, tileMotionOk: missionTileMotionOk, stageWidth: stage?.clientWidth || 0, stageOverflow: stage ? Math.max(0, stage.scrollWidth - stage.clientWidth) : -1, objectiveHeight: objective?.getBoundingClientRect().height || 0, mainStackSeparated: sections.length >= 3 && sections.every((rect, index) => !index || rect.top >= sections[index - 1].bottom - 1), grids: grids.map(grid => ({ width: grid.clientWidth, overflow: Math.max(0, grid.scrollWidth - grid.clientWidth), columns: getComputedStyle(grid).gridTemplateColumns })) }',
    '})()',
  ].join('\n'))
  window.showInactive()
  await new Promise((resolve) => setTimeout(resolve, 200))
  fs.writeFileSync(path.join(outputDir, 'ui-missions-' + viewport.label + '.png'), (await window.webContents.capturePage()).toPNG())
  const workboardGraph = process.env.AUTOMNIA_UI_SMOKE_MANY_TASKS === '1' ? { ok: true, skipped: true } : await window.webContents.executeJavaScript([
    '(async () => {',
    '  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))',
    "  const summary = Array.from(document.querySelectorAll('summary')).find(element => element.textContent.trim() === 'Dependency diagram')",
    '  if (!summary) return { ok: false, reason: "missing diagram toggle" }',
    '  summary.click()',
    '  let nodes, edge',
    "  for (let i = 0; i < 100; i++) { await pause(50); nodes = document.querySelectorAll('.react-flow__node'); edge = document.querySelector('.react-flow__edge'); if (nodes.length >= 2 && edge) break }",
    '  if (!nodes || nodes.length < 2 || !edge) return { ok: false, reason: "diagram did not render nodes and edge" }',
    "  const first = document.querySelector('[data-id=\"ui-smoke-task\"]'); const second = document.querySelector('[data-id=\"ui-smoke-dependent\"]')",
    '  const ordered = Boolean(first && second && first.getBoundingClientRect().left < second.getBoundingClientRect().left)',
    '  summary.click(); return { ok: ordered, ordered, nodes: nodes.length }',
    '})()',
  ].join('\n'))
  const workboardVirtual = process.env.AUTOMNIA_UI_SMOKE_MANY_TASKS === '1' ? await window.webContents.executeJavaScript([
    '(async () => {',
    '  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))',
    "  const summary = Array.from(document.querySelectorAll('summary')).find(element => element.textContent.trim() === 'Task overview'); if (!summary) return { ok: false, reason: 'missing overview' }; summary.click()",
    '  let region, table',
    "  for (let i = 0; i < 80 && !table; i++) { await pause(50); region = document.querySelector('[aria-label=\"Scrollable task overview\"]'); table = region?.querySelector('table') }",
    "  if (!table) return { ok: false, reason: 'missing overview table' }",
    "  const renderedBefore = table.querySelectorAll('tbody tr[data-index]').length; const total = Number(table.getAttribute('aria-rowcount'))",
    "  region.scrollTop = region.scrollHeight; region.dispatchEvent(new Event('scroll')); await pause(300)",
    "  const scrolledToEnd = table.textContent.includes('Fixture task 119')",
    "  const filter = document.querySelector('[aria-label=\"Filter workboard overview\"]'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(filter, 'Fixture task 001'); filter.dispatchEvent(new Event('input', { bubbles: true })); await pause(100)",
    "  const filtered = table.textContent.includes('Fixture task 001') && !table.textContent.includes('Fixture task 119') && region.scrollTop === 0",
    "  const clear = Array.from(document.querySelectorAll('button')).find(button => button.textContent.trim() === 'Clear filter'); clear?.click(); await pause(100)",
    "  const all = Array.from(document.querySelectorAll('button')).find(button => button.textContent.trim() === 'Show all rows'); all?.click(); await pause(100)",
    "  const allVisible = table.querySelectorAll('tbody tr[data-index]').length === 122",
    '  summary.click(); return { ok: total === 123 && renderedBefore < 122 && scrolledToEnd && filtered && allVisible, total, renderedBefore, scrolledToEnd, filtered, allVisible }',
    '})()',
  ].join('\n')) : { ok: true, skipped: true }
  const workboardDrawer = viewport.label === 'mobile' ? await window.webContents.executeJavaScript([
    '(async () => {',
    '  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))',
    "  const trigger = Array.from(document.querySelectorAll('button')).find(button => button.textContent.trim() === 'Open task overview')",
    '  if (!trigger) return { ok: false, reason: "missing drawer trigger" }',
    '  trigger.click()',
    '  let close',
    "  for (let i = 0; i < 80 && !close; i++) { await pause(50); close = document.querySelector('button[aria-label=\"Close task overview\"]') }",
    '  if (!close) return { ok: false, reason: "drawer did not open" }',
    "  const table = document.querySelector('table'); const hasTask = Boolean(table && table.textContent.includes('Review accessibility'))",
    "  const region = document.querySelector('[aria-label=\"Scrollable task overview\"]'); const input = document.querySelector('[aria-label=\"Filter workboard overview\"]')",
    "  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(input, 'not-found'); input.dispatchEvent(new Event('input', { bubbles: true })); await pause(100)",
    "  const empty = document.body.textContent.includes('No tasks match this filter.'); const clear = Array.from(document.querySelectorAll('button')).find(button => button.textContent.trim() === 'Clear filter'); clear?.click(); await pause(100)",
    "  const filterWorks = Boolean(empty && clear && table.textContent.includes('Review accessibility')); const keyboardScrollable = region?.tabIndex === 0; const cell = table.querySelector('tbody td'); const wrapsLongValues = cell && getComputedStyle(cell).overflowWrap === 'break-word'",
    '  close.click(); await pause(100)',
    "  return { ok: hasTask && filterWorks && keyboardScrollable && wrapsLongValues && document.activeElement === trigger, hasTask, filterWorks, keyboardScrollable, wrapsLongValues, focusRestored: document.activeElement === trigger }",
    '})()',
  ].join('\n')) : { ok: true, skipped: true }
  await window.webContents.executeJavaScript("document.querySelector('#nexus-nav-chat')?.click()")
  await new Promise((resolve) => setTimeout(resolve, 400))
  fs.writeFileSync(path.join(outputDir, 'ui-agents-' + viewport.label + '.png'), (await window.webContents.capturePage()).toPNG())
  const agentChatMode = await inspectAgentChatMode(window)
  const agentChatFullscreenPreview = await window.webContents.executeJavaScript([
    "(() => (async () => {",
    "  const openButton = document.querySelector('button[aria-label=\"Open full-screen chat\"]')",
    "  openButton?.click()",
    "  const started = Date.now()",
    "  while (Date.now() - started < 3000) {",
    "    const panel = document.querySelector('[data-chat-fullscreen=\"true\"]')",
    "    if (panel) {",
    "      const rect = panel.getBoundingClientRect()",
    "      const sidebar = panel.querySelector('.dy-command-console__sidebar')?.getBoundingClientRect()",
    "      const style = getComputedStyle(panel)",
    "      const foreground = document.elementFromPoint(window.innerWidth / 2, 100)",
    "      return { opened: true, rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height }, sidebar: sidebar ? { left: sidebar.left, right: sidebar.right, width: sidebar.width } : null, visibility: style.visibility, opacity: style.opacity, zIndex: style.zIndex, foreground: foreground ? { tag: foreground.tagName, className: String(foreground.className || ''), text: foreground.textContent?.trim().slice(0, 80) || '' } : null }",
    "    }",
    "    await new Promise((resolve) => setTimeout(resolve, 50))",
    "  }",
    "  return { opened: false }",
    "})())()",
  ].join('\n'))
  await new Promise((resolve) => setTimeout(resolve, 120))
  window.showInactive()
  await new Promise((resolve) => setTimeout(resolve, 240))
  const agentChatFullscreenImage = await window.webContents.capturePage()
  const agentChatFullscreenScreenshotPath = path.join(outputDir, 'ui-agent-chat-fullscreen-' + viewport.label + '.png')
  fs.writeFileSync(agentChatFullscreenScreenshotPath, agentChatFullscreenImage.toPNG())
  if (viewport.label === 'mobile') {
    await window.webContents.executeJavaScript("document.querySelector('[data-chat-fullscreen][data-compact-panel=closed] [aria-controls=chat-tools]')?.click()")
    await new Promise(resolve => setTimeout(resolve, 200))
  }
  const chatIcons = await window.webContents.executeJavaScript([
    '(() => {',
    "  const panel = document.querySelector('[data-chat-fullscreen=\"true\"]'); const icons = Array.from(panel?.querySelectorAll('.dy-command-console__action svg.dy-phosphor') || [])",
    "  const visible = icons.filter(icon => { const rect = icon.getBoundingClientRect(), path = icon.querySelector('path'); return rect.width > 0 && rect.height > 0 && path && getComputedStyle(path).fill !== 'none' && getComputedStyle(path).stroke === 'none' }).length",
    "  const parallel = panel?.querySelector('.au-team-button'); const parallelRect = parallel?.getBoundingClientRect()",
    "  const quick = panel?.querySelector('#agent-chat-quick-links-trigger')?.getBoundingClientRect(); const actionRects = icons.map(icon => icon.closest('button').getBoundingClientRect()); const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top",
    "  const compactHeaderFits = innerWidth > 560 || Boolean(parallelRect && parallelRect.width > 0 && parallelRect.left >= 0 && quick && !actionRects.some(rect => overlaps(rect, quick)))",
    "  const addFiles = panel?.querySelector('button[aria-label=\"Add files\"]'); const project = panel?.querySelector('.dui-project-folder-control__compact-trigger'); const composerFits = addFiles?.nextElementSibling?.contains(project) && !panel.querySelector('button[title=\"Choose and preview attachments\"]') && [addFiles, project].every(button => { const rect = button.getBoundingClientRect(); return rect.width > 0 && rect.left >= -1 && rect.right <= innerWidth + 1 && button.scrollWidth <= button.clientWidth + 1 && Boolean(button.querySelector('svg.dy-phosphor')) })",
    "  const composer = panel?.querySelector('.dy-command-composer__row')?.getBoundingClientRect()",
    "  const transcript = panel?.querySelector('.dy-command-messages')?.getBoundingClientRect()",
    "  const turn = panel?.querySelector('.dy-chat-turn')?.getBoundingClientRect()",
    '  const centered = rect => rect && transcript && rect.left > 0 && rect.right < innerWidth && Math.abs(rect.left + rect.right - transcript.left - transcript.right) < 48',
    '  const aligned = composer && turn && Math.abs(composer.left - turn.left) < 2 && Math.abs(composer.right - turn.right) < 2',
    '  const hasSideSpacing = centered(composer) && centered(turn)',
    '  const readableWidth = innerWidth >= 1000',
    '    ? [composer, turn].every(rect => rect && transcript && rect.width >= Math.min(46 * parseFloat(getComputedStyle(document.documentElement).fontSize), transcript.width * 0.55) && rect.width <= 1100)',
    '    : Boolean(composer && turn && transcript && composer.width >= innerWidth * 0.8 && turn.width >= transcript.width * 0.8)',
    '  return { ok: icons.length >= 3 && visible === icons.length && compactHeaderFits && composerFits, columnFits: Boolean(aligned && hasSideSpacing && readableWidth), composerWidth: composer?.width, turnWidth: turn?.width, total: icons.length, visible, compactHeaderFits, composerFits, parallelWidth: parallelRect?.width }',
    '})()',
  ].join('\n'))
  const projectPanelOpen = await window.webContents.executeJavaScript([
    '(async () => {',
    '  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))',
    "  const trigger = document.querySelector('[data-chat-fullscreen=\"true\"] .dui-project-folder-control__compact-trigger'); if (!trigger) return { ok: false, reason: 'missing project trigger' }; trigger.click()",
    "  let panel; for (let i = 0; i < 80 && !panel; i++) { await pause(50); panel = document.querySelector('.dui-project-folder-control__panel.is-floating') }",
    "  if (!panel) return { ok: false, reason: 'project panel did not open' }",
    "  Array.from(panel.querySelectorAll('button')).find(button => button.textContent.trim() === 'Workspace')?.click()",
    "  await pause(100); const available = !panel.closest('[inert]') && panel.contains(document.activeElement); window.dispatchEvent(new Event('resize')); await pause(100)",
    "  const rect = panel.getBoundingClientRect(); const survivesResize = panel.isConnected && rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1",
    "  const workspace = Boolean(panel.querySelector('.dui-project-folder-control__path') && panel.querySelector('select'))",
    "  const transparent = element => { const style = getComputedStyle(element); return style.backgroundColor === 'rgba(0, 0, 0, 0)' && style.backgroundImage === 'none' }",
    "  const controls = Array.from(document.querySelectorAll('[data-chat-fullscreen=\"true\"] :is(.dy-chat-composer-hint, .dy-command-composer__tools > button, .dui-project-folder-control__compact-trigger)'))",
    "  const transparentControls = controls.length >= 3 && controls.every(transparent)",
    "  const fields = Array.from(panel.querySelectorAll('button, select')); const neutralSurface = /^rgb[(]/.test(getComputedStyle(panel).backgroundColor) && ((rgb) => Math.max(...rgb) - Math.min(...rgb) <= 16)(getComputedStyle(panel).backgroundColor.match(/[0-9]+/g).map(Number)) && fields.every(field => transparent(field) || (field.textContent.trim()==='Workspace' && getComputedStyle(field).backgroundColor==='rgb(28, 30, 31)'))",
    "  const surfaces = fields.filter(element => !transparent(element)).map(element => ({ tag: element.tagName, label: element.textContent.trim().slice(0, 60), background: getComputedStyle(element).background, shadow: getComputedStyle(element).boxShadow }))",
    '  return { ok: available && survivesResize && workspace && transparentControls && neutralSurface, available, survivesResize, workspace, transparentControls, neutralSurface, surfaces }',
    '})()',
  ].join('\n'))
  if (projectPanelOpen.ok) fs.writeFileSync(path.join(outputDir, 'ui-project-workspace-' + viewport.label + '.png'), (await window.webContents.capturePage()).toPNG())
  const projectPermissionsOpen = await window.webContents.executeJavaScript([
    '(async () => {',
    '  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))',
    "  const panel = document.querySelector('.dui-project-folder-control__panel.is-floating'); const permissions = Array.from(panel?.querySelectorAll('button') || []).find(button => button.textContent.trim() === 'Permissions'); permissions?.click()",
    '  await pause(100)',
    "  const [mode, scope] = panel?.querySelectorAll('select') || []; if (!mode || !scope) return false",
    "  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; setter.call(mode, 'full'); mode.dispatchEvent(new Event('change', { bubbles: true })); setter.call(scope, 'custom'); scope.dispatchEvent(new Event('change', { bubbles: true })); await pause(50)",
    "  Array.from(panel.querySelectorAll('input[type=checkbox]')).slice(0, 2).forEach(checkbox => checkbox.click()); await pause(100)",
    "  const action = panel.querySelector('.dui-project-folder-control__footer button'); const rect = panel.getBoundingClientRect(); return mode.value === 'full' && !action?.disabled && action?.textContent.includes('2 agents') && panel.textContent.includes('without approval prompts') && rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1",
    '})()',
  ].join('\n'))
  if (projectPermissionsOpen) fs.writeFileSync(path.join(outputDir, 'ui-project-permissions-' + viewport.label + '.png'), (await window.webContents.capturePage()).toPNG())
  const projectPanelClosed = await window.webContents.executeJavaScript([
    '(async () => {',
    "  const trigger = document.querySelector('[data-chat-fullscreen=\"true\"] .dui-project-folder-control__compact-trigger'); const button = document.querySelector('.dui-project-folder-control__panel.is-floating button'); button?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await new Promise(resolve => setTimeout(resolve, 150))",
    "  const closed = !document.querySelector('.dui-project-folder-control__panel.is-floating'); const restored = document.activeElement === trigger; const fullscreen = Boolean(document.querySelector('[data-chat-fullscreen=\"true\"]'))",
    '  return { ok: closed && restored && fullscreen, closed, restored, fullscreen }',
    '})()',
  ].join('\n'))
  const projectPopover = { ...projectPanelOpen, ...projectPanelClosed, permissions: projectPermissionsOpen, ok: projectPanelOpen.ok && projectPermissionsOpen && projectPanelClosed.ok }
  const quickLinksBounds = await window.webContents.executeJavaScript([
    '(async () => {',
    '  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))',
    "  const trigger = document.getElementById('agent-chat-quick-links-trigger')",
    '  if (!trigger) return { ok: false, reason: "missing trigger" }',
    '  trigger.click()',
    '  let menu',
    "  for (let i = 0; i < 60 && !menu; i++) { await pause(50); menu = document.querySelector('[data-quick-links-menu]') }",
    '  if (!menu) return { ok: false, reason: "menu did not open" }',
    '  await pause(150)',
    '  const rect = menu.getBoundingClientRect()',
    "  const input = menu.querySelector('input'); const focused = document.activeElement === input",
    "  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(input, 'séttings'); input.dispatchEvent(new Event('input', { bubbles: true })); await pause(100)",
    "  const clear = menu.querySelector('button[aria-label=\"Clear quick links search\"]'); const count = menu.querySelector('[role=status]')?.textContent || ''; clear?.click(); await pause(100)",
    '  const searchCleared = Boolean(clear && input.value === "" && document.activeElement === input && /^[1-9]/.test(count)); const diagnostics = { active: document.activeElement?.outerHTML?.slice(0, 200), menuInert: Boolean(menu.closest("[inert]")), inertAncestor: menu.closest("[inert]")?.outerHTML?.slice(0, 180), inputInert: Boolean(input?.closest("[inert]")), ownerExpanded: trigger.getAttribute("aria-expanded"), modalCount: document.querySelectorAll("[aria-modal=true]").length, count, clear: Boolean(clear) }',
    '  const fits = rect.left >= -1 && rect.right <= innerWidth + 1 && rect.top >= -1 && rect.bottom <= innerHeight + 1',
    "  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true })); await pause(75); const imeStayedOpen = menu.isConnected",
    "  input?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))",
    '  await pause(100)',
    '  const closed = !document.querySelector("[data-quick-links-menu]"); const fullscreen = Boolean(document.querySelector("[data-chat-fullscreen=\\\"true\\\"]")); const backgroundInert = document.getElementById("root")?.inert === true',
    "  trigger.click(); await pause(100); const reopened = document.querySelector('[data-quick-links-menu] input'); reopened?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })); await pause(100)",
    "  const tabRestored = Boolean(reopened && !document.querySelector('[data-quick-links-menu]') && document.activeElement === trigger)",
    '  return { ok: fits && focused && searchCleared && imeStayedOpen && closed && tabRestored && fullscreen && backgroundInert, fits, focused, searchCleared, imeStayedOpen, closed, tabRestored, fullscreen, backgroundInert, diagnostics, left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }',
    '})()',
  ].join('\n'))
  const conversationSearchPromise = window.webContents.executeJavaScript([
    '(async () => {',
    '  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))',
    "  const trigger = document.getElementById('agent-chat-history-search-trigger'); if (!trigger) return {ok:false, reason:'missing search trigger'}; trigger.click(); await pause(100)",
    "  const input = document.querySelector('input[aria-label=\"Search retained conversation\"]'); if (!input) return {ok:false, reason:'missing search input'}",
    "  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; const search = async value => {setValue.call(input, value); input.dispatchEvent(new Event('input',{bubbles:true})); await pause(200)}",
    "  await search('cómmand console'); const count = document.querySelector('#agent-chat-history-search [role=status]')?.textContent || ''; const found = /^[1-9]\\d* of [1-9]\\d* messages? · /.test(count)",
    "  await search('definitely-no-such-conversation-42'); const empty = document.querySelector('.dy-command-messages')?.textContent.includes('No retained messages match this search.') && document.querySelector('#agent-chat-history-search [role=status]')?.textContent.includes('0 of 0 messages')",
    '  await pause(800)',
    "  const clear = document.querySelector('button[aria-label=\"Clear conversation search\"]'); clear?.click(); await pause(100); const cleared = !!clear && !input.value && document.activeElement === input",
    "  await search('   '); const whitespace = !document.querySelector('.dy-command-messages')?.textContent.includes('No retained messages match this search.')",
    "  input.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})); await pause(150)",
    "  const closed = !document.querySelector('#agent-chat-history-search'); const fullscreen = !!document.querySelector('[data-chat-fullscreen=\"true\"]'); const restored = document.activeElement === trigger",
    '  return {ok:!!(found && empty && cleared && whitespace && closed && fullscreen && restored), found, count, empty, cleared, whitespace, closed, fullscreen, restored}',
    '})()',
  ].join('\n'))
  for (let i = 0; i < 80; i += 1) {
    if (await window.webContents.executeJavaScript("document.querySelector('#agent-chat-history-search [role=status]')?.textContent.includes('0 of 0 messages') || false")) {
      fs.writeFileSync(path.join(outputDir, 'ui-chat-search-empty-' + viewport.label + '.png'), (await window.webContents.capturePage()).toPNG())
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  const conversationSearch = await conversationSearchPromise
  const attachmentPicker = viewport.label === 'desktop' ? await window.webContents.executeJavaScript([
    '(async () => {',
    "  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))",
    "  const composer = document.querySelector('[data-chat-fullscreen=\"true\"] .dy-command-composer'); const trigger = composer?.querySelector('button[aria-label=\"Add files\"]'); const input = composer?.querySelector('input[type=file][multiple]')",
    '  if (!trigger || !input) return { ok: false, reason: "missing Add files control" }',
    '  let opened = false; input.click = () => { opened = true }; try { trigger.click() } finally { delete input.click }',
    '  if (!opened) return { ok: false, reason: "Add files did not open the native picker" }',
    "  const transfer = new DataTransfer(); transfer.items.add(new File(['hello'], 'ui-smoke-attachment.txt', { type: 'text/plain', lastModified: 1 })); transfer.items.add(new File(['world'], 'ui-smoke-second.txt', { type: 'text/plain', lastModified: 2 }))",
    "  input.files = transfer.files; input.dispatchEvent(new Event('change', { bubbles: true }))",
    "  await pause(100); const oversized = new DataTransfer(); oversized.items.add(new File([new Uint8Array(26 * 1024 * 1024)], 'ui-smoke-too-large.bin')); input.files = oversized.files; input.dispatchEvent(new Event('change', { bubbles: true })); await pause(100); const restrictionShown = Boolean(document.querySelector('.dy-command-upload-error[role=alert]')?.textContent.includes('25 MB'))",
    '  let remove',
    "  for (let i = 0; i < 80 && !remove; i++) { await pause(50); remove = document.querySelector('button[aria-label=\"Remove attached file ui-smoke-attachment.txt\"]') }",
    '  if (!remove) return { ok: false, reason: "file did not reach draft" }',
    "  remove.click(); await pause(50); const draft = composer.querySelector('textarea'); const originalDraft = draft.value; const draftSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; draftSetter.call(draft, 'Preserve this draft'); draft.dispatchEvent(new Event('input', { bubbles: true })); await pause(50); const tray = composer.querySelector('.dy-attachment-tray'); const oneRemaining = tray?.textContent.includes('Attachments 1'); const removeAll = Array.from(tray?.querySelectorAll('button') || []).find(button => button.textContent.trim() === 'Remove all'); removeAll?.click(); await pause(50); const bulkRemoved = Boolean(oneRemaining && removeAll && !composer.querySelector('.dy-attachment-tray') && draft.value === 'Preserve this draft'); draftSetter.call(draft, originalDraft); draft.dispatchEvent(new Event('input', { bubbles: true })); await pause(50)",
    "  composer.dispatchEvent(new DragEvent('dragenter', { bubbles: true, dataTransfer: transfer })); await pause(50)",
    "  const dragFeedback = composer.getAttribute('data-file-drag-active') === 'true' && composer.textContent.includes('Drop files to add them to this draft.')",
    "  composer.dispatchEvent(new DragEvent('dragleave', { bubbles: true, dataTransfer: transfer })); await pause(50); const cleared = composer.getAttribute('data-file-drag-active') === 'false'",
    '  return { ok: opened && restrictionShown && bulkRemoved && dragFeedback && cleared, opened, restrictionShown, bulkRemoved, dragFeedback, cleared }',
    '})()',
  ].join('\n')) : { ok: true, skipped: true }
  await window.webContents.executeJavaScript("document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))")
  await new Promise((resolve) => setTimeout(resolve, 80))
  const recruitMarkdown = await inspectRecruitMarkdownEditor(window, viewport)
  const helpAssistant = await inspectHelpAssistant(window)

  await new Promise((resolve) => setTimeout(resolve, 250))
  const image = await window.webContents.capturePage()
  const screenshotPath = path.join(outputDir, 'ui-smoke-' + viewport.label + '.png')
  fs.writeFileSync(screenshotPath, image.toPNG())
  const commandConsoleStopClick = await stopRunningCommandConsole(window)
  const commandConsoleMissingProviderAuth = await seedMissingProviderAuthCommandConsole(window)
  const commandConsoleRedactedFailure = await seedRedactedFailedCommandConsole(window)
  const monitorGatewayRestart = await restartGatewayFromToolbar(window)
  const monitorCleanSlate = await cleanSlateMonitor(window)
  const monitorCleanSlateFailure = await cleanSlateMonitor(window, 'fail')
  const settingsAccessibility = process.env.AUTOMNIA_UI_SMOKE_ACCESSIBILITY === '1'
    ? await inspectVoiceSettingsPreview(window, viewport)
    : { ok: true, skipped: true }
  if (window.webContents.debugger.isAttached()) window.webContents.debugger.detach()
  window.destroy()

  const bitmap = bitmapStats(image)
  const shellFillsViewport = viewport.label === 'mobile' || dom.mainRect?.right >= dom.viewport.width - 2
  const workspaceNavigationOk = workspaceNavigation.length >= 4 && workspaceNavigation.every((workspaceNavItem) => (
    workspaceNavItem.selected
      && workspaceNavItem.panelTextLength >= 80
      && workspaceNavItem.panelRect?.width > 0
      && workspaceNavItem.panelRect?.height > 0
  ))
  const agentsNavItem = workspaceNavigation.find((workspaceNavItem) => workspaceNavItem.id === 'nexus-nav-agents')
  const agentLayout = workspaceNavigation.find((workspaceNavItem) => workspaceNavItem.id === 'nexus-nav-chat')?.agentLayout
  const chatTitleRect = agentLayout?.chatTitleRect
  const chatRoleRect = agentLayout?.chatRoleRect
  const chatHeaderLabelsDoNotOverlap = Boolean(chatTitleRect && chatRoleRect && (
    chatTitleRect.right <= chatRoleRect.left + 1
      || chatRoleRect.right <= chatTitleRect.left + 1
      || chatTitleRect.bottom <= chatRoleRect.top + 1
      || chatRoleRect.bottom <= chatTitleRect.top + 1
  ))
  const chatNavItem = workspaceNavigation.find((workspaceNavItem) => workspaceNavItem.id === 'nexus-nav-chat')
  const agentLayoutOk = Boolean(agentsNavItem?.registryOnly && chatNavItem?.commandConsole?.present)
  const commandConsoleOk = Boolean(chatNavItem?.commandConsole?.present)
    && chatNavItem.commandConsole.hasTextarea
    && chatHeaderLabelsDoNotOverlap
    && (agentLayout?.chatActionsRect?.top >= agentLayout?.chatTitleRect?.bottom - 1 || agentLayout?.chatActionsRect?.right <= agentLayout?.chatTitleRect?.left + 1)
    && chatNavItem.commandConsole.textareaAriaLabel === 'Command console message'
    && !chatNavItem.commandConsole.sendButtonPresent && chatNavItem.commandConsole.stopInComposer
    && chatNavItem.commandConsole.attachButtonPresent
    && chatNavItem.commandConsole.conversationSearchButtonPresent
    && chatNavItem.commandConsole.conversationSearchExpanded === 'false'
    && !chatNavItem.commandConsole.conversationSearchPanelPresent
    && chatNavItem.commandConsole.stopButtonPresent
    && chatNavItem.commandConsole.stopButtonAriaLabel.startsWith('Stop ')
    && chatNavItem.commandConsole.stopButtonText === 'Stop'
    && chatNavItem.commandConsole.stopButtonRect?.width > 0
    && chatNavItem.commandConsole.stopButtonRect?.height > 0
    && /\d+ active runs?/.test(chatNavItem.commandConsole.busyIndicatorText)
    && chatNavItem.commandConsole.busyStatusRole === 'status'
    && chatNavItem.commandConsole.busyStatusAriaLive === 'polite'
    && /^\d+ Command Console runs? running$/.test(chatNavItem.commandConsole.busyStatusAriaLabel)
    && !chatNavItem.commandConsole.traceChipPresent
    && chatNavItem.commandConsole.traceChipTagName === ''
    && chatNavItem.commandConsole.traceChipText === ''
    && chatNavItem.commandConsole.traceChipTitle === ''
    && chatNavItem.commandConsole.traceChipAriaLabel === ''
    && !chatNavItem.commandConsole.evidencePreviewPresent
    && !chatNavItem.commandConsole.evidencePreviewOpen
    && chatNavItem.commandConsole.evidencePreviewAriaLabel === ''
    && chatNavItem.commandConsole.evidenceSummaryText === ''
    && chatNavItem.commandConsole.activityTimelinePresent
    && chatNavItem.commandConsole.activityTimelineStatusRole === 'status'
    && chatNavItem.commandConsole.activityTimelineAriaLive === 'polite'
    && chatNavItem.commandConsole.activityTimelineStatusText.length > 0
    && !chatNavItem.commandConsole.gatewayAcceptedVisible
    && !chatNavItem.commandConsole.runTraceVisible
    && chatNavItem.commandConsole.messagesRole === 'log'
    && chatNavItem.commandConsole.messagesAriaLive === 'polite'
    && chatNavItem.commandConsole.messagesAriaRelevant === 'additions text'
    && chatNavItem.commandConsole.messagesAriaLabel === 'Command console responses'
    && chatNavItem.commandConsole.messagesRect?.width > 0
    && chatNavItem.commandConsole.messagesRect?.height > 0
    && agentChatMode.attempted
    && agentChatMode.directTargetSelected
    && agentChatMode.fullScreenOpened
    && agentChatMode.fullScreenViewport
    && agentChatMode.fullScreenPosition === 'fixed'
    && agentChatMode.leftAgentPanelVisible
    && agentChatMode.leftAgentCount > 0
    && agentChatMode.escapedMonitorContainment
    && agentChatMode.textareaFocused
    && agentChatMode.bodyScrollLocked
    && agentChatMode.agentSettingsEnabled
    && agentChatMode.settingsOpenedForSelectedAgent
    && agentChatMode.fullScreenClosedWithEscape
    && agentChatMode.bodyScrollRestored
    && agentChatMode.focusReturnedToLauncher
  const monitorNavItem = workspaceNavigation.find((workspaceNavItem) => workspaceNavItem.id === 'nexus-nav-monitor')
  const gatewayMonitorTab = Array.isArray(monitorNavItem?.monitorTabs)
    ? monitorNavItem.monitorTabs.find((innerTab) => innerTab.id === 'monitor-tab-gateway')
    : null
  const monitorTabsOk = Array.isArray(monitorNavItem?.monitorTabs)
    && monitorNavItem.monitorTabs.length === 4
    && monitorNavItem.monitorTabs.map(tab => tab.id).join(',') === 'monitor-tab-gateway,monitor-tab-performance,monitor-tab-logs,monitor-tab-missions'
    && workspaceNavigation.some(item => item.id === 'nexus-nav-calendar')
    && monitorNavItem.monitorTabs.every((innerTab) => (
      innerTab.selected
        && (
          innerTab.panelTextLength > 60
          || (innerTab.id === 'monitor-tab-logs' && innerTab.panelTextSample === 'No activity recorded.')
        )
        && innerTab.panelRect?.width > 0
        && innerTab.panelRect?.height > 0
    ))
  const monitorEmptyStateNavigationOk = monitorNavItem?.monitorTabs?.find((innerTab) => innerTab.id === 'monitor-tab-performance')?.emptyStateOpenAgentsNavigates === true
    && monitorNavItem.monitorTabs.find((innerTab) => innerTab.id === 'monitor-tab-performance')?.emptyStateOpenAgentsPresent === true
    && monitorNavItem.monitorTabs.find((innerTab) => innerTab.id === 'monitor-tab-performance')?.reportBrowserAvailable === true
  const gatewayRestartButtonOk = Boolean(gatewayMonitorTab?.gatewayRestartButtonPresent)
    && gatewayMonitorTab.gatewayRestartButtonDisabled === false
    && /Restart the Automnia Gateway/.test(gatewayMonitorTab.gatewayRestartButtonTitle)
    && /Restart Gateway/.test(gatewayMonitorTab.gatewayRestartButtonText)
  const gatewayRuntimeStripRemovedOk = Boolean(gatewayMonitorTab)
    && gatewayMonitorTab.gatewayRuntimeStripPresent === false
  const gatewayBoundedRendererOk = Boolean(gatewayMonitorTab)
    && gatewayMonitorTab.gatewayActivityRowCount === 50
    && gatewayMonitorTab.gatewayCronCardCount === 8
    && /Page 1 of 3/.test(gatewayMonitorTab.gatewayCronPageText)
    && gatewayMonitorTab.gatewayPanelAnimation === 'none'
    && gatewayMonitorTab.gatewayPanelFilter === 'none'
    && gatewayMonitorTab.gatewayPanelBackdropFilter === 'none'
    && gatewayMonitorTab.gatewayLiveDotAnimation === 'none'
  const doctorStructuredFindingsOk = Boolean(gatewayMonitorTab?.doctorFindingListPresent)
    && /plugin/i.test(gatewayMonitorTab.doctorFindingText)
    && /core\/doctor\/plugin-config/.test(gatewayMonitorTab.doctorFindingText)
    && /stale plugin config remains/i.test(gatewayMonitorTab.doctorFindingText)
    && /Inspect sms plugin/.test(gatewayMonitorTab.doctorFindingText)
    && /openclaw plugins inspect sms --json/.test(gatewayMonitorTab.doctorFindingText)
    && /openclaw doctor --fix/i.test(gatewayMonitorTab.doctorFindingText)
  if (!attachmentPicker.ok) failures.push('Attachment picker: ' + attachmentPicker.reason)
  if (!workboardDrawer.ok) failures.push('Workboard drawer: ' + (workboardDrawer.reason || 'task content or focus restoration failed'))
  if (!workboardGraph.ok) failures.push('Workboard graph: ' + (workboardGraph.reason || 'dependency order is incorrect'))
  if (!workboardVirtual.ok) failures.push('Workboard virtual list: ' + (workboardVirtual.reason || 'scrolling, filtering, or show-all failed'))
  if (!settingsIcons.ok) failures.push('Settings icons: ' + (settingsIcons.reason || 'icons or category navigation failed'))
  if (!monitorIcons.ok) failures.push('Monitor icons: assets are missing or not rendered')
  if (!chatIcons.ok) failures.push('Agent Chat icons: assets are missing or not rendered')
  if (!chatIcons.columnFits) failures.push('Fullscreen Agent Chat: transcript and composer should share a centered column with side spacing')
  if (!projectPopover.ok) failures.push('Project folder popover: ' + (projectPopover.reason || 'focus or close interaction failed'))
  if (!quickLinksBounds.ok) failures.push('Quick Links: ' + (quickLinksBounds.reason || 'menu is outside the viewport or did not close'))
  if (!conversationSearch.ok) failures.push('Conversation search: ' + (conversationSearch.reason || 'search or focus interaction failed'))
  if (!recruitMarkdown.present) failures.push('Recruit wizard: ' + (recruitMarkdown.reason || 'controls were unavailable'))
  for (const [name, passed] of Object.entries({ workspaceNavigationOk, agentLayoutOk, commandConsoleOk, monitorTabsOk, monitorEmptyStateNavigationOk, gatewayRestartButtonOk, gatewayRuntimeStripRemovedOk, gatewayBoundedRendererOk, doctorStructuredFindingsOk })) {
    if (!passed) failures.push(name + ': contract failed; see the corresponding report details')
  }
  const ok = failures.length === 0
    && settingsAccessibility.ok
    && dom.textLength > 120
    && dom.rootRect?.width > 0
    && dom.rootRect?.height > 0
    && shellFillsViewport
    && dom.workspaceNavItems.length >= 4
    && workspaceNavigationOk
    && agentLayoutOk
    && missionLayout.present
    && missionLayout.headerActionsVisible
    && missionLayout.templateTextFits
    && missionLayout.tileMotionOk
    && missionLayout.stageOverflow <= 1
    && missionLayout.objectiveHeight >= 48
    && missionLayout.mainStackSeparated
    && missionLayout.grids.length >= 3
    && missionLayout.grids.every((grid) => grid.width > 0 && grid.overflow <= 1)
    && recruitMarkdown.present
    && recruitMarkdown.reviewRequiresExplicitRecruit
    && recruitMarkdown.editsPreserved
    && recruitMarkdown.inputBackgroundColor === 'rgba(0, 0, 0, 0)'
    && recruitMarkdown.inputBackgroundImage === 'none'
    && (forcedColorsEmulated || recruitMarkdown.previewColor === 'rgb(226, 233, 235)')
    && (forcedColorsEmulated || recruitMarkdown.editorBackgroundColor === 'rgb(7, 9, 10)')
    && recruitMarkdown.pseudoBeforeContent === 'none'
    && recruitMarkdown.pseudoBeforeDisplay === 'none'
    && recruitMarkdown.tabChildCenterSpread <= 1
    && recruitMarkdown.iconRect?.width >= 14
    && recruitMarkdown.iconRect?.width <= 18
    && recruitMarkdown.iconRect?.height >= 14
    && recruitMarkdown.iconRect?.height <= 18
    && recruitMarkdown.typeRect?.width === 0
    && recruitMarkdown.typeRect?.height === 0
    && helpAssistant.attempted
    && helpAssistant.panelPresent
    && helpAssistant.inputPresent
    && helpAssistant.welcomePresent
    && helpAssistant.closePresent
    && helpAssistant.draftValue === 'Keep the assistant open while I type.'
    && helpAssistant.remainsOpenAfterTyping
    && helpAssistant.remainsOpenAfterBackdropPress
    && helpAssistant.closed
    && /Automnia Assistant/.test(helpAssistant.panelText)
    && commandConsoleOk
    && commandConsoleStopClick.attempted
    && commandConsoleStopClick.clicked
    && commandConsoleStopClick.streamClosed
    && commandConsoleStopClick.busyCleared
    && !commandConsoleStopClick.stopButtonPresentAfterClick
    && commandConsoleMissingProviderAuth.attempted
    && commandConsoleMissingProviderAuth.authMissingCtaPresent
    && /Connect provider/.test(commandConsoleMissingProviderAuth.authMissingCtaText)
    && /Connect or refresh the selected provider credentials, then start a new turn\./.test(commandConsoleMissingProviderAuth.authMissingCtaText)
    && /auth missing/i.test(commandConsoleMissingProviderAuth.authMissingFailureKind)
    && /Missing auth for deepseek\. Connect this provider before retrying\./.test(commandConsoleMissingProviderAuth.authMissingBodyText)
    && commandConsoleMissingProviderAuth.authMissingMessageState === 'blocked'
    && commandConsoleMissingProviderAuth.authMissingMessageTransport === 'gateway-chat'
    && commandConsoleMissingProviderAuth.authMissingCtaRect?.width > 0
    && commandConsoleMissingProviderAuth.authMissingCtaRect?.height > 0
    && commandConsoleRedactedFailure.attempted
    && commandConsoleRedactedFailure.redactedFailureCtaPresent
    && /Restart gateway/.test(commandConsoleRedactedFailure.redactedFailureCtaText)
    && /The Gateway connection dropped\. Restart it, confirm it is ready, then start a new turn\./.test(commandConsoleRedactedFailure.redactedFailureCtaText)
    && /gateway disconnect/i.test(commandConsoleRedactedFailure.redactedFailureFailureKind)
    && /Gateway transport error: simulated Command Console failure\./.test(commandConsoleRedactedFailure.redactedFailureBodyText)
    && commandConsoleRedactedFailure.redactedFailureMarkersPresent
    && commandConsoleRedactedFailure.redactedFailureRawLeakAbsent
    && commandConsoleRedactedFailure.redactedFailureMessageState === 'blocked'
    && commandConsoleRedactedFailure.redactedFailureMessageTransport === 'gateway-chat'
    && commandConsoleRedactedFailure.redactedFailureCtaRect?.width > 0
    && commandConsoleRedactedFailure.redactedFailureCtaRect?.height > 0
    && monitorGatewayRestart.attempted
    && monitorGatewayRestart.clicked
    && monitorGatewayRestart.endpointCalled
    && /Restart Gateway/.test(monitorGatewayRestart.buttonText)
    && /Restart the Automnia Gateway/.test(monitorGatewayRestart.buttonTitle)
    && monitorCleanSlate.attempted
    && monitorCleanSlate.clicked
    && monitorCleanSlate.endpointCalled
    && monitorCleanSlate.statusPresent
    && monitorCleanSlate.statusRole === 'status'
    && monitorCleanSlate.statusAriaLive === 'polite'
    && /Clean Slate complete\./.test(monitorCleanSlate.statusText)
    && /Cleared 3 gateway log entries, 2 log tail snapshots, and 4 completed runtime calls\./.test(monitorCleanSlate.statusText)
    && /1 active run was left running\./.test(monitorCleanSlate.statusText)
    && /Session lock sweep scanned 5 locks and removed 1 stale lock\./.test(monitorCleanSlate.statusText)
    && /Durable Automnia transcripts and active Gateway work were preserved\./.test(monitorCleanSlate.statusText)
    && /without stopping active Gateway runs/.test(monitorCleanSlate.buttonTitle)
    && monitorCleanSlate.successTextStillPresent
    && monitorCleanSlateFailure.attempted
    && monitorCleanSlateFailure.clicked
    && monitorCleanSlateFailure.mode === 'fail'
    && monitorCleanSlateFailure.endpointCalled
    && monitorCleanSlateFailure.afterStats.failures > monitorCleanSlateFailure.beforeStats.failures
    && monitorCleanSlateFailure.statusPresent
    && monitorCleanSlateFailure.statusRole === 'alert'
    && /Clean Slate failed:/.test(monitorCleanSlateFailure.statusText)
    && /ui_smoke_monitor_clear_failed/.test(monitorCleanSlateFailure.statusText)
    && /simulated Clean Slate failure/.test(monitorCleanSlateFailure.statusText)
    && !monitorCleanSlateFailure.successTextStillPresent
    && monitorTabsOk
    && monitorEmptyStateNavigationOk
    && gatewayRestartButtonOk
    && gatewayRuntimeStripRemovedOk
    && gatewayBoundedRendererOk
    && doctorStructuredFindingsOk
    && bitmap.nonBlankRatio > 0.02

  return {
    label: viewport.label,
    ok,
    failures,
    consoleErrors: consoleErrors.slice(0, 8),
    screenshotPath,
    bitmap,
    shellFillsViewport,
    dom,
    recruitMarkdown,
    helpAssistant,
    agentChatMode,
    agentChatFullscreenPreview,
    agentChatFullscreenScreenshotPath,
    attachmentPicker,
    workboardDrawer,
    workboardGraph,
    workboardVirtual,
    settingsIcons,
    monitorIcons,
    chatIcons,
    projectPopover,
    quickLinksBounds,
    conversationSearch,
    commandConsoleStopSeed,
    commandConsoleStopClick,
    commandConsoleMissingProviderAuth,
    commandConsoleRedactedFailure,
    monitorGatewayRestart,
    monitorCleanSlate,
    monitorCleanSlateFailure,
    workspaceNavigation,
    missionLayout,
    settingsAccessibility,
  }
}

app.whenReady().then(async () => {
  console.error('[ui-smoke] Electron ready; loading ' + targetUrl)
  const results = []
  const selectedViewports = (process.env.AUTOMNIA_UI_SMOKE_VIEWPORTS || '').split(',').map((value) => value.trim()).filter(Boolean)
  const selectedChecks = selectedViewports.length ? checks.filter((viewport) => selectedViewports.includes(viewport.label)) : checks
  if (!selectedChecks.length) throw new Error('No matching UI smoke viewports selected')
  for (const viewport of selectedChecks) {
    console.error('[ui-smoke] Checking ' + viewport.label + ' viewport')
    results.push(await inspectViewport(viewport))
  }

  const payload = {
    ok: results.every((result) => result.ok),
    url: targetUrl,
    checkedAt: new Date().toISOString(),
    results,
  }
  fs.writeFileSync(path.join(outputDir, 'ui-smoke-results.json'), JSON.stringify(payload, null, 2))
  console.log(JSON.stringify({ ok: payload.ok, report: path.join(outputDir, 'ui-smoke-results.json') }))
  app.exit(payload.ok ? 0 : 1)
}).catch((error) => {
  console.error(error && error.stack ? error.stack : String(error))
  app.exit(1)
})
`, 'utf8')
}

function runElectronSmoke(url) {
  return new Promise((resolve, reject) => {
    const child = spawn(electronPath, [runnerAppDir], {
      cwd: repoRoot,
      env: {
        ...process.env,
        ELECTRON_DISABLE_SECURITY_WARNINGS: 'true',
        ELECTRON_ENABLE_LOGGING: '0',
        AUTOMNIA_UI_SMOKE_OUTPUT_DIR: outputDir,
        AUTOMNIA_UI_SMOKE_URL: url,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })

    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString()
    })
    child.stderr.on('data', (chunk) => {
      const text = chunk.toString()
      stderr += text
      process.stderr.write(text)
    })
    child.on('error', reject)
    child.on('close', (code) => {
      const output = stdout.trim()
      const jsonStart = output.indexOf('{')
      const jsonEnd = output.lastIndexOf('}')
      const jsonText = jsonStart >= 0 && jsonEnd > jsonStart ? output.slice(jsonStart, jsonEnd + 1) : ''
      let payload = null
      if (jsonText) {
        try {
          payload = JSON.parse(jsonText)
        } catch {}
      }

      const reportPath = path.join(outputDir, 'ui-smoke-results.json')
      if (existsSync(reportPath)) { try { payload = JSON.parse(readFileSync(reportPath, 'utf8')) } catch {} }
      if (payload) console.log(JSON.stringify(payload, null, 2))
      if (code !== 0) {
        reject(new Error(`Electron UI smoke failed with exit code ${code}.`))
      } else if (!payload?.ok) {
        reject(new Error('Electron UI smoke did not produce a passing JSON payload.'))
      } else {
        resolve()
      }
    })
  })
}

assertBuildExists()
writeElectronRunner()

const { server, url } = await startStaticServer()
try {
  await runElectronSmoke(url)
} finally {
  await new Promise((resolve) => server.close(resolve))
  rmSync(runnerAppDir, { recursive: true, force: true })
}
