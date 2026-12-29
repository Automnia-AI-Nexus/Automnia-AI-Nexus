const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const { DatabaseSync } = require('node:sqlite')
const source = fs.readFileSync(require('node:path').join(__dirname, '../server/controlPlane.ts'), 'utf8')
function load(name, context = {}) {
  if (name === 'projectConfigForBundledOpenClaw') context.stripRetiredCompactionSettings = load('stripRetiredCompactionSettings', context)
  const location = source.indexOf(`function ${name}(`)
  const start = source.slice(location - 6, location) === 'async ' ? location - 6 : location
  const closing = /\r?\n}\r?\n/.exec(source.slice(start))
  if (start < 0 || !closing) throw new Error(`Unable to extract ${name} from controlPlane.ts`)
  const end = start + closing.index + closing[0].indexOf('}') + 1
  return vm.runInNewContext(ts.transpile(source.slice(start, end), { target: ts.ScriptTarget.ES2022 }) + `\n${name}`, context)
}
test('billing route handles keyed and legacy agent rosters without replacing user-owned settings', () => {
  const context = {
    AUTOMNIA_OPENCLAW_PROVIDER_ID: 'automnia-cloud',
    AUTOMNIA_OPENCLAW_MODEL: 'automnia-cloud/gemini-4-hydrogen',
    BILLING_ROUTE_ARRAY_REPLACE_PATHS: ['agents.list'],
    isLooseRecord: value => value !== null && typeof value === 'object' && !Array.isArray(value),
    isAutomniaOpenClawModel: modelId => typeof modelId === 'string' && modelId.startsWith('automnia-cloud/'),
    cloneJsonValue: value => JSON.parse(JSON.stringify(value)),
  }
  context.rawProviderModelId = load('rawProviderModelId', context)
  context.agentEntriesFromLooseConfig = load('agentEntriesFromLooseConfig', context)
  context.telegramBillingDefaultModel = load('telegramBillingDefaultModel', context)
  context.billingRouteModelSnapshot = load('billingRouteModelSnapshot', context)
  const buildPatch = load('buildBillingRouteGatewayPatch', context)
  const gatewayConfig = {
    models: { providers: { 'automnia-cloud': { models: [{ id: 'gemini-4-hydrogen' }] } } },
    agents: {
      defaults: {
        model: { primary: 'automnia-cloud/gemini-4-hydrogen', fallbacks: ['automnia-cloud/gemini-4-neon'] },
        models: { 'automnia-cloud/gemini-4-hydrogen': { alias: 'Automnia credits' } },
      },
      entries: {
        main: {
          model: { primary: 'automnia-cloud/gemini-4-hydrogen', fallbacks: ['automnia-cloud/gemini-4-neon'] },
          modelOverride: 'legacy-override',
          tools: { allow: ['exec'] },
        },
      },
    },
    channels: { modelByChannel: { telegram: { '*': 'automnia-cloud/gemini-4-hydrogen' } } },
  }
  const desiredConfig = {
    models: { providers: { 'automnia-cloud': { models: [{ id: 'gemini-4-hydrogen' }] } } },
    agents: {
      defaults: {
        model: { primary: 'openai/gpt-6.2-sol', fallbacks: ['automnia-cloud/gemini-4-hydrogen'] },
        models: { 'automnia-cloud/gemini-4-hydrogen': { alias: 'Automnia credits' } },
      },
      list: [{
        id: 'main',
        model: { primary: 'openai/gpt-6.2-sol', fallbacks: ['automnia-cloud/gemini-4-hydrogen'] },
      }],
    },
    channels: { modelByChannel: { telegram: { '*': 'openai/gpt-6.2-sol' } } },
  }

  const result = buildPatch(gatewayConfig, desiredConfig)
  const patch = JSON.parse(JSON.stringify(result.patch))
  assert.equal(result.changed, true)
  assert.equal(result.desiredAgentIds.has('main'), true)
  assert.equal(Object.hasOwn(patch.agents, 'list'), false)
  assert.deepEqual(patch.agents.entries.main, {
    model: { primary: 'openai/gpt-6.2-sol', fallbacks: ['automnia-cloud/gemini-4-hydrogen'] },
    modelOverride: null,
  })
  assert.equal(Object.hasOwn(patch.agents.entries.main, 'tools'), false)
  assert.deepEqual(gatewayConfig.agents.entries.main.tools, { allow: ['exec'] })
  assert.ok(result.replacePaths.includes('agents.defaults.model.fallbacks'))
  assert.ok(result.replacePaths.includes('agents.entries.main.model.fallbacks'))

  const legacyGatewayConfig = JSON.parse(JSON.stringify(gatewayConfig))
  delete legacyGatewayConfig.agents.entries
  legacyGatewayConfig.agents.list = [{
    id: 'main',
    model: { primary: 'automnia-cloud/gemini-4-hydrogen', fallbacks: ['automnia-cloud/gemini-4-neon'] },
  }]
  const legacyResult = buildPatch(legacyGatewayConfig, desiredConfig)
  const legacyPatch = JSON.parse(JSON.stringify(legacyResult.patch))
  assert.equal(legacyResult.changed, true)
  assert.deepEqual(legacyPatch.agents.list, desiredConfig.agents.list)
  assert.equal(Object.hasOwn(legacyPatch.agents, 'entries'), false)
  assert.ok(legacyResult.replacePaths.includes('agents.list'))
})
test('billing route deletes Telegram wildcard overrides and projects keyed agent entries', () => {
  const context = {
    AUTOMNIA_OPENCLAW_PROVIDER_ID: 'automnia-cloud',
    AUTOMNIA_OPENCLAW_MODEL: 'automnia-cloud/gemini-4-hydrogen',
    BILLING_ROUTE_ARRAY_REPLACE_PATHS: ['agents.list'],
    isLooseRecord: value => value !== null && typeof value === 'object' && !Array.isArray(value),
    isAutomniaOpenClawModel: modelId => typeof modelId === 'string' && modelId.startsWith('automnia-cloud/'),
    cloneJsonValue: value => JSON.parse(JSON.stringify(value)),
  }
  context.rawProviderModelId = load('rawProviderModelId', context)
  context.agentEntriesFromLooseConfig = load('agentEntriesFromLooseConfig', context)
  context.telegramBillingDefaultModel = load('telegramBillingDefaultModel', context)
  context.billingRouteModelSnapshot = load('billingRouteModelSnapshot', context)
  const clearTelegramDefault = load('clearTelegramBillingDefaultModel', context)
  const buildPatch = load('buildBillingRouteGatewayPatch', context)

  const localConfig = {
    channels: { modelByChannel: { telegram: { '*': 'automnia-cloud/gemini-4-hydrogen', '12345': 'openai/gpt-6-sol' }, discord: { '*': 'openai/gpt-6-luna' } } },
  }
  assert.equal(clearTelegramDefault(localConfig), true)
  assert.deepEqual(JSON.parse(JSON.stringify(localConfig.channels.modelByChannel.telegram)), { '12345': 'openai/gpt-6-sol' })
  assert.deepEqual(JSON.parse(JSON.stringify(localConfig.channels.modelByChannel.discord)), { '*': 'openai/gpt-6-luna' })

  const gatewayConfig = {
    agents: { defaults: {}, entries: { architect: { model: { primary: 'automnia-cloud/gemini-4-hydrogen' }, tools: { allow: ['exec'] } } } },
    channels: { modelByChannel: { telegram: { '*': 'automnia-cloud/gemini-4-hydrogen', '12345': 'openai/gpt-6-sol' } } },
  }
  const desiredConfig = {
    agents: { defaults: {}, entries: { architect: { model: { primary: 'openai/gpt-6-luna', fallbacks: ['openai/gpt-6-sol'] } } } },
    channels: { modelByChannel: { telegram: { '12345': 'openai/gpt-6-sol' } } },
  }
  const result = buildPatch(gatewayConfig, desiredConfig)
  const patch = JSON.parse(JSON.stringify(result.patch))
  assert.equal(result.changed, true)
  assert.equal(result.desiredAgentIds.has('architect'), true)
  assert.deepEqual(patch.agents.entries.architect, {
    model: { primary: 'openai/gpt-6-luna', fallbacks: ['openai/gpt-6-sol'] },
    modelOverride: null,
  })
  assert.equal(patch.channels.modelByChannel.telegram['*'], null)
})
test('startup removes retired compaction knobs once while keeping valid memory limits', () => {
  const migrate = load('stripRetiredCompactionSettings', {
    RECOMMENDED_OPENCLAW_VERSION: '2026.12.17',
    resolvedOpenClawRuntimeInfo: () => ({ version: '2026.12.17' }),
    isLooseRecord: x => x !== null && typeof x === 'object' && !Array.isArray(x),
  })
  const config = { agents: {
    defaults: { compaction: { midTurnPrecheck: { enabled: true }, qualityGuard: {}, keepRecentTokens: 20000 },
      contextLimits: { postCompactionMaxChars: 1200, memoryGetMaxChars: 4000 } },
    entries: { existing: { contextLimits: { postCompactionMaxChars: 800 }, compaction: {} } },
    list: [{ id: 'legacy', contextLimits: { postCompactionMaxChars: 800 } }],
  } }
  assert.equal(migrate(config), true)
  assert.equal(migrate(config), false)
  assert.deepEqual(config.agents.defaults.compaction, { keepRecentTokens: 20000 })
  assert.deepEqual(config.agents.defaults.contextLimits, { memoryGetMaxChars: 4000 })
  assert.deepEqual(config.agents.entries.existing, { contextLimits: {} })
  assert.deepEqual(config.agents.list[0], { id: 'legacy', contextLimits: {} })
})
test('projection removes retired per-agent limits on repeated saves without losing supported limits', () => {
  const project = load('projectConfigForBundledOpenClaw', {
    RECOMMENDED_OPENCLAW_VERSION: '2026.12.17',
    resolvedOpenClawRuntimeInfo: () => ({ version: '2026.12.17' }),
    isLooseRecord: x => x !== null && typeof x === 'object' && !Array.isArray(x),
  })
  const config = { agents: { entries: { existing: { contextLimits: { memoryGetDefaultLines: 20, toolResultMaxChars: 1000, memoryGetMaxChars: 500 } } }, list: [{ id: 'new', contextLimits: { toolResultMaxChars: 1000, postCompactionMaxChars: 800 } }] } }
  project(config)
  config.agents.ownership = 'explicit'
  config.agents.entries.new.default = true
  project(config)
  assert.equal(config.agents.entries.new.default, undefined)
  assert.equal(config.agents.defaults.systemAgent.agentId, 'new')
  assert.equal(config.agents.entries.existing.contextLimits.memoryGetMaxChars, 500)
  assert.equal(config.agents.entries.new.contextLimits.postCompactionMaxChars, undefined)
  assert.equal(config.agents.entries.existing.contextLimits.memoryGetDefaultLines, undefined)
  assert.equal(config.agents.entries.new.contextLimits.toolResultMaxChars, undefined)
})
test('canonical agents hydrate for billing sync and round-trip selected tiers and deletions', () => {
  const context = {
    RECOMMENDED_OPENCLAW_VERSION: '2026.12.17',
    resolvedOpenClawRuntimeInfo: () => ({ version: '2026.12.17' }),
    isLooseRecord: x => x !== null && typeof x === 'object' && !Array.isArray(x),
  }
  const hydrate = load('hydrateOpenClawAgentEntries', context)
  const project = load('projectConfigForBundledOpenClaw', context)
  const config = { agents: { entries: { architect: { model: { primary: 'automnia-cloud/gemini-3.8-flash' } }, removed: {} } } }
  hydrate(config)
  assert.equal(config.agents.list[0].id, 'architect')
  assert.equal(config.agents.list[0].model.primary, 'automnia-cloud/gemini-3.8-flash')
  config.agents.list = config.agents.list.filter(agent => agent.id !== 'removed')
  project(config)
  assert.equal(config.agents.entries.architect.model.primary, 'automnia-cloud/gemini-3.8-flash')
  assert.equal(config.agents.entries.removed, undefined)
  hydrate(config)
  hydrate(config)
  assert.equal(config.agents.list.length, 1)
})
test('2026.11 ownership projection preserves the selected agent and materializes channel fallbacks without retired markers', () => {
  const context = {
    RECOMMENDED_OPENCLAW_VERSION: '2026.12.17',
    resolvedOpenClawRuntimeInfo: () => ({ version: '2026.12.17' }),
    isLooseRecord: x => x !== null && typeof x === 'object' && !Array.isArray(x),
  }
  const hydrate = load('hydrateOpenClawAgentEntries', context)
  const project = load('projectConfigForBundledOpenClaw', context)
  const config = {
    agents: {
      defaults: {},
      list: [
        { id: 'architect', default: true, workspace: 'C:/workspace/architect' },
        { id: 'coordinator', workspace: 'C:/workspace/coordinator' },
      ],
    },
    session: { store: 'C:/state/sessions.json' },
    channels: {
      telegram: { enabled: true },
      discord: { token: 'configured' },
      whatsapp: { enabled: false },
      defaults: { groupPolicy: 'allowlist' },
    },
    bindings: [
      { agentId: 'coordinator', match: { channel: 'discord', accountId: 'team' } },
    ],
  }

  project(config)
  assert.equal(config.agents.ownership, 'explicit')
  assert.equal(config.agents.defaults.systemAgent.agentId, 'architect')
  assert.equal(config.agents.defaults.authInheritance.agentId, 'architect')
  assert.equal(config.agents.defaults.sessionStore.agentId, 'architect')
  assert.equal(config.talk.agentId, 'architect')
  assert.equal(config.agents.entries.architect.default, undefined)
  assert.equal(config.agents.entries.coordinator.default, undefined)
  assert.equal(config.bindings[1].agentId, 'architect')
  assert.equal(config.bindings[1].match.channel, 'telegram')
  assert.equal(config.bindings[1].match.accountId, '*')
  assert.equal(config.bindings[2].agentId, 'architect')
  assert.equal(config.bindings[2].match.channel, 'discord')
  assert.equal(config.bindings[2].match.accountId, '*')

  hydrate(config)
  assert.equal(config.agents.list.find(agent => agent.id === 'architect').default, true)
  assert.equal(config.agents.list.find(agent => agent.id === 'coordinator').default, undefined)
})
test('Telegram 10.6 bundle patch handles authorized /agents and resilient delivery hook markers', () => {
  const warnings = []
  const patchTelegram = load('patchedTelegramBotRuntimeSource', {
    TELEGRAM_AGENT_ROUTING_HELPER: 'var TELEGRAM_AGENT_ROUTING_PATCH_VERSION = 21;\n//#endregion telegram-agent-routing-patch',
    TELEGRAM_PROGRESS_STATUS_HELPER: 'var AUTOMNIA_TELEGRAM_PROGRESS_STATUS_PATCH = 1;',
    dedupeTelegramProgressHooks: value => value,
    console: { warn: value => warnings.push(value) },
  })
  const source = [
    '//#region extensions/telegram/src/bot-message-context.body.ts',
    'const buildTelegramMessageContext = async () => {',
    'function resolveTelegramInboundBody() {}',
    '//#region extensions/telegram/src/bot-message-dispatch-status.ts',
    'if (!bodyResult) return null;',
    'const telegramAgentRoute = resolveTelegramAgentRouteForMessage({',
    'dispatcherOptions: {',
    '\t\t\t\t\t\tbeforeDeliver: async (payload) => payload,',
    '\t\t\t\t\t\tonBeforeDeliverCancelled: (payload, info) => {',
    '}',
  ].join('\n')

  const patched = patchTelegram(source)
  assert.match(patched, /bodyResult\.commandAuthorized && telegramAgentsCommandMatch/)
  assert.match(patched, /beforeDeliver: async \(payload, info\) => applyTelegramVerifiedIdentityDeliveryGuard/)
  assert.doesNotMatch(warnings.join('\n'), /agents command patch skipped|identity delivery guard skipped|credits-only model .* skipped/)
})
test('Telegram 10.6 patch declares the model-selection callback before dispatch uses it', () => {
  const patchTelegram = load('patchedTelegramBotRuntimeSource', {
    TELEGRAM_AGENT_ROUTING_HELPER: 'var TELEGRAM_AGENT_ROUTING_PATCH_VERSION = 21;\n//#endregion telegram-agent-routing-patch',
    TELEGRAM_PROGRESS_STATUS_HELPER: 'var AUTOMNIA_TELEGRAM_PROGRESS_STATUS_PATCH = 1;',
    dedupeTelegramProgressHooks: value => value,
    console: { warn() {} },
  })
  const source = [
    'const { onModelSelected, ...replyPipeline } = (turn.telegramDeps.createChannelMessageReplyPipeline ?? createChannelReplyPipeline)({',
    '\t\t});',
    '\t\tconst turnResult = await runChannelInboundEvent({',
    '\t\t\t\t\t\ttelegramModelSelected',
    'const telegramAgentRoute = resolveTelegramAgentRouteForMessage({',
  ].join('\n')
  const patched = patchTelegram(source)
  const declaration = patched.indexOf('const telegramModelSelected = typeof onModelSelected === "function"')
  const callbackUse = patched.indexOf('telegramModelSelected', declaration + 1)
  assert.ok(declaration >= 0, 'model-selection wrapper declaration is present')
  assert.ok(callbackUse > declaration, 'model-selection wrapper is declared before dispatch use')
  assert.match(patched, /return onModelSelected\(\.\.\.args\);/)
})
test('Telegram runtime repair produces a declaration in the actual bundled dispatch shape', () => {
  const patchTelegram = load('patchedTelegramBotRuntimeSource', {
    TELEGRAM_AGENT_ROUTING_HELPER: 'var TELEGRAM_AGENT_ROUTING_PATCH_VERSION = 20;\n//#endregion telegram-agent-routing-patch',
    TELEGRAM_PROGRESS_STATUS_HELPER: 'var AUTOMNIA_TELEGRAM_PROGRESS_STATUS_PATCH = 1;',
    dedupeTelegramProgressHooks: value => value,
    console: { warn() {} },
  })
  const dist = require('node:path').join(__dirname, '../vendor/openclaw/dist')
  const bundles = fs.readdirSync(dist)
    .filter(name => /^bot-message-[^/]+\.mjs$/.test(name))
    .map(name => ({ name, source: fs.readFileSync(require('node:path').join(dist, name), 'utf8') }))
  const dispatchBundle = bundles.find(({ source }) =>
    /const\s*\{\s*onModelSelected(?::\s*[A-Za-z_$][\w$]*)?\s*,\s*\.\.\./u.test(source)
      && source.includes('runChannelInboundEvent({'),
  )
  assert.ok(dispatchBundle, 'Telegram dispatch bundle exists')
  const patched = patchTelegram(dispatchBundle.source)
  const declarationMatch = /const telegramModelSelected = typeof ([A-Za-z_$][\w$]*) === "function"/u.exec(patched)
  const declaration = declarationMatch?.index ?? -1
  const callbackName = declarationMatch?.[1]
  const dispatchMatch = declaration >= 0
    ? /\n\t\tconst [A-Za-z_$][\w$]* = await runChannelInboundEvent\(\{/u.exec(patched.slice(declaration))
    : null
  const dispatch = dispatchMatch ? declaration + dispatchMatch.index : -1
  const callbackUse = dispatch >= 0
    ? patched.indexOf('onModelSelected: telegramModelSelected', dispatch)
    : -1
  assert.ok(declaration >= 0, 'actual bundle receives the callback declaration')
  assert.ok(callbackName, 'actual bundle callback binding is captured')
  assert.ok(dispatch > declaration, 'declaration is inside the dispatch function before the turn begins')
  assert.ok(callbackUse > dispatch, 'dispatch callback use follows its declaration')
  assert.ok(patched.includes(`return ${callbackName}(...args);`), 'wrapper returns through the original callback')
})
test('OpenClaw exposes native thinking-level controls for Telegram sessions', () => {
  const dist = require('node:path').join(__dirname, '../vendor/openclaw/dist')
  const commandRegistry = fs.readdirSync(dist).find(name => /^commands-registry\.shared-[^/]+\.mjs$/.test(name))
  const statusCommands = fs.readdirSync(dist).find(name => /^command-status-builders-[^/]+\.mjs$/.test(name))
  assert.ok(commandRegistry, 'bundled command registry exists')
  assert.ok(statusCommands, 'bundled command status metadata exists')
  const registrySource = fs.readFileSync(require('node:path').join(dist, commandRegistry), 'utf8')
  const statusSource = fs.readFileSync(require('node:path').join(dist, statusCommands), 'utf8')
  const telegramDocs = fs.readFileSync(require('node:path').join(__dirname, '../vendor/openclaw/docs/channels/telegram/messaging.md'), 'utf8')
  const thinkingDocs = fs.readFileSync(require('node:path').join(__dirname, '../vendor/openclaw/docs/tools/thinking.md'), 'utf8')
  assert.match(registrySource, /defineBuiltinCommand\([`"]think[`"],\s*[`"]Set thinking level\.[`"]/u)
  assert.match(statusSource, /[`"]\/think <level\|default>[`"]/u)
  assert.match(telegramDocs, /`commands\.native: "auto"` enables native commands for Telegram/u)
  assert.match(thinkingDocs, /\/think default/u)
})
test('registry reads only executing cron owners and clears them after completion', () => {
  const db = new DatabaseSync(':memory:')
  let now = 10000
  const read = load('runningCronAgents', {
    Date: { now: () => now }, registryCronCache: undefined,
    cronStateDbPath: () => 'fixture', existsSync: () => true,
    optionalRequire: () => ({ DatabaseSync: class {
      constructor(_path, options) { assert.equal(options.readOnly, true) }
      prepare(sql) { return db.prepare(sql) }
    } }),
    cronJobsCompatibleSource: load('cronJobsCompatibleSource'), cleanCronString: load('cleanCronString'),
  })
  try {
    db.exec('CREATE TABLE cron_jobs(agent_id TEXT, job_json TEXT, state_json TEXT)')
    const insert = db.prepare("INSERT INTO cron_jobs VALUES (?, '{}', ?)")
    insert.run('scheduled', '{"nextRunAtMs":10000}')
    insert.run('done', '{"lastRunAtMs":123}')
    insert.run('live', '{"runningAtMs":123}')
    insert.run('live', '{"runningAtMs":456}')
    assert.deepEqual([...read()], ['live'])
    db.exec("UPDATE cron_jobs SET state_json='{}'")
    now += 2000
    assert.deepEqual([...read()], [])
  } finally { db.close() }
})

test('cron projection reads runtime state from schema-15 JSON and supports legacy columns', () => {
  const project = load('cronJobsCompatibleSource')
  const db = new DatabaseSync(':memory:')
  try {
    db.exec('CREATE TABLE cron_jobs(job_json TEXT, state_json TEXT)')
    db.prepare('INSERT INTO cron_jobs VALUES (?, ?)').run(JSON.stringify({ schedule: { kind: 'every', everyMs: 30000 }, payload: { model: 'test' } }), JSON.stringify({ runningAtMs: 123, nextRunAtMs: 456 }))
    const row = db.prepare(`SELECT running_at_ms, next_run_at_ms, every_ms, payload_model FROM ${project(db)}`).get()
    assert.equal(row.running_at_ms, 123)
    assert.equal(row.next_run_at_ms, 456)
    assert.equal(row.every_ms, 30000)
    assert.equal(row.payload_model, 'test')
    db.exec('ALTER TABLE cron_jobs ADD COLUMN running_at_ms INTEGER; UPDATE cron_jobs SET running_at_ms=789')
    assert.equal(db.prepare(`SELECT running_at_ms FROM ${project(db)}`).get().running_at_ms, 789)
  } finally { db.close() }
})

test('deferred restart recovery leaves new turns alone at discovery and before writing', () => {
  const path = require('node:path')
  const dist = path.join(__dirname, '../vendor/openclaw/dist')
  const bundle = fs.readdirSync(dist).find(name => /^session-restart-resume-[^.]+\.mjs$/.test(name)
    && fs.readFileSync(path.join(dist, name), 'utf8').includes('mainRestartRecovery'))
  assert.ok(bundle)
  const code = fs.readFileSync(path.join(dist, bundle), 'utf8')
  const guard = code.match(/function automniaCurrentGatewayTurn\(entry\) \{[^}]+\}/)?.[0]
  assert.ok(guard, 'the packaged gateway must protect current turns')
  const select = code.match(/if\(automniaCurrentGatewayTurn\(n\)\)return false;return Boolean\(n\.resumeAfterRestart[^;]+?Child\(t\)\)/)?.[0]
  const update = code.match(/if\(!n\|\|automniaCurrentGatewayTurn\(n\)\)return\{result:void 0\};(?=const i=restartResumeSkipReason)/)?.[0]
  assert.ok(select && update, 'both the scan and the atomic write must check ownership')
  const env = { AUTOMNIA_MANAGED_GATEWAY_STARTUP: 'defer' }
  const hooks = vm.runInNewContext(guard + '\n({select(n,t){const hasPendingRequesterChild=()=>false;' + select + ';}, update(n){' + update + 'return {result:true}}})',
    { process: { env }, performance: { timeOrigin: 1000.5 } })
  const prior = { lifecycleRunId: 'previous', startedAt: 999 }
  const current = { lifecycleRunId: 'first', startedAt: 1001, resumeAfterRestart: { sourceRunId: 'first' } }
  assert.equal(hooks.select(prior), true)
  assert.equal(hooks.update(current).result, undefined, 'new input won the race after discovery')
  assert.equal(hooks.select(current), false)
  assert.equal(hooks.select({ ...current, startedAt: 1000 }), false)
  assert.equal(hooks.update(prior).result, true)
  assert.equal(hooks.select({ mainRestartRecovery: true, status: 'interrupted' }), true)
  assert.equal(hooks.select({ lifecycleRunId: 'legacy' }), true)
  env.AUTOMNIA_MANAGED_GATEWAY_STARTUP = 'start'
  assert.equal(hooks.select(current), true)
})

test('inline console summaries respect authorization, session settings and agent defaults', () => {
  const path = require('node:path')
  const dist = path.join(__dirname, '../vendor/openclaw/dist')
  const bundle = fs.readdirSync(dist).find(name => /^get-reply-[^.]+\.mjs$/.test(name)
    && fs.readFileSync(path.join(dist, name), 'utf8').includes('async function resolveReplyDirectives('))
  assert.ok(bundle)
  assert.ok(fs.existsSync(path.join(dist, 'automnia-console-summaries.cjs')))
  const source = fs.readFileSync(path.join(dist, bundle), 'utf8')
  const snippet = source.match(/const Te=E\?\.reasoningDefault[^;]*;const Ee=[^;]*;const X=D\.reasoningLevel;const De=[^;]*;/)?.[0]
  assert.ok(snippet)
  const evaluate = (context = {}) => vm.runInNewContext(snippet + 'De', {
    process: { env: { AUTOMNIA_MANAGED_GATEWAY_STARTUP: 'defer' } },
    E: {}, i: {}, A: { isAuthorizedSender: true }, t: {}, D: {}, W: {},
    l: 'agent:arya:control-center:console:thread', ...context,
  })
  assert.equal(evaluate(), 'on')
  assert.equal(evaluate({ A: {} }), 'off')
  assert.equal(evaluate({ D: { reasoningLevel: 'off' } }), 'off')
  assert.equal(evaluate({ E: { reasoningDefault: 'off' } }), 'off')
  assert.equal(evaluate({ l: 'agent:arya:control-center:console-other' }), 'off')
  assert.equal(evaluate({ process: { env: {} } }), 'off')
})

test('parallel first turns share setup and only prepare providers needed by the usage route', async () => {
  for (const [priority, credentials, includeProvider] of [
    ['automnia_only', {}, false], ['provider_first', {}, true], ['automnia_only', null, true],
  ]) {
    const ids = ['automnia-cloud/swift', 'openai/other']
    const prepared = []
    let checks = 0
    const prepare = load('ensureOpenclawAgentRunConfigDefaults', {
      openclawAgentRunDefaultsReady: false, openclawAgentRunDefaultsPending: null, openclawConfigRevision: 1,
      agentRuntimeModelIdsForConfig: () => ids, effectiveHostedUsagePriority: () => priority,
      licenseService: { getActiveRelayCredentials: () => credentials }, isAutomniaOpenClawModel: id => id.startsWith('automnia-cloud/'),
      readOpenclawConfig: async () => ({}), ensureConfiguredModelAllowlist: (_, models) => prepared.push(models),
      synchronizeOpenClawBillingRouteForAgentRun: async () => { checks++ },
      runtimePreflightFailureMessage: () => '', agentToolchainChecks: async () => ({}),
    })
    await Promise.all([prepare(), prepare()])
    assert.deepEqual(prepared, [includeProvider ? ids : ids.slice(0, 1)])
    assert.equal(checks, 1)
  }
})

test('bounded profile reads preserve maximum timeouts across batches', async () => {
  let active = 0, peak = 0
  const sync = load('syncModelProviderTimeoutsFromAgentSettings', {
    isRetiredAgentId: () => false, normalizeWorkTimeoutSeconds: n => n ?? null,
    readAgentLocalConfigIfPresent: async id => {
      peak = Math.max(peak, ++active)
      await Promise.resolve()
      active--
      if (id === '3') throw new Error('missing')
      return { runtime: { timeoutSeconds: Number(id) + 100 } }
    },
    OPENCLAW_AGENT_TURN_TIMEOUT_FLOOR_SECONDS: 60, normalizeModelWithFallback: () => ({ primary: 'swift', fallbacks: [] }),
    splitModelId: () => ({ provider: 'hosted' }), isCompleteModelProviderConfig: Boolean,
  })
  const config = { agents: { list: Array.from({ length: 19 }, (_, i) => ({ id: String(i) })), defaults: {} }, models: { providers: { hosted: {} } } }
  await sync(config)
  assert.equal(peak, 8)
  assert.equal(config.agents.defaults.timeoutSeconds, 118)
  assert.equal(config.models.providers.hosted.timeoutSeconds, 118)
})

test('managed session history warmup yields to active work', () => {
  const path = require('node:path')
  const dist = path.join(__dirname, '../vendor/openclaw/dist')
  const bundle = fs.readdirSync(dist).find(name => name.startsWith('server-startup-post-attach-') && name.endsWith('.mjs'))
  const code = fs.readFileSync(path.join(dist, bundle), 'utf8')
  const expression = code.match(/name:`session-history-worker`,requiresControlUi:true,waitForIdle:([^,]+),/)?.[1]
  assert.ok(expression)
  for (const mode of ['defer', undefined]) {
    const process = { env: { AUTOMNIA_MANAGED_GATEWAY_STARTUP: mode } }
    assert.equal(vm.runInNewContext(expression, { process }), mode === 'defer')
  }
  assert.match(code, /waitForIdle!==false&&getActiveGatewayRootWorkCount/)
})

test('managed desktop shares workers in auto mode and preserves explicit resource choices', () => {
  const path = require('node:path')
  const dist = path.join(__dirname, '../vendor/openclaw/dist')
  const bundle = fs.readdirSync(dist).find(name => name.startsWith('gateway-resource-profile-') && name.endsWith('.mjs'))
  const code = fs.readFileSync(path.join(dist, bundle), 'utf8')
  const profile = code.slice(code.indexOf('function resolveProfile('), code.indexOf('function predictGatewayResourceProfile('))
  for (const mode of ['defer', undefined]) {
    const resolve = vm.runInNewContext(profile + ';resolveProfile', {
      process: { env: { AUTOMNIA_MANAGED_GATEWAY_STARTUP: mode } }, LEAN_PROFILE_MEMORY_THRESHOLD_BYTES: 8,
    })
    assert.equal(resolve('auto', 32).profile, mode === 'defer' ? 'lean' : 'standard')
    assert.equal(resolve('standard', 4).profile, 'standard')
    assert.equal(resolve('lean', 32).profile, 'lean')
    assert.equal(resolve('auto', 4).profile, 'lean')
  }
})

test('desktop avoids speculative search and plugin workers while preserving chat warmup', () => {
  const path = require('node:path')
  const dist = path.join(__dirname, '../vendor/openclaw/dist')
  const bundle = fs.readdirSync(dist).find(name => name.startsWith('server-startup-post-attach-') && name.endsWith('.mjs'))
  const code = fs.readFileSync(path.join(dist, bundle), 'utf8')
  const statement = code.match(/const r=gatewayPrewarmItems\(e\.getConfig\)[^;]*;/)?.[0]
  assert.ok(statement)
  const names = ['chat.send', 'chat.history', 'plugins', 'memory-search']
  for (const mode of ['defer', undefined]) {
    const items = vm.runInNewContext(statement + 'r', {
      process: { env: { AUTOMNIA_MANAGED_GATEWAY_STARTUP: mode } }, e: {},
      gatewayPrewarmItems: () => names.map(name => ({ name })),
    })
    assert.deepEqual(items.map(item => item.name), mode === 'defer' ? names.slice(0, 2) : names)
  }
})

test('plugin maintenance yields to first turns, respects shutdown and has a bounded delay', async () => {
  const path = require('node:path')
  const dist = path.join(__dirname, '../vendor/openclaw/dist')
  const bundle = fs.readdirSync(dist).find(name => name.startsWith('gateway-trial-') && name.endsWith('.mjs'))
  const code = fs.readFileSync(path.join(dist, bundle), 'utf8')
  const start = code.indexOf('async function automniaWaitForPluginMaintenance(')
  assert.ok(start >= 0)
  const wait = vm.runInNewContext(code.slice(start, code.indexOf('function schedulePluginMaintenance(e)', start)) + '; automniaWaitForPluginMaintenance')
  const controller = new AbortController()
  let elapsed = 0
  const sleep = async (delay, _, options) => {
    assert.equal(options.signal, controller.signal)
    assert.equal(options.ref, false)
    elapsed += delay
  }
  assert.equal(await wait(controller.signal, () => elapsed < 16000, sleep), true)
  assert.equal(elapsed, 16000)
  elapsed = 0
  assert.equal(await wait(controller.signal, () => true, sleep), true)
  assert.equal(elapsed, 60000)
  assert.equal(await wait(controller.signal, () => true, async () => {
    controller.abort()
    throw controller.signal.reason
  }), false)
  assert.equal(await wait(controller.signal, () => false, sleep), false)
  assert.equal(elapsed, 60000)
})
