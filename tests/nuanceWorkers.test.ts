import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { WorkerTeam, type WorkerView, type Proposal, type Report } from '../src/components/nuance/worker'
import { NuanceCall } from '../src/components/nuance/live'
import { readAgentFullAccess } from '../src/api/agentToolAccess'
import type { AgentResponse } from '../src/types/nexus'

function row(agentId: string, extra: Partial<AgentResponse> = {}): AgentResponse {
  return { id: crypto.randomUUID(), agentId, prompt: 'example', response: '', timestamp: new Date().toISOString(),
    durationMs: 1, streaming: true, ok: true, sessionKey: 'agent:' + agentId + ':control-center:console', ...extra }
}
function fixture(rows: AgentResponse[] = []) {
  const agents = ['Mira', 'Elena', 'Marcus', 'Sarah'].map(name =>
    ({ id: name.toLowerCase(), name, className: name === 'Mira' ? 'Nuance Labs' : 'Assistant' }))
  const reports: Report[] = []
  const listeners = new Set<() => void>()
  const update = () => listeners.forEach(listener => listener())
  const reviews: Proposal[] = []
  const view: WorkerView = {
    ids: ['elena', 'marcus', 'sarah'], coordinator: 'mira', fullAccess: async () => true, followChat: true, share: true,
    progress: () => {}, review: requests => reviews.splice(0, reviews.length, ...requests),
    store: {
      subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn) },
      getState: () => ({ agents, agentResponses: rows, sendPromptToAgent: async (agentId, prompt, _, userTurnId, __, admit) => {
        rows.push(row(agentId, { userTurnId, prompt }))
        update()
        admit()
      } }),
    },
  }
  const team = new WorkerTeam(view, report => reports.push(report))
  const assign = (agent: string) => team.run('delegate_task', JSON.stringify({ agent, task: 'Draft a plan' }))
  return { rows, reports, team, assign, reviews, view, update }
}

test('independent assignments run together, with correlated results and no duplicate dispatch', async () => {
  const { rows, team, assign, reviews, reports, view, update } = fixture()
  view.followChat = false
  team.start()
  await Promise.all(['Elena','Marcus','Sarah','Elena','Mira','missing'].map(assign))
  assert.deepEqual(rows.map(r => r.agentId).sort(), ['elena','marcus','sarah'])
  assert.equal(reviews.length, 0)
  rows.push(row('elena', { streaming: false, response: 'unrelated' }))
  Object.assign(rows[1], { streaming: false, response: 'First result' })
  update()
  Object.assign(rows[0], { streaming: false, response: 'Second result' })
  update()
  update()
  assert.deepEqual(reports.map(r => [r.name, r.result]), [['Marcus','First result'],['Elena','Second result']])
  team.close()
  rows[2].streaming = false
  update()
  assert.equal(reports.length, 2)
})

test('review mode, policy lookup failure and changing Full Access during a call', async () => {
  const { rows, team, assign, reviews, view } = fixture()
  view.fullAccess = async () => false
  team.start()
  const first = assign('Sarah')
  view.fullAccess = async () => { throw new Error('offline') }
  const second = assign('Marcus')
  await delay(0)
  assert.equal(reviews.length, 2)
  assert.equal(rows.length, 0)
  reviews.find(p => p.id === 'sarah')!.resolve(true)
  reviews.find(p => p.id === 'marcus')!.resolve(false)
  await Promise.all([first, second])
  view.fullAccess = async () => true
  await assign('Elena')
  assert.deepEqual(rows.map(r => r.agentId), ['sarah','elena'])
  team.close()
})

test('queue release is not a reply and active chat finishes without importing old history', () => {
  const { rows, team, update, reports } = fixture([
    row('elena', { streaming: false, response: 'history' }), row('marcus', { transport: 'command-console-queue' }),
  ])
  team.start()
  Object.assign(rows[1], { progressLabel: 'Released', streaming: false, response: 'Queue released' })
  update()
  assert(!reports.some(r => r.result))
  Object.assign(rows[1], { transport: 'control-center-sse', response: 'Actual answer' })
  rows.push(row('mira', { streaming: false, response: 'Direct reply' }), row('elena', { sessionKey: 'cron', streaming: false, response: 'private' }))
  update()
  assert.deepEqual(reports.map(r => r.result).filter(Boolean), ['Actual answer','Direct reply'])
  team.close()
})

test('a solo coordinator receives its own active chat without exposing other agents', async () => {
  const { view, rows, update } = fixture([row('mira', { sessionKey: 'agent:mira:control-center:console:' + crypto.randomUUID() + ':fresh:' + crypto.randomUUID() })])
  const answers: string[] = []
  const solo = new WorkerTeam({ ...view, ids: [] }, report => {
    if (report.result) answers.push(report.result)
  })
  solo.start()
  Object.assign(rows[0], { streaming: false, response: 'Done' })
  rows.push(row('elena', { streaming: false, response: 'Unrelated' }))
  update()
  assert.deepEqual(answers, ['Done'])
  assert.deepEqual(await solo.run('list_workers', '{}'), { workers: [] })
  solo.close()
})

test('status only and sensitive replies stay local', () => {
  const { view, team, rows, reports, update } = fixture()
  team.start()
  rows.push(row('sarah', { streaming: false, response: 'password: example' }))
  update()
  view.share = false
  rows.push(row('marcus', { streaming: false, response: 'do not share' }))
  update()
  assert.equal(reports.length, 2)
  assert(reports.every(r => r.state === 'Replied' && !r.result))
  team.close()
})

