import assert from 'node:assert/strict'
import test from 'node:test'
import { GatewayNarrativeStream, GATEWAY_NARRATIVE_MAX_CHARS } from '../server/services/gateway/gatewayNarrativeStream'
import { upsertAgentNarrative } from '../src/store/agentNarrative'
import { buildWorkParts } from '../src/components/monitor/agentWorkTimeline'
import { readChatActivity, saveChatActivity } from '../src/store/chatActivityHistory'
import type { AgentActivityEvent } from '../src/types/nexus'
import { GatewayPublicProgress } from '../server/services/gateway/gatewayPublicProgress'
import { formatPublicProgress, withoutPublicProgress } from '../src/utils/publicAgentProgress'

const now = '2026-12-08T17:00:00Z'
let nextId = 0
const id = () => `event-${++nextId}`
const apply = (events: AgentActivityEvent[], event: string, data: Record<string, unknown>) => upsertAgentNarrative(events, event, { runId: 'run-1', ...data }, id, now)

test('public progress uses concrete action phrases while preserving targets and formatting', () => {
  for (const [source, expected] of [
    ["I will check offset 85 to 93 in Ekene's session to see the latest messages.", "Checking offset 85 to 93 in Ekene's session to see the latest messages."],
    ["I will inspect offset 98 and 99 in Ekene's session to see the exact test script and output.", "Inspecting offset 98 and 99 in Ekene's session to see the exact test script and output."],
    ['I will check offset 102.', 'Checking offset 102.'],
    ['Now, I’ll run `npm test`.', 'Running `npm test`.'],
    ["I'll verify **the output**.", 'Verifying **the output**.'],
    ['I am going to search the logs.', 'Searching the logs.'],
    ["I'm going to compare both results.", 'Comparing both results.'],
    ['Let me read the configuration.', 'Reading the configuration.'],
    ['I am inspecting the test script.', 'Inspecting the test script.'],
    ["I'm currently tracing the failure.", 'Tracing the failure.'],
    ['Testing the revised tool flow.', 'Testing the revised tool flow.'],
  ]) assert.equal(formatPublicProgress(source), expected)
})

test('progress phrasing preserves conditions, findings, quoted text and complex plans', () => {
  for (const source of [
    'I will not run that command.',
    'I will run the tests once you approve access.',
    'I will run the tests if needed.',
    'I will check this after the build finishes.',
    'I will verify the output later.',
    'I will read and edit the configuration.',
    'I will inspect the config first, then check the logs.',
    'I will report what changed.',
    'I will constructor a report.',
    'The configuration is valid. Checking the startup logs.',
    '> I will check the result.',
    '```text\nI will check the result.\n```',
    '## Plan\n\nI will check the result.',
  ]) assert.equal(formatPublicProgress(source), source)
})

test('displayed action phrasing leaves authored events and cumulative final-answer cleanup intact', () => {
  const authored = 'I will check offsets 85 to 93.'
  const events = apply([], 'commentary', { itemId: 'checking', text: authored, sequence: 1 })
  const parts = buildWorkParts(events)
  assert.equal(parts[0].kind === 'commentary' && formatPublicProgress(parts[0].text), 'Checking offsets 85 to 93.')
  assert.equal(events[0].label, authored)
  const answer = 'The script passed. I will cover another scenario if you request it.'
  assert.equal(withoutPublicProgress(`${authored}\n\n${answer}`, events.map(event => event.label)), answer)
})

test('commentary snapshots retain paragraphs, stable position and identity across tool work and replay', () => {
  let events = apply([], 'commentary', { itemId: 'intro', text: 'I will check.', sequence: 1 })
  const firstId = events[0].id
  events.push({ id: id(), timestamp: now, type: 'tool.started', label: 'Read file', rawSource: 'test', severity: 'info', surface: 'chat', collapsed: true, dedupeKey: 'tool', payload: { toolId: 'read-1', toolName: 'read' } })
  events = apply(events, 'commentary', { itemId: 'intro', text: 'I will check the configuration.\n\nThen inspect the logs.', sequence: 2 })
  const unchanged = apply(events, 'commentary', { itemId: 'intro', text: 'Old snapshot', sequence: 1 })
  assert.equal(unchanged, events)
  assert.equal(events[0].id, firstId)
  assert.match(events[0].label, /\.\n\nThen/)
  events = apply(events, 'commentary', { itemId: 'next', text: 'The configuration is valid.', sequence: 1 })
  assert.deepEqual(buildWorkParts(events).map(part => part.kind), ['commentary', 'group', 'commentary'])
  events = apply(events, 'commentary', { runId: 'run-2', itemId: 'intro', text: 'A different run.', sequence: 1 })
  assert.equal(events.length, 4, 'run-scoped identities must not overwrite one another')
})

