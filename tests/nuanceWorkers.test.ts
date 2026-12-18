import test from 'node:test'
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
  const { view, rows, update } = fixture([row('mira')])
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
