import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runtimeDisplayText } from '../src/utils/runtimeDisplayText'
import { withoutChatTelemetry, buildWorkParts, currentWorkStatus, filterWorkParts, statusUpdatesForWork, statusWithoutAgentName, workDuration, workEventOutcome } from '../src/components/monitor/agentWorkTimeline'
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
  assert.deepEqual(updates, [])
  assert.deepEqual(buildWorkParts([events[0], event('setup-message', 'message.preview', {}, 'Preparing agent workspace')]), [])
})

test('hides transport narration and routine pre-work acknowledgements', () => {
  const lines = [
    'Dispatching directly through Gateway',
    "I'll take a look.",
    'Checking the existing test coverage',
    'Preparing Gateway chat message.',
  ]
  assert.deepEqual(statusUpdatesForWork([], lines), ['Checking the existing test coverage'])
  assert.deepEqual(buildWorkParts([
    event('dispatch', 'message.block', {}, 'Dispatching directly through Gateway'),
    event('ack', 'message.preview', {}, "I'll get started"),
    event('useful', 'message.preview', {}, 'Checking the existing test coverage'),
  ]).map(part => part.kind !== 'group' ? part.text : part.group.kind), ['Checking the existing test coverage'])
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

test('retains structured input, output and scalar results and extracts commands from arguments', () => {
  const parts = buildWorkParts([
    event('shell', 'tool.started', { toolId: 'shell', args: { cmd: 'npm test' } }),
    event('shell-result', 'tool.finished', { toolId: 'shell', result: { passed: 12, errors: [] } }),
    event('file', 'file.reading', { toolInput: { file_path: 'src/App.tsx' } }),
    event('zero', 'tool.finished', { result: 0 }),
    event('false', 'tool.finished', { result: false }),
  ])
  const items = parts.flatMap((part) => part.kind === 'group' ? part.group.items : [])
  assert.equal(parts[0].kind === 'group' && parts[0].group.kind, 'commands')
  assert.equal(items[0].command, 'npm test')
  assert.deepEqual(JSON.parse(items[0].output), { passed: 12, errors: [] })
  assert.equal(items[1].target, 'src/App.tsx')
  assert.equal(items[2].output, '0')
  assert.equal(items[3].output, 'false')
})

test('recognizes cancellations, skipped work, denied approvals and nonzero process exits', () => {
  assert.equal(workEventOutcome(event('cancel', 'tool.cancelled')), 'cancelled')
  assert.equal(workEventOutcome(event('abort', 'tool.update', { phase: 'aborted' })), 'cancelled')
  assert.equal(workEventOutcome(event('skip', 'tool.skipped')), 'skipped')
  assert.equal(workEventOutcome(event('denied', 'approval.denied')), 'failed')
  assert.equal(workEventOutcome(event('exit', 'command.finished', { exitCode: 1 })), 'failed')
  assert.equal(workEventOutcome(event('exit', 'command.finished', { exit_code: 0 })), 'done')
})

test('late start frames cannot overwrite a terminal result and earlier timestamps restore duration', () => {
  const start = { ...event('start', 'tool.started', { toolId: 'a', command: 'npm test', output: 'Starting…' }), timestamp: '2026-11-27T00:00:01Z' }
  const finish = { ...event('finish', 'tool.finished', { toolId: 'a', output: 'Passed' }), timestamp: '2026-11-27T00:00:03Z' }
  const parts = buildWorkParts([finish, start])
  assert.equal(parts[0].kind, 'group')
  if (parts[0].kind !== 'group') return
  const item = parts[0].group.items[0]
  assert.equal(item.outcome, 'done')
  assert.equal(item.output, 'Passed')
  assert.equal(item.timestamp, start.timestamp)
  assert.equal(item.finishedAt, finish.timestamp)
})

test('setup-only progress does not mask useful event narration', () => {
  assert.deepEqual(statusUpdatesForWork([event('real', 'agent.progress', {}, 'Reviewing the implementation')], ['Preparing agent workspace']), ['Reviewing the implementation'])
})

test('failed filtering shows failed work without mutating the full history', () => {
  const parts = buildWorkParts([
    event('note', 'message.block', {}, 'Reviewing build coverage'),
    event('ok', 'command.finished', { command: 'npm test', output: 'All checks passed' }),
    event('error', 'command.finished', { command: 'npm build', exitCode: 1, output: 'Missing config file' }),
  ])
  const original = JSON.stringify(parts)
  const filtered = filterWorkParts(parts, true)
  assert.equal(filtered.length, 1)
  assert.deepEqual(filtered[0].kind === 'group' && filtered[0].group.items.map((item) => item.id), ['error'])
  assert.equal(filterWorkParts(parts, false), parts)
  assert.equal(JSON.stringify(parts), original)
})

test('live status uses the latest public update over command details and legacy usage telemetry', () => {
  const text = 'I will print user messages from sequence 8 onwards.'
  const events = [
    event('intro', 'message.block', { narrativeKind: 'commentary' }, 'I will inspect the database.'),
    event('first', 'tool.finished', { toolId: 'a', toolName: 'exec', command: 'sqlite3 inspect.sqlite' }),
    event('next', 'message.block', { narrativeKind: 'commentary' }, text),
    event('second', 'tool.started', { toolId: 'b', toolName: 'exec', command: 'python3 inspect.py' }),
    event('usage', 'agent.working', { stream: 'usage' }, 'Elena is working in usage.'),
  ]
  const parts = buildWorkParts(events)
  const updates = statusUpdatesForWork(events, ['Elena is working in usage.'])
  assert.deepEqual(updates, [])
  const status = currentWorkStatus(parts, updates, false, 'Elena')
  assert.equal(status.text, 'Printing user messages from sequence 8 onwards.')
  assert.equal(status.narrativeId, 'next')
  assert.equal(status.kind, 'commentary')
  assert.equal(status.phase, 'commands')
  assert.deepEqual(parts.map(part => part.kind), ['commentary', 'group', 'commentary', 'group'])
  assert.equal(currentWorkStatus(parts, updates, true, 'Elena').text, 'Writing response')
})

test('status keeps approvals visible and falls back honestly when no public update exists', () => {
  const parts = buildWorkParts([
    event('intent', 'message.block', {}, 'I will check the result.'),
    event('approval', 'approval.pending', { command: 'npm run deploy' }),
  ])
  assert.equal(currentWorkStatus(parts, [], false, 'Elena').text, 'Waiting for approval')
  assert.equal(currentWorkStatus([], ['is working in usage.'], false, 'Elena').text, 'Thinking')
  assert.equal(currentWorkStatus([], ['Agent session is preparing.'], false, 'Elena').text, 'Thinking')
  assert.equal(currentWorkStatus([], ['Checking usage limits with the billing API.'], false, 'Elena').text, 'Checking usage limits with the billing API.')
  const command = buildWorkParts([event('command', 'command.started', { command: 'pwd' })])
  assert.equal(currentWorkStatus(command, [], false, 'Elena').text, 'Executing command · pwd')
})

test('public status removes Markdown syntax while retaining the full progress text in its train', () => {
  const text = 'I will check **user messages** in session `ed6d881b` and [the report](https://example.com).'
  const parts = buildWorkParts([event('public', 'message.block', { narrativeKind: 'commentary' }, text)])
  assert.equal(currentWorkStatus(parts, [], false, 'Elena').text, 'Checking user messages in session ed6d881b and the report.')
  assert.equal(parts[0].kind === 'commentary' && parts[0].text, text)
})

test('approval updates sharing a tool ID do not hide waiting or prematurely finish its command', () => {
  const start = event('start', 'tool.started', { toolId: 'call', toolName: 'exec', command: 'npm test' })
  const pending = event('approval', 'approval.pending', { toolId: 'call', command: 'npm test' })
  const waiting = buildWorkParts([start, pending])
  assert.equal(currentWorkStatus(waiting, [], false, 'Elena').text, 'Waiting for approval')
  const approved = buildWorkParts([start, pending, event('allowed', 'approval.allowed', { toolId: 'call' })])
  assert.equal(currentWorkStatus(approved, [], false, 'Elena').text, 'Executing command · npm test')
  assert.equal(approved[0].kind === 'group' && approved[0].group.items[0].finished, false)
  assert.equal(approved[1].kind === 'group' && approved[1].group.items[0].finished, true)
})

test('an operator stop or a skip with ok:false is not an error notice', () => {
  assert.equal(workEventOutcome(event('a','tool.aborted',{ok:false})), 'cancelled')
  assert.equal(workEventOutcome(event('b','command.finished',{status:'skipped',ok:false})), 'skipped')
})

test('terminal gateway frames cannot leave the timeline waiting or falsely successful', () => {
  for (const type of ['approval.expired','command.timeout','tool.timed_out']) {
    assert.equal(workEventOutcome(event(type,type)), 'failed')
  }
  assert.equal(workEventOutcome(event('approved','approval.approved')), 'done')
  assert.equal(workEventOutcome(event('result','tool.result')), 'done')
  assert.equal(workEventOutcome(event('exit','command.finished',{exit_code:' 1 '})), 'failed')
  assert.equal(workEventOutcome(event('exit','command.finished',{exitCode:'0'})), 'done')
})

test('alternate call identifiers and late inputs resolve a single step with a target', () => {
  const parts = buildWorkParts([
    event('a','file.reading',{tool_call_id:'abc', toolInput:{limit:10}}),
    event('b','file.finished',{callId:'abc',args:{file_path:'README.md'},output:'saved'}),
    event('c','file.finished',{toolId:'abc',output:'replayed'}),
  ])
  assert.equal(parts[0].kind,'group')
  if (parts[0].kind !== 'group') return
  const items = parts[0].group.items
  assert.equal(items.length,1)
  assert.equal(items[0].target,'README.md')
  assert.equal(items[0].output,'saved')
})

test('workspace setup stays out of chat while meaningful progress remains', () => {
  const setup = 'Resolving agent workspace.'
  assert.deepEqual(statusUpdatesForWork([], ['Reviewing files', setup, setup]), ['Reviewing files'])
  assert.equal(withoutChatTelemetry('Elena is resolving agent workspace.\nDone','Elena'), 'Done')
  assert.equal(withoutChatTelemetry('Resolving agent workspace failed.'), 'Resolving agent workspace failed.')
})

test('runtime errors use Automnia labels without rewriting identifiers', () => {
  assert.equal(runtimeDisplayText('Restart OpenClaw. See .openclaw/openclaw.json'), 'Restart Automnia. See .openclaw/openclaw.json')
  assert.match(runtimeDisplayText('Automation has no recorded inference account. Runtime openclaw would run a model.'), /^This automation needs a model account/)
})