test('native provider thinking uses a separate disclosure and survives history without entering answer text', () => {
  const stream = new GatewayNarrativeStream(text => text.replace(/secret-[\w-]+/g, '[redacted]'))
  const first = stream.consume('thinking', { itemId: 'reason-1', text: 'Compare the logs.\n\n- Check secret-key' })!
  assert.equal(first.event, 'reasoning_summary')
  let events = apply([], first.event, first.data)
  const end = stream.consume('thinking', { itemId: 'reason-1', phase: 'persisted' })!
  events = apply(events, end.event, end.data)
  assert.equal(events[0].type, 'message.reasoning')
  assert.equal(events[0].collapsed, true)
  assert.equal(events[0].payload?.phase, 'complete')
  assert.doesNotMatch(events[0].label, /secret-key/)
  assert.equal(stream.consume('item', { kind: 'reasoning', progressText: 'private internals' }), null)
  assert.equal(stream.consume('lifecycle', { text: 'private logs' }), null)
  assert.equal(stream.consume('thinking', { itemId: 'empty', phase: 'persisted' }), null)
  let saved: string | null = null
  const storage = { getItem: () => saved, setItem: (_: string, value: string) => { saved = value }, removeItem: () => { saved = null } }
  saveChatActivity('response', 'agent', events, storage)
  const restored = buildWorkParts(readChatActivity('response', 'agent', storage))
  assert.equal(restored[0].kind, 'reasoning')
  assert.ok(restored[0].kind === 'reasoning' && restored[0].complete)
  assert.deepEqual(readChatActivity('response', 'another-agent', storage), [])
})

test('snapshot projection deduplicates updates, bounds text and separates missing IDs at tool boundaries', () => {
  const stream = new GatewayNarrativeStream(text => text)
  const first = stream.consume('item', { kind: 'preamble', progressText: 'Checking files.' })!
  assert.equal(stream.consume('item', { kind: 'preamble', progressText: 'Checking files.' }), null)
  stream.boundary()
  const next = stream.consume('item', { kind: 'preamble', progressText: 'Checking results.' })!
  assert.notEqual(first.data.itemId, next.data.itemId)
  const internal = stream.consume('thinking', { itemId: 'envelope', text: '<system-reminder>Internal runtime context</system-reminder>Compare the two results.' })!
  assert.equal(internal.data.text, 'Compare the two results.')
  stream.consume('thinking', { itemId: 'envelope', phase: 'persisted' })
  assert.equal(stream.consume('thinking', { itemId: 'envelope', text: 'Late replay must not reopen a completed summary.' }), null)
  const long = stream.consume('thinking', { itemId: 'long', text: 'a'.repeat(GATEWAY_NARRATIVE_MAX_CHARS + 100) })!
  assert.equal((long.data.text as string).length, GATEWAY_NARRATIVE_MAX_CHARS)
  assert.equal(long.data.truncated, true)
  const delta = stream.consume('thinking', { itemId: 'delta', delta: 'Start' })!
  const more = stream.consume('thinking', { itemId: 'delta', delta: ' next' })!
  assert.equal(delta.data.text, 'Start')
  assert.equal(more.data.text, 'Start next')
  let events: AgentActivityEvent[] = []
  for (let i = 0; i < 150; i++) events = apply(events, 'commentary', { itemId: String(i), text: 'Update', sequence: 1 })
  assert.equal(events.length, 80)
})

test('authored Gateway startup commentary remains visible after history restoration', () => {
  const text = 'I’ll inspect the Gateway configuration first, then check the startup logs.'
  let value: string | null = null
  const storage = { getItem: () => value, setItem: (_: string, next: string) => { value = next }, removeItem: () => { value = null } }
  const events = apply([], 'commentary', { itemId: 'intro', text, sequence: 1 })
  assert.equal(buildWorkParts(events).length, 1)
  saveChatActivity('response', 'agent', events, storage)
  const restored = buildWorkParts(readChatActivity('response', 'agent', storage))
  assert.equal(restored[0].kind === 'commentary' && restored[0].text, text)
})

