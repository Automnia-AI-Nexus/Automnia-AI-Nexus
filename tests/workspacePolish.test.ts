import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validTeamStart } from '../src/components/monitor/cronEditState'
import { parseTeams, writeTeams } from '../src/store/savedTeams'
import { chatTitle, type ChatThread } from '../src/store/chatThreads'
import { byRecency, unread, updateDirectoryEntry, combineReplies, formatTranscript, transcriptFileName, makeGroups } from '../src/store/conversationDirectory'
import { archiveWork, workRollup } from '../src/store/workArchive'
import { buildWorkParts } from '../src/components/monitor/agentWorkTimeline'
import { makeRunSample, uniqueRuns, performanceReport, prettyTime } from '../src/store/runMetrics'
import { foldedText } from '../src/store/chatArchive'
import type { AgentActivityEvent, AgentResponse } from '../src/types/nexus'

const team = { id: 'release', name: 'Release', agentIds: ['a', 'b'] }
const then = '2026-11-01T22:00:00-04:00'
const now = '2026-11-02T01:00:00Z'
const prior: ChatThread = {
  ids: ['a'], id: 'turn:one', updated: then, lastRead: now, title: 'Review launch', source: 'scheduled',
  members: { a: 'Renée' }, preview: 'Reviewed', choice: { mode: 'parallel', capability: 'research' },
}
const row: AgentResponse = {
  id: 'one', agentId: 'a', prompt: 'Write launch notes', response: 'Ready', timestamp: now, ok: true, durationMs: 75,
}
const step = (runId: string, type: string): AgentActivityEvent => ({
  id: 'frame1', label: 'command', timestamp: now, type, rawSource: 'test', severity: 'info',
  surface: 'chat', collapsed: true, dedupeKey: 'frame1', payload: { toolId: 'same' }, runId,
})

test('saved team ids cannot collide with the active recipients option or another preset', () => {
  assert.deepEqual(parseTeams(JSON.stringify([{ ...team, id: '' }, team, { ...team, name: 'Collision' }])), [team])
})

test('empty teams and duplicate or blank recipients cannot be restored', () => {
  for (const agentIds of [[], [' '], ['a', 'a']]) {
    assert.deepEqual(parseTeams(JSON.stringify([{ ...team, agentIds }])), [])
  }
})

test('stale team writers cannot delete another window’s new preset', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  let writes = 0
  const storage = { getItem: () => JSON.stringify([team]), setItem: () => { writes++ } }
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
  try {
    assert.equal(writeTeams([], []), false)
    assert.equal(writes, 0)
    storage.getItem = () => 'corrupted'
    assert.throws(() => writeTeams([], []))
    assert.equal(writes, 0)
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
})

test('clearing a future start input never becomes an immediate launch', () => {
  assert.equal(validTeamStart('', Date.now()), false)
  assert.equal(validTeamStart(null, Date.now()), true)
})

test('rejects dates that are auto-normalized to a different day', () => {
  assert.equal(validTeamStart('2029-02-30T12:00', 0), false)
})

test('a valid start can expire while the scheduler stays open', () => {
  const value = '2028-02-29T12:00'
  const timestamp = Date.parse(value)
  assert.equal(validTeamStart(value, timestamp - 1), true)
  assert.equal(validTeamStart(value, timestamp), false)
})

test('sort chats by instant across differing timezone offsets', () => {
  assert.ok(byRecency(prior, { ...prior, updated: now }) < 0)
})

test('unread markers compare actual timestamps across midnight', () => {
  assert.equal(unread(prior), true)
  assert.equal(unread({ ...prior, lastRead: '2026-11-02T02:00:00Z' }), false)
})

test('out-of-order frames cannot roll back the title, team choice or job source', () => {
  const next = updateDirectoryEntry({
    previous: prior, row, pending: { ids: ['a'], choice: null }, active: false, names: new Map(), additional: false,
  })
  assert.equal(next.title, prior.title)
  assert.deepEqual(next.choice, prior.choice)
  assert.equal(next.source, prior.source)
})

