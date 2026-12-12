import assert from 'node:assert/strict'
import test from 'node:test'
import { suggestedPrompt } from '../src/components/help/suggestedPrompt'

test('transfers only the helper draft and strips markup', () => {
  assert.equal(suggestedPrompt('Command Console prompt:\n```text\nFirst line\nSecond line\n```\n\nTry this.'), 'First line\nSecond line')
  assert.equal(suggestedPrompt('**Command Console prompt:**\n> “Check my schedule.\n> Suggest two times.”\n\nNext steps'), 'Check my schedule.\nSuggest two times.')
  assert.equal(suggestedPrompt('Prompt: `Review my notes.`'), 'Review my notes.')
})

test('leaves navigation alone for instructions, scripts, or multiple suggestions', () => {
  assert.equal(suggestedPrompt('Open the Command Console to ask for help.'), undefined)
  assert.equal(suggestedPrompt('Command Console lets you select an agent.'), undefined)
  assert.equal(suggestedPrompt('```sh\ngit status\n```'), undefined)
  assert.equal(suggestedPrompt('```text\none\n```\n```text\ntwo\n```'), undefined)
})
