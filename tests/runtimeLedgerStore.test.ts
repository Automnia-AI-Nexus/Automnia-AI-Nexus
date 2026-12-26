import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, statSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import {
  CONTROL_CENTER_STATE_KEYS,
  createRuntimeLedgerStore,
  runtimeLedgerPathsForStateRoot,
  scheduleGatewayLogMaintenance,
  compactRuntimeLedgerAfterShutdown,
} from '../server/state/runtimeLedgerStore'

async function withRuntimeLedgerStore<T>(
  name: string,
  run: (store: ReturnType<typeof createRuntimeLedgerStore>) => Promise<T>,
) {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), `automnia-${name}-`))
  const store = createRuntimeLedgerStore(runtimeLedgerPathsForStateRoot(tempDir))
  try {
    return await run(store)
  } finally {
    store.close()
    await rm(tempDir, { recursive: true, force: true })
  }
}

test('a competing writer does not block the event loop or lose a Gateway event', async () => {
  await withRuntimeLedgerStore('stream-contention', async store => {
    if (!store.status().sqliteAvailable) return
    const writer = new DatabaseSync(store.paths.sqlite)
    try {
      writer.exec('BEGIN IMMEDIATE')
      const event = { id: 'during-write', timestamp: new Date().toISOString(), stream: 'channel', channel: 'telegram', direction: 'inbound', message: 'Hello' }
      const start = performance.now()
      const release = new Promise<void>(resolve => setTimeout(() => { writer.exec('ROLLBACK'); resolve() }, 70))
      await Promise.all([release, store.appendGatewayEvent(event, { mirrorJsonl: false })])
      assert.ok(performance.now() - start < 1500)
      assert.deepEqual((await store.readGatewayChannelHistory(10)).entries.map(entry => entry.id), [event.id])
    } finally { writer.close() }
  })
})

test('channel history filters before paging and reads beyond a thousand diagnostics without losing repeated messages', async () => {
  await withRuntimeLedgerStore('channel-history', async store => {
    for (let index = 0; index < 135; index++) {
      await store.appendGatewayEvent({ id: index, timestamp: new Date(Date.parse('2026-12-09T12:00:00Z') + Math.floor(index / 3) * 1000).toISOString(), stream: 'channel', channel: 'telegram', direction: 'inbound', message: 'Repeated operator message' }, { mirrorJsonl: false })
    }
    for (let index = 0; index < 1010; index++) {
      await store.appendGatewayEvent({ id: 1000 + index, timestamp: '2026-12-09T13:00:00.000Z', stream: 'gateway', message: 'Runtime diagnostic' }, { mirrorJsonl: false })
    }
    const first = await store.readGatewayChannelHistory(50)
    assert.equal(first.entries.length, 50)
    assert.equal(first.entries[0].id, 134)
    assert.ok(first.nextCursor)
    // A late historical import and a new live message must not reorder the
    // existing cursor boundary or make the next page skip timestamp ties.
    await store.appendGatewayEvent({ id: 5000, timestamp: '2026-12-09T12:03:00.000Z', stream: 'channel', channel: 'telegram', direction: 'inbound', message: 'New live message' }, { mirrorJsonl: false })
    const second = await store.readGatewayChannelHistory(50, { before: first.nextCursor! })
    const third = await store.readGatewayChannelHistory(50, { before: second.nextCursor! })
    assert.equal(third.entries.length, 35)
    assert.equal(third.nextCursor, null)
    const ids = [...first.entries, ...second.entries, ...third.entries].map(entry => entry.id)
    assert.equal(new Set(ids).size, 135)
    assert.deepEqual(ids, Array.from({ length: 135 }, (_, index) => 134 - index))
    assert.equal((await store.readGatewayChannelHistory(10)).entries[0].id, 5000)
  })
})