// Hosted providers can return public text and tool calls in the same assistant
// message without emitting OpenClaw's native preamble event.

test('public assistant text is committed at tool boundaries and stripped from cumulative final text exactly once', () => {
  const projection = new GatewayPublicProgress()
  projection.assistant({ itemId: 'first', text: 'I’ll inspect the files.' })
  const intro = projection.boundary('I’ll inspect the files.')
  assert.equal(intro, 'I’ll inspect the files.')
  assert.equal(projection.boundary('I’ll inspect the files.'), '', 'Parallel tools do not repeat narration')
  projection.assistant({ itemId: 'first', text: 'A late replay must not become a new message.' })
  assert.equal(projection.boundary('I’ll inspect the files.'), '')
  projection.assistant({ itemId: 'second', text: 'Now I’ll run the checks.' })
  const next = projection.boundary('I’ll inspect the files.\nNow I’ll run the checks.')
  assert.equal(next, 'Now I’ll run the checks.')
  assert.equal(withoutPublicProgress(`${intro}\n${next}\n\nAll checks passed.`, [intro, next]), 'All checks passed.')
  assert.equal(withoutPublicProgress('All checks passed.', [intro, next]), 'All checks passed.', 'Already separate final answers stay intact')
  assert.equal(withoutPublicProgress('Checking files thoroughly.', ['Checking files']), 'Checking files thoroughly.', 'An unfinished prefix does not erase a sentence')
})

test('native preambles take precedence over fallback text and snapshot updates retain one identity', () => {
  const projection = new GatewayPublicProgress()
  projection.preamble('intro', 'I will inspect')
  projection.preamble('intro', 'I will inspect the files.')
  projection.assistant({ itemId: 'first', text: 'I will inspect the files.' })
  assert.equal(projection.boundary('I will inspect the files.'), '')
  assert.equal(projection.boundary('I will inspect the files.'), '')
  projection.assistant({ itemId: 'next', delta: 'Checking ' })
  projection.assistant({ itemId: 'next', delta: 'the results.' })
  assert.equal(projection.boundary(''), 'Checking the results.')
  projection.assistant({ itemId: 'hidden', display: false, text: 'Internal detail' })
  assert.equal(projection.boundary(''), '')
})

test('long cumulative replies drop progress even when the first updates have left the activity buffer', () => {
  const updates = Array.from({ length: 100 }, (_, index) => `I will inspect file ${index}.`)
  const answer = '## Test results\n\n| Tool | Result |\n| --- | --- |\n| read | Passed |\n\nThe workspace is clean.'
  const reply = `${updates.join('\n')}\n\n${answer}`
  assert.equal(withoutPublicProgress(reply, updates.slice(-20), { recoverMissingPrefix: true }), answer)
  assert.equal(withoutPublicProgress(reply, [...updates].reverse()), answer, 'Replay order does not control prefix cleanup')
  const activeUpdates = Array.from({ length: 100 }, (_, index) => `Inspecting file ${index}.`)
  assert.equal(withoutPublicProgress(`${activeUpdates.join('\n')}\n\n${answer}`, activeUpdates.slice(-20), { recoverMissingPrefix: true }), answer)
  assert.equal(withoutPublicProgress('Checking offsets 85–93.\n\nThe result is ready.', ['Another recorded update.'], { recoverMissingPrefix: true }), 'Checking offsets 85–93.\n\nThe result is ready.', 'An unconfirmed action phrase cannot erase final-answer content')
})

