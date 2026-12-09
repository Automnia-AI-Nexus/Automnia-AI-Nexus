import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildWorkParts, statusUpdatesForWork, statusWithoutAgentName, workDuration } from '../src/components/monitor/agentWorkTimeline'
import type { AgentActivityEvent } from '../src/types/nexus'

function event(id: string, type: string, payload: Record<string, unknown> = {}, label = id): AgentActivityEvent {
  return { id, type, payload, label, rawSource: 'test', timestamp: '2026-11-27T00:00:00Z', severity: 'info', surface: 'both', collapsed: false, dedupeKey: id }
}

test('activity labels remove only a complete matching agent name', () => {
  for (const [name, status, expected] of [
    ['Ann', 'Announcing the plan', 'Announcing the plan'],
    ['Agent', 'Agentic research is underway', 'Agentic research is underway'],
    ['Agent', 'Agent-backed changes are ready', 'Agent-backed changes are ready'],
    ['Al', "Al's changes are ready", "Al's changes are ready"],
    ['Ann', 'ann is reviewing', 'is reviewing'],
    ['Ann', 'Ann: reviewing', 'reviewing'],
    ['Ann', 'Ann - reviewing', 'reviewing'],
    ['Ann', 'Ann — reviewing', 'reviewing'],
    ['Éva', 'ÉVA: vérifie les fichiers', 'vérifie les fichiers'],
    ['🤖', '🤖 is reviewing', 'is reviewing'],
    [' Al ', 'Al: checking', 'checking'],
    ['Ann', 'Ann', ''],
    ['', '  reviewing  ', 'reviewing'],
  ] as const) {
    assert.equal(statusWithoutAgentName(status, name), expected, `${name}: ${status}`)
  }
})

test('groups command calls and merges matching lifecycle output without merging separate calls', () => {
  const parts = buildWorkParts([
    event('start', 'tool.started', { toolId: 'a', toolName: 'exec', command: 'git status' }),
    event('done', 'tool.finished', { toolId: 'a', toolOutput: 'clean' }),
    event('second', 'tool.started', { toolId: 'b', toolName: 'exec', command: 'git log' }),
  ])
  assert.equal(parts.length, 1)
  assert.equal(parts[0].kind, 'group')
  if (parts[0].kind !== 'group') return
  assert.equal(parts[0].group.kind, 'commands')
  assert.deepEqual(parts[0].group.items.map(({ command, output }) => [command, output]), [['git status', 'clean'], ['git log', '']])
})

test('keeps commentary and different work categories in chronological order', () => {
  const parts = buildWorkParts([
    event('acknowledgement', 'message.block'),
    event('one', 'command.started', { command: 'ls' }),
    event('update', 'message.preview'),
    event('two', 'browser.reading'),
    event('final', 'message.final'),
  ])
  assert.deepEqual(parts.map(part => part.kind === 'group' ? part.group.kind : part.text), ['acknowledgement', 'commands', 'update', 'browser'])
})

test('does not merge unrelated events without a tool identifier and formats elapsed time', () => {
  const parts = buildWorkParts([event('a', 'tool.started'), event('b', 'tool.finished')])
  assert.equal(parts[0].kind === 'group' && parts[0].group.items.length, 2)
  assert.equal(workDuration(138_000), '2m 18s')
  assert.equal(workDuration(0), '')
})



test('ignores replayed activity event IDs without changing chronology or duplicating tool calls', () => {
  const started = event('stable-start', 'tool.started', { toolId: 'lookup-1', toolName: 'search' })
  const parts = buildWorkParts([
    event('before', 'message.block'),
    started,
    { ...started, label: 'replayed start with stale label' },
    event('stable-finish', 'tool.finished', { toolId: 'lookup-1', toolOutput: 'found' }),
  ])
  assert.deepEqual(parts.map(part => part.kind === 'group' ? part.group.items.length : part.text), ['before', 1])
  assert.equal(parts[1].kind === 'group' && parts[1].group.items[0].output, 'found')
})

test('marks a tool complete from its result frame while other tools stay active', () => {
  const parts = buildWorkParts([
    event('first', 'tool.started', { toolId: 'a', toolName: 'read' }),
    event('result', 'tool.finished', { toolId: 'a', phase: 'result', toolOutput: 'Contents' }),
    event('next', 'tool.started', { toolId: 'b', toolName: 'read' }),
  ])
  assert.equal(parts[0].kind, 'group')
  if (parts[0].kind !== 'group') return
  assert.deepEqual(parts[0].group.items.map(item => item.finished), [true, false])
  assert.equal(parts[0].group.items[0].output, 'Contents')
})

test('result frames retain file_path targets when the start frame has none', () => {
  const parts = buildWorkParts([
    event('start', 'file.started', { toolId: 'read' }),
    event('finish', 'file.finished', { toolId: 'read', file_path: 'src/App.tsx', output: 'Contents' }),
  ])
  assert.equal(parts[0].kind === 'group' && parts[0].group.items[0].target, 'src/App.tsx')
})

test('filters Gateway setup chatter but retains agent progress and actual work', () => {
  const events = [
    event('gateway', 'gateway.admission', {}, 'Gateway admission: preparing Gateway runtime'),
    event('workspace', 'agent.progress', {}, 'Preparing agent workspace'),
    event('usage', 'agent.progress', {}, 'is working in usage'),
    event('command', 'command.started', { command: 'npm test' }),
  ]
  const updates = statusUpdatesForWork(events, [
    'Gateway admission: preparing Gateway runtime',
    'Preparing agent workspace',
    'is working in usage',
  ])
  assert.deepEqual(updates, ['is working in usage'])
  assert.deepEqual(buildWorkParts([events[0], event('setup-message', 'message.preview', {}, 'Preparing agent workspace')]), [])
})

test('hides transport narration and routine pre-work acknowledgements', () => {
  const lines = [
    'Dispatching directly through Gateway',
    "I'll take a look.",
    'Checking the existing test coverage',
  ]
  assert.deepEqual(statusUpdatesForWork([], lines), ['Checking the existing test coverage'])
  assert.deepEqual(buildWorkParts([
    event('dispatch', 'message.block', {}, 'Dispatching directly through Gateway'),
    event('ack', 'message.preview', {}, "I'll get started"),
    event('useful', 'message.preview', {}, 'Checking the existing test coverage'),
  ]).map(part => part.kind === 'commentary' ? part.text : part.group.kind), ['Checking the existing test coverage'])
})

test('describes live command and file work and extracts a safe file target for the inline step', () => {
  const parts = buildWorkParts([
    event('command', 'command.started', { command: 'npm run build:client' }),
    event('file', 'file.reading', { toolName: 'read', toolInput: '{"path":"src/App.tsx"}' }),
  ])
  assert.equal(parts[0].kind, 'group')
  assert.equal(parts[0].kind === 'group' && parts[0].group.items[0].action, 'Executing command')
  assert.equal(parts[1].kind, 'group')
  assert.equal(parts[1].kind === 'group' && parts[1].group.items[0].action, 'Reading file')
  assert.equal(parts[1].kind === 'group' && parts[1].group.items[0].target, 'src/App.tsx')
})
