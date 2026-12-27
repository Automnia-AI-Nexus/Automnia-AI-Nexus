import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { appendJournalEntry, configuredChannels, readAgentContinuity } from '../server/services/agents/agentContinuity'
import { composeAgentRequest, turnIdentity } from '../server/services/agents/promptEfficiencyPolicy'
import { SessionCache } from '../server/services/agents/sessionCache'
import { savedReply } from '../src/store/chatThreads'
import { prepareRecall, takeRecall, threadRecall, recallCandidates, recallSnippet, previousWork } from '../src/store/chatRecall'
import { moveHistoryItem, orderedHistory } from '../src/store/historyOrder'
import { performanceReport, type RunSample } from '../src/store/runMetrics'

test('new chats get current profile, recent dated memory and binding names only', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'automnia-profile-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(path.join(root, 'memory'))
  await writeFile(path.join(root, 'AGENTS.md'), 'Editor <!-- stale --> secret')
  await writeFile(path.join(root, 'MEMORY.md'), 'x'.repeat(10000) + ' latest decision')
  for (const day of ['01', '02', '03']) await writeFile(path.join(root, 'memory/2026-01-' + day + '.md'), 'work ' + day)
  if (process.platform !== 'win32') await symlink(path.join(root, 'AGENTS.md'), path.join(root, 'TOOLS.md'))
  const channels = configuredChannels('a', ['a', 'a', 'b'].map(agentId => ({ agentId, match: { channel: agentId === 'a' ? 'telegram' : 'other' } })))
  assert.deepEqual(channels, ['telegram'])
  const context = { channels, enabledSkills: ['review'], toolPolicy: { selected: ['read'] },
    loadProfile: () => readAgentContinuity(root, text => text.replace('secret', 'hidden')) }
  const first = await turnIdentity(context, 'Anna', true, 'prior discussion')
  const assembled = composeAgentRequest('a', first, 'current question')
  for (const word of ['Editor', 'Anna', 'latest decision', 'work 02', 'work 03', 'prior discussion', 'telegram', 'review', 'read']) assert.ok(assembled.includes(word))
  assert.doesNotMatch(assembled, /work 01|secret|TOOLS.md|<!--/)
  assert.ok(assembled.endsWith('current question'))
  assert.equal(first.profileFiles?.['MEMORY.md'].length, 1050)
  const next = await turnIdentity(context, 'Anna', false, 'z'.repeat(5000))
  assert.equal(next.profileFiles, undefined)
  assert.equal(next.priorWork?.length, 3200)
  assert.match(composeAgentRequest('a', next, 'next'), /telegram/)
})

test('recall isolates rosters, excludes archived and scheduled work and can find older topics', () => {
  const rows = ['design', 'two', 'three', 'four', 'current', 'archived', 'mission:a', 'other'].map((id, i) => ({
    id, title: id, updated: String(i), archived: id === 'archived', ids: id === 'other' ? ['a'] : ['b', 'a'],
  }))
  assert.deepEqual(recallCandidates(rows, ['a', 'b'], 'current', 'design'), ['four', 'three', 'design'])
  const row = { id: '1', agentId: 'a', timestamp: 'now', durationMs: 0, ok: true,
    prompt: 'api_key=private-test-value', response: 'ready' }
  assert.doesNotMatch(recallSnippet(row), /private-test-value/)
  assert.equal(recallSnippet({ ...row, streaming: true }), '')
  assert.equal(recallSnippet({ ...row, ok: false }), '')
})

test('session eviction protects in-flight runs and honors recently updated sessions', () => {
  const cache = new SessionCache<string>(item => item === 'active', 3)
  cache.set('a', 'active').set('b', 'old').set('c', 'old').set('b', 'new').set('d', 'new')
  assert.deepEqual([...cache.keys()], ['a', 'b', 'd'])
  for (let i = 0; i < 10000; i++) cache.set(String(i), 'done')
  assert.deepEqual([...cache.keys()], ['a', '9998', '9999'])
})

test('manual order moves both ways and survives missing items and additions', () => {
  const ids = ['a', 'b', 'c']
  const order = moveHistoryItem(ids, 'a', 'c')
  assert.deepEqual(order, ['b', 'c', 'a'])
  assert.deepEqual(moveHistoryItem(order, 'a', 'b'), ids)
  assert.equal(moveHistoryItem(order, 'foreign', 'a'), order)
  assert.deepEqual(orderedHistory(['z', 'a', 'b'].map(id => ({ id })), order).map(row => row.id), ['b', 'a', 'z'])
})

test('new chats stay newest first above manually ordered siblings, even after reload', () => {
  const rows = ['today', 'yesterday', 'older', 'oldest'].map(id => ({ id }))
  const saved = ['oldest', 'removed', 'older']
  const ordered = orderedHistory(rows, saved, true).map(row => row.id)
  assert.deepEqual(ordered, ['today', 'yesterday', 'oldest', 'older'])
  const dragged = moveHistoryItem(ordered, 'today', 'oldest')
  assert.deepEqual(orderedHistory(rows, dragged, true).map(row => row.id), dragged)
})