test('channel history searches literal text, applies direction and clear cutoffs, and excludes internal channels', async () => {
  await withRuntimeLedgerStore('channel-history-filters', async store => {
    for (const entry of [
      { id: 1, channel: 'telegram', direction: 'inbound', timestamp: '2026-12-09T10:00:00.000Z', message: 'Invoice 50%_ready' },
      { id: 2, channel: 'telegram', direction: 'outbound', timestamp: '2026-12-09T11:00:00.000Z', message: 'Invoice 50%_ready' },
      { id: 3, channel: 'discord', direction: 'outbound', timestamp: '2026-12-09T11:00:00.000Z', message: 'Invoice 500ready' },
      { id: 4, channel: 'webchat', direction: 'inbound', timestamp: '2026-12-09T11:00:00.000Z', message: 'Invoice 50%_ready' },
      { id: 5, channel: 'telegram', direction: 'system', timestamp: '2026-12-09T11:00:00.000Z', message: 'Polling failed', level: 'error' },
      { id: 6, channel: 'telegram', direction: 'system', timestamp: '2026-12-09T11:00:00.000Z', message: 'Listening for messages' },
      { id: 7, channel: 'telegram', direction: 'inbound', timestamp: '2026-12-09T11:30:00.000Z', message: 'Telegram getUpdates timeout' },
    ]) await store.appendGatewayEvent({ ...entry, stream: 'channel' }, { mirrorJsonl: false })
    assert.deepEqual((await store.readGatewayChannelHistory(50, { channel: 'telegram', direction: 'outbound', query: '50%_', since: '2026-12-09T10:00:00.000Z' })).entries.map(entry => entry.id), [2])
    assert.deepEqual((await store.readGatewayChannelHistory(50, { direction: 'system' })).entries, [])
    const page = await store.readGatewayChannelHistory(2)
    assert.deepEqual(page.entries.map(entry => entry.id), [3, 2])
    assert.deepEqual((await store.readGatewayChannelHistory(2, { before: page.nextCursor! })).entries.map(entry => entry.id), [1])
  })
})

test('runtime ledger store preserves JSONL fallback diagnostics', async () => {
  await withRuntimeLedgerStore('ledger-store-tail', async (store) => {
    await mkdir(path.dirname(store.paths.runtimeRunsJsonl), { recursive: true })
    const partialPrefix = 'partial-line-without-json'.repeat(24_000)
    const rows = [
      JSON.stringify({ id: 'run-a', status: 'completed' }),
      '{"id":"broken"',
      JSON.stringify({ id: 'run-b', status: 'failed' }),
      JSON.stringify({ id: 'run-c', status: 'completed' }),
    ]
    await writeFile(store.paths.runtimeRunsJsonl, `${partialPrefix}\n${rows.join('\n')}\n`, 'utf-8')

    const records = await store.readRuntimeRuns<{ id: string }>(10, { sqlite: false })
    assert.deepEqual(records.map((record) => record.id), ['run-a', 'run-b', 'run-c'])

    const status = store.status({ sqlite: false })
    assert.equal(status.jsonlTailDiagnostic?.ledger, 'runtime-runs')
    assert.equal(status.jsonlTailDiagnostic?.malformedRows, 1)
    assert.equal(status.jsonlTailDiagnostic?.discardedPartialLine, true)
  })
})

test('shutdown compaction reclaims free pages while preserving ledger records', async () => {
  await withRuntimeLedgerStore('ledger-compact', async (store) => {
    store.status()
    const db = new DatabaseSync(store.paths.sqlite)
    db.exec('CREATE TABLE temporary_space (value BLOB); INSERT INTO temporary_space VALUES (zeroblob(2097152)); DELETE FROM temporary_space')
    db.close()
    await store.appendGatewayEvent({ timestamp: '2026-11-29T00:00:00Z', stream: 'lifecycle', message: 'keep this event' }, { mirrorJsonl: false })
    store.close()
    const before = statSync(store.paths.sqlite).size
    await compactRuntimeLedgerAfterShutdown({ minimumBytes: 0, minimumFreeBytes: 1, timeoutMs: 10_000 })
    assert.ok(statSync(store.paths.sqlite).size < before)
    assert.equal((await store.readGatewayEvents<{ message: string }>(10))[0].message, 'keep this event')
  })
})

