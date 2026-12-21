import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cleanChatTitle, titlePrompt } from '../server/services/agents/chatTitle'
import { chatThreadId, chatTitle, rosterKey, savedReply, threadFor } from '../src/store/chatThreads'
import { commandConsoleSessionKey } from '../src/store/commandConsoleState'
import type { AgentResponse } from '../src/types/nexus'

const response: AgentResponse = {
  id: 'entry', agentId: 'ana', timestamp: '2026-12-20T00:00:00Z', ok: true, durationMs: 500, prompt: 'Test', response: 'Done',
}

test('titles preserve meaningful tasks across greetings and follow-ups and omit credentials', () => {
  assert.equal(chatTitle('Hi, could you please review the launch plan?'), 'Review the launch plan')
  assert.equal(chatTitle('KEEP GOING!', 'Fix audio playback'), 'Fix audio playback')
  assert.equal(chatTitle('Now make it shorter', 'Draft the launch email'), 'Draft the launch email')
  assert.equal(chatTitle('Hello'), 'Quick conversation')
  assert.equal(chatTitle('Write a new article about photography', 'Quick conversation'), 'Write a new article about photography')
  assert.equal(chatTitle('Context\n# My request:\nCLEAN UP THE BUILD OUTPUT'), 'Clean up the build output')
  assert.doesNotMatch(chatTitle('Configure api_key=private-test-value'), /private-test-value/)
  assert.ok(chatTitle('Long message '.repeat(30)).length < 70)
})

test('chat routing isolates agents and conversations but keeps turns in the same thread', () => {
  const thread = crypto.randomUUID()
  const first = 'chat:' + thread + ':' + crypto.randomUUID()
  const second = 'chat:' + thread + ':' + crypto.randomUUID()
  assert.equal(threadFor({ ...response, userTurnId: first }), thread)
  assert.equal(chatThreadId(second), thread)
  const key = commandConsoleSessionKey('ana', chatThreadId(first))
  assert.equal(key, commandConsoleSessionKey('ana', chatThreadId(second)))
  assert.notEqual(key, commandConsoleSessionKey('ana', crypto.randomUUID()))
  assert.notEqual(key, commandConsoleSessionKey('bob', thread))
  assert.equal(commandConsoleSessionKey('ana', chatThreadId('other')), 'agent:ana:control-center:console')
  assert.equal(rosterKey(['ana', 'bob']), rosterKey(['bob', 'ana']))
  assert.equal(threadFor({ ...response, missionId: 'launch', job: { source: 'Teamwork', name: 'Launch' } }), 'mission:launch')
})

test('saved replies contain transcript data without tool payloads or runnable state', () => {
  const stored = savedReply({ ...response, activity: [], streaming: false, queuePosition: 2, progressLines: ['private'], sessionKey: 'key' })
  assert.equal(stored.response, 'Done')
  for (const key of ['activity', 'queuePosition', 'streaming', 'progressLines', 'sessionKey']) assert.equal(key in stored, false)
})

test('model titles are short, single-line display text and include only a bounded subject', () => {
  assert.equal(cleanChatTitle('Title: “Launch plan review”'), 'Launch plan review')
  assert.equal(cleanChatTitle('反映新的项目计划'), '反映新的项目计划')
  for (const text of ['Title\nSecond line', 'https://example.com', 'a'.repeat(61), '<b>html</b>', '']) {
    assert.equal(cleanChatTitle(text), '')
  }
  const request = titlePrompt(chatTitle('Please fix api_key=private-test-value and ' + 'text '.repeat(500)))
  assert.doesNotMatch(request, /private-test-value/)
  assert.ok(request.length < 300)
})