test('only the correct coordinator with persisted full and ask off can auto-assign', async () => {
  const before = { window: globalThis.window, fetch, location: globalThis.location }
  try {
    Object.assign(globalThis, { window: globalThis, location: new URL('http://127.0.0.1:9321/') })
    let payload: unknown
    globalThis.fetch = async () => Response.json(payload)
    for (const [agentId, security, ask, expected] of [
      ['mira','full','off',true], ['mira','full','on-miss',false], ['mira','allowlist','off',false], ['elena','full','off',false],
    ] as const) {
      payload = { ok: true, data: { agentId, config: { tools: { profile: 'full', exec: { security, ask } } } } }
      assert.equal(await readAgentFullAccess('mira'), expected)
    }
  } finally { Object.assign(globalThis, before) }
})

function liveFixture(t: TestContext, configure?: (view: WorkerView) => void) {
  const fx = fixture()
  fx.view.modelTools = true
  configure?.(fx.view)
  const original = globalThis.AudioContext
  Object.assign(globalThis, { AudioContext: class {
    createMediaStreamDestination() { return {} }
    createConstantSource() { return { offset: {}, connect() {}, start() {} } }
  } })
  const call = new NuanceCall({} as never, { worker: fx.view, ready() {}, status() {}, caption() {} } as never)
  const events: { type: string; content?: string; item?: { reply?: boolean; output: string; call_id: string } }[] = []
  const transport = call as unknown as {
    receive(data: Uint8Array, topic: string): void
    publish(event: typeof events[number]): Promise<void>
    clearTurns(): void
  }
  t.after(() => { transport.clearTurns(); globalThis.AudioContext = original })
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() })
  transport.publish = async event => { events.push(event) }
  const emit = (type: string, fields = {}) =>
    transport.receive(new TextEncoder().encode(JSON.stringify({ type, ...fields })), 'nuance_live')
  const tool = (type: string, fields = {}) => emit('response.event', { delegation_id: 'team', event: { type: 'response.' + type, ...fields } })
  const request = (id: string, name: string, args: object) => tool('output_item.done', {
    item: { type: 'function_call', call_id: id, name, arguments: JSON.stringify(args) },
  })
  const advance = async (ms = 0) => {
    t.mock.timers.tick(ms)
    await new Promise(resolve => setImmediate(resolve))
  }
  emit('session.started')
  return { ...fx, call, events, emit, tool, request, advance }
}

test('parallel handoffs are silent and staggered answers share a single spoken turn', async t => {
  const { events, request, tool, rows, update, advance } = liveFixture(t)
  tool('created')
  for (const agent of ['elena', 'sarah', 'elena']) request(agent, 'delegate_task', { agent, task: 'Review the plan' })
  tool('completed')
  await advance()
  assert.equal(rows.length, 2)
  assert.deepEqual(events.map(e => e.type), ['response.item.create', 'response.item.create', 'response.create'])
  assert.deepEqual(events.slice(0, 2).map(e => e.item?.reply), [false, false])
  events.length = 0
  await advance(20000)
  rows[0].response = 'Draft in progress'
  update()
  await advance(20000)
  assert.deepEqual(events, [])
  Object.assign(rows[0], { streaming: false, response: 'Budget fits' })
  update()
  await advance(1700)
  assert.equal(events.length, 0)
  Object.assign(rows[1], { streaming: false, response: 'Launch Friday' })
  update()
  await advance(400)
  assert.deepEqual(events.map(e => e.type), ['session.thinking.append', 'session.thinking.append', 'response.create'])
})

test('the spoken team answer holds the floor through wrap-up and a typed follow-up releases it', async t => {
  const { call, events, rows, emit, tool, update, advance } = liveFixture(t)
  emit('session.output_transcript.delta', { delta: 'I’ll ask both.' })
  emit('session.output_audio.done', { reason: 'completed' })
  rows.push(row('elena', { streaming: false, response: 'Friday' }), row('marcus', { streaming: false, response: '10 a.m. Eastern' }))
  update()
  await advance(600)
  assert.equal(events.length, 3)
  emit('session.output_transcript.delta', { delta: 'Friday at ten a.m. Eastern.' })
  // The live session finished playing the summary before the native round closed.
  tool('created')
  emit('session.output_audio.done', { reason: 'completed' })
  tool('completed')
  await advance()
  assert.deepEqual(events[3], { type: 'session.floor.hold', ends_on_speech: true })
  emit('session.quiet.started')
  await advance(30000)
  assert.equal(events.length, 4)
  await call.send('What time is that in London?')
  assert.deepEqual(events.slice(4).map(e => e.type), ['session.floor.release', 'response.item.create', 'response.create'])
})

test('a later worker result releases only the pause after a completed answer', async t => {
  const { events, rows, emit, update, advance } = liveFixture(t)
  rows.push(row('elena', { streaming: false, response: 'Friday' }))
  update()
  await advance(400)
  emit('session.output_transcript.delta', { delta: 'Friday.' })
  emit('session.output_audio.done', { reason: 'completed' })
  await advance()
  emit('session.quiet.started')
  rows.push(row('marcus', { streaming: false, response: 'At ten' }))
  update()
  await advance(2000)
  assert.deepEqual(events.map(e => e.type), ['session.thinking.append', 'response.create', 'session.floor.hold',
    'session.thinking.append', 'session.floor.release', 'response.create'])
  emit('session.quiet.ended')
  emit('session.output_transcript.delta', { delta: 'Ten' })
  emit('session.output_audio.done', { reason: 'interrupted' })
  await advance()
  assert.equal(events.length, 6)
})

