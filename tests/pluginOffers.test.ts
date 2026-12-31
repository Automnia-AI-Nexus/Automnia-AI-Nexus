import test from 'node:test'
import assert from 'node:assert/strict'
import { explicitlyRequested, legacyOffer, liveInstallOffers, readPluginOffers, requiresCapabilityConsent, resolvePluginOffer } from '../src/shared/pluginOffers'

const row = { name: 'YouTube API', id: 'agntdata-youtube', packageName: '@agntdata/openclaw-youtube', installSpec: 'clawhub:@agntdata/openclaw-youtube' }
const card = { id: 'ch_test', type: 'clawhub', kind: 'plugin', name: row.name, pluginId: row.id, official: false }

test('recommendations retain only display data from assistant messages', () => {
  const offer = { id: card.id, name: row.name, pluginId: row.id, official: false }
  assert.deepEqual(readPluginOffers({ role: 'assistant', displayContent: [{ ...card, spec: 'file:bad' }], content: [card] }), [offer])
  assert.deepEqual(readPluginOffers({ role: 'user', content: [card] }, { content: [{ ...card, name: 'bad\nname' }, { ...card, kind: 'skill' }] }), [])
  assert.deepEqual(readPluginOffers({ channelData: { openclawClawHubRecommendations: [card] } }), [offer])
  assert.equal(resolvePluginOffer(offer, [{ ...row, id: 'other' }]), undefined)
})

test('legacy install cards require a unique named registry package', () => {
  const offer = legacyOffer('I found a community **YouTube API** plugin, but it isn’t installed. I sent you its install card—review it in Automnia’s Plugins UI.')!
  assert.equal(offer.name, row.name)
  assert.equal(resolvePluginOffer(offer, [{ ...row, name: 'Other' }, row]), row)
  assert.equal(resolvePluginOffer(offer, [row, row]), undefined)
  assert.equal(resolvePluginOffer(offer, [{ ...row, installSpec: 'npm:bad' }]), undefined)
  assert.equal(legacyOffer('Show me the **YouTube API** plugin'), undefined)
})

test('Full Access requires a fresh explicit install request and never implies capability consent', () => {
  assert.equal(explicitlyRequested('Please install the YouTube API plugin.', row), true)
  assert.equal(explicitlyRequested('Install @agntdata/openclaw-youtube', row), true)
  for (const prompt of ['do not install YouTube API', 'install YouTube API later', 'find YouTube API', 'install another']) {
    assert.equal(explicitlyRequested(prompt, row), false)
  }
  liveInstallOffers.set(card, Date.now())
  assert.equal(liveInstallOffers.has(structuredClone(card)), false)
  assert.equal(requiresCapabilityConsent(new Error('Plugin "agntdata-youtube" requires capability consent.')), true)
  assert.equal(requiresCapabilityConsent('timeout'), false)
})
