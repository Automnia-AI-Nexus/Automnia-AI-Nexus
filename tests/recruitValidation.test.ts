import assert from 'node:assert/strict'
import test from 'node:test'
import { validateRecruitProfile } from '../src/components/recruit/recruitValidation'

const profile = { name: 'Nora', agentId: 'nora-research', role: 'Research and compare reliable sources.' }

test('recruitment validates the field that needs attention before creating an agent', () => {
  assert.equal(validateRecruitProfile({ ...profile, name: '  ' }, new Set())?.field, 'name')
  for (const agentId of ['', 'A', '../agent', 'name with spaces', 'x'.repeat(61)]) {
    assert.equal(validateRecruitProfile({ ...profile, agentId }, new Set())?.field, 'agentId')
  }
  assert.equal(validateRecruitProfile(profile, new Set(['nora-research']))?.field, 'agentId')
  assert.equal(validateRecruitProfile({ ...profile, role: '\n ' }, new Set())?.field, 'role')
})

test('valid recruits allow descriptive Unicode names and preserve the profile', () => {
  const draft = { name: ' Nora 🔎 ', agentId: 'nora-research', role: ' Verify sources. ' }
  assert.equal(validateRecruitProfile(draft, new Set(['another-agent'])), null)
  assert.equal(draft.name, ' Nora 🔎 ')
  assert.equal(draft.role, ' Verify sources. ')
})