test('speaking ends the summary pause and ordinary conversation stays free of holds', async t => {
  const { events, rows, emit, update, advance, call } = liveFixture(t)
  rows.push(row('elena', { streaming: false, response: 'Friday' }))
  update()
  await advance(400)
  emit('session.output_transcript.delta', { delta: 'Friday.' })
  emit('session.output_audio.done', { reason: 'completed' })
  await advance()
  emit('session.quiet.started')
  emit('session.input_transcript.delta', { delta: 'Thanks' })
  emit('session.quiet.ended')
  emit('session.output_transcript.delta', { delta: 'Anytime.' })
  emit('session.output_audio.done', { reason: 'completed' })
  await advance()
  await call.send('Another question')
  assert.deepEqual(events.map(e => e.type), ['session.thinking.append', 'response.create', 'session.floor.hold',
    'response.item.create', 'response.create'])
})

test('results respect a quiet interval, a spoken answer and a user interruption', async t => {
  const { events, rows, emit, update, advance } = liveFixture(t)
  emit('session.quiet.started')
  rows.push(row('elena', { streaming: false, response: 'Plan ready' }))
  update()
  await advance(6000)
  emit('session.quiet.ended')
  emit('session.output_transcript.delta', { delta: 'In the meantime' })
  await advance(6000)
  emit('session.input_transcript.delta', { delta: 'Wait' })
  emit('session.output_audio.done', { reason: 'interrupted' })
  await advance(2000)
  assert.deepEqual(events, [])
  emit('session.input_transcript.done')
  emit('session.output_transcript.delta', { delta: 'Sure.' })
  emit('session.output_audio.done', { reason: 'completed' })
  await advance(600)
  assert.deepEqual(events.map(e => e.type), ['session.thinking.append', 'response.create'])
})

test('a rejected call is a native error and a schedule confirmation is spoken only once', async t => {
  const { events, request, tool, advance } = liveFixture(t, view => { view.schedule = async () => true })
  tool('created')
  request('bad', 'delegate_task', { agent: 'missing', task: 'Review it' })
  request('save', 'schedule_task', { agent: 'elena', task: 'Prepare report', schedule: '0 9 * * 1' })
  tool('completed')
  await advance()
  await advance(5000)
  assert.equal(JSON.parse(events[0].item!.output).ok, false)
  assert.equal(JSON.parse(events[1].item!.output).state, 'Scheduled')
  assert.equal(events.length, 3)
})

test('a typed question during approval waits behind tool outputs, and a duplicate call cannot run twice', async t => {
  const { events, call, request, tool, reviews, rows, advance } = liveFixture(t, view => { view.fullAccess = async () => false })
  tool('created')
  request('once', 'ask_model', { task: 'Check sources' })
  tool('completed')
  const sent = call.send('What about Monday?')
  await advance()
  assert.deepEqual(events.map(e => e.type), ['session.floor.hold'])
  reviews[0].resolve(true)
  await sent
  tool('created')
  request('once', 'ask_model', { task: 'Check again' })
  tool('completed')
  await advance()
  assert.equal(rows.length, 1)
  assert.deepEqual(events.map(e => e.type), ['session.floor.hold', 'session.floor.release', 'response.item.create', 'response.create', 'response.item.create', 'response.create'])
})

test('a session tool change updates context silently and a removed tool cannot dispatch', async t => {
  const { emit, events, request, tool, rows, advance } = liveFixture(t)
  emit('session.updated', { session: { delegation: { responses: { tools: [{ name: 'workspace_status' }] } } } })
  await advance()
  assert.deepEqual(events.map(e => e.type), ['session.thinking.append'])
  assert.match(events[0].content!, /workspace_status/)
  tool('created')
  request('stale', 'ask_model', { task: 'Check sources' })
  tool('completed')
  await advance()
  assert.equal(rows.length, 0)
  assert.equal(JSON.parse(events[1].item!.output).ok, false)
})

test('a busy agent distinguishes a repeated handoff from a different request it cannot accept', async t => {
  const { request, tool, rows, events, advance } = liveFixture(t)
  for (const [id, task] of [['first', 'Check dates'], ['repeat', 'Check dates'], ['other', 'Research prices']]) {
    tool('created')
    request(id, 'delegate_task', { agent: 'elena', task })
    tool('completed')
    await advance()
  }
  assert.equal(rows.length, 1)
  assert.equal(events[2].item!.reply, false)
  assert.equal(JSON.parse(events[4].item!.output).ok, false)
  assert.equal(events[4].item!.reply, undefined)
})

test('cancelled rounds never dispatch and cannot consume the next valid call ID', async t => {
  const { request, tool, rows, events, advance } = liveFixture(t)
  tool('created', { response: { id: 'old' } })
  request('worker', 'delegate_task', { agent: 'elena', task: 'Old request' })
  tool('cancelled', { response: { id: 'old' } })
  tool('created', { response: { id: 'new' } })
  request('worker', 'delegate_task', { agent: 'elena', task: 'New request' })
  tool('completed', { response: { id: 'old' } })
  await advance()
  assert.equal(events.length, 0)
  tool('completed', { response: { id: 'new' } })
  await advance()
  assert.deepEqual(rows.map(r => r.prompt), ['New request'])
})

test('a fast answer is delivered once through its native function result', async t => {
  const { view, rows, update, events, request, tool, advance } = liveFixture(t)
  const state = view.store.getState()
  view.store.getState = () => state
  state.sendPromptToAgent = async (agent, _, __, userTurnId, ___, admit) => {
    rows.push(row(agent, { userTurnId, streaming: false, response: 'Friday at ten' }))
    update()
    admit()
  }
  tool('created')
  request('quick', 'ask_model', { task: 'Check the meeting time' })
  tool('completed')
  await advance()
  await advance(6000)
  assert.deepEqual(events.map(e => e.type), ['response.item.create', 'response.create'])
  assert.equal(JSON.parse(events[0].item!.output).result, 'Friday at ten')
})

