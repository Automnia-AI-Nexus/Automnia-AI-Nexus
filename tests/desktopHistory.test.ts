import { test } from 'node:test'
import assert from 'node:assert/strict'
import { archiveWork, workRollup } from '../src/store/workArchive'
import { readChatActivity, saveChatActivity, removeChatActivity } from '../src/store/chatActivityHistory'
import { threadFor, type ChatThread } from '../src/store/chatThreads'
import { buildWorkParts } from '../src/components/monitor/agentWorkTimeline'
import {
  unread, unreadAgents, updateDirectoryEntry, combineReplies, displayTitle, makeGroups, formatTranscript, threadStamp, transcriptFileName,
} from '../src/store/conversationDirectory'
import {
  bucketRuns, intervalMs, makeRunSample, measuredRuntime, performanceReport, prettyRate, prettyTime, statusFor,
  summarizeRuns, timeSummary, uniqueRuns, type RunSample,
} from '../src/store/runMetrics'
import type { AgentResponse, AgentActivityEvent, OpenClawAgent } from '../src/types/nexus'

const stamp = '2026-12-20T09:30:00.000Z'
const id = '93ac7d31-62ad-4f46-b953-79d253172a45'
const row: AgentResponse = {
  timestamp: stamp, id: 'one', agentId: 'a', prompt: 'Review the budget', response: 'Done',
  ok: true, durationMs: 50, userTurnId: 'chat:' + id + ':first',
}
const entry: ChatThread = { id, ids: ['a'], title: 'Original', updated: stamp }

function step(id: string, type: string, runId = 'r1'): AgentActivityEvent {
  return {
    id, type, timestamp: stamp, runId, severity: 'info', surface: 'both', rawSource: 'test',
    label: 'private contents', dedupeKey: id, collapsed: false,
    payload: { toolId: 'private-call', path: '/private/notes.md', output: 'private output', command: 'private command' },
  }
}

test('worked summaries isolate reused call ids across runs and omit private fields', () => {
  const events = [
    step('a', 'command.started'), step('a', 'command.started'), step('b', 'command.finished'),
    step('c', 'command.started', 'r2'), step('d', 'command.failed', 'r2'), step('e', 'message.reasoning'),
  ]
  const saved = archiveWork(events)!
  assert.equal(saved.length, 4)
  assert.doesNotMatch(JSON.stringify(saved), /private|reasoning/)
  assert.match(JSON.stringify(saved), /notes.md/)
  assert.deepEqual(workRollup(events), { steps: 2, failures: 1 })
  assert.deepEqual(workRollup(saved), workRollup(events))
  const parts = buildWorkParts(saved)
  assert.equal(parts.flatMap(part => part.kind === 'group' ? part.group.items : []).length, 2)
})

test('worked summaries enforce storage bounds and skip corrupt dates', () => {
  assert.equal(archiveWork([{ ...step('x', 'tool.finished'), timestamp: '?' }]), undefined)
  const result = archiveWork(Array.from({ length: 800 }, (_, i) => step(String(i), 'tool.finished')))!
  assert.ok(result.length < 240 && result.length > 0)
  assert.ok(JSON.stringify(result).length < 25_000)
  const longRun = archiveWork([...result, ...result, step('last', 'command.failed')])
  assert.equal(longRun?.at(-1)?.type, 'command.failed')
})

test('deleting a response leaves its neighbor in session activity storage', () => {
  let value: string | null = null
  const store = { getItem: () => value, setItem: (_: string, next: string) => { value = next }, removeItem: () => { value = null } }
  for (const key of ['a', 'b']) saveChatActivity(key, 'ana', [step(key, 'command.started')], store)
  removeChatActivity(new Set(['a']), store)
  assert.deepEqual(readChatActivity('a', 'ana', store), [])
  assert.equal(readChatActivity('b', 'ana', store).length, 1)
})

test('recovered session keys preserve the original thread and full archived response', () => {
  const replay = { ...row, userTurnId: undefined, sessionKey: 'agent:a:control-center:console:' + id, response: '' }
  assert.equal(threadFor(replay), id)
  assert.deepEqual(combineReplies([replay], [row]), [row])
  assert.deepEqual(combineReplies([{ ...row, streaming: true }], [row]), [row])
})

