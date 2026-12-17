import assert from 'node:assert/strict'
import test from 'node:test'
import { cardWork, createAgentActivitySelector, registryWorkByAgent } from '../src/store/agentActivitySelector'
import { createChannelWork } from '../server/services/gateway/channelWork'
import type { AgentResponse } from '../src/types/nexus'

test('streamed answer text does not invalidate roster summaries; tool changes do', () => {
  const select = createAgentActivitySelector()
  const first = { id: 'a', agentId: 'alpha', streaming: true, response: 'Hello', activity: [{ type: 'message.partial', label: '5 characters' }] } as AgentResponse
  const original = select({ agentResponses: [first] })
  assert.equal(select({ agentResponses: [{ ...first, response: 'Hello again', activity: [{ type: 'message.partial', label: '11 characters' }] } as AgentResponse] }), original)
  const tooling = select({ agentResponses: [{ ...first, activity: [{ type: 'tool.started', label: 'Reading file' }] } as AgentResponse] })
  assert.notEqual(tooling, original)
  assert.equal(tooling.get('alpha')?.label, 'Using tools')
  assert.equal(select({ agentResponses: [{ ...first, streaming: false }] }).size, 0)
})

test('ordinary Agent Chat answers remain visible on the card across progress frames and clear on finish', () => {
  const select = createAgentActivitySelector()
  const response = { id: 'turn', agentId: 'alpha', streaming: true, transport: 'gateway-chat',
    sessionKey: 'agent:alpha:control-center:console', response: '',
    activity: [{ type: 'agent.working', label: 'Working' }],
  } as AgentResponse
  assert.equal(select({ agentResponses: [response] }).get('alpha')?.detail, 'Thinking')
  const reply = { ...response, firstTokenAt: '2026-12-17T18:00:00Z', response: 'Private answer' }
  const writing = select({ agentResponses: [reply] })
  const status = writing.get('alpha')
  assert.deepEqual(cardWork(status, false), { source: 'Chat', action: 'Writing response', kind: 'reply' })
  const channel = { source: 'Telegram', action: 'Thinking', kind: 'working' } as const
  assert.equal(cardWork(status, true, channel)?.source, 'Chat')
  assert.equal(select({ agentResponses: [{ ...reply, response: 'Private answer continued' }] }), writing)
  assert.equal(select({ agentResponses: [{ ...reply, streaming: false }] }).size, 0)
})

test('a queued follow-up does not hide the active turn on the agent card', () => {
  const select = createAgentActivitySelector()
  const queued = { id: 'queued', agentId: 'alpha', streaming: true, transport: 'command-console-queue' } as AgentResponse
  const active = { id: 'active', agentId: 'alpha', streaming: true, activity: [{ type: 'tool.started', label: 'Reading file' }] } as AgentResponse
  const initial = select({ agentResponses: [queued, active] })
  assert.equal(initial.get('alpha')?.label, 'Using tools')
  assert.equal(select({ agentResponses: [{ ...queued, response: 'new queue label' }, active] }), initial)
  assert.equal(select({ agentResponses: [queued, { ...active, streaming: false }] }).get('alpha')?.label, 'Queued')
})

test('cards expose only action verbs, never stream content, tool arguments or reasoning', () => {
  const select = createAgentActivitySelector()
  const response = { id: 'a', agentId: 'alpha', streaming: true, response: 'private reply', progressLabel: 'private draft',
    activity: [
      { type: 'tool.started', label: 'private args', payload: { toolName: 'exec', command: 'private command' } },
      { type: 'message.reasoning', label: 'private thoughts' },
    ],
  } as AgentResponse
  const status = select({ agentResponses: [response] }).get('alpha')
  assert.equal(cardWork(status, true)?.action, 'Executing command')
  assert.doesNotMatch(JSON.stringify(status), /private/)
  const updated = { ...response, activity: [{ type: 'tool.finished', label: 'private output' }] } as AgentResponse
  assert.equal(select({ agentResponses: [updated] }).get('alpha')?.detail, 'Reviewing results')
  assert.equal(cardWork(undefined, false), undefined)
})

test('registry observes cron, Telegram and channel work without polluting channel history', () => {
  let now = 100
  const feed = createChannelWork(() => now)
  const runId = 'private-run'
  feed.observe('agent', { runId, sessionKey: 'agent:alpha:cron:private-job:run:id', stream: 'lifecycle', data: { phase: 'start' } })
  feed.observe('session.tool', { runId, phase: 'start', toolName: 'read', args: { path: 'private-file' } })
  assert.deepEqual(feed.list(), [])
  assert.deepEqual(feed.registry(), [{ agentId: 'alpha', channel: 'cron', label: 'Using read' }])
  feed.telegram({ run: 'tg', phase: 'working', agentId: 'beta', label: 'Running git status' })
  feed.observe('agent', { runId: 'sl', sessionKey: 'agent:gamma:slack:channel:private', stream: 'assistant', data: { text: 'private' } })
  feed.observe('agent', { runId: 'plugin', sessionKey: 'agent:delta:example-plugin:direct:private', stream: 'thinking' })
  const working = feed.registry()
  const cards = registryWorkByAgent({ working, runningCronAgents: ['alpha', 'beta', 'epsilon'] })
  assert.doesNotMatch(JSON.stringify(working), /private/)
  assert.deepEqual(cards.get('alpha'), { source: 'Cron', action: 'Reading file', kind: 'working' })
  assert.equal(cards.get('beta')?.action, 'Executing command')
  assert.equal(cards.get('beta')?.other, 'Cron · Running job')
  assert.equal(cards.get('gamma')?.action, 'Writing reply')
  assert.equal(cards.get('delta')?.source, 'Example Plugin')
  assert.equal(cards.get('epsilon')?.action, 'Running job')
  assert.equal(cardWork({ kind: 'queued', label: 'Queued', detail: 'Queued' }, true, cards.get('beta'))?.source, 'Telegram')
  feed.observe('chat', { runId, state: 'final' })
  feed.telegram({ run: 'tg', phase: 'ended', agentId: 'beta', label: '' })
  assert.deepEqual(feed.registry().map(item => item.agentId), ['delta', 'gamma'])
  now += 301000
  assert.deepEqual(feed.registry(), [])
})