test('a requested assignment status uses the right turn and consumes the pending spoken update', async t => {
  const { rows, events, request, tool, update, advance } = liveFixture(t)
  tool('created')
  request('assign', 'delegate_task', { agent: 'elena', task: 'Review the plan' })
  tool('completed')
  await advance()
  Object.assign(rows[0], { streaming: false, response: 'The plan is ready' })
  update()
  tool('created')
  request('status', 'get_task_status', { agent: 'elena' })
  tool('completed')
  await advance()
  await advance(6000)
  assert.equal(JSON.parse(events[2].item!.output).result, 'The plan is ready')
  assert.equal(events.length, 4)
  rows.push(row('elena', { streaming: false, response: 'Unrelated chat' }))
  update()
  tool('created')
  request('again', 'get_task_status', { agent: 'elena' })
  tool('completed')
  await advance()
  assert.equal(JSON.parse(events[4].item!.output).result, 'The plan is ready')
})

test('the live call relays both answers and asks for a spoken turn automatically', async () => {
  const { view, rows, update } = fixture()
  const original = globalThis.AudioContext
  const published: Array<{ type: string; content?: string }> = []
  try {
    Object.assign(globalThis, { AudioContext: class {
      createMediaStreamDestination() { return {} }
      createConstantSource() { return { offset: {}, connect() {}, start() {} } }
    } })
    const call = new NuanceCall({} as never, { worker: view, ready() {}, status() {} } as never)
    const transport = call as unknown as { receive(data: Uint8Array, topic: string): void; publish(event: {type: string}): Promise<void>; worker: WorkerTeam }
    transport.publish = async evt => { published.push(evt) }
    transport.receive(new TextEncoder().encode(JSON.stringify({type:'session.started'})), 'nuance_live')
    rows.push(row('elena',{streaming:false,response:'Three suppliers'}), row('sarah',{streaming:false,response:'Is Friday okay?'}))
    update()
    await delay(450)
    assert.deepEqual(published.map(evt => evt.type), ['session.thinking.append','session.thinking.append','response.create'])
    assert.match(published[0].content!, /Elena.*Three suppliers/s)
    assert.match(published[1].content!, /Sarah.*Friday/s)
    transport.worker.close()
  } finally { globalThis.AudioContext = original }
})

test('cursor replies are limited to submitted turns and own-model requests honor review', async () => {
  const { view, team, rows, reviews, update, reports } = fixture()
  view.followChat = false
  view.modelTools = true
  view.fullAccess = async () => false
  team.start()
  team.trackTurn('pointer')
  rows.push(row('mira', { userTurnId: 'other', streaming: false, response: 'private' }),
    row('mira', { userTurnId: 'pointer', streaming: false, response: 'image answer' }))
  update()
  assert.deepEqual(reports.map(r => r.result), ['image answer'])
  const lookup = team.run('ask_model', JSON.stringify({ task: 'Research the question' }))
  await delay(0)
  assert.equal(reviews[0].id, 'mira')
  reviews[0].resolve(true)
  await lookup
  assert.equal(rows[2].agentId, 'mira')
  team.close()
})

test('schedules validate target and timing, require approval, and deduplicate confirmed jobs', async () => {
  const { view, team, reviews } = fixture()
  const saved: string[] = []
  view.schedule = async (agent, task, schedule) => { saved.push([agent, task, schedule].join('|')); return true }
  view.fullAccess = async () => false
  const schedule = (agent = 'elena', time = '0 9 * * 1-5') =>
    team.run('schedule_task', JSON.stringify({ agent, task: 'Prepare digest', schedule: time }))
  await schedule('missing')
  await schedule('elena', '75 9 * * *')
  await schedule('elena', '2000-01-01T00:00:00Z')
  assert.equal(reviews.length, 0)
  const pending = schedule()
  await delay(0)
  assert.match(reviews[0].task, /0 9 .*Prepare digest/s)
  assert.equal(saved.length, 0)
  reviews[0].resolve(true)
  await pending
  await schedule()
  assert.deepEqual(saved, ['elena|Prepare digest|0 9 * * 1-5'])
  view.fullAccess = async () => true
  await schedule('mira', '2099-12-31T10:00:00Z')
  assert.equal(saved.length, 2)
  team.close()
})

test('desktop opening reviews the exact path, respects denial and rejects unsafe schemes', async () => {
  const { team, view, reviews } = fixture()
  const opened: string[] = []
  view.modelTools = true
  view.openTarget = async target => { opened.push(target); return true }
  view.fullAccess = async () => false
  const open = (target: string) => team.run('open_target', JSON.stringify({ target }))
  const path = '/Users/Jean/My Files/report.pdf'
  const pending = open(path)
  await delay(0)
  assert.ok(reviews[0].task.includes(path))
  reviews[0].resolve(false)
  await pending
  await open('javascript:alert(1)')
  assert.deepEqual(opened, [])
  view.fullAccess = async () => true
  await open(path)
  await open('https://example.org')
  assert.deepEqual(opened, [path, 'https://example.org/'])
  team.close()
})

test('workspace status uses live activity and retains exact submitted paths only when sharing', async () => {
  const { team, view, rows, update, reports } = fixture()
  const path = '/Users/Jean/Designs/Final Project.pdf'
  team.start()
  team.trackTurn('file', [path])
  view.activity = async () => new Map([['elena', { source: 'Cron', action: 'Running job', kind: 'working' }]])
  rows.push(row('mira', { streaming: false, userTurnId: 'file', response: path }))
  update()
  assert.equal(reports.at(-1)?.result, path)
  const result = await team.run('workspace_status', '{}')
  assert.ok('current' in result)
  assert.deepEqual(result.current?.submittedFiles, [path])
  assert.equal(result.workers.find(worker => worker.id === 'elena')?.status, 'Running job')
  view.share = false
  assert.ok(!JSON.stringify(await team.run('workspace_status', '{}')).includes(path))
  team.close()
})

