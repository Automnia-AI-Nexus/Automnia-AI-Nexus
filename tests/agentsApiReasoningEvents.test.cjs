const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { patchAgentsApiReasoningEvents, ensureAgentsApiReasoningEvents } = require('../scripts/lib/openclaw-agentsapi-reasoning-events.cjs')

const dist = path.join(__dirname, '../vendor/openclaw/dist')
const file = fs.readdirSync(dist).find(name => /^agentsapi-messages-[\w-]+\.mjs$/.test(name))
const source = fs.readFileSync(path.join(dist, file), 'utf8')

test('native Agents API summary patch is idempotent and refuses unknown source', () => {
  const patched = patchAgentsApiReasoningEvents(source)
  assert.equal(patchAgentsApiReasoningEvents(patched), patched)
  assert.throws(() => patchAgentsApiReasoningEvents('unrelated module'), /refusing/)
  assert.equal(typeof ensureAgentsApiReasoningEvents, 'function')
})

test('native projection emits only provider summary text, preserving callbacks, chronology and visibility', async () => {
  const patched = patchAgentsApiReasoningEvents(source)
  const methods = patched.slice(patched.indexOf('\tasync emitReasoning() {'), patched.indexOf('\trecordTurnUsage('))
  const Projection = vm.runInNewContext(`(class { ${methods} })`, { joinTextParts: parts => [...parts.values()].join('') })
  const projection = new Projection()
  const frames = []
  const callbacks = []
  Object.assign(projection, {
    assertCurrent() {}, presentationEnabled: true, lastReasoningText: '', reasoningOpen: false,
    items: new Map([['reason-1', { item: { type: 'reasoning', encrypted_content: 'private-not-for-display' }, summaries: new Map([[0, 'Compare the configuration.']]) }]]),
    params: { onReasoningStream: async data => callbacks.push(data.text), onReasoningEnd: async () => callbacks.push('end') },
    emit: async frame => frames.push(JSON.parse(JSON.stringify(frame))),
  })
  await projection.emitReasoning()
  await projection.emitReasoning()
  assert.equal(frames.length, 1)
  projection.items.get('reason-1').summaries.set(0, 'Compare the configuration and the logs.')
  await projection.emitReasoning()
  await projection.endReasoning()
  await projection.endReasoning()
  assert.deepEqual(frames.map(frame => [frame.stream, frame.data.itemId, frame.data.phase]), [['thinking','reason-1','update'],['thinking','reason-1','update'],['thinking','reason-1','end']])
  assert.deepEqual(callbacks, ['Compare the configuration.', 'Compare the configuration and the logs.', 'end'])
  assert.doesNotMatch(JSON.stringify(frames), /private-not-for-display|encrypted_content/)
  projection.presentationEnabled = false
  projection.items.get('reason-1').summaries.set(0, 'Replay must remain hidden.')
  await projection.emitReasoning()
  assert.equal(frames.length, 3)
  projection.presentationEnabled = true
  projection.items.set('reason-2', { item: { type: 'reasoning' }, summaries: new Map([[0, 'Review the result.']]) })
  await projection.emitReasoning()
  assert.equal(frames.at(-1).data.itemId, 'reason-2')
})