test('a request saved before shutdown yields to live frames and cannot replace a recovered reply', () => {
  const pending = { ...row, transport: 'chat-checkpoint', steers: ['Use euros'], ok: false, response: 'Unconfirmed' }
  const frame = { ...row, userTurnId: undefined, prompt: '', streaming: true, response: 'Reviewing' }
  const [live] = combineReplies([frame], [pending])
  assert.equal(live.streaming, true)
  assert.equal(live.prompt, row.prompt)
  assert.equal(live.userTurnId, row.userTurnId)
  assert.deepEqual(live.steers, pending.steers)
  assert.deepEqual(combineReplies([pending], [row]), [row])
})

test('directory refresh preserves manual titles and step counts on repeated frames', () => {
  const input = {
    names: new Map([['a', 'Ana']]), row: { ...row, activity: [step('a', 'tool.finished')] },
    previous: { ...entry, customTitle: 'Finance' }, additional: true, active: false,
  }
  const first = updateDirectoryEntry(input)
  const replay = updateDirectoryEntry({ ...input, previous: first, additional: false, active: true })
  assert.equal(displayTitle(replay), 'Finance')
  assert.equal(replay.replies, 1)
  assert.equal(replay.steps, 1)
  assert.equal(replay.lastRead, stamp)
  assert.equal(replay.members.a, 'Ana')
})

test('directory search handles accents, pinned order, archived teams and missing members', () => {
  const input = {
    threads: [
      entry,
      { ...entry, id: 'pin', pinned: true, lastRead: '0', updated: '2026-12-18T04:30:00.000Z' },
      { ...entry, id: 'old', ids: ['b', 'a'], archived: true, members: { b: 'Bo' } },
    ],
    agents: [{ id: 'a', name: 'Ana García' }] as OpenClawAgent[],
    teams: [{ name: 'Support', agentIds: ['a', 'b'] }], filter: 'recent' as const, query: 'garcia', matches: new Set<string>(),
  }
  assert.deepEqual(makeGroups(input)[0].rows.map(r => r.id), ['pin', id])
  assert.equal(makeGroups({ ...input, filter: 'pinned' })[0].rows.length, 1)
  assert.equal(makeGroups({ ...input, filter: 'unread', active: 'pin' }).length, 0)
  const archived = makeGroups({ ...input, filter: 'archived', query: 'support' })[0]
  assert.deepEqual(archived.missing, ['b'])
  assert.equal(archived.name, 'Support')
  assert.equal(makeGroups({ ...input, query: 'body', matches: new Set([id]) })[0].rows.length, 1)
})