test('reviewed multi-agent synthesis includes only successful assigned results', async () => {
  const { team, view, rows, update, assign, reviews } = fixture()
  team.start()
  view.modelTools = true
  const combine = () => team.run('ask_model', JSON.stringify({ task: 'Compare both estimates', sources: ['elena', 'marcus'] }))
  await Promise.all([assign('elena'), assign('marcus')])
  await combine()
  assert.equal(rows.length, 2)
  Object.assign(rows[0], { streaming: false, response: 'Estimate A' })
  Object.assign(rows[1], { streaming: false, response: 'Estimate B' })
  rows.push(row('elena', { streaming: false, response: 'Unrelated chat' }))
  update()
  view.fullAccess = async () => false
  const pending = combine()
  await delay(0)
  assert.match(reviews[0].task, /Estimate A.*Estimate B/)
  assert.doesNotMatch(reviews[0].task, /Unrelated chat/)
  reviews[0].resolve(true)
  await pending
  assert.equal(rows.at(-1)?.agentId, 'mira')
  team.close()
})

test('all workers discovers new recruits during activity refresh, including other Nuance profiles', async () => {
  const { team, view, rows, assign } = fixture()
  view.allWorkers = true
  view.activity = async () => {
    view.store.getState().agents.push({ id: 'new', name: 'Elena', className: 'Nuance Labs' })
    return new Map()
  }
  const result = await team.run('list_workers', '{}')
  assert.ok('workers' in result)
  assert.deepEqual(result.workers.map(a => a.id), ['elena', 'marcus', 'sarah', 'new'])
  await assign('Elena')
  await assign('mira')
  await assign('new')
  assert.deepEqual(rows.map(r => r.agentId), ['new'])
  team.close()
})

test('single worker scope rejects missing targets and excludes later recruits and chats', async () => {
  const { view, rows, update } = fixture()
  const reports: Report[] = []
  const team = new WorkerTeam({ ...view, ids: ['elena'] }, r => reports.push(r))
  team.start()
  view.store.getState().agents.push({ id: 'new', name: 'New', className: 'Assistant' })
  await team.run('delegate_task', '{"task":"Do work"}')
  await team.run('delegate_task', '{"agent":"new","task":"Do work"}')
  assert.equal(rows.length, 0)
  rows.push(row('new', { streaming: false, response: 'private' }))
  update()
  assert.deepEqual(reports, [])
  team.close()
})

test('large teams paginate without dropping agent IDs or exceeding the tool limit', async () => {
  const { team, view } = fixture()
  view.allWorkers = true
  const agents = view.store.getState().agents
  for (let i = 0; i < 400; i++) agents.push({ id: 'agent-' + i, name: 'Worker ' + i, className: 'Assistant' })
  const ids: string[] = []
  for (;;) {
    const page = await team.run('workspace_status', JSON.stringify({ offset: ids.length }))
    assert.ok('workers' in page && JSON.stringify(page).length <= 24000)
    ids.push(...page.workers.map(a => a.id))
    if (!('nextOffset' in page)) break
    assert.ok(page.workers.length && page.nextOffset === ids.length)
  }
  assert.deepEqual(ids, agents.slice(1).map(a => a.id))
  team.close()
})

test('out-of-order cursor replies cannot replace latest evidence or retain old paths', async () => {
  const { team, rows, update } = fixture()
  team.start()
  team.trackTurn('old', ['/Users/example/old.pdf'])
  team.trackTurn('latest')
  for (const turn of ['latest', 'old']) rows.push(row('mira', { streaming: false, userTurnId: turn, response: turn }))
  update()
  assert.doesNotMatch(JSON.stringify(await team.run('workspace_status', '{}')), /old.pdf/)
  await team.run('delegate_task', '{"agent":"elena","task":"Review","sources":["mira"]}')
  assert.match(rows[2].prompt, /"result":"latest"/)
  team.close()
})

test('failed responses release duplicate guard for a requested retry', async () => {
  const { team, rows, update, assign } = fixture()
  team.start()
  await assign('elena')
  Object.assign(rows[0], { streaming: false, ok: false })
  update()
  await assign('elena')
  assert.equal(rows.length, 2)
  team.close()
})

test('invalid calendar dates are rejected and equivalent schedule offsets deduplicate', async () => {
  const { team, view } = fixture()
  const saved: string[] = []
  view.schedule = async (_, __, time) => { saved.push(time); return true }
  for (const schedule of ['2099-02-29T09:00:00Z', '2099-03-01T24:00:00Z', '2099-03-01T09:00:00Z', '2099-03-01T04:00:00-05:00']) {
    await team.run('schedule_task', JSON.stringify({ agent: 'elena', task: 'Review plan', schedule }))
  }
  assert.deepEqual(saved, ['2099-03-01T09:00:00.000Z'])
  team.close()
})

test('completion before an admission callback settles the tool instead of hanging', async () => {
  const { team, view, rows, update, assign } = fixture()
  const state = view.store.getState()
  view.store.getState = () => state
  state.sendPromptToAgent = async (agent, _, __, userTurnId) => {
    rows.push(row(agent, { userTurnId, streaming: false, response: 'Ready' }))
    update()
  }
  team.start()
  const result = await assign('elena')
  assert.ok('state' in result && result.state === 'Replied')
  team.close()
})

test('synchronous transport failure clears busy state and permits retry', async () => {
  const { team, view, rows, assign } = fixture()
  const state = view.store.getState()
  view.store.getState = () => state
  const send = state.sendPromptToAgent
  state.sendPromptToAgent = () => { throw new Error('offline') }
  await assign('elena')
  state.sendPromptToAgent = send
  await assign('elena')
  assert.equal(rows.length, 1)
  team.close()
})

