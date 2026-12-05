const assert = require('node:assert/strict')
const { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const path = require('node:path')
const test = require('node:test')
const {
  ensureOpenClawSkillsSourceRetirementRetry,
  patchOpenClawSkillsSourceRetirementSource,
} = require('../scripts/lib/openclaw-skills-source-retirement-retry-patch.cjs')

const publisherFixture = [
  'function readRegisteredSource({ key, source }) {',
  '\tif (state.sources.get(key) !== source || !source.sources) throw new Error("Skills discovery was retired before publication");',
  '\treturn source.sources;',
  '}',
  'async function publishRegisteredSource(e) {',
  '\tconst { source: t } = e;',
  '\tif (t.dirty || !t.sources) await scanDirtySources();',
  '\treturn readRegisteredSource(e);',
  '}',
].join('\n')

function withPublisherBundle(source, run) {
  const vendorRoot = mkdtempSync(path.join(tmpdir(), 'automnia-openclaw-skills-publisher-'))
  const distRoot = path.join(vendorRoot, 'dist')
  const bundlePath = path.join(distRoot, 'refresh-fixture.mjs')
  mkdirSync(distRoot)
  writeFileSync(bundlePath, source)
  try {
    return run(vendorRoot, bundlePath)
  } finally {
    rmSync(vendorRoot, { recursive: true, force: true })
  }
}

function compilePublisher(source, dependencies) {
  const patched = patchOpenClawSkillsSourceRetirementSource(source)
  return new Function(
    'state',
    'scanDirtySources',
    'registerSource',
    `${patched}\nreturn publishRegisteredSource;`,
  )(dependencies.state, dependencies.scanDirtySources, dependencies.registerSource)
}

test('selected skill discovery retries when a concurrent refresh retires its source generation', async () => {
  const key = 'workspace-a'
  const first = { selection: { kind: 'selected' }, watch: true, dirty: true }
  const second = { selection: first.selection, watch: true, dirty: true }
  const state = { sources: new Map([[key, first]]) }
  let scans = 0
  const publish = compilePublisher(publisherFixture, {
    state,
    scanDirtySources: async () => {
      scans += 1
      if (scans === 1) {
        state.sources.set(key, second)
        return
      }
      second.dirty = false
      second.sources = [{ name: 'freshly-discovered-skill' }]
    },
    registerSource: async (selection, watch) => ({ key, source: state.sources.get(key), selection, watch }),
  })

  assert.deepEqual(await publish({ key, source: first }), [{ name: 'freshly-discovered-skill' }])
  assert.equal(scans, 2)
})

test('selected skill discovery preserves non-retirement errors and bounds repeated generation changes', async () => {
  const key = 'workspace-b'
  const state = { sources: new Map() }
  let scans = 0
  const publish = compilePublisher(publisherFixture, {
    state,
    scanDirtySources: async () => {
      scans += 1
      state.sources.set(key, { selection: {}, watch: false, dirty: true })
    },
    registerSource: async () => ({ key, source: state.sources.get(key) }),
  })

  await assert.rejects(publish({ key, source: { selection: {}, watch: false, dirty: true } }), /Skills discovery was retired before publication/)
  assert.equal(scans, 4)

  const failure = new Error('worker scan failed')
  const failFast = compilePublisher(publisherFixture, {
    state: { sources: new Map([[key, { sources: null, dirty: true }]]) },
    scanDirtySources: async () => { throw failure },
    registerSource: async () => { throw new Error('unexpected retry') },
  })
  await assert.rejects(failFast({ key, source: { sources: null, dirty: true } }), (error) => error === failure)
})

test('Skills source retirement vendor patch is idempotent and rejects changed bundle shapes', () => {
  withPublisherBundle(publisherFixture, (vendorRoot, bundlePath) => {
    assert.equal(ensureOpenClawSkillsSourceRetirementRetry(vendorRoot), true)
    const patched = readFileSync(bundlePath, 'utf8')
    assert.equal(patched.split('// Automnia: retry selected skill discovery after its source generation is retired').length - 1, 1)
    assert.equal(ensureOpenClawSkillsSourceRetirementRetry(vendorRoot), false)
    assert.equal(readFileSync(bundlePath, 'utf8'), patched)
  })

  assert.throws(
    () => patchOpenClawSkillsSourceRetirementSource('async function unrelated() {}'),
    /Skills source publisher changed/,
  )
  assert.throws(
    () => patchOpenClawSkillsSourceRetirementSource(
      patchOpenClawSkillsSourceRetirementSource(publisherFixture).replace(
        'current = await registerSource(source.selection, source.watch)',
        'current = await registerSource(source.request, source.watch)',
      ),
    ),
    /Existing Skills source retirement retry patch changed/,
  )
})