test('Markdown export writes one shared prompt and safe filenames', () => {
  const text = formatTranscript({ ...entry, members: { a: 'Anne', b: 'Bao' } }, [{ ...row, agentId: 'b', id: 'two' }, row])
  assert.equal(text.match(/## You/g)?.length, 1)
  assert.ok(text.indexOf('## Anne') < text.indexOf('## Bao'))
  assert.doesNotMatch(transcriptFileName('Folder/Report: *draft*?'), /[/:*?]/)
  assert.equal(threadStamp('invalid', new Date()), '')
  assert.equal(threadStamp('2026-12-31T12:00:00', new Date('2027-01-01T12:00:00')), 'Yesterday')
})

const base = makeRunSample(row, id, false)
function sample(status: RunSample['status'], timestamp = 5): RunSample {
  return { ...base, id: status, status, timestamp }
}

test('unstable, queued and stopped work do not count as failures', () => {
  assert.equal(statusFor({ ...row, streaming: true, ok: false }), 'running')
  assert.equal(statusFor({ ...row, streaming: true, transport: 'command-console-queue' }), 'queued')
  for (const kind of ['cancelled', 'aborted', 'interrupted', 'stopped']) {
    assert.equal(statusFor({ ...row, ok: false, failureKind: kind }), 'cancelled')
  }
  const pending = [sample('running'), sample('queued'), sample('cancelled')]
  assert.equal(summarizeRuns(pending).success, null)
  const report = summarizeRuns([...pending, sample('complete'), sample('timeout'), sample('blocked'), sample('failed')])
  assert.equal(report.success, 25)
  assert.equal(report.runtime.count, 1)
  assert.equal(report.failed, 3)
  assert.equal(report.timeout, 1)
  assert.equal(report.blocked, 1)
})

test('elapsed values use valid measured timestamps and ignore unavailable intervals', () => {
  assert.equal(intervalMs(stamp, 'garbage'), null)
  assert.equal(intervalMs(stamp, stamp), 0)
  const run = { ...row, queuedAt: stamp, startedAt: '2026-12-20T09:30:01Z', completedAt: '2026-12-20T09:30:03Z' }
  assert.equal(measuredRuntime(run), 2000)
  assert.equal(measuredRuntime({ ...run, completedAt: stamp }), 50)
  assert.equal(makeRunSample(run, id, true).wait, 1000)
  assert.equal(makeRunSample({ ...run, firstTokenAt: stamp }, id, true).firstOutput, null)
  assert.equal(prettyTime(null), '—')
  assert.equal(prettyTime(61500), '1m 2s')
  assert.equal(prettyRate(99.98), '>99.9%')
})

test('distribution includes the nearest-rank p95, median and only valid observations', () => {
  const sample = timeSummary([null, -1, NaN, ...Array.from({ length: 20 }, (_, i) => i + 1)])
  assert.deepEqual(sample, { count: 20, median: 10.5, mean: 10.5, p95: 19, longest: 20 })
  assert.equal(timeSummary([]).median, null)
})

test('duplicate live frames cannot turn a completed sample into a running one', () => {
  const rows = uniqueRuns([base], [{ ...base, status: 'running' }])
  assert.deepEqual(rows, [base])
})

test('time buckets include the period endpoints once and skip work in progress', () => {
  const bars = bucketRuns([sample('failed', 0), sample('complete', 5), sample('cancelled', 10),
    sample('failed', 11), sample('queued', 7)], 0, 10, 2)
  assert.deepEqual(bars, [
    { from: 0, to: 5, complete: 0, failed: 1, stopped: 0 },
    { from: 5, to: 10, complete: 1, failed: 0, stopped: 1 },
  ])
  assert.deepEqual(bucketRuns([], 1, 1), [])
})

test('scope, period and source filters apply to both agent rows and totals', () => {
  const args = {
    agents: [{ id: 'a', name: 'Ana' }, { id: 'b', name: 'Bo' }],
    rows: [sample('failed'), sample('complete', 1), { ...sample('complete'), agentId: 'b', source: 'team' as const }],
    since: 3, busy: [], party: ['a'], query: '', sort: 'recent' as const, scope: 'all' as const, source: 'all' as const,
  }
  assert.equal(performanceReport(args).summary.success, 50)
  assert.equal(performanceReport({ ...args, scope: 'party' }).summary.success, 0)
  assert.equal(performanceReport({ ...args, source: 'team' }).summary.success, 100)
  assert.equal(performanceReport({ ...args, scope: 'attention' }).agents[0].name, 'Ana')
  assert.equal(performanceReport({ ...args, query: 'bo' }).rows.length, 1)
})

test('a completion away from chat is unread even if the stream started in view at the same timestamp', () => {
  const input = { row, names: new Map(), additional: true, active: false }
  const start = updateDirectoryEntry({ ...input, row: { ...row, streaming: true }, active: true })
  assert.equal(unread(start), false)
  const first = updateDirectoryEntry({ ...input, previous: { ...start, generatedTitle: 'Launch checklist' } })
  assert.equal(unread(first), true)
  const next = updateDirectoryEntry({ ...input, previous: first, row: { ...row, agentId: 'b', prompt: 'Change this now' } })
  assert.equal(next.title, 'Launch checklist')
  assert.deepEqual([...unreadAgents([next])], [row.agentId, 'b'])
  assert.equal(unreadAgents([{ ...next, archived: true }]).size, 0)
  const read = updateDirectoryEntry({ ...input, previous: next, active: true, additional: false })
  assert.equal(unread(read), false)
  assert.equal(unread(updateDirectoryEntry({ ...input, previous: read, additional: false })), false)
})