test('an initially empty team accepts the first recruit and rechecks removal after review', async () => {
  const { view, rows, reviews } = fixture()
  const agents = view.store.getState().agents
  agents.splice(1)
  const team = new WorkerTeam({ ...view, ids: [], allWorkers: true, fullAccess: async () => false }, () => {})
  team.start()
  const recruit = { id: 'pilot', name: 'Pilot', className: 'Custom' }
  agents.push(recruit)
  const assign = () => team.run('delegate_task', '{"agent":"pilot","task":"Prepare briefing"}')
  const first = assign()
  await delay(0)
  agents.pop()
  reviews[0].resolve(true)
  await first
  assert.equal(rows.length, 0)
  agents.push(recruit)
  const next = assign()
  await delay(0)
  reviews[0].resolve(true)
  await next
  assert.equal(rows[0].agentId, 'pilot')
  team.close()
})

test('following a chat without a turn ID never authorizes it for synthesis', async () => {
  const { team, rows, update } = fixture()
  team.start()
  rows.push(row('mira', { streaming: false, response: 'unrelated conversation' }))
  update()
  const status = await team.run('workspace_status', '{}')
  assert.ok('current' in status && !status.current?.resultAvailable)
  await team.run('delegate_task', '{"agent":"elena","task":"Summarize","sources":["mira"]}')
  assert.equal(rows.length, 1)
  team.close()
})

test('status-only calls withhold workspace names, file paths and cached excerpts', async () => {
  const { team, view, rows, update, assign } = fixture()
  team.start()
  Object.assign(view.store.getState().agents[1], { workspace: '/Users/Jean/Confidential' })
  await assign('elena')
  Object.assign(rows[0], { streaming: false, response: 'Confidential report' })
  update()
  view.share = false
  for (const result of [await team.run('workspace_status', '{}'), await team.run('get_task_status', '{"agent":"elena"}'), await assign('elena')]) {
    assert.doesNotMatch(JSON.stringify(result), /Confidential|"resultAvailable":true/)
  }
  team.close()
})

test('task retries do not return an unrelated chat reply or suppress edits to case-sensitive paths', async () => {
  const { team, rows, update } = fixture()
  team.start()
  const send = (task: string) => team.run('delegate_task', JSON.stringify({ agent: 'elena', task }))
  await send('Review Report.md')
  Object.assign(rows[0], { streaming: false, response: 'Original review' })
  rows.push(row('elena', { streaming: false, response: 'Unrelated message' }))
  update()
  assert.doesNotMatch(JSON.stringify(await send('Review Report.md')), /Unrelated message/)
  assert.equal(rows.length, 2)
  await send('Review report.md')
  assert.equal(rows.length, 3)
  team.close()
})

test('removal during review invalidates the approval even if the ID is reused', async () => {
  const { team, view, rows, update, assign, reviews } = fixture()
  view.fullAccess = async () => false
  team.start()
  const approval = assign('elena')
  await delay(0)
  const original = reviews[0]
  const agents = view.store.getState().agents
  agents.splice(1, 1)
  update()
  agents.push({ id: 'elena', name: 'Replacement', className: 'Other' })
  update()
  original.resolve(true)
  await approval
  assert.equal(rows.length, 0)
  team.close()
})

test('a removed source cannot supply evidence to a pending review or a later agent with the same ID', async () => {
  const { team, view, rows, update, assign, reviews } = fixture()
  team.start()
  await assign('elena')
  Object.assign(rows[0], { streaming: false, response: 'Draft A' })
  update()
  view.fullAccess = async () => false
  const pending = team.run('delegate_task', '{"agent":"marcus","task":"Check","sources":["elena"]}')
  await delay(0)
  const proposal = reviews[0]
  const agents = view.store.getState().agents
  agents.splice(1, 1)
  update()
  agents.push({ id: 'elena', name: 'Replacement', className: 'Other' })
  update()
  proposal.resolve(true)
  await pending
  assert.equal(rows.length, 1)
  const result = await team.run('list_workers', '{}')
  assert.ok('workers' in result && !result.workers.find(a => a.id === 'elena')?.resultAvailable)
  team.close()
})

test('an admitted send that ends with no response releases the worker for another task', async () => {
  const { team, view, assign, rows } = fixture()
  const state = view.store.getState()
  view.store.getState = () => state
  const send = state.sendPromptToAgent
  state.sendPromptToAgent = async (_id, _text, _files, _turn, _display, admit) => { admit() }
  team.start()
  await assign('elena')
  state.sendPromptToAgent = send
  await assign('elena')
  assert.equal(rows.length, 1)
  team.close()
})

test('a queued live message rejects if the call ends before it can be sent', async () => {
  const call = Object.create(NuanceCall.prototype)
  const published: object[] = []
  Object.assign(call, {
    ready: true, closing: false, outgoing: Promise.resolve(),
    publish: async (event: object) => { published.push(event) },
  })
  const sending = call.send('Keep this draft')
  call.closing = true
  await assert.rejects(sending)
  assert.deepEqual(published, [])
})

test('a second microphone click while permission is pending cannot create a leaked track', async () => {
  const call = Object.create(NuanceCall.prototype)
  const previous = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')
  let starts = 0, stops = 0
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
    getUserMedia: async () => {
      starts++
      const track = { stop() { stops++ } }
      return { getTracks: () => [track] }
    },
  } })
  Object.assign(call, {
    ready: true, grant: { microphone: true }, view: { hardware() {} },
    ctx: { createMediaStreamSource: (mediaStream: object) => ({ mediaStream, connect() {}, disconnect() {} }) },
  })
  try {
    await Promise.all([call.toggle('microphone'), call.toggle('microphone')])
    await call.toggle('microphone')
    assert.equal(starts, 1)
    assert.equal(stops, 1)
  } finally {
    if (previous) Object.defineProperty(navigator, 'mediaDevices', previous)
    else Reflect.deleteProperty(navigator, 'mediaDevices')
  }
})