test('a few missing progress events do not expose the rest of a completed work transcript', () => {
  const updates = [
    'I will check the workspace directory to see what test suite and project files are available.',
    'I will inspect `notes.md` to see the context and details for the project and testing requirements.',
    'I will check the contents of `memory/` and `.openclaw/` to find any project specifications, test files, or tasks.',
    'I will check the contents of `.openclaw/`.',
    'I will search for project repositories, test files, or Hacker News related projects across the workspace and Downloads directory.',
  ]
  const answer = 'The test suite passed.\n\nI found no remaining failures.'
  // Even short runs can miss an event after a reconnect or an older client.
  const recorded = [updates[1], updates[3], updates[4]]
  assert.equal(withoutPublicProgress(`${updates.join('\n')}\n\n${answer}`, recorded), answer)
  assert.equal(withoutPublicProgress(updates.join('\n'), recorded), '')
  assert.equal(withoutPublicProgress(`${updates[0]}\n${updates[1]}\n\n${answer}`, [updates[1]]), `${updates[0]}\n${updates[1]}\n\n${answer}`, 'One match is not enough to infer a missing update')
  assert.equal(withoutPublicProgress(`## Plan\n\n${updates.join('\n')}`, recorded), `## Plan\n\n${updates.join('\n')}`, 'An answer heading prevents progress inference')
})

test('restored long work transcripts recognize process waits and conditional inspections without depending on action wording', () => {
  const updates=Array.from({length:65},(_,index)=>[
    'Searching the workspace for the test suite',
    'Checking if the requested suite exists',
    'Polling the current test process',
    'Waiting for command output',
    'Killing the temporary test process',
    'Counting the test files under tests/',
  ][index%6]+` (${index}).`)
  const answer='The suite was not found. The routing tests are available.'
  assert.equal(withoutPublicProgress(updates.join('\n')+'\n\n'+answer,updates.slice(-8)),answer)
  assert.equal(withoutPublicProgress('## Work log\n\n'+updates.join('\n'),updates.slice(-8)),'## Work log\n\n'+updates.join('\n'))
})

test('the captured expanded-history pattern drops a lost prefix containing Counting before the final result', () => {
  const updates=['Checking unit test files.','Counting the test files under tests/.','Testing the remaining files.','Running the final smoke checks.']
  const answer='The test suite completed.\n\n## Test Execution Summary\n\nAll executed tests passed.'
  assert.equal(withoutPublicProgress(updates.join('\n')+'\n\n'+answer,updates.slice(-2),{recoverMissingPrefix:true}),answer)
  assert.equal(withoutPublicProgress('Reading [scripts/run-unit-tests.mjs](automnia-file://scripts/run-unit-tests.mjs).\n\n'+answer,['Reading `scripts/run-unit-tests.mjs`.']),answer)
})

test('assistant occurrences sharing a native item ID remain separate across tools', () => {
  const projection = new GatewayPublicProgress()
  projection.assistant({ itemId: 'shared', occurrenceId: 'one', text: 'I will inspect the files.' })
  assert.equal(projection.boundary(''), 'I will inspect the files.')
  projection.assistant({ itemId: 'shared', occurrenceId: 'one', text: 'A late replay.' })
  assert.equal(projection.boundary(''), '')
  projection.assistant({ itemId: 'shared', occurrenceId: 'two', text: 'I will check the results.' })
  assert.equal(projection.boundary(''), 'I will check the results.')
})

test('progress cleanup tolerates Markdown and wrapped snapshots without rewriting the final answer', () => {
  const updates = ['I’ll inspect the `memory` directory.', 'I will check **tool results** and confirm cleanup.']
  const answer = 'All 10 tools passed.\n\nI will run more checks if you request them.'
  const text = "I'll inspect the memory directory.\r\nI will check tool results\r\nand confirm cleanup.\r\n\r\n" + answer
  assert.equal(withoutPublicProgress(text, updates), answer)
  assert.equal(withoutPublicProgress(`${updates[0]}\n${updates[0]}\n${answer}`, updates), answer, 'Replayed updates disappear once')
})

test('progress cleanup preserves plans, code, quoted updates and unmatched answer text', () => {
  const update = 'I will inspect the files.'
  for (const text of [
    'I will inspect the files carefully.\n\nThen I will share a plan.',
    'I will inspect another file.\n\nThe plan is ready.',
    '## Plan\n\nI will inspect the files.',
    '```text\nI will inspect the files.\n```',
    '> I will inspect the files.\n\nThat was the earlier update.',
    'Results are ready.\n\nI will inspect the files.',
    'I will read the documentation.\nI will inspect the files.',
  ]) assert.equal(withoutPublicProgress(text, [update]), text)
  assert.equal(withoutPublicProgress('I will inspect the files.\nI will check the logs.', []), 'I will inspect the files.\nI will check the logs.')
})
