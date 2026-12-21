import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import express from 'express'
import {
  buildStaggeredCronExpression,
  isValidAtScheduleValue,
  isValidCronScheduleExpression,
  normalizeAtScheduleValue,
  normalizeCronScheduleExpression,
  registerShiftRoutes,
} from '../server/routes/shiftRoutes'
import type { RuntimeCronJobSummary, Shift, StartShiftPayload } from '../server/shiftContracts'
import { runGatewayCronJob } from '../server/services/runtime/cronJobRun'

test('manual runs force one early occurrence and distinguish queued, completed and failed responses', async () => {
  const shift: Shift = { id: 'registered-shift', cronId: 'cron-registered', name: 'Report', agent: 'a', every: '1h', durationMinutes: 60, message: 'Report', startedAt: new Date().toISOString(), endsAt: null }
  const job: RuntimeCronJobSummary = { ...shift, source: 'openclaw', status: 'active', nextRunAt: new Date(Date.now() + 36e5).toISOString() }
  const before = structuredClone(job)
  const replies = [
    { ok: true, enqueued: true, runId: 'queued' },
    { ok: true, enqueued: true, runId: 'done', run: { status: 'ok', completionStatus: 'succeeded' } },
    { ok: true, ran: false, reason: 'already-running' },
    { ok: true, enqueued: true, runId: 'failed', run: { status: 'error', error: 'Hosted credits unavailable' } },
  ]
  let calls = 0
  await withShiftTestServer({
    extraListedJobs: [job],
    runCronJob: id => runGatewayCronJob({ request: async (method, params) => {
      assert.equal(method, 'cron.run')
      assert.deepEqual(params, { id: job.cronId, mode: 'force', waitTimeoutMs: 8000 })
      return replies[calls++]
    } }, id),
  }, async (base, { openClawCalls }) => {
    const trigger = async (shiftId = 'cron:cron-registered') => (await fetch(base + '/api/shifts/run', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ shiftId }),
    })).json()
    assert.equal((await trigger()).data.status, 'queued')
    assert.equal((await trigger()).data.status, 'completed')
    assert.match((await trigger()).error.message, /already/)
    assert.match((await trigger()).error.message, /credits unavailable/)
    assert.equal((await trigger('cron:missing')).ok, false)
    assert.deepEqual(job, before)
    job.status = 'paused'
    assert.equal((await trigger()).ok, false)
    assert.equal(calls, 4)
    assert.deepEqual(openClawCalls, [])
  })
})

test('calendar creation accepts dates beyond the shift window and validates recurring time zones', async () => {
  await withShiftTestServer({}, async (base, state) => {
    const start = (input: Partial<StartShiftPayload>) => fetch(`${base}/api/shifts/start`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ calendar: true, agent: 'a', name: 'Calendar task', message: 'Review the project.', ...input }),
    })
    const future = new Date(Date.now() + 30 * 24 * 60 * 60_000).toISOString()
    assert.equal((await start({ scheduleKind: 'at', schedule: future, timezone: 'America/New_York' })).status, 200)
    assert.equal((await start({ scheduleKind: 'cron', schedule: '15 * * * *', timezone: 'America/New_York' })).status, 200)
    assert.equal((await start({ scheduleKind: 'at', schedule: '2020-01-01T10:00:00Z' })).status, 400)
    assert.equal((await start({ scheduleKind: 'cron', schedule: '15 * * * *', timezone: 'Invalid/Zone' })).status, 400)
    assert.equal(state.inputs.length, 2)
    assert.ok(state.inputs.every(input => input.calendar && input.timezone === 'America/New_York'))
  })
})

