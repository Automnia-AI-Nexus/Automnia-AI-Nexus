import assert from 'node:assert/strict'
import test from 'node:test'
import { runTeamChat, teamMembers, teamReadiness, type TeamChoice } from '../src/store/teamChat'
import { MDSValidator } from '../src/engine/MDSValidator'
import { buildWorkParts, withoutChatTelemetry } from '../src/components/monitor/agentWorkTimeline'
import type { MissionDraft, OpenClawAgent } from '../src/types/nexus'

const team = ['writer', 'editor', 'reviewer'].map((id, index) => ({
  id, name: id, role: id, mds: { capabilities: { orchestration: !index, research: index !== 1 } },
})) as OpenClawAgent[]

for (const mode of ['sequential', 'parallel', 'hierarchical', 'swarm', 'specialist'] as const) {
  test(mode + ' shares only previous completed phases and respects the team order', async () => {
    const choice: TeamChoice = { mode, capability: 'research' }
    const calls: string[] = []
    const members = teamMembers(team, choice)
    await runTeamChat(members, choice, 'Draft the guide.', async (a, prompt, phase) => {
      calls.push(a.id + '/' + phase)
      assert.match(prompt, /Draft the guide/)
      assert.doesNotMatch(prompt, /my-secret-value/)
      if (phase === 'review') {
        assert.match(prompt, /reviewer-output/)
        if (mode === 'swarm') assert.match(prompt, /contradictions/)
      } else if (phase === 'work') {
        if (mode === 'hierarchical' || (mode === 'sequential' && a.id !== 'writer')) assert.match(prompt, /writer-output/)
        else assert.doesNotMatch(prompt, /writer-output/)
        if (mode === 'swarm') assert.match(prompt, /Research only/)
        if (mode === 'sequential' && a.id === 'reviewer') assert.match(prompt, /editor-output/)
      }
      const handoff = mode === 'hierarchical' && phase !== 'plan' ? '\nHANDOFF: READY' : ''
      return { ok: true, output: a.id + '-output api_key=my-secret-value' + handoff }
    }, () => false)
    const expected = members.map(a => a.id + '/work')
    if (mode === 'hierarchical') expected.unshift('writer/plan')
    if (mode !== 'sequential') expected.push('writer/review')
    assert.deepEqual(calls, expected)
    if (mode === 'specialist') assert.equal(calls.length, 3)
  })
}

test('Command waits for the lead to execute and stops before a blocked handoff', async () => {
  for (const reply of ['Blocker Report: dependency unmet', 'Status: Blocked\nHANDOFF: READY', 'Still thinking', 'HANDOFF: READY']) {
    const calls: string[] = []
    await assert.rejects(runTeamChat(team, { mode: 'hierarchical', capability: 'planning' }, 'Create and append notes', async (agent, prompt, phase) => {
      calls.push(agent.id + '/' + phase)
      if (phase === 'plan') return { ok: true, output: 'writer creates, editor appends, reviewer checks' }
      if (agent.id === 'writer') return { ok: true, output: 'Created notes.md and verified section 1.\nHANDOFF: READY' }
      assert.match(prompt, /Created notes.md and verified section 1/)
      return { ok: true, output: reply }
    }, () => false), /Command stopped/)
    assert.deepEqual(calls, ['writer/plan', 'writer/work', 'editor/work'])
  }
})

test('cancellation, failed dependencies and missing output prevent further stages', async () => {
  for (const result of [{ ok: true, output: ' ' }, { ok: true, output: 'No response.' }, { ok: true, output: 'Partial work.\nHANDOFF: BLOCKED' }, { ok: true, output: 'Status: Failed' }, { ok: false, output: 'failed' }, { ok: true, output: 'done', cancelled: true }]) {
    let calls = 0
    await assert.rejects(runTeamChat(team, { mode: 'sequential', capability: 'planning' }, 'Work', async () => {
      calls++
      return result
    }, () => false))
    assert.equal(calls, 1)
  }
  let stopped = false
  await assert.rejects(runTeamChat(team, { mode: 'hierarchical', capability: 'research' }, 'Plan', async () => {
    stopped = true
    return { ok: true, output: 'plan' }
  }, () => stopped), /stopped/)
})

test('a failed parallel branch waits for its siblings and suppresses review', async () => {
  const finished: string[] = []
  await assert.rejects(runTeamChat(team, { mode: 'parallel', capability: 'planning' }, 'Analyze', async (a, _, phase) => {
    if (a.id === 'editor') throw new Error('blocked')
    await new Promise(resolve => setTimeout(resolve, 5))
    finished.push(phase)
    return { ok: true, output: 'ok' }
  }, () => false), /blocked/)
  assert.deepEqual(finished, ['work', 'work'])
})

test('old agent records do not crash readiness and cannot masquerade as capable leads', () => {
  const legacy = { id: 'old', name: 'Legacy' } as OpenClawAgent
  const choice: TeamChoice = { mode: 'hierarchical', capability: 'research', order: ['editor', 'writer'] }
  assert.match(teamReadiness([legacy], choice, []), /coordinator/)
  assert.match(teamReadiness(team, choice, []), /coordinator/)
  assert.match(teamReadiness(team, { ...choice, mode: 'parallel' }, ['writer']), /writer/)
  assert.equal(MDSValidator.readinessReport([legacy], { missionType: 'codeGeneration', collaborationMode: 'hierarchical' } as MissionDraft).ok, false)
})