test('shutdown compaction reports an open or locked ledger and leaves records intact', async () => {
  await withRuntimeLedgerStore('ledger-compact-busy', async (store) => {
    await store.appendGatewayEvent({ message: 'keep this event' }, { mirrorJsonl: false })
    await assert.rejects(compactRuntimeLedgerAfterShutdown({ minimumBytes: 0, minimumFreeBytes: 1 }), /must be closed/)
    store.close()
    const db = new DatabaseSync(store.paths.sqlite)
    db.exec('CREATE TABLE temporary_space (value BLOB); INSERT INTO temporary_space VALUES (zeroblob(2097152)); DELETE FROM temporary_space; BEGIN IMMEDIATE')
    try {
      await assert.rejects(compactRuntimeLedgerAfterShutdown({ minimumBytes: 0, minimumFreeBytes: 1, timeoutMs: 10_000 }), /compaction failed:.*(?:busy|locked)/i)
    } finally {
      db.exec('ROLLBACK')
      db.close()
    }
    assert.equal((await store.readGatewayEvents<{ message: string }>(10))[0].message, 'keep this event')
  })
})

test('shutdown compaction reports a timeout and skips a missing ledger', async () => {
  await withRuntimeLedgerStore('ledger-compact-timeout', async (store) => {
    await compactRuntimeLedgerAfterShutdown({ minimumBytes: 0, timeoutMs: 10_000 })
    await assert.rejects(compactRuntimeLedgerAfterShutdown({ minimumBytes: 0, timeoutMs: 1 }), /timed out/)
    assert.equal(existsSync(store.paths.sqlite), false)
  })
})

test('gateway log maintenance yields to active and queued turns, records a bounded deferral, and avoids no-work polling', async (context) => {
  await withRuntimeLedgerStore('ledger-gateway-maintenance', async (store) => {
    if (!store.status().sqliteAvailable) return
    context.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.parse('2026-11-28T00:00:00Z') })
    const warning = '(node:25864) Warning: File descriptor 28 closed but not opened in unmanaged mode'
    const append = (message: string, stream = 'stderr') => store.appendGatewayEvent({ stream, message }, { mirrorJsonl: false })
    const readMessages = async () => (await store.readGatewayEvents<{ message: string }>(10)).map((record) => record.message)
    await append(warning)
    await append('Gateway database failed with SQLITE_IOERR')

    let activeRuns = 1
    let queuedRuns = 1
    let readinessChecks = 0
    const deferralLogs: string[] = []
    scheduleGatewayLogMaintenance(() => {
      readinessChecks += 1
      const idle = activeRuns + queuedRuns === 0
      return {
        idle,
        reason: idle ? undefined : `${activeRuns} active and ${queuedRuns} queued Gateway turns`,
      }
    }, 1, {
      retryDelayMs: 30_000,
      maxDeferralMs: 60_000,
      logDeferral: (message) => deferralLogs.push(message),
    })
    context.mock.timers.tick(1)
    assert.equal((await readMessages()).length, 2)
    assert.equal(readinessChecks, 1)
    assert.deepEqual(deferralLogs, ['Gateway log maintenance deferred: 1 active and 1 queued Gateway turns.'])

    queuedRuns = 0
    context.mock.timers.tick(30_000)
    assert.equal((await readMessages()).length, 2)
    assert.match(deferralLogs[1], /1 active and 0 queued Gateway turns/u)

    activeRuns = 0
    queuedRuns = 1
    context.mock.timers.tick(30_000)
    assert.equal((await readMessages()).length, 2)
    assert.match(deferralLogs.at(-1) || '', /skipped after 60000ms of deferral: 0 active and 1 queued Gateway turns/u)

    queuedRuns = 0
    context.mock.timers.tick(24 * 60 * 60 * 1000)
    assert.deepEqual(await readMessages(), ['Gateway database failed with SQLITE_IOERR'])
    const readinessChecksAfterMaintenance = readinessChecks

    context.mock.timers.tick(24 * 60 * 60 * 1000)
    assert.equal(readinessChecks, readinessChecksAfterMaintenance)

    await append(warning.replace('28', '29'))
    store.close()
    store.status()
    scheduleGatewayLogMaintenance(() => true, 1)
    context.mock.timers.tick(1)
    assert.equal((await readMessages()).length, 2)
  })
})