async function withShiftTestServer<T>(
  overrides: {
    failCreateOnAgent?: string
    failCoordination?: boolean
    activeShifts?: Map<string, Shift>
    extraListedJobs?: RuntimeCronJobSummary[]
    editCronJob?: Parameters<typeof registerShiftRoutes>[1]['editCronJob']
    modelSelectionBlocked?: Parameters<typeof registerShiftRoutes>[1]['modelSelectionBlocked']
    onCreateShift?: (input: StartShiftPayload) => void
    onOpenClaw?: (args: string[]) => { stdout: string; stderr: string; code: number } | Promise<{ stdout: string; stderr: string; code: number }>
    onSweep?: () => Promise<unknown>
    readCronRunHistory?: (id: string) => Promise<unknown>
    runCronJob?: Parameters<typeof registerShiftRoutes>[1]['runCronJob']
    isValidAgentId?: (agentId: string) => boolean
  },
  run: (baseUrl: string, state: { created: Shift[]; attempted: string[]; inputs: StartShiftPayload[]; openClawCalls: string[][] }) => Promise<T>,
): Promise<T> {
  const app = express()
  app.use(express.json())
  const created: Shift[] = []
  const attempted: string[] = []
  const inputs: StartShiftPayload[] = []
  const openClawCalls: string[][] = []
  const activeShifts = overrides.activeShifts || new Map<string, Shift>()

  registerShiftRoutes(app, {
    activeShifts,
    clearShiftRuntimeState: shift => { activeShifts.delete(shift.id) },
    createShiftFromPayload: async (input) => {
      inputs.push(input)
      overrides.onCreateShift?.(input)
      attempted.push(input.agent || '')
      if (overrides.failCreateOnAgent && input.agent === overrides.failCreateOnAgent) {
        throw Object.assign(new Error('entitlement changed'), { statusCode: 403 })
      }
      const shift: Shift = {
        ...input,
        id: `shift-${input.agent || 'default'}`,
        cronId: `cron-${input.agent || 'default'}`,
        agent: input.agent || 'a',
        every: input.schedule || input.every || '1m',
        scheduleKind: input.scheduleKind || 'every',
        scheduleLabel: input.schedule || input.every || '1m',
        durationMinutes: input.durationMinutes || 10,
        startedAt: new Date().toISOString(),
        endsAt: null,
      }
      activeShifts.set(shift.id, shift)
      created.push(shift)
      return shift
    },
    invalidateRuntimeStatusCache: () => undefined,
    isValidAgentId: overrides.isValidAgentId || ((agentId) => /^[a-z0-9-]+$/i.test(agentId)),
    editCronJob: overrides.editCronJob,
    modelSelectionBlocked: overrides.modelSelectionBlocked,
    listActiveCronJobViews: options => ({
      active: [
        ...Array.from(activeShifts.values()).map((shift) => ({
          ...shift,
          source: 'control-center' as const,
          status: 'active',
        })),
        ...(overrides.extraListedJobs || []).filter(job => options?.includeDisabled || job.status !== 'paused'),
      ],
    }),
    readCronRunHistory: overrides.readCronRunHistory,
    runCronJob: overrides.runCronJob ?? (async () => { throw new Error('Unexpected cron run') }),
    mergeHeartbeatRuntimeDefaults: (base, patch) => ({ ...base, ...(patch || {}) }),
    readHeartbeatRuntimeDefaults: async () => ({
      model: 'fixture/model',
      thinking: 'low',
      timeoutSeconds: 300,
      wake: 'now',
      session: 'main',
      announce: false,
      leadAgent: 'a',
    }),
    readHeartbeatRuntimePerAgent: async () => ({}),
    runOpenClaw: async (args) => {
      openClawCalls.push(args)
      return overrides.onOpenClaw ? overrides.onOpenClaw(args) : { stdout: '', stderr: '', code: 0 }
    },
    startManagedTeamSyncOrchestrator: async () => {
      if (overrides.failCoordination) throw new Error('injected orchestrator failure')
    },
    sweepExpiredMissionCronJobs: overrides.onSweep || (async () => undefined),
    writeHeartbeatRuntimeDefaults: async () => undefined,
    writeHeartbeatRuntimePerAgent: async () => undefined,
  })

  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    return await run(baseUrl, { created, attempted, inputs, openClawCalls })
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
  }
}