test('a blank terminal replay cannot erase the saved answer', () => {
  assert.deepEqual(combineReplies([{ ...row, response: '  ' }], [row]), [row])
})

test('exports always run oldest to newest regardless of input order or offsets', () => {
  const later = { ...row, timestamp: then, id: 'next', response: 'Follow-up' }
  for (const input of [[row, later], [later, row]]) {
    const md = formatTranscript(prior, input)
    assert.ok(md.indexOf('Ready') < md.indexOf('Follow-up'))
    assert.equal(combineReplies(input, [])[0].id, 'next')
  }
})

test('exports exclude invalid filename controls and preserve emoji', () => {
  const name = transcriptFileName('A'.repeat(74) + '🎬\u0001')
  assert.ok(name.endsWith('🎬.md'))
  assert.doesNotMatch(transcriptFileName('A\u0001B'), /\p{Cc}/u)
})

test('search still finds renamed or unavailable agent names recorded in history', () => {
  const result = makeGroups({ threads: [prior], agents: [], teams: [], filter: 'recent', matches: new Set(), query: 'renee' })
  assert.deepEqual(result[0].missing, ['a'])
})

test('incomplete old transcript fields do not abort the search cursor', () => {
  assert.equal(foldedText(undefined as unknown as string), '')
})

test('title extraction keeps a request after a long attachment preamble', () => {
  const prompt = 'preamble '.repeat(1000) + '\n# My request:\nPlease review my budget'
  assert.equal(chatTitle(prompt), 'Review my budget')
})

test('title length limit does not split a surrogate pair', () => {
  const title = chatTitle('a'.repeat(67) + '🎧' + 'audio')
  assert.ok(title.endsWith('🎧…'))
})

test('URL titles discard account info, paths and query parameters', () => {
  const title = chatTitle('Visit https://member:demo@example.org/internal?value=hidden')
  assert.doesNotMatch(title, /member|demo|internal|hidden/)
})

test('reused frame and call ids on separate runs preserve distinct steps', () => {
  const events = [step('r1', 'command.finished'), step('r2', 'command.failed')]
  const parts = buildWorkParts(events)
  const items = parts.flatMap(part => part.kind === 'group' ? part.group.items : [])
  assert.equal(new Set(items.map(item => item.id)).size, 2)
  assert.deepEqual(workRollup(events), { steps: 2, failures: 1 })
  assert.equal(archiveWork(events)?.length, 2)
})

test('activity storage budget includes list delimiters and keeps the last outcome', () => {
  const saved = archiveWork(Array.from({ length: 300 }, (_, i) => step('r' + i, i === 299 ? 'command.failed' : 'command.finished')))
  assert.ok(JSON.stringify(saved).length * 2 <= 48 * 1024)
  assert.equal(saved?.at(-1)?.type, 'command.failed')
})

test('a sparse replay retains observed performance samples including zero queue time', () => {
  const original = { ...makeRunSample(row, 'one', true), wait: 0, firstOutput: 5, model: 'model', fallback: true }
  const live = { ...makeRunSample(row, 'one', true), runtime: null, timestamp: 0 }
  assert.deepEqual(uniqueRuns([original], [live]), [original])
})

test('corrupt time values never enter run metrics or time elements', () => {
  const report = performanceReport({
    rows: [{ ...makeRunSample(row, 'one', false), timestamp: NaN }],
    agents: [{ id: 'a', name: 'Ana' }], party: [], busy: [], scope: 'all', source: 'all', query: '', sort: 'recent', since: 0,
  })
  assert.equal(report.rows.length, 0)
})

test('subsecond rounding uses consistent time units at the one second boundary', () => {
  assert.equal(prettyTime(999.7), '1.0 s')
  assert.equal(prettyTime(999), '999 ms')
})
