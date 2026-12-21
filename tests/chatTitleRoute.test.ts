import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import express from 'express'
import { createChatTitleService } from '../server/services/agents/chatTitle'
import { registerAgentTurnRoutes } from '../server/routes/agentTurnRoutes'

test('chat title route limits provider work, validates inputs and falls back without exposing errors', { timeout: 10000 }, async context => {
  const app = express()
  app.use(express.json())
  const calls: string[] = []
  let release!: () => void
  const pause = new Promise<void>(resolve => { release = resolve })
  let notify!: () => void
  const started = new Promise<void>(resolve => { notify = resolve })
  type Options = Parameters<typeof registerAgentTurnRoutes>[1]
  const options: Partial<Options> = {
    isValidAgentId: id => id === 'a' || id === 'retired',
    isRetiredAgentId: id => id === 'retired',
    generateChatTitle: async (agent, subject, signal) => {
      assert.equal(agent, 'a')
      assert.equal(signal.aborted, false)
      calls.push(subject)
      if (subject === 'Offline') throw new Error('private provider details')
      if (subject === 'Wait') {
        if (calls.filter(s => s === 'Wait').length === 2) notify()
        await pause
      }
      return 'Launch budget review'
    },
  }
  registerAgentTurnRoutes(app, options as Options)
  const server = app.listen(0, '127.0.0.1')
  context.after(() => { release(); server.closeAllConnections(); server.close() })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const send = (subject: string, agent = 'a') => fetch('http://127.0.0.1:' + address.port + '/api/openclaw/chat-title', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subject, agent }),
  })
  for (const [subject, agent] of [['', 'a'], ['x'.repeat(161), 'a'], ['Task', 'retired'], ['Task', 'unknown']]) {
    assert.equal((await send(subject, agent)).status, 400)
  }
  assert.equal(calls.length, 0)
  const read = async (subject: string) => (await (await send(subject)).json()).data.title
  assert.equal(await read('Offline'), '')
  const pending = [read('Wait'), read('Wait')]
  await started
  assert.equal(await read('Busy'), '')
  release()
  assert.deepEqual(await Promise.all(pending), ['Launch budget review', 'Launch budget review'])
  assert.equal(await read('Resume'), 'Launch budget review')
  assert.deepEqual(calls, ['Offline', 'Wait', 'Wait', 'Resume'])
})

test('titles use one configured route, a redacted subject and a small budget with no billing fallback', async () => {
  const calls: string[] = []
  const deps: Parameters<typeof createChatTitleService>[0] = {
    primary: async id => id === 'a' ? 'deepseek/deepseek-chat' : undefined,
    routingPending: () => false,
    blocked: () => false,
    hosted: () => false,
    hostedOnly: () => false,
    credentials: () => ({ email: 'test@example.invalid', licenseKey: 'fixture' }),
    hasCredits: () => true,
    redact: text => text.replace('private', 'redacted'),
    providerText: async request => {
      calls.push(request.modelId)
      assert.equal(request.maxTokens, 32)
      assert.ok(!request.prompt.includes('private'))
      return { content: 'Review private budget' }
    },
    hostedText: async () => { calls.push('hosted'); return { content: 'Review project budget' } },
  }
  const generate = createChatTitleService(deps)
  const controller = new AbortController()
  const run = () => generate('a', 'Review private budget', controller.signal)
  assert.equal(await run(), 'Review redacted budget')
  assert.equal(await generate('unknown', 'Test', controller.signal), '')
  deps.hostedOnly = () => true
  assert.equal(await run(), '')
  deps.hosted = () => true
  assert.equal(await run(), 'Review project budget')
  deps.hasCredits = () => false
  assert.equal(await run(), '')
  deps.hasCredits = () => true
  deps.routingPending = () => true
  assert.equal(await run(), '')
  deps.routingPending = () => false
  controller.abort()
  assert.equal(await run(), '')
  assert.deepEqual(calls, ['deepseek/deepseek-chat', 'hosted'])
})