async function batchRequest(failCreate: boolean, failCoordination: boolean) {
  return withShiftTestServer(
    { failCreateOnAgent: failCreate ? 'b' : undefined, failCoordination },
    async (baseUrl, { created, attempted }) => {
      const response = await fetch(`${baseUrl}/api/shifts/start-batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agentIds: ['a', 'b', 'c'], every: '1m', managedTeamSync: true }),
      })
      return { status: response.status, payload: await response.json(), created, attempted }
    },
  )
}

test('batch entitlement loss retains created IDs and explicitly lists every unstarted agent', async () => {
  const { status, payload, created, attempted } = await batchRequest(true, false)
  assert.equal(status, 200)
  assert.deepEqual(attempted, ['a', 'b'])
  assert.equal(created.length, 1)
  assert.equal(payload.data.outcome, 'partial')
  assert.equal(payload.data.startedCount, 1)
  assert.equal(payload.data.failedCount, 2)
  assert.deepEqual(payload.data.unstartedAgentIds, ['b', 'c'])
  assert.deepEqual(payload.data.shifts.map((shift: Shift) => shift.id), ['shift-a'])
  assert.equal(payload.data.managedTeamSync, false)
})

test('failed coordination never reports managed mode as running and explains created-job policy', async () => {
  const { status, payload, created } = await batchRequest(false, true)
  assert.equal(status, 200)
  assert.equal(created.length, 3)
  assert.equal(payload.data.managedTeamSync, false)
  assert.equal(payload.data.orchestration.status, 'not_started')
  assert.equal(payload.data.orchestration.jobPolicy, 'preserve-created-jobs')
  assert.deepEqual(payload.data.orchestration.affectedShiftIds, ['shift-a', 'shift-b', 'shift-c'])
  assert.match(payload.data.orchestration.detail, /failed to start/)
  assert.equal(payload.data.outcome, 'partial')
})

test('--at schedule validator and normalizer enforce strict ISO-8601 calendar bounds and relative offsets', () => {
  assert.equal(isValidAtScheduleValue('+15m'), true)
  assert.equal(normalizeAtScheduleValue('  15M  '), '+15m')
  assert.equal(normalizeAtScheduleValue('+365d'), '+365d')
  assert.equal(normalizeAtScheduleValue('2026-06-22 12:30:45.250-04:00'), '2026-06-22T12:30:45.250-04:00')
  assert.equal(isValidAtScheduleValue('2024-02-29T00:00:00Z'), true)
  assert.equal(isValidAtScheduleValue('2026-11-26'), true)

  assert.equal(isValidAtScheduleValue(''), false)
  assert.equal(isValidAtScheduleValue('   '), false)
  assert.equal(isValidAtScheduleValue('-15m'), false)
  assert.equal(isValidAtScheduleValue('--delete'), false)
  assert.equal(isValidAtScheduleValue('+0m'), false)
  assert.equal(isValidAtScheduleValue('0s'), false)
  assert.equal(isValidAtScheduleValue('2026-02-29T12:00:00Z'), false)
  assert.equal(isValidAtScheduleValue('2026-02-31T12:00:00Z'), false)
  assert.equal(isValidAtScheduleValue('2026-04-31T08:00:00Z'), false)
  assert.equal(isValidAtScheduleValue('2026-13-01T00:00:00Z'), false)
  assert.equal(isValidAtScheduleValue('2026-06-22T24:00:00Z'), false)
  assert.equal(isValidAtScheduleValue('2026-06-22T12:00:00+25:00'), false)
  assert.equal(isValidAtScheduleValue('2026-06-22T12:00:00Z\n--system-event'), false)
})

test('cron schedule validator blocks CLI flag injection and enforces 5/6-field bounds', () => {
  assert.equal(isValidCronScheduleExpression('0,20,40 * * * *'), true)
  assert.equal(isValidCronScheduleExpression('7,27,47 * * * *'), true)
  assert.equal(isValidCronScheduleExpression('14,34,54 * * * *'), true)
  assert.equal(isValidCronScheduleExpression('*/15 9-17 * * MON-FRI'), true)
  assert.equal(isValidCronScheduleExpression('0 0 12 L * ?'), true)
  assert.equal(isValidCronScheduleExpression('0 9 * * 1#2'), true)
  assert.equal(normalizeCronScheduleExpression('  @Hourly  '), '@hourly')
  assert.equal(normalizeCronScheduleExpression('  0,20,40   *  * *   * '), '0,20,40 * * * *')

  assert.equal(isValidCronScheduleExpression('--help * * * *'), false)
  assert.equal(isValidCronScheduleExpression('-v * * * *'), false)
  assert.equal(isValidCronScheduleExpression('* * * * -'), false)
  assert.equal(isValidCronScheduleExpression('1--5 * * * *'), false)
  assert.equal(isValidCronScheduleExpression('*/0 * * * *'), false)
  assert.equal(isValidCronScheduleExpression('*/65 * * * *'), false)
  assert.equal(isValidCronScheduleExpression('60 * * * *'), false)
  assert.equal(isValidCronScheduleExpression('0 24 * * *'), false)
  assert.equal(isValidCronScheduleExpression('0 0 32 * *'), false)
  assert.equal(isValidCronScheduleExpression('0 0 * 13 *'), false)
  assert.equal(isValidCronScheduleExpression('0 0 * * 8'), false)
  assert.equal(isValidCronScheduleExpression('10-5 * * * *'), false)
  assert.equal(isValidCronScheduleExpression('FOO * * * *'), false)
})

test('buildStaggeredCronExpression produces deterministic team stagger slots and rejects invalid inputs', () => {
  assert.equal(buildStaggeredCronExpression('20m', 0, 3), '0,20,40 * * * *')
  assert.equal(buildStaggeredCronExpression('20m', 1, 3), '7,27,47 * * * *')
  assert.equal(buildStaggeredCronExpression('20m', 2, 3), '14,34,54 * * * *')

  assert.equal(buildStaggeredCronExpression('2h', 0, 3), '0 */2 * * *')
  assert.equal(buildStaggeredCronExpression('2h', 1, 3), '20 */2 * * *')
  assert.equal(buildStaggeredCronExpression('120m', 2, 3), '40 */2 * * *')

  assert.equal(buildStaggeredCronExpression('30m', 1, 2, 12), '12,42 * * * *')
  assert.equal(buildStaggeredCronExpression('45m', 0, 3), null)
  assert.equal(buildStaggeredCronExpression('20m', Number.NaN, 3), null)
  assert.equal(buildStaggeredCronExpression('20m', 0, Number.NaN), null)
  assert.equal(buildStaggeredCronExpression('20m', 0, 3, 0), null)
  assert.equal(buildStaggeredCronExpression('20m', 0, 3, 60), null)
})

test('start-batch staggers multi-agent every intervals while respecting per-agent schedule overrides', async () => {
  await withShiftTestServer({}, async (baseUrl, { inputs }) => {
    const response = await fetch(`${baseUrl}/api/shifts/start-batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        namePrefix: 'AutomniaShift',
        agentIds: ['hn-coordinator', 'hn-architect', 'engineering-senior-developer'],
        every: '20m',
        stagger: true,
        agentOverrides: {
          ' engineering-senior-developer ': {
            scheduleKind: 'at',
            schedule: '  2026-11-26 23:45:00Z  ',
          },
        },
      }),
    })
    assert.equal(response.status, 200)
    assert.equal(inputs.length, 3)
    assert.deepEqual(
      inputs.map((entry) => ({
        agent: entry.agent,
        scheduleKind: entry.scheduleKind,
        schedule: entry.schedule,
      })),
      [
        { agent: 'hn-coordinator', scheduleKind: 'cron', schedule: '0,20,40 * * * *' },
        { agent: 'hn-architect', scheduleKind: 'cron', schedule: '7,27,47 * * * *' },
        { agent: 'engineering-senior-developer', scheduleKind: 'at', schedule: '2026-11-26T23:45:00Z' },
      ],
    )
  })
})