test('an immediate failure is never acknowledged as a successful assignment', async () => {
  const { team, view, assign, rows, update } = fixture()
  const state = view.store.getState()
  view.store.getState = () => state
  state.sendPromptToAgent = async (agent, _, __, userTurnId, ___, admit) => {
    rows.push(row(agent, { userTurnId, streaming: false, ok: false }))
    update()
    admit()
  }
  team.start()
  const result = await assign('elena')
  assert.ok('state' in result && result.state === 'Stopped or failed')
  team.close()
})

test('large status overviews stay within the Nuance result limit and include every worker', async () => {
  const { team, view, rows, update } = fixture()
  view.allWorkers = true
  team.start()
  for (let i = 0; i < 510; i++) {
    const id = 'writer-' + i
    view.store.getState().agents.push({ id, name: 'Editorial writer ' + i, className: 'Assistant' })
    rows.push(row(id, { streaming: false, response: 'Done' }))
  }
  update()
  const ids: string[] = []
  for (;;) {
    const result = await team.run('get_task_status', ids.length ? JSON.stringify({ offset: ids.length }) : '{}')
    assert.ok('updates' in result && JSON.stringify(result).length <= 24000)
    ids.push(...result.updates.map(u => u.id))
    if (!('nextOffset' in result) || result.nextOffset === undefined) break
    assert.ok(result.updates.length && result.nextOffset === ids.length)
  }
  assert.deepEqual(ids, rows.map(r => r.agentId))
  team.close()
})

test('one-time schedule reviews show the local date and the exact instant', async () => {
  const { team, view, reviews } = fixture()
  view.fullAccess = async () => false
  view.schedule = async () => true
  const schedule = '2099-12-31T23:30:00-08:00'
  const pending = team.run('schedule_task', JSON.stringify({ agent: 'elena', task: 'Review plan', schedule }))
  await delay(0)
  const proposal = reviews[0]
  proposal.resolve(false)
  await pending
  assert.ok(proposal.task.includes(new Date(schedule).toLocaleString()))
  assert.ok(proposal.task.includes(new Date(schedule).toISOString()))
  team.close()
})

test('event polling retries transient failures and interrupted bodies from the last good cursor', async t => {
  const call = Object.create(NuanceCall.prototype)
  const controller = new AbortController()
  const urls: string[] = []
  const ended: string[] = []
  Object.assign(call, {
    controller, path: 'https://example.invalid/call', grant: { token: 'example' },
    finish: (message: string) => { ended.push(message); controller.abort() },
  })
  t.mock.method(globalThis, 'setTimeout', (callback: () => void) => queueMicrotask(callback))
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    urls.push(url)
    if (urls.length === 1) return Response.json({ events: [{ id: 52, type: 'preparing' }] })
    if (urls.length <= 4) return new Response(null, { status: 503 })
    if (urls.length === 5) return new Response('{"events":')
    return Response.json({ events: [{ id: 54, type: 'ended' }] })
  })
  await call.follow()
  assert.deepEqual(ended, ['Call ended.'])
  assert.deepEqual(urls.map(url => new URL(url).searchParams.get('after')), ['0', '52', '52', '52', '52', '52'])
})

test('Agent Chat command prefixes cannot bypass assignment validation', async () => {
  const { team, rows } = fixture()
  team.start()
  await team.run('delegate_task', JSON.stringify({ agent: 'elena', task: 'Prompt: Prompt: /new review report' }))
  assert.equal(rows.length, 0)
  team.close()
})

test('queued speech and streaming messages do not transfer to a replacement agent', () => {
  const { team, rows, view, update, reports } = fixture()
  team.start()
  rows.push(row('elena', { streaming: false, response: 'prior answer' }), row('elena'))
  update()
  assert.equal(team.isCurrent(reports[0]), true)
  const agents = view.store.getState().agents
  agents.splice(agents.findIndex(a => a.id === 'elena'), 1)
  update()
  agents.push({ id: 'elena', name: 'Replacement', className: 'Other' })
  Object.assign(rows[1], { streaming: false, response: 'old answer' })
  update()
  assert.equal(team.isCurrent(reports[0]), false)
  assert.equal(reports.length, 1)
  team.close()
})

test('successful transport without text does not invent an answer or prevent a retry', async () => {
  const { team, rows, update, assign, reports } = fixture()
  team.start()
  await assign('elena')
  Object.assign(rows[0], { streaming: false, response: '   ' })
  update()
  assert.equal(reports[0].state, 'No text reply')
  await assign('elena')
  assert.equal(rows.length, 2)
  team.close()
})

test('status-only lookups consume the same pending report without announcing it twice', async () => {
  const { team, rows, view, update, assign, reports } = fixture()
  view.share = false
  team.start()
  await assign('elena')
  Object.assign(rows[0], { streaming: false, response: 'Confidential' })
  update()
  assert.equal(await team.run('get_task_status', '{"agent":"elena"}'), reports[0])
  assert.equal(reports[0].result, undefined)
  team.close()
})

test('ambiguous worker name and normalized ID require an exact ID', async () => {
  const { team, rows, view, assign } = fixture()
  view.store.getState().agents[1].name = 'Alice'
  view.store.getState().agents[2].name = 'Elena'
  team.start()
  await assign('Elena')
  assert.equal(rows.length, 0)
  await assign('elena')
  assert.equal(rows[0].agentId, 'elena')
  team.close()
})