test('runtime ledger store wraps JSONL fallback append and read helpers', async () => {
  await withRuntimeLedgerStore('ledger-store-jsonl', async (store) => {
    await store.appendRuntimeRun({ id: 'run-1', status: 'completed' }, { sqlite: false })
    await store.appendGatewayEvent({ timestamp: '2026-06-30T12:00:00.000Z', stream: 'lifecycle', message: 'ready' }, { sqlite: false })
    await store.appendDiagnosticRun({ id: 'doctor-1', startedAt: '2026-06-30T12:00:00.000Z', ok: true }, { sqlite: false })
    await store.appendMissionRecord({ missionId: 'mission-1', lifecycleState: 'running' }, { sqlite: false })
    await store.appendMissionEvent({ id: 'event-1', missionId: 'mission-1', nextState: 'running' }, { sqlite: false })
    await store.appendMissionReport({ id: 'report-1', missionId: 'mission-1' }, { sqlite: false })

    assert.deepEqual((await store.readRuntimeRuns<{ id: string }>(5, { sqlite: false })).map((row) => row.id), ['run-1'])
    assert.deepEqual((await store.readGatewayEvents<{ message: string }>(5, { sqlite: false })).map((row) => row.message), ['ready'])
    assert.deepEqual((await store.readDiagnosticRuns<{ id: string }>(5, { sqlite: false })).map((row) => row.id), ['doctor-1'])
    assert.deepEqual((await store.readMissionRecords<{ missionId: string }>(5, { sqlite: false })).map((row) => row.missionId), ['mission-1'])
    assert.deepEqual((await store.readMissionEvents<{ id: string }>(5, { sqlite: false })).map((row) => row.id), ['event-1'])
    assert.deepEqual((await store.readMissionReports<{ id: string }>(5, { sqlite: false })).map((row) => row.id), ['report-1'])
  })
})

test('runtime ledger store persists Gateway activity in SQLite without a JSONL mirror', async () => {
  await withRuntimeLedgerStore('ledger-store-gateway-sqlite', async (store) => {
    const status = store.status()
    if (!status.sqliteAvailable) {
      await store.appendGatewayEvent({ timestamp: '2026-06-30T12:00:00.000Z', stream: 'channel', message: 'fallback message' }, { mirrorJsonl: false })
      assert.equal(existsSync(store.paths.gatewayEventsJsonl), true)
      return
    }

    await store.appendGatewayEvent({
      timestamp: '2026-06-30T12:00:00.000Z',
      stream: 'channel',
      channel: 'telegram',
      direction: 'inbound',
      message: 'SQLite message',
    }, { mirrorJsonl: false })

    assert.deepEqual(
      (await store.readGatewayEvents<{ message: string }>(5)).map((entry) => entry.message),
      ['SQLite message'],
    )
    assert.equal(existsSync(store.paths.gatewayEventsJsonl), false)
  })
})