test('start-batch inherits batch scheduleKind for per-agent schedule overrides and rejects duplicate trimmed override keys', async () => {
  await withShiftTestServer({}, async (baseUrl, { inputs }) => {
    const okRes = await fetch(`${baseUrl}/api/shifts/start-batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        agentIds: ['a', 'b'],
        scheduleKind: 'at',
        schedule: '15m',
        agentOverrides: {
          b: { schedule: '2026-11-27 01:00:00Z' },
        },
      }),
    })
    assert.equal(okRes.status, 200)
    assert.deepEqual(
      inputs.map((entry) => ({ agent: entry.agent, scheduleKind: entry.scheduleKind, schedule: entry.schedule })),
      [
        { agent: 'a', scheduleKind: 'at', schedule: '+15m' },
        { agent: 'b', scheduleKind: 'at', schedule: '2026-11-27T01:00:00Z' },
      ],
    )

    const dupRes = await fetch(`${baseUrl}/api/shifts/start-batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        agentIds: ['a', 'b'],
        every: '20m',
        agentOverrides: {
          a: { every: '10m' },
          ' a ': { every: '15m' },
        },
      }),
    })
    assert.equal(dupRes.status, 400)
  })
})

test('start and update routes normalize valid --at/--cron schedules and block malformed or CLI-flag payloads', async () => {
  const existingShift: Shift = {
    id: 'shift-1',
    name: 'Existing',
    agent: 'a',
    every: '20m',
    scheduleKind: 'every',
    scheduleLabel: '20m',
    durationMinutes: 60,
    message: 'Check status',
    cronId: 'cron-1',
    startedAt: new Date().toISOString(),
    endsAt: null,
  }
  const activeShifts = new Map<string, Shift>([[existingShift.id, existingShift]])

  await withShiftTestServer({ activeShifts }, async (baseUrl, { inputs, openClawCalls }) => {
    for (const badStart of [
      { name: '--help', every: '10m', message: 'Valid instruction' },
      { name: 'Shift', scheduleKind: 'cron', schedule: '--help * * * *', message: 'Valid instruction' },
      { name: 'Shift', scheduleKind: 'at', schedule: '2026-02-31T12:00:00Z', message: 'Valid instruction' },
      { name: 'Shift', every: '10m', model: '--inject', message: 'Valid instruction' },
    ]) {
      const res = await fetch(`${baseUrl}/api/shifts/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(badStart),
      })
      assert.equal(res.status, 400)
    }
    assert.equal(inputs.length, 0)

    const goodStart = await fetch(`${baseUrl}/api/shifts/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: '  Precision Wake  ',
        agent: 'a',
        scheduleKind: 'at',
        schedule: '  2026-11-27 04:15:00Z ',
        message: '- Read TEAM_SYNC.md and execute assigned task.',
      }),
    })
    assert.equal(goodStart.status, 200)
    assert.equal(inputs[0].name, 'Precision Wake')
    assert.equal(inputs[0].scheduleKind, 'at')
    assert.equal(inputs[0].schedule, '2026-11-27T04:15:00Z')

    const badUpdate = await fetch(`${baseUrl}/api/shifts/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shiftId: 'shift-1',
        scheduleKind: 'at',
        schedule: '-20m',
      }),
    })
    assert.equal(badUpdate.status, 400)
    assert.equal(openClawCalls.length, 0)

    const goodUpdate = await fetch(`${baseUrl}/api/shifts/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shiftId: 'shift-1',
        name: '  Updated Shift ',
        scheduleKind: 'at',
        schedule: ' 25m ',
        message: '- Execute checklist item and report.',
      }),
    })
    assert.equal(goodUpdate.status, 200)
    assert.deepEqual(openClawCalls[0], [
      'cron',
      'edit',
      'cron-1',
      '--name',
      'Updated Shift',
      '--at',
      '+25m',
      '--message',
      '- Execute checklist item and report.',
    ])
    assert.equal(activeShifts.get('shift-1')?.scheduleKind, 'at')
    assert.equal(activeShifts.get('shift-1')?.scheduleLabel, '+25m')
  })
})