test('an in-flight schedule cannot publish progress as a replacement worker', async () => {
  const { team, view, update } = fixture()
  const done = Promise.withResolvers<boolean>()
  view.schedule = () => done.promise
  team.start()
  const pending = team.run('schedule_task', JSON.stringify({agent: 'elena', task: 'Quarterly report', schedule: '0 9 * * 1'}))
  await delay(0)
  const agents = view.store.getState().agents
  agents.splice(agents.findIndex(a => a.id === 'elena'), 1)
  update()
  agents.push({ id: 'elena', name: 'New', className: 'Other' })
  done.resolve(true)
  await pending
  assert.doesNotMatch(JSON.stringify(await team.run('get_task_status', '{}')), /Scheduled/)
  team.close()
})

test('Nuance suppresses a duplicate immediately after a long assignment completes', async t => {
  const { rows, team, update, assign } = fixture()
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  team.start()
  await assign('Elena')
  now += 45000
  Object.assign(rows[0], { streaming: false, response: 'Done' })
  update()
  await assign('Elena')
  assert.equal(rows.length, 1)
  now += 31000
  await assign('Elena')
  assert.equal(rows.length, 2)
  team.close()
})

test('a camera publication that finishes after pause is removed again', async () => {
  const call = Object.create(NuanceCall.prototype)
  const previous = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')
  let unpublishes = 0, stops = 0
  const track = { kind: 'video', stop: () => { stops++ } }
  let publish!: () => void
  const publishing = new Promise<void>(resolve => { publish = resolve })
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
    getUserMedia: async () => ({ getTracks: () => [track] }),
  } })
  Object.assign(call, { ready: true, deviceRevision: 0, grant: { camera: true }, desktop: { camera: async () => true },
    view: { hardware() {} }, room: { localParticipant: {
      publishTrack: () => publishing, unpublishTrack: async () => { unpublishes++ },
    } },
  })
  try {
    const pending = call.toggle('camera')
    await delay(0)
    call.pauseDevices()
    publish()
    await pending
    assert.equal(call.camera, undefined)
    assert.equal(stops, 1)
    assert.equal(unpublishes, 2)
  } finally {
    if (previous) Object.defineProperty(navigator, 'mediaDevices', previous)
    else Reflect.deleteProperty(navigator, 'mediaDevices')
  }
})

test('Mira progress exposes reusable evidence only when sharing is enabled', async () => {
  const { team, view, rows, update, assign } = fixture()
  team.start()
  try {
    await assign('elena')
    Object.assign(rows[0], { streaming: false, response: 'Private draft' })
    update()
    for (const share of [true, false]) {
      view.share = share
      const result = await team.run('get_task_status', '{}')
      assert.ok('updates' in result)
      assert.equal(result.updates[0].resultAvailable, share)
      assert.doesNotMatch(JSON.stringify(result), /Private draft/)
    }
  } finally { team.close() }
})

test('Mira resolves submitted HTML names without guessing between duplicate paths', async () => {
  const { team, view } = fixture()
  const opened: string[] = []
  view.modelTools = true
  view.openTarget = async path => { opened.push(path); return true }
  view.fullAccess = async () => true
  const open = (target: string) => team.run('open_target', JSON.stringify({ target }))
  team.trackTurn('first', ['/Users/Jean/My demos/index.html'])
  await open('index.html#overview')
  await open('[Demo](</Users/Jean/My demos/index.html?view=one>)')
  assert.deepEqual(opened, Array(2).fill('/Users/Jean/My demos/index.html'))
  team.trackTurn('second', ['/a/index.html', '/b/index.html'])
  await open('index.html')
  await open('javascript:alert(1)')
  assert.equal(opened.length, 2)
  team.close()
})

test('simultaneous Mira registry queries share only the current activity lookup', async () => {
  const { team, view } = fixture()
  let calls = 0
  view.activity = async () => { calls++; return new Map() }
  await Promise.all(['workspace_status', 'list_workers'].map(name => team.run(name, '{}')))
  assert.equal(calls, 1)
  await team.run('workspace_status', '{}')
  assert.equal(calls, 2)
  team.close()
})

test('Mira cancels a pending file open if the submitted turn changes during approval', async () => {
  const { team, view, reviews } = fixture()
  view.modelTools = true
  view.fullAccess = async () => false
  view.openTarget = async () => assert.fail('stale file was opened')
  team.trackTurn('old', ['/a/demo.html'])
  const pending = team.run('open_target', JSON.stringify({ target: 'demo.html' }))
  await delay(0)
  team.trackTurn('new', ['/b/demo.html'])
  reviews[0].resolve(true)
  const result = await pending
  assert.match(JSON.stringify(result), /shared files changed/)
  team.close()
})

test('Mira rejects incomplete assignment evidence and allows an immediate retry', async () => {
  const { rows, assign, team, update, reports } = fixture()
  team.start()
  await assign('elena')
  Object.assign(rows[0], { streaming: false, response: 'Partial work\nHANDOFF: BLOCKED' })
  update()
  assert.equal(reports[0].state, 'Assignment incomplete')
  const result = await team.run('delegate_task', JSON.stringify({ agent: 'marcus', task: 'Verify', sources: ['elena'] }))
  assert.match(JSON.stringify(result), /Wait for shared/)
  await assign('elena')
  assert.equal(rows.length, 2)
  assert.equal(rows[1].agentId, 'elena')
  team.close()
})

test('Mira can still show the roster when activity lookup throws synchronously', async () => {
  const { view, team } = fixture()
  view.activity = () => { throw new Error('Offline') }
  const reply = await team.run('list_workers', '{}')
  assert.ok('workers' in reply && reply.workers.length === 3)
  team.close()
})
