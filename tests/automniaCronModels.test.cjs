const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { automniaCronSwiftRoute, automniaCronFallbacks, patchCronModelSource } = require('../scripts/lib/openclaw-automnia-cron-models.cjs')

const swift = 'automnia-cloud/gemini-3.8-flash'
const primary = 'openai/gpt-6-luna'
function fixture(t) {
  const previous = process.env.AUTOMNIA_MANAGED_GATEWAY_STARTUP
  process.env.AUTOMNIA_MANAGED_GATEWAY_STARTUP = 'defer'
  t.after(() => {
    if (previous === undefined) delete process.env.AUTOMNIA_MANAGED_GATEWAY_STARTUP
    else process.env.AUTOMNIA_MANAGED_GATEWAY_STARTUP = previous
  })
  return {
    agentId: 'worker', provider: 'openai',
    job: {
      sessionTarget: 'isolated', payload: { kind: 'agentTurn', model: primary },
      inferenceBinding: { provider: 'openai', runtime: 'openclaw', profileId: 'openai:original' },
    },
    cfg: {
      agents: { entries: { worker: { model: { primary, fallbacks: [swift] } } } },
      models: { providers: { 'automnia-cloud': {
        api: 'openai-completions', apiKey: 'fixture', models: [{ id: 'gemini-3.8-flash' }],
        headers: { 'X-Automnia-License-Key': 'fixture', 'X-Automnia-Email': 'fixture' },
      } } },
    },
  }
}

test('pinned cron models inherit Swift once while explicit lists and opt-outs win', t => {
  const input = fixture(t)
  assert.deepEqual(automniaCronFallbacks(input, ['openai/other']), ['openai/other', swift])
  assert.deepEqual(automniaCronFallbacks(input, [swift]), [swift])
  input.job.payload.fallbacks = []
  assert.deepEqual(automniaCronFallbacks(input, []), [])
  input.job.payload.fallbacks = ['openai/other']
  assert.deepEqual(automniaCronFallbacks(input, ['openai/other']), ['openai/other'])
})

test('explicit hosted selection isolates a stale binding without rewriting the job or native authority', t => {
  const { cfg, job, agentId } = fixture(t)
  job.payload.model = swift
  const original = structuredClone(job)
  const select = () => automniaCronSwiftRoute(cfg, job, agentId)
  assert.equal(select(), swift)
  assert.deepEqual(job, original)
  job.runtimeAuthority = {}
  assert.equal(select(), undefined)
  delete job.runtimeAuthority
  job.inferenceBinding.runtime = 'codex'
  assert.equal(select(), undefined)
  job.inferenceBinding.runtime = 'openclaw'
  delete process.env.AUTOMNIA_MANAGED_GATEWAY_STARTUP
  assert.equal(select(), undefined)
  process.env.AUTOMNIA_MANAGED_GATEWAY_STARTUP = 'defer'
  delete cfg.models.providers['automnia-cloud'].apiKey
  assert.equal(select(), undefined)
})

const dist = path.resolve('vendor/openclaw/dist')
const files = fs.existsSync(dist) ? fs.readdirSync(dist) : []
const runner = files.find(name => /^model-fallback-runner-.*\.mjs$/.test(name) &&
  fs.readFileSync(path.join(dist, name), 'utf8').includes('async function runWithModelFallback('))
test('pinned OpenClaw advances to configured Swift on billing, quota and authentication failures', {
  skip: !runner && 'requires prepared OpenClaw vendor',
}, async t => {
  const input = fixture(t)
  const file = path.join(dist, runner)
  const source = fs.readFileSync(file, 'utf8')
  const [, alias, modulePath] = source.match(/(\w+) as FailoverError\b[^}]*\}\s*from\s*"([^"]+)"/)
  const { t: runWithModelFallback } = await import(pathToFileURL(file).href)
  const FailoverError = (await import(pathToFileURL(path.resolve(dist, modulePath)).href))[alias]
  for (const reason of ['billing', 'rate_limit', 'auth', 'auth_permanent', 'session_expired']) {
    const attempts = []
    const result = await runWithModelFallback({
      cfg: {}, skipAuthProfileRuntime: true, provider: 'openai', model: 'gpt-6-luna',
      requestedRouteResolution: 'resolved', fallbacksOverride: automniaCronFallbacks(input, []),
      run: async (provider, model) => {
        attempts.push(provider + '/' + model)
        if (provider === 'openai') throw new FailoverError('fixture', { provider, model, reason })
        return 'success'
      },
    })
    assert.deepEqual(attempts, [primary, swift])
    assert.equal(result.result, 'success')
  }
})

test('a new OpenAI login retries the requested model in the same session after a sticky rate limit', {
  skip: !runner && 'requires prepared OpenClaw vendor',
}, async () => {
  const file = path.join(dist, runner)
  const source = fs.readFileSync(file, 'utf8')
  const [, alias, modulePath] = source.match(/(\w+) as FailoverError\b[^}]*\}\s*from\s*"([^"]+)"/)
  const { t: runWithModelFallback } = await import(pathToFileURL(file).href)
  const FailoverError = (await import(pathToFileURL(path.resolve(dist, modulePath)).href))[alias]
  const { automniaAccountRefreshed, automniaFallbackSession } = await import(pathToFileURL(path.join(dist, 'automnia-openai-session.mjs')).href)
  const client = { internal: { isLocalClient: true }, connect: { client: { mode: 'backend' }, caps: ['automnia-operator-chat'] } }
  const turn = {
    cfg: {}, skipAuthProfileRuntime: true, provider: 'openai', model: 'gpt-6-luna',
    sessionId: 'same-chat', stickyRateLimitFallback: true, requestedRouteResolution: 'resolved', fallbacksOverride: [swift],
  }
  async function ask(limited) {
    const attempts = []
    await runWithModelFallback({ ...turn, run: async (provider, model) => {
      attempts.push(provider + '/' + model)
      if (limited && provider === 'openai') throw new FailoverError('fixture', { provider, model, reason: 'rate_limit' })
      return 'success'
    } })
    return attempts
  }
  assert.deepEqual(await ask(true), [primary, swift])
  assert.deepEqual(await ask(false), [swift])
  assert.equal(automniaAccountRefreshed(client, 'refresh'), false)
  assert.equal(automniaAccountRefreshed({}, 'login'), false)
  assert.deepEqual(await ask(false), [swift])
  assert.equal(automniaAccountRefreshed(client, 'login'), true)
  assert.deepEqual(await ask(false), [primary])
  assert.deepEqual(await ask(true), [primary, swift])
  assert.equal(automniaFallbackSession({ ...turn, userLockedAuthProfileId: 'openai:other' }), 'same-chat')
  assert.equal(automniaFallbackSession({ ...turn, provider: 'other' }), 'same-chat')
})

test('vendor hook fails on unknown bundles and is repeatable', () => {
  assert.throws(() => patchCronModelSource('unknown', 'executor'), /Unexpected cron model hook/)
  const source = 'function resolveCronFallbacksOverride(e) { return [] }'
  const patched = patchCronModelSource(source, 'fallbacks')
  assert.equal(patchCronModelSource(patched, 'fallbacks'), patched)
})