test('stop, run, and update routes reject read-only OS system-cron jobs and system-owned manual triggers before spawning CLI', async () => {
  const extraListedJobs: RuntimeCronJobSummary[] = [
    {
      id: 'system-cron-abc123def456',
      cronId: 'system-cron-abc123def456',
      source: 'system-cron',
      status: 'active',
      name: 'Nightly backup',
      agent: 'system',
      every: '1d',
      durationMinutes: 0,
      message: '/usr/local/bin/backup.sh',
      startedAt: new Date().toISOString(),
      endsAt: null,
      nextRunAt: null,
      scheduleKind: 'cron',
      scheduleLabel: '0 0 * * *',
    },
    {
      id: 'cron:internal-heartbeat',
      cronId: 'internal-heartbeat',
      source: 'openclaw',
      status: 'active',
      name: 'Heartbeat Monitor',
      agent: 'hn-coordinator',
      every: '15m',
      durationMinutes: 60,
      message: 'System heartbeat',
      startedAt: new Date().toISOString(),
      endsAt: null,
      nextRunAt: null,
      systemOwned: true,
    },
  ]

  await withShiftTestServer({ extraListedJobs }, async (baseUrl, { openClawCalls }) => {
    for (const [endpoint, body] of [
      ['/api/shifts/stop', { shiftId: 'system-cron-abc123def456' }],
      ['/api/shifts/run', { shiftId: 'system-cron-abc123def456' }],
      ['/api/shifts/update', { shiftId: 'system-cron-abc123def456', name: 'Edited' }],
      ['/api/shifts/run', { shiftId: 'cron:internal-heartbeat' }],
      ['/api/shifts/stop', { shiftId: 'cron:internal-heartbeat', remove: true }],
    ] as const) {
      const response = await fetch(`${baseUrl}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      assert.equal(response.status, 400)
      const json = await response.json()
      assert.equal(json.ok, false)
      assert.equal(json.error.code, 'invalid_payload')
    }
    assert.equal(openClawCalls.length, 0)
  })
})

test('deleting removes the job and a missing automation clears stale local state', async () => {
  const shift: Shift = { id: 'local-job', cronId: 'cron-registered', name: 'Report', agent: 'a', every: '1h', durationMinutes: 0, message: 'Report', startedAt: new Date().toISOString(), endsAt: null }
  for (const remove of [true, false]) {
    const activeShifts = new Map([[shift.id, shift]])
    await withShiftTestServer({ activeShifts, onOpenClaw: () => ({
      code: remove ? 0 : 1, stdout: '', stderr: remove ? '' : 'Automation not found: cron-registered.',
    }) }, async (baseUrl, { openClawCalls }) => {
      const response = await fetch(`${baseUrl}/api/shifts/stop`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ shiftId: shift.id, remove }),
      })
      assert.equal(response.status, 200)
      assert.deepEqual(openClawCalls[0], ['cron', remove ? 'rm' : 'disable', shift.cronId])
      assert.equal(activeShifts.size, 0)
    })
  }
})

test('run history reads one listed schedule without triggering a run', async () => {
  const shift: Shift = { id: 'registered-shift', cronId: 'cron-registered', name: 'Report', agent: 'a', every: '1h', scheduleKind: 'every', scheduleLabel: '1h', durationMinutes: 60, message: 'Report', startedAt: new Date().toISOString(), endsAt: null }
  const entries = [{ status: 'ok', runAtMs: 1_000 }]
  const readIds: string[] = []
  await withShiftTestServer({ activeShifts: new Map([[shift.id, shift]]), readCronRunHistory: async id => { readIds.push(id); return entries } }, async (baseUrl, { openClawCalls }) => {
    const result = await fetch(`${baseUrl}/api/shifts/runs?cronId=cron-registered`)
    assert.equal(result.status, 200)
    assert.deepEqual((await result.json()).data, entries)
    assert.equal((await fetch(`${baseUrl}/api/shifts/runs?cronId=unknown`)).status, 404)
    assert.equal((await fetch(`${baseUrl}/api/shifts/runs?cronId=--all`)).status, 400)
    assert.deepEqual(readIds, ['cron-registered'])
    assert.deepEqual(openClawCalls, [])
  })
})

test('editing a raw cron reference updates its registered shift and infers the system-event payload', async () => {
  const shift: Shift = { id: 'registered-shift', cronId: 'cron-registered', name: 'Report', agent: 'a', every: '1h', scheduleKind: 'every', scheduleLabel: '1h', durationMinutes: 60, message: 'Original instruction', session: 'main', startedAt: new Date().toISOString(), endsAt: null }
  const activeShifts = new Map([[shift.id, shift]])
  await withShiftTestServer({ activeShifts }, async (baseUrl, { openClawCalls }) => {
    const response = await fetch(`${baseUrl}/api/shifts/update`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ shiftId: 'cron:cron-registered', name: 'Updated report', message: 'Read the report instructions.' }) })
    assert.equal(response.status, 200)
    assert.deepEqual(openClawCalls[0], ['cron', 'edit', 'cron-registered', '--name', 'Updated report', '--system-event', 'Read the report instructions.'])
    assert.equal(activeShifts.get(shift.id)?.name, 'Updated report')
    assert.equal(activeShifts.get(shift.id)?.every, '1h')
  })
})

test('the editor includes paused schedules without adding them to active lists or restarting them', async () => {
  const job: RuntimeCronJobSummary = { id: 'cron:paused', cronId: 'paused', name: 'Daily', agent: 'a', every: '1d', scheduleKind: 'every', durationMinutes: 0, message: 'Daily status', startedAt: new Date().toISOString(), source: 'openclaw', status: 'paused' }
  const edits: unknown[] = []
  await withShiftTestServer({ extraListedJobs: [job], editCronJob: async (id, edit) => {
    edits.push({ id, edit })
    job.message = edit.message!
  } }, async (base, { openClawCalls }) => {
    const read = async (suffix: string) => (await (await fetch(base + '/api/shifts' + suffix)).json()).data.shifts
    assert.deepEqual(await read(''), [])
    assert.deepEqual(await read('?includeDisabled=true'), [job])
    const response = await fetch(base + '/api/shifts/update', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ shiftId: job.id, message: 'Revised' }),
    })
    assert.equal(response.status, 200)
    assert.equal((await response.json()).data.shift.status, 'paused')
    assert.deepEqual(edits, [{ id: 'paused', edit: { message: 'Revised' } }])
    assert.deepEqual(openClawCalls, [])
  })
})

test('cron model edits enforce plan access, refresh shift state and support reset', async () => {
  const shift: Shift = { id: 'shift-a', cronId: 'cron-a', name: 'Daily', agent: 'a', every: '1d', durationMinutes: 0, message: 'Status', startedAt: new Date().toISOString(), endsAt: null, model: 'provider/first' }
  const activeShifts = new Map([[shift.id, shift]])
  const edits: unknown[] = []
  await withShiftTestServer({
    activeShifts, editCronJob: async (id, edit) => { edits.push({ id, edit }) },
    modelSelectionBlocked: model => model === 'provider/locked' ? 'Model unavailable on this plan' : null,
  }, async (base, { openClawCalls }) => {
    const change = (model: string | null) => fetch(base + '/api/shifts/update', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ shiftId: shift.id, model }),
    })
    assert.equal((await change('provider/locked')).status, 403)
    assert.equal((await change('--invalid')).status, 400)
    assert.equal((await change('')).status, 400)
    assert.equal((await (await change('provider/second')).json()).data.shift.model, 'provider/second')
    assert.equal((await change(null)).status, 200)
    assert.equal(activeShifts.get(shift.id)?.model, undefined)
    assert.deepEqual(edits, [{ id: 'cron-a', edit: { model: 'provider/second' } }, { id: 'cron-a', edit: { model: null } }])
    assert.deepEqual(openClawCalls, [])
  })
})

test('cron edit validates timezone and rejects past one-shot dates before launching a command', async () => {
  const job: RuntimeCronJobSummary = { id: 'cron:time-job', cronId: 'time-job', name: 'Report', agent: 'a', every: '0 9 * * *', scheduleKind: 'cron', durationMinutes: 0, message: 'Report status', startedAt: new Date().toISOString(), source: 'openclaw', status: 'active' }
  await withShiftTestServer({ extraListedJobs: [job] }, async (baseUrl, { openClawCalls }) => {
    for (const patch of [{ timezone: 'Not/AZone' }, { timezone: 'UTC', scheduleKind: 'every', schedule: '1h' }, { scheduleKind: 'at', schedule: '2000-01-01T09:00:00Z' }]) {
      const response = await fetch(`${baseUrl}/api/shifts/update`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ shiftId: job.id, ...patch }) })
      assert.equal(response.status, 400)
    }
    assert.equal(openClawCalls.length, 0)
    const response = await fetch(`${baseUrl}/api/shifts/update`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ shiftId: job.id, timezone: 'America/New_York' }) })
    assert.equal(response.status, 200)
    assert.deepEqual(openClawCalls[0], ['cron', 'edit', 'time-job', '--tz', 'America/New_York'])
  })
})

test('concurrent cron mutations return a conflict and release the lock after a failure', async () => {
  let release: (value: { stdout: string; stderr: string; code: number }) => void = () => {}
  let notifyStarted = () => {}
  const started = new Promise<void>(resolve => { notifyStarted = resolve })
  let calls = 0
  await withShiftTestServer({ onOpenClaw: async () => {
    calls++
    if (calls > 1) return { stdout: '', stderr: '', code: 0 }
    notifyStarted()
    return new Promise(resolve => { release = resolve })
  } }, async (baseUrl, { openClawCalls }) => {
    const post = (route: string, patch: Record<string, unknown>) => fetch(`${baseUrl}/api/shifts/${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ shiftId: 'cron:shared-job', ...patch }) })
    const first = post('update', { name: 'First edit' })
    await started
    assert.equal((await post('stop', {})).status, 409)
    assert.equal((await post('update', { name: 'Duplicate edit' })).status, 409)
    assert.equal(openClawCalls.length, 1)
    release({ stdout: '', stderr: 'Temporary gateway failure', code: 1 })
    assert.equal((await first).status, 502)
    assert.equal((await post('update', { name: 'Retry edit' })).status, 200)
    assert.equal(openClawCalls.length, 2)
  })
})

test('listing schedules remains responsive while an expiry sweep is waiting on the gateway', async () => {
  let finishSweep = () => {}
  const sweep = new Promise<void>(resolve => { finishSweep = resolve })
  await withShiftTestServer({ onSweep: () => sweep }, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/shifts`, { signal: AbortSignal.timeout(1000) })
    assert.equal(response.status, 200)
    finishSweep()
  })
})

test('delete a paused Gateway schedule by its listed id without restarting it', async () => {
  const job: RuntimeCronJobSummary = { id: 'cron:paused', cronId: 'paused', name: 'Daily', agent: 'a', every: '1d', scheduleKind: 'every', durationMinutes: 0, message: 'Daily status', startedAt: new Date().toISOString(), source: 'openclaw', status: 'paused' }
  await withShiftTestServer({ extraListedJobs: [job] }, async (base, { openClawCalls }) => {
    const response = await fetch(base + '/api/shifts/stop', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ shiftId: job.id, remove: true }),
    })
    assert.equal(response.status, 200)
    assert.deepEqual(openClawCalls, [['cron', 'rm', 'paused']])
  })
})
