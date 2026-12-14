import assert from 'node:assert/strict'
import test from 'node:test'
import { mergeSelectedModelOptions, type AvailableModel } from '../src/components/party/modelSelectorCatalog'
import { AUTOMNIA_SWIFT_MODEL_ID, AUTOMNIA_CREDITS_MODEL_ID, AUTOMNIA_FRONTIER_MODEL_ID, AUTOMNIA_PRO_MODEL_ID } from '../src/utils/licenseEntitlement'

const model = (id: string): AvailableModel => ({ id, alias: id, name: id, provider: id.split('/')[0] })
const catalog = [AUTOMNIA_SWIFT_MODEL_ID, AUTOMNIA_CREDITS_MODEL_ID, AUTOMNIA_FRONTIER_MODEL_ID, AUTOMNIA_PRO_MODEL_ID, 'openai/gpt-6-luna'].map(model)

test('ineligible paid models cannot reappear through the catalog or saved selection', () => {
  const ids = mergeSelectedModelOptions(catalog, [AUTOMNIA_FRONTIER_MODEL_ID, AUTOMNIA_PRO_MODEL_ID], false, false).map(entry => entry.id)
  assert.deepEqual(ids, [AUTOMNIA_SWIFT_MODEL_ID, 'openai/gpt-6-luna'])
})

test('eligible accounts retain paid models and credits-only accounts retain hosted routes', () => {
  assert.deepEqual(mergeSelectedModelOptions(catalog, [], false, true), catalog)
  const credits = mergeSelectedModelOptions(catalog, ['openai/gpt-6-luna'], true, false)
  assert.ok(credits.length > 0)
  assert.ok(credits.every(entry => entry.provider === 'automnia-cloud'))
  assert.ok(!credits.some(entry => entry.id === AUTOMNIA_FRONTIER_MODEL_ID || entry.id === AUTOMNIA_PRO_MODEL_ID))
})

test('saved provider selections absent from a refreshed catalog remain selectable without duplicates', () => {
  const options = mergeSelectedModelOptions(catalog, ['openai/gpt-6.2-sol', 'openai/gpt-6.2-sol'])
  assert.equal(options.filter(entry => entry.id === 'openai/gpt-6.2-sol').length, 1)
  assert.equal(options.find(entry => entry.id === 'openai/gpt-6.2-sol')?.provider, 'openai')
})
