import assert from 'node:assert/strict'
import test from 'node:test'
import { indexResponseActivity, responseMatchesQuery, selectTargetAgentRuns } from '../src/store/responseHistoryIndex'
import type { AgentResponse } from '../src/types/nexus'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { useFilter } from '@react-aria/i18n'

test('targeted chat only includes runtime runs owned by its addressed agents', () => {
  const runs = [
    { id: 'run-a', agentId: 'agent-a' },
    { id: 'run-b', agentId: 'agent-b' },
    { id: 'run-system' },
  ]

  assert.deepEqual(selectTargetAgentRuns(runs, ['agent-a']), [runs[0]])
  assert.deepEqual(selectTargetAgentRuns(runs, ['agent-a', 'agent-b']), runs.slice(0, 2))
  assert.deepEqual(selectTargetAgentRuns(runs, []), [])
})

test('large history indexing retains the newest live response and counts each agent queue once', () => {
  const entries: AgentResponse[] = Array.from({ length: 800 }, (_, index) => ({ id: String(index), agentId: `agent-${index % 4}`, prompt: `Task ${index}`, response: `Answer ${index}`, ok: true, streaming: index < 400, transport: index % 3 === 0 ? 'command-console-queue' : 'gateway', timestamp: '2026-09-07T12:00:00Z', durationMs: 0 }))
  const result = indexResponseActivity(entries)
  assert.equal(result.queuedResponseCount, 134)
  assert.equal(result.activeResponseByAgent.get('agent-1'), entries[1])
  assert.equal(result.activeResponseByAgent.get('agent-0'), entries[4])
  assert.equal(entries[0].id, '0')
  assert.equal(entries[799].id, '799')
  assert.equal(responseMatchesQuery(entries[799], 'answer 799', 'Operator'), true)
  assert.equal(responseMatchesQuery(entries[799], 'operator', 'Operator'), true)
  assert.equal(responseMatchesQuery(entries[799], 'missing', 'Operator'), false)
  const changed = { ...entries[799], response: 'New result' }
  assert.equal(responseMatchesQuery(changed, 'new result', 'Operator'), true)
  assert.equal(responseMatchesQuery(entries[799], 'answer 799', 'Operator'), true)
})

test('search and older history pages bound rendering while keeping every match reachable', async () => {
  const { selectResponseHistory } = await import('../src/store/responseHistoryIndex')
  const entries: AgentResponse[] = Array.from({ length: 800 }, (_, index) => ({
    id: String(index), agentId: 'agent', prompt: `Task ${index}`, response: 'Answer',
    ok: true, timestamp: '2026-09-07T12:00:00Z', durationMs: 0,
  }))
  const first = selectResponseHistory(entries, ' ANSWER ', () => 'Operator', 60)
  assert.equal(first.total, 800)
  assert.equal(first.entries.length, 60)
  assert.equal(first.entries[0].id, '59')
  assert.equal(first.entries.at(-1)?.id, '0')
  const older = selectResponseHistory(entries, 'answer', () => 'Operator', 120)
  assert.equal(older.entries.length, 120)
  assert.deepEqual(older.entries.slice(-60), first.entries)
  const all = selectResponseHistory(entries, 'operator', () => 'Operator', 840)
  assert.equal(all.entries.length, 800)
  assert.equal(selectResponseHistory(entries, 'missing', () => 'Operator', 60).total, 0)
  assert.equal(selectResponseHistory(entries, '', () => 'Operator', 60).entries.length, 60)
  assert.equal(entries[0].id, '0', 'selection must not reorder store history')
})

test('conversation search supports accent and case insensitive matching through React Aria', async () => {
  const { selectResponseHistory } = await import('../src/store/responseHistoryIndex')
  const entries: AgentResponse[] = [{ id: '1', agentId: 'agent', prompt: 'Café review', response: 'Résumé ready', ok: true, timestamp: '2026-09-07T12:00:00Z', durationMs: 0 }]
  function SearchProbe() {
    const { contains } = useFilter({ sensitivity: 'base' })
    assert.equal(selectResponseHistory(entries, 'CAFE', () => 'Operator', 60, contains).total, 1)
    assert.equal(selectResponseHistory(entries, 'resume', () => 'Operator', 60, contains).total, 1)
    assert.equal(selectResponseHistory(entries, 'absent', () => 'Operator', 60, contains).total, 0)
    return null
  }
  renderToStaticMarkup(createElement(SearchProbe))
})

test('multi-agent status filters exclude unrelated turns and do not treat queued work as failures', async () => {
  const { filterConversationHistory } = await import('../src/store/responseHistoryIndex')
  const base = { prompt: 'Review', response: '', timestamp: '', agentId: 'a', durationMs: 1, ok: false }
  const rows = [
    { ...base, id: '1', streaming: true, transport: 'command-console-queue' },
    { ...base, id: '2', streaming: true },
    { ...base, id: '3', agentId: 'b' },
    { ...base, id: '4', agentId: 'c' },
    { ...base, id: '5', ok: true },
  ]
  const agents = new Set(['a', 'b'])
  assert.deepEqual(filterConversationHistory(rows, agents, 'all').map(r => r.id), ['1', '2', '3', '5'])
  for (const [index, kind] of (['queued', 'active', 'failed', 'complete'] as const).entries()) {
    assert.deepEqual(filterConversationHistory(rows, agents, kind), [rows[[0, 1, 2, 4][index]]])
  }
})

test('search reuses unchanged results but handles growing answers on the same object', () => {
  const entry = { id: '1', prompt: 'Review', response: 'Running', timestamp: '', agentId: 'a', durationMs: 1, ok: true }
  let scans = 0
  const contains = (text: string, query: string) => {
    if (text === 'Running') scans++
    return text.includes(query)
  }
  assert.equal(responseMatchesQuery(entry, 'ready', 'Elena', contains), false)
  assert.equal(responseMatchesQuery(entry, 'ready', 'Elena', contains), false)
  assert.equal(scans, 1)
  entry.response = 'Report ready'
  assert.equal(responseMatchesQuery(entry, 'ready', 'Elena', contains), true)
})
