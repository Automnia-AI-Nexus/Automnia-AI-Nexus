import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { agentFact, appendJournalEntry, configuredChannels, gatewayJournalEntry, readAgentContinuity, readAgentMemory, rememberAgentFact } from '../server/services/agents/agentContinuity'
import { composeAgentRequest, turnIdentity } from '../server/services/agents/promptEfficiencyPolicy'
import { SessionCache } from '../server/services/agents/sessionCache'
import { savedReply } from '../src/store/chatThreads'
import { prepareRecall, takeRecall, threadRecall, recallCandidates, recallSnippet, previousWork } from '../src/store/chatRecall'
import { moveHistoryItem, orderedHistory } from '../src/store/historyOrder'
import { performanceReport, type RunSample } from '../src/store/runMetrics'

test('durable assignments, topical notes and later corrections survive new and continuing chats without shared workspace leakage', async t => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), 'automnia-assignments-'))
  t.after(() => rm(workspace, { recursive: true, force: true }))
  const root = path.join(workspace, 'a')
  await mkdir(root)
  await mkdir(path.join(workspace, 'b'))
  await writeFile(path.join(workspace, 'MEMORY.md'), 'Other project')
  await writeFile(path.join(workspace, 'b', 'MEMORY.md'), 'Other agent')
  await writeFile(path.join(root, 'MEMORY.md'), [
    '# Assignment', 'I manage the YouTube channel Orchard (@Orchard).', 'x'.repeat(6000),
    'Cobalt release date is Friday. secret-value', 'z'.repeat(6000), 'Latest correction: Monday instead.',
  ].join('\n'))
  const redact = (s: string) => s.replace('secret-value', '[redacted]')
  const context = {
    loadProfile: (query?: string) => readAgentContinuity(root, redact, query),
    loadMemory: (query: string) => readAgentMemory(root, redact, query, true),
  }
  for (const fresh of [true, false]) {
    const question = 'Which channel do you manage and what is the cobalt release date?'
    const turn = await turnIdentity(context, 'Ada', fresh, 'Earlier unverified answer', question)
    const message = composeAgentRequest('a', turn, question)
    assert.match(message, /@Orchard/)
    assert.match(message, /Cobalt release date is Friday/)
    assert.match(message, /Monday instead/)
    assert.doesNotMatch(message, /Other agent|Other project|secret-value/)
    assert.ok(turn.profileFiles!['MEMORY.md'].length <= (fresh ? 1050 : 720))
    assert.ok(message.endsWith(question))
  }
  await writeFile(path.join(root, 'MEMORY.md'), 'New assignment: Elm')
  const turn = await turnIdentity(context, 'Ada', false, '', 'Which channel?')
  assert.deepEqual(turn.profileFiles, { 'MEMORY.md': 'New assignment: Elm' })
})

test('only direct user facts become editable memory, concurrent writes preserve existing notes and sensitive turns stay out of the journal', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'automnia-facts-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const redact = (text: string) => text.replace('private-value', '[redacted]')
  await writeFile(path.join(root, 'MEMORY.md'), 'Original notes\n')
  const inputs = ['Remember that our launch is Tuesday.', 'You manage the YouTube channel Orchard.']
  await Promise.all(inputs.map(message => rememberAgentFact(root, message, redact)))
  for (const text of ['What YouTube channel do you manage?', 'Remember what we said', 'You manage X?', 'Remember this:\nquoted example', 'Remember my API key is abc']) {
    assert.equal(agentFact(text), undefined)
  }
  for (const text of ['Please remember my password is abc', 'Do not save this', 'Remember private-value']) {
    await rememberAgentFact(root, text, redact)
    assert.equal(gatewayJournalEntry(text, 'OK', redact), undefined)
  }
  for (let i = 0; i < 2; i++) await rememberAgentFact(root, 'Your assigned project is Elm.', redact)
  const memory = (await readAgentContinuity(root, redact))['MEMORY.md']
  assert.match(memory, /Original notes/)
  assert.match(memory, /launch is Tuesday/)
  assert.match(memory, /channel Orchard/)
  assert.equal(memory.match(/project is Elm/g)?.length, 1)
  assert.doesNotMatch(memory, /private-value|password|abc|Do not save/)
  assert.equal(gatewayJournalEntry('check launch', 'secret: abc', redact), undefined)
  assert.match(gatewayJournalEntry('check launch', 'Confirmed Friday', redact)!, /Confirmed Friday/)
})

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

test('a relevant older journal entry survives unrelated recent work within the two-excerpt limit', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'automnia-topics-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  for (const [index, value] of ['Our Orchard launch is Friday', 'Different topic', 'Latest update'].entries()) {
    await appendJournalEntry(root, value, new Date(Date.UTC(2026, 0, index + 1)))
  }
  const notes = await readAgentContinuity(root, text => text, 'When does Orchard launch?')
  assert.deepEqual(Object.keys(notes), ['memory/2026-01-01.md', 'memory/2026-01-03.md'])
  assert.match(notes['memory/2026-01-01.md'], /Friday/)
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

test('memory ranks whole issue IDs and ignores empty journal days', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'automnia-ids-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  for (const [i, note] of ['PR-12 shipped', 'PR-120 blocked', 'Last session'].entries()) {
    await appendJournalEntry(root, note, new Date(Date.UTC(2026, 1, i + 1)))
  }
  await writeFile(path.join(root, 'memory/2026-02-04.md'), '')
  const memory = await readAgentMemory(root, text => text, 'PR-12')
  assert.deepEqual(Object.keys(memory), ['memory/2026-02-01.md', 'memory/2026-02-03.md'])
  assert.match(memory['memory/2026-02-01.md'], /shipped/)
})

test('chat recall respects private turns, including later corrections, and skips queue markers', () => {
  const id = crypto.randomUUID()
  const base = { id: 'a', agentId: 'a', prompt: 'review', response: 'private project', durationMs: 1,
    ok: true, userTurnId: 'chat:' + id + ':1', timestamp: 'now' }
  for (const extra of [{ prompt: 'Do not save this' }, { steers: ['off-the-record'] }, { progressLabel: 'Released' }]) {
    const row = { ...base, ...extra }
    assert.equal(recallSnippet(row), '')
    assert.equal(threadRecall([row], id, 'a', 'project'), '')
  }
})

test('an exact issue in an older chat outranks similar IDs', () => {
  const rows = ['PR-12', 'PR-120', 'PR-123', 'PR-124', 'PR-125'].map((title, i) => ({ id: title, title, updated: String(i), ids: ['a'] }))
  assert.deepEqual(recallCandidates(rows, ['a'], '', 'PR-12'), ['PR-125', 'PR-124', 'PR-12'])
})
