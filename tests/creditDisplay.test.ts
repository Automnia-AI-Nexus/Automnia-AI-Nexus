import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  AUTOMNIA_PRO_TOKENS,
  AUTOMNIA_STARTER_TOKENS,
  AUTOMNIA_TOKENS_PER_CREDIT,
  formatAutomniaCreditsFromTokens,
} from '../src/utils/creditDisplay'

test('desktop plan cards and Shopify grants agree in hosted credits', () => {
  assert.equal(AUTOMNIA_TOKENS_PER_CREDIT, 1_000)
  assert.equal(formatAutomniaCreditsFromTokens(AUTOMNIA_STARTER_TOKENS, ''), '36,000')
  assert.equal(formatAutomniaCreditsFromTokens(AUTOMNIA_PRO_TOKENS, ''), '50,000')
  const plans: Array<{kind: string, tier: string, initialTokens: number, trialTokens?: number}> =
    JSON.parse(readFileSync(new URL('../infra/gcloud/shopify-plan-mappings.json', import.meta.url), 'utf8'))
  const subscriptions = plans.filter(plan => plan.kind === 'subscription')
  const trial = subscriptions.find(plan => plan.trialTokens)
  assert.equal(formatAutomniaCreditsFromTokens(trial?.trialTokens), '10,000 credits')
  assert.equal(trial?.trialTokens, 10_000_000)
  assert.equal(trial?.initialTokens, AUTOMNIA_STARTER_TOKENS)
  assert.equal(subscriptions.find(plan => plan.tier === 'starter' && !plan.trialTokens)?.initialTokens, AUTOMNIA_STARTER_TOKENS)
  assert.equal(subscriptions.find(plan => plan.tier === 'pro')?.initialTokens, AUTOMNIA_PRO_TOKENS)
})