test('runtime ledger store owns control-center state namespace', async () => {
  await withRuntimeLedgerStore('ledger-store-state', async (store) => {
    const status = store.status()
    if (!status.sqliteAvailable) {
      assert.equal(store.writeControlCenterState(CONTROL_CENTER_STATE_KEYS.heartbeatDefaults, { model: 'fallback' }), false)
      assert.ok(status.fallback)
      return
    }

    assert.equal(store.writeControlCenterState(CONTROL_CENTER_STATE_KEYS.heartbeatDefaults, {
      model: 'google/gemini-3.5-flash',
    }), true)
    assert.equal(
      store.readControlCenterState<{ model: string }>(CONTROL_CENTER_STATE_KEYS.heartbeatDefaults)?.model,
      'google/gemini-3.5-flash',
    )
    assert.equal(store.deleteControlCenterState(CONTROL_CENTER_STATE_KEYS.heartbeatDefaults), true)
    assert.equal(store.readControlCenterState(CONTROL_CENTER_STATE_KEYS.heartbeatDefaults), null)
    assert.equal(existsSync(store.paths.sqlite), true)
  })
})

test('runtime ledger retries critical state writes after a transient SQLite open failure', async () => {
  await withRuntimeLedgerStore('ledger-state-retry', async (store) => {
    await mkdir(path.dirname(store.paths.sqlite), { recursive: true })
    await writeFile(store.paths.sqlite, 'temporary invalid sqlite file', 'utf-8')

    const stateKey = CONTROL_CENTER_STATE_KEYS.licenseActivation
    assert.equal(store.writeControlCenterState(stateKey, { active: true, licenseKey: 'AUT-RETRY-TEST' }), false)
    assert.match(
      String(store.status({ sqlite: false }).sqliteWriteWarning || ''),
      /SQLite control-center state write unavailable:/,
    )

    await rm(store.paths.sqlite, { force: true })
    await rm(`${store.paths.sqlite}-wal`, { force: true })
    await rm(`${store.paths.sqlite}-shm`, { force: true })

    const recoveredState = { active: true, licenseKey: 'AUT-RETRY-TEST' }
    assert.equal(store.writeControlCenterState(stateKey, recoveredState), true)
    assert.deepEqual(store.readControlCenterState(stateKey), recoveredState)
    assert.equal(store.status({ sqlite: false }).sqliteWriteWarning, null)
  })
})

test('runtime ledger store persists agency recruit templates as queryable rows', async () => {
  await withRuntimeLedgerStore('ledger-store-agency-templates', async (store) => {
    const status = store.status()
    if (!status.sqliteAvailable) {
      assert.equal(store.writeAgencyAgentTemplateCatalog({ schemaVersion: 1, source: {}, divisions: {}, templates: [] }), false)
      assert.ok(status.fallback)
      return
    }

    const catalog = {
      schemaVersion: 1,
      source: {
        repository: 'msitarzewski/agency-agents',
        commit: 'fixture-commit',
        importedAt: '2026-07-02T00:00:00.000Z',
        templateCount: 1,
      },
      divisions: {
        specialized: { label: 'Specialized', color: '#6366F1' },
      },
      templates: [
        {
          id: 'specialized:grant-writer',
          slug: 'grant-writer',
          name: 'Grant Writer',
          description: 'Writes grant proposals.',
          division: 'specialized',
          divisionLabel: 'Specialized',
          color: '#6366F1',
          relativePath: 'specialized/grant-writer.md',
          sourceUrl: 'https://github.com/msitarzewski/agency-agents/blob/main/specialized/grant-writer.md',
          defaults: {
            behaviorProfile: 'executor',
            level: 22,
            tools: ['memory', 'planner', 'web_search'],
            capabilities: { research: true, planning: true },
          },
          documents: [{ file: 'TOOLS.md', content: '# TOOLS.md\n' }],
          sourceMarkdown: '# Grant Writer\n',
        },
      ],
    }

    assert.equal(store.writeAgencyAgentTemplateCatalog(catalog), true)
    const roundTrip = store.readAgencyAgentTemplateCatalog<typeof catalog>()
    assert.equal(roundTrip?.templates.length, 1)
    assert.equal(roundTrip?.templates[0].id, 'specialized:grant-writer')
    assert.equal(roundTrip?.source.commit, 'fixture-commit')
  })
})