test('leaderboard filters individual runs by model, fallback, route and outcome', () => {
  const sample: RunSample = { id: 'one', thread: 't', timestamp: 12, agentId: 'a', model: 'Example', route: 'gateway',
    status: 'complete', source: 'chat', runtime: 42, firstOutput: 2, wait: 0, fallback: true }
  const input = { agents: ['a','b'].map(id => ({ id, name: id })), rows: [sample, { ...sample, id: 'two', model: 'Other', fallback: false }],
    busy: [], party: [], scope: 'all' as const, sort: 'completed' as const, source: 'all' as const, since: 0, query: '' }
  assert.deepEqual(performanceReport({ ...input, query: 'EXAM' }).rows, [sample])
  assert.deepEqual(performanceReport({ ...input, model: 'Example', route: 'gateway', outcome: 'fallback' }).rows, [sample])
  assert.equal(performanceReport({ ...input, outcome: 'failed' }).agents.length, 0)
})

test('concurrent journal writes persist with the agent and do not follow symlinks', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'automnia-journal-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const now = new Date('2026-01-23T01:02:03Z')
  await Promise.all(['first', 'second', 'third'].map(item => appendJournalEntry(root, item, now)))
  const profile = await readAgentContinuity(root, text => text)
  const note = profile['memory/2026-01-23.md']
  for (const item of ['first', 'second', 'third']) assert.ok(note.includes(item))
  if (process.platform !== 'win32') {
    await symlink(path.join(root, 'memory/2026-01-23.md'), path.join(root, 'memory/2026-01-24.md'))
    await assert.rejects(appendJournalEntry(root, 'rejected', new Date('2026-01-24T01:02:03Z')))
  }
})

test('long chats recall original scope, topical corrections, recent progress and interrupted requests across model changes', async () => {
  const thread = crypto.randomUUID()
  const make = (index: number) => ({
    agentId: 'a', id: String(index), timestamp: new Date(index * 1000).toISOString(), durationMs: 15, ok: true,
    userTurnId: 'chat:' + thread + ':' + index, modelId: index < 12 ? 'first' : 'second',
    prompt: 'Review item ' + index, response: 'Result ' + index + ' ' + 'x'.repeat(500),
  })
  const rows = [
    { ...make(90), prompt: 'Verify pending edits', response: 'Unverified output', ok: false },
    { ...make(89), prompt: 'Finish draft', response: 'Saved draft.md' },
    ...Array.from({ length: 80 }, (_, i) => make(88 - i)),
    savedReply({ ...make(8), prompt: 'Set colors', steers: ['Use indigo for the header. api_key=hidden-example'] }),
    { ...make(7), prompt: 'indigo sibling', agentId: 'b' },
    { ...make(6), prompt: 'indigo outside', userTurnId: 'chat:' + crypto.randomUUID() + ':6' },
    { ...make(5), prompt: 'indigo streaming', streaming: true },
    { ...make(0), prompt: 'Create a printable brochure' },
  ]
  for (let i = 0; i < 2; i++) {
    const turn = 'chat:' + thread + ':' + crypto.randomUUID()
    prepareRecall(undefined, turn, ['a', 'b'], [], 'Which header color?', structuredClone(rows))
    const context = await takeRecall(turn, 'a')
    assert.ok(context && context.length <= 3200)
    assert.match(context, /printable brochure[\s\S]+Use indigo for the header[\s\S]+Saved draft.md[\s\S]+Verify pending edits[\s\S]+Unfinished/)
    assert.doesNotMatch(context, /sibling|outside|streaming|Unverified output|hidden-example/)
    assert.doesNotMatch((await takeRecall(turn, 'b'))!, /brochure|draft.md/)
    assert.equal(await takeRecall(turn, 'a'), undefined)
  }
  const fresh = 'chat:' + thread + ':reset'
  prepareRecall(undefined, fresh, ['a'], [], '/new start clean', rows)
  assert.equal(await takeRecall(fresh, 'a'), undefined)
})

test('recall can recover a matching fact from the middle of an earlier long user message', () => {
  const thread = crypto.randomUUID()
  const row = { id: '1', agentId: 'a', timestamp: 'now', durationMs: 0, ok: true,
    userTurnId: 'chat:' + thread + ':original', response: 'Noted',
    prompt: 'a'.repeat(1600) + ' azimuth target 85 ' + 'b'.repeat(1500) }
  assert.match(threadRecall([row], thread, 'a', 'What was the azimuth?'), /azimuth target 85/)
})

test('a topical follow-up retrieves the decision inside a long reply before unrelated recent answers', () => {
  const row = { id: '1', agentId: 'a', timestamp: 'yesterday', durationMs: 0, ok: true, prompt: 'Review',
    response: 'intro '.repeat(160) + 'api_key=private-test-value azimuth target 85 ' + 'ending '.repeat(140) }
  const words = ['azimuth']
  const older = { snippet: recallSnippet(row, words), score: 1 }
  const latest = { snippet: 'today\\nTopic: travel\\nPrior answer: Paris', score: 0 }
  const context = previousWork([[latest, older], [older]], words, 360)
  assert.ok(context.length <= 360)
  assert.match(context, /azimuth target 85/)
  assert.doesNotMatch(context, /Paris|private-test-value/)
  assert.equal(previousWork([[latest], [latest]], [], 1000), latest.snippet)
  assert.equal(previousWork([], words, 1000), '')
})