test('chat strips isolated usage and workspace chatter without hiding errors or quoted code', () => {
  const useful = 'Working in workspace failed. Check permissions.\n```text\nWorking in usage\n```'
  assert.equal(withoutChatTelemetry('Kai is working in usage…\nPreparing the workspace.\n' + useful, 'Kai'), useful)
  assert.deepEqual(buildWorkParts([{ id: '1', type: 'message.preview', rawSource: 'gateway.agent.preamble', label: 'Kai is working in usage…', timestamp: '' }], 'Kai'), [])
})

test('real workspace routing messages are omitted while failures remain visible', () => {
  const lines = ['Agent is using the current workspace context.', 'Agent is checking the current workspace context.',
    'Agent is using workspace tools for this request.', 'Working in workspace failed. Request access.']
  assert.equal(withoutChatTelemetry(lines.join('\n')), lines[3])
})

test('relay preserves handoff checks at the end of long responses and removes secrets', async () => {
  await runTeamChat(team.slice(0, 2), { mode: 'sequential', capability: 'planning' }, 'Work', async (a, prompt) => {
    if (a.id === 'writer') return { ok: true, output: 'draft ' + 'x'.repeat(6000) + '\nverified notes.md api_key=hidden-secret-test' }
    assert.match(prompt, /verified notes.md/)
    assert.doesNotMatch(prompt, /hidden-secret-test/)
    return { ok: true, output: 'Reviewed.' }
  }, () => false)
})

test('accepted user corrections reach later team stages and the lead review', async () => {
  const updates: string[] = []
  const phases: string[] = []
  await runTeamChat(team, { mode: 'hierarchical', capability: 'planning' }, 'Build a first draft', async (agent, prompt, phase) => {
    if (phase === 'plan') updates.push('Keep the original file untouched')
    else assert.match(prompt, /Later user update .*Keep the original file untouched/s)
    phases.push(agent.id + '/' + phase)
    return { ok: true, output: 'Checked the draft.\nHANDOFF: READY' }
  }, () => false, undefined, updates)
  assert.equal(phases.at(-1), 'writer/review')
  await assert.rejects(runTeamChat([team[0], team[0]], { mode: 'parallel', capability: 'planning' }, 'Draft',
    async () => assert.fail('duplicate dispatch'), () => false), /Duplicate teammate/)
})

test('a long handoff retains mid-report verification evidence without credentials', async () => {
  await runTeamChat(team.slice(0, 2), { mode: 'sequential', capability: 'planning' }, 'Check deployment', async (a, prompt) => {
    if (a.id === 'writer') return { ok: true, output: 'x'.repeat(4200) + '\nEvidence: build 82 api_key=sample-private-key\nTests: 17 passed\n' + 'y'.repeat(4200) }
    assert.match(prompt, /Evidence: build 82/)
    assert.match(prompt, /Tests: 17 passed/)
    assert.doesNotMatch(prompt, /sample-private-key/)
    return { ok: true, output: 'Verified' }
  }, () => false)
})

test('a partial parallel failure identifies completed work to avoid repeating actions', async () => {
  await assert.rejects(runTeamChat(team, { mode: 'parallel', capability: 'research' }, 'Review',
    async agent => ({ ok: agent.id !== 'editor', output: 'Done' }), () => false),
    /Completed: writer, reviewer.*retrying only: editor/)
})

test('short format names and explicit skill IDs rank ahead of unrelated preferences without unlocking skills', async () => {
  const { buildRelevantSkillHints } = await import('../src/store/agentSkillHints')
  const ids = ['writer', 'editor', 'art', 'pdf', 'csv', 'disabled']
  const agent = { unlockedSkills: ids.slice(0, -1), mds: { skillLibrary: {
    preferredSkills: ids.slice(0, 3),
    knownSkills: ids.map(id => ({ id, name: id, path: '/skills/' + id + '/SKILL.md', description: id })),
  } } } as unknown as OpenClawAgent
  const hints = buildRelevantSkillHints(agent, '$art compare PDF and CSV with /disabled')
  assert.ok(hints.indexOf('- art:') < hints.indexOf('- pdf:'))
  assert.match(hints, /- csv:/)
  assert.doesNotMatch(hints, /- disabled:|- writer:/)
})

test('blocked and placeholder handoffs never start the next stage', async () => {
  const { teamStepIssue } = await import('../src/store/teamChat')
  for (const output of ['- **Status:** Incomplete', 'Final verdict: FAILURE', 'Outcome: Canceled', 'HANDOFF: NOT READY', 'No result', 'N/A']) {
    assert.ok(teamStepIssue('work', output, false), output)
  }
  assert.equal(teamStepIssue('work', 'Blocked duplicate requests.\nHANDOFF: READY', true), null)
})

test('a lone swarm member can complete work without waiting for a nonexistent review', async () => {
  await runTeamChat([team[0]], { mode: 'swarm', capability: 'research' }, 'Build', async (_, prompt) => {
    assert.doesNotMatch(prompt, /Research only/)
    return { ok: true, output: 'Built and checked' }
  }, () => false)
})
