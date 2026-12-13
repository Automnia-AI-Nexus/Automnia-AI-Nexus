import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CLAWTALK_CORE_BRIDGE_ROUTING_HELPER,
  TELEGRAM_AGENT_ROUTING_HELPER,
} from '../server/integrations/agentRoutingHelpers'

type RouteParser = (prompt: string, aliases: unknown[]) => { agentId?: string; prompt?: string } | null
type AliasBuilder = (config: unknown, fallbackAgentId: string) => { aliases: unknown[] }
type TelegramRouteResolver = (params: Record<string, unknown>) => {
  changed: boolean
  reason?: string
  confirmation?: string
  commitSelection?: () => void
  rewriteBody?: boolean
  rawBody?: string
  route: { agentId?: string; sessionKey?: string }
}

function routingHarness(source: string, builder: string, parser: string) {
  return new Function(`${source}\nreturn { build: ${builder}, parse: ${parser} };`)() as {
    build: AliasBuilder
    parse: RouteParser
  }
}

const config = {
  agents: {
    list: [
      { id: 'hn-coordinator', identity: { name: 'Sarah Cooper' } },
      { id: 'hn-architect', identity: { name: 'Elena Vasquez' } },
    ],
  },
}

test('channel traffic gates resolve to the server-owned license endpoint', () => {
  const processStub = {
    env: {
      CONTROL_CENTER_AGENT_TURN_STREAM_URL: 'http://127.0.0.1:4050/api/openclaw/agent-turn/stream?source=telegram',
    },
  }
  const clawTalkResolver = new Function(
    'process',
    `${CLAWTALK_CORE_BRIDGE_ROUTING_HELPER}\nreturn resolveAutomniaTrafficGateUrl`,
  )(processStub) as () => string
  const telegramResolver = new Function(
    'process',
    `${TELEGRAM_AGENT_ROUTING_HELPER}\nreturn resolveTelegramTrafficGateUrl`,
  )(processStub) as () => string

  const expected = 'http://127.0.0.1:4050/api/license/traffic-gate'
  assert.equal(clawTalkResolver(), expected)
  assert.equal(telegramResolver(), expected)
})

test('Telegram traffic gate retries transient local failures and prefers the refreshed Control Center token', async () => {
  const calls: Array<{ url: string; authorization?: string }> = []
  let attempts = 0
  const fetchStub = async (url: string, options: { headers?: Record<string, string> }) => {
    attempts += 1
    calls.push({ url, authorization: options.headers?.Authorization })
    if (attempts === 1) throw new Error('ECONNREFUSED')
    return {
      ok: true,
      status: 200,
      json: async () => ({ data: { active: true, messageTrafficAllowed: true } }),
    }
  }
  const immediateTimer = (callback: () => void) => {
    callback()
    return 0
  }
  const statusResolver = new Function(
    'process',
    'fetch',
    'setTimeout',
    'clearTimeout',
    `${TELEGRAM_AGENT_ROUTING_HELPER}\nreturn resolveTelegramTrafficGateStatus`,
  )({
    env: {
      CONTROL_CENTER_AGENT_TURN_STREAM_URL: 'http://127.0.0.1:4050/api/openclaw/agent-turn/stream',
      CONTROL_CENTER_TOKEN: 'fresh-control-center-token',
      CLAWTALK_CONTROL_CENTER_TOKEN: 'stale-parent-token',
    },
  }, fetchStub, immediateTimer, () => undefined) as () => Promise<{ allowed: boolean; transient?: boolean }>

  const result = await statusResolver()
  assert.deepEqual(result, { allowed: true, transient: false })
  assert.equal(attempts, 2)
  assert.deepEqual(calls, [
    {
      url: 'http://127.0.0.1:4050/api/license/traffic-gate',
      authorization: 'Bearer fresh-control-center-token',
    },
    {
      url: 'http://127.0.0.1:4050/api/license/traffic-gate',
      authorization: 'Bearer fresh-control-center-token',
    },
  ])
})

test('Telegram traffic gate bounds an unavailable billed-route check to two short attempts', async () => {
  let attempts = 0
  const timerDelays: number[] = []
  const statusResolver = new Function(
    'process',
    'fetch',
    'setTimeout',
    'clearTimeout',
    `${TELEGRAM_AGENT_ROUTING_HELPER}\nreturn resolveTelegramTrafficGateStatus`,
  )({
    env: { CONTROL_CENTER_AGENT_TURN_STREAM_URL: 'http://127.0.0.1:4050/api/openclaw/agent-turn/stream' },
  }, async () => {
    attempts += 1
    return { ok: false, status: 503, json: async () => ({}) }
  }, (callback: () => void, delay: number) => {
    timerDelays.push(delay)
    callback()
    return 0
  }, () => undefined) as () => Promise<{ allowed: boolean; transient?: boolean; status?: number }>

  const result = await statusResolver()
  assert.deepEqual(result, { allowed: false, transient: true, status: 503 })
  assert.equal(attempts, 2)
  assert.deepEqual(timerDelays, [1200, 100, 1200])
})

test('Telegram recovery delivery retries a transient Telegram send failure', async () => {
  let sends = 0
  const sendRecovery = new Function(
    'withTelegramApiErrorLogging',
    'setTimeout',
    `${TELEGRAM_AGENT_ROUTING_HELPER}\nreturn sendTelegramRecoveryMessage`,
  )(
    async (params: { fn: () => Promise<void> }) => params.fn(),
    (callback: () => void) => {
      callback()
      return 0
    },
  ) as (params: Record<string, unknown>) => Promise<boolean>

  const delivered = await sendRecovery({
    bot: {
      api: {
        sendMessage: async () => {
          sends += 1
          if (sends === 1) throw new Error('temporary Telegram transport failure')
        },
      },
    },
    runtime: {},
    chatId: 'end-user-chat',
    messageId: 1,
    text: 'Automnia is still starting. Please try again in a moment.',
  })

  assert.equal(delivered, true)
  assert.equal(sends, 2)
})

test('Telegram routes slash and at commands with compact names and compact agent ids', () => {
  const harness = routingHarness(
    TELEGRAM_AGENT_ROUTING_HELPER,
    'buildTelegramAgentAliases',
    'parseTelegramAgentRoutePrefix',
  )
  const aliases = harness.build(config, 'hn-coordinator').aliases

  assert.deepEqual(harness.parse('/SarahCooper: status', aliases), {
    mode: '/',
    alias: 'SarahCooper',
    agentId: 'hn-coordinator',
    prompt: 'status',
  })
  assert.deepEqual(harness.parse('@hnarchitect draft the plan', aliases), {
    mode: '@',
    alias: 'hnarchitect',
    agentId: 'hn-architect',
    prompt: 'draft the plan',
  })
  assert.deepEqual(harness.parse('\\SarahCooper: status', aliases), {
    mode: '/',
    alias: 'SarahCooper',
    agentId: 'hn-coordinator',
    prompt: 'status',
  })
})

test('Telegram singular /agent switch alias routes OpenAI agent names persistently', () => {
  const resolveIntent = new Function(
    `${TELEGRAM_AGENT_ROUTING_HELPER}\nreturn resolveTelegramAgentRouteIntent;`,
  )() as (prompt: string, config: Record<string, unknown>, fallbackAgentId: string) => {
    kind: string
    parsed?: { mode: string; alias: string; agentId: string; prompt: string }
  }
  const openAiConfig = {
    agents: {
      defaults: { model: { primary: 'openai/gpt-6-luna' } },
      list: [
        { id: 'hn-coordinator', identity: { name: 'Sarah Cooper' }, model: { primary: 'openai/gpt-6-luna' } },
        { id: 'hn-architect', identity: { name: 'Elena Vasquez' }, model: { primary: 'openai/gpt-6-sol' } },
      ],
    },
  }

  const intent = resolveIntent('/agent@AutomniaBot Elena Vasquez draft a short summary', openAiConfig, 'hn-coordinator')
  assert.equal(intent.kind, 'route')
  assert.deepEqual(intent.parsed, {
    mode: '/',
    alias: 'Elena Vasquez',
    agentId: 'hn-architect',
    prompt: 'draft a short summary',
  })
  assert.equal(resolveIntent('/agent reset', openAiConfig, 'hn-coordinator').kind, 'reset')
})

test('Telegram slash routing remains sticky while at-routing is a one-shot override', () => {
  const routeResolver = new Function(`
    function normalizeAccountId(value) { return String(value || 'default') }
    function normalizeLowercaseStringOrEmpty(value) { return String(value || '').trim().toLowerCase() }
    function resolveAgentConfig(config, agentId) {
      return (config.agents?.list || []).find((agent) => agent.id === agentId) || {}
    }
    ${TELEGRAM_AGENT_ROUTING_HELPER}
    return resolveTelegramAgentRouteForMessage
  `)() as TelegramRouteResolver

  const routingConfig = {
    agents: {
      defaults: { model: { primary: 'openai/gpt-5.5' } },
      list: [
        { id: 'hn-coordinator', identity: { name: 'Sarah Cooper', role: 'Coordinator' } },
        { id: 'hn-architect', identity: { name: 'Elena Vasquez', role: 'Architect' } },
        { id: 'hn-crypto-lead', identity: { name: 'Marcus Chen', role: 'Lead Alpha Hunter' }, model: { primary: 'openai/gpt-5.5' } },
      ],
    },
    session: { dmScope: 'per-channel-peer' },
  }
  const base = {
    cfg: routingConfig,
    route: { agentId: 'hn-coordinator' },
    accountId: 'default',
    chatId: '8808849437',
    senderId: '8808849437',
    isGroup: false,
  }
  const routeState = globalThis as typeof globalThis & { __openclawTelegramAgentRoutes?: unknown }
  delete routeState.__openclawTelegramAgentRoutes
  try {
    const selected = routeResolver({ ...base, rawBody: '/Marcus status', bodyText: '/Marcus status' })
    assert.equal(selected.reason, 'sticky')
    assert.equal(selected.route.agentId, 'hn-crypto-lead')
    assert.equal(selected.route.sessionKey, 'agent:hn-crypto-lead:telegram:direct:8808849437')

    const stickyFollowUp = routeResolver({ ...base, rawBody: 'who are you?', bodyText: 'who are you?' })
    assert.equal(stickyFollowUp.reason, 'sticky')
    assert.equal(stickyFollowUp.route.agentId, 'hn-crypto-lead')

    const oneShot = routeResolver({ ...base, rawBody: '@Elena who are you?', bodyText: '@Elena who are you?' })
    assert.equal(oneShot.reason, 'sticky')
    assert.equal(oneShot.route.agentId, 'hn-architect')
    assert.equal(oneShot.route.sessionKey, 'agent:hn-architect:telegram:direct:8808849437')

    const stickyAfterMention = routeResolver({ ...base, rawBody: 'continue', bodyText: 'continue' })
    assert.equal(stickyAfterMention.reason, 'sticky')
    assert.equal(stickyAfterMention.route.agentId, 'hn-architect')

    // The resolver builds its aliases from the config supplied for each
    // message. This mirrors a newly recruited agent becoming available to a
    // running Gateway without hard-coding a roster in the channel patch.
    const futureAgentConfig = {
      ...routingConfig,
      agents: {
        ...routingConfig.agents,
        list: [
          ...routingConfig.agents.list,
          { id: 'research-nova', identity: { name: 'Nova Research', role: 'Research Analyst' }, model: { primary: 'openai/gpt-5.5' } },
        ],
      },
    }
    const futureSticky = routeResolver({ ...base, cfg: futureAgentConfig, rawBody: '\\NovaResearch status', bodyText: '\\NovaResearch status' })
    assert.equal(futureSticky.reason, 'sticky')
    assert.equal(futureSticky.route.agentId, 'research-nova')

    const futureOneShot = routeResolver({ ...base, cfg: futureAgentConfig, rawBody: '@research-nova who are you?', bodyText: '@research-nova who are you?' })
    assert.equal(futureOneShot.reason, 'sticky')
    assert.equal(futureOneShot.route.agentId, 'research-nova')
  } finally {
    delete routeState.__openclawTelegramAgentRoutes
  }
})

test('a Telegram switch commits only after admission and keeps named accounts separate', () => {
  const resolve = new Function(
    'globalThis',
    'process',
    'normalizeAccountId',
    `${TELEGRAM_AGENT_ROUTING_HELPER}\nreturn resolveTelegramAgentRouteForMessage;`,
  )({}, { env: {} }, String) as TelegramRouteResolver
  const cfg = { agents: { entries: { 'hn-architect': { name: 'Elena Vasquez' }, 'hn-crypto-lead': { name: 'Marcus Chen' } } } }
  const base = { cfg, route: { agentId: 'hn-architect' }, chatId: '123', isGroup: false, deferPersistence: true }
  const message = (accountId: string, rawBody: string) => resolve({ ...base, accountId, rawBody, bodyText: rawBody })

  const pending = message('default', '/Marcus')
  assert.equal(pending.confirmation, 'Telegram agent selected: Marcus Chen (hn-crypto-lead).')
  assert.equal(message('default', 'next question').route.agentId, 'hn-architect')
  assert.ok(pending.commitSelection)
  pending.commitSelection()
  const followUp = message('default', 'next question')
  assert.equal(followUp.route.agentId, 'hn-crypto-lead')
  assert.equal(followUp.rewriteBody, undefined)
  assert.equal(message('marcus', 'next question').route.agentId, 'hn-architect')

  const withPrompt = message('marcus', '/Marcus status report')
  assert.equal(withPrompt.confirmation, '')
  assert.equal(withPrompt.rewriteBody, true)
  assert.equal(withPrompt.rawBody, 'status report')

  const reset = message('default', '/default')
  assert.equal(reset.confirmation, 'Telegram agent reset to Elena Vasquez (hn-architect).')
  assert.ok(reset.commitSelection)
  reset.commitSelection()
  assert.equal(message('default', 'next question').route.agentId, 'hn-architect')
})

test('Telegram sticky agent selections survive a Gateway restart through the state file', () => {
  const files = new Map<string, string>()
  const fakeFs = {
    readFileSync(path: string) {
      const value = files.get(path)
      if (value === undefined) throw new Error('ENOENT')
      return value
    },
    mkdirSync() {},
    writeFileSync(path: string, value: string) {
      files.set(path, value)
    },
    renameSync(from: string, to: string) {
      const value = files.get(from)
      if (value === undefined) throw new Error('missing temp file')
      files.set(to, value)
      files.delete(from)
    },
  }
  const fakeProcess = {
    env: { OPENCLAW_STATE_DIR: 'C:\\automnia-state' },
    pid: 1234,
    getBuiltinModule(name: string) {
      if (name === 'node:fs') return fakeFs
      if (name === 'node:path') return {
        join: (...parts: string[]) => parts.join('\\'),
        dirname: (value: string) => value.slice(0, value.lastIndexOf('\\')),
      }
      return undefined
    },
  }
  const routeResolver = new Function(
    'process',
    `
      function normalizeAccountId(value) { return String(value || 'default') }
      function normalizeLowercaseStringOrEmpty(value) { return String(value || '').trim().toLowerCase() }
      function resolveAgentConfig(config, agentId) {
        return (config.agents?.list || []).find((agent) => agent.id === agentId) || {}
      }
      ${TELEGRAM_AGENT_ROUTING_HELPER}
      return resolveTelegramAgentRouteForMessage
    `,
  )(fakeProcess) as TelegramRouteResolver

  const routingConfig = {
    agents: {
      list: [
        { id: 'hn-coordinator', identity: { name: 'Sarah Cooper' } },
        { id: 'hn-architect', identity: { name: 'Elena Vasquez' } },
      ],
    },
  }
  const base = {
    cfg: routingConfig,
    route: { agentId: 'hn-coordinator' },
    accountId: 'default',
    chatId: 'persisted-chat',
    senderId: 'persisted-chat',
    isGroup: false,
  }
  const routeState = globalThis as typeof globalThis & { __openclawTelegramAgentRoutes?: unknown }
  delete routeState.__openclawTelegramAgentRoutes
  try {
    const selected = routeResolver({ ...base, rawBody: '/Elena status', bodyText: '/Elena status' })
    assert.equal(selected.route.agentId, 'hn-architect')
    assert.match(files.get('C:\\automnia-state\\telegram-agent-routes.json') || '', /hn-architect/)

    delete routeState.__openclawTelegramAgentRoutes
    const afterRestart = routeResolver({ ...base, rawBody: 'continue', bodyText: 'continue' })
    assert.equal(afterRestart.reason, 'sticky')
    assert.equal(afterRestart.route.agentId, 'hn-architect')
  } finally {
    delete routeState.__openclawTelegramAgentRoutes
  }
})

test('Telegram native /agents lists configured agents and persists a per-chat selection', () => {
  const commandResolver = new Function(`
    function normalizeAccountId(value) { return String(value || 'default') }
    function normalizeLowercaseStringOrEmpty(value) { return String(value || '').trim().toLowerCase() }
    function resolveAgentConfig(config, agentId) {
      return (config.agents?.list || []).find((agent) => agent.id === agentId) || {}
    }
    ${TELEGRAM_AGENT_ROUTING_HELPER}
    return resolveTelegramAgentsCommandResponse
  `)() as (params: Record<string, unknown>) => string

  const routeState = globalThis as typeof globalThis & { __openclawTelegramAgentRoutes?: unknown }
  delete routeState.__openclawTelegramAgentRoutes
  const routingConfig = {
    agents: {
      defaults: { model: { primary: 'openai/gpt-5.5' } },
      list: [
        { id: 'hn-coordinator', identity: { name: 'Sarah Cooper', role: 'Coordinator' } },
        { id: 'hn-architect', identity: { name: 'Elena Vasquez', role: 'Architect' }, model: { primary: 'openai/gpt-5.5' } },
      ],
    },
  }
  const base = {
    cfg: routingConfig,
    accountId: 'default',
    chatId: 'telegram-chat-1',
    resolvedThreadId: undefined,
    dmThreadId: undefined,
    isGroup: false,
    routeAgentId: 'hn-coordinator',
  }
  try {
    const listed = commandResolver({ ...base, rawText: '' })
    assert.match(listed, /Sarah Cooper — hn-coordinator/)
    assert.match(listed, /Elena Vasquez — hn-architect/)
    assert.match(listed, /Active: hn-coordinator/)

    const selected = commandResolver({ ...base, rawText: 'ElenaVasquez' })
    assert.match(selected, /Telegram agent selected: Elena Vasquez \(hn-architect\)/)

    const afterSelection = commandResolver({ ...base, rawText: '' })
    assert.match(afterSelection, /Active: hn-architect/)
    assert.match(afterSelection, /✓ Elena Vasquez — hn-architect/)

    const reset = commandResolver({ ...base, rawText: 'reset' })
    assert.match(reset, /Telegram agent reset/)
    const afterReset = commandResolver({ ...base, rawText: '' })
    assert.match(afterReset, /Active: hn-coordinator/)
  } finally {
    delete routeState.__openclawTelegramAgentRoutes
  }
})

test('Telegram agent roster prefers the current entries map when legacy list is empty', () => {
  const commandResolver = new Function(`
    function normalizeAccountId(value) { return String(value || 'default') }
    function normalizeLowercaseStringOrEmpty(value) { return String(value || '').trim().toLowerCase() }
    ${TELEGRAM_AGENT_ROUTING_HELPER}
    return resolveTelegramAgentsCommandResponse
  `)() as (params: Record<string, unknown>) => string

  const routeState = globalThis as typeof globalThis & { __openclawTelegramAgentRoutes?: unknown }
  delete routeState.__openclawTelegramAgentRoutes
  try {
    const listed = commandResolver({
      cfg: {
        agents: {
          entries: {
            'finance-tax-strategist': { identity: { name: 'Tax Strategist', role: 'Tax planning' } },
            'hn-architect': { name: 'Architect', identity: { role: 'Systems design' } },
          },
          list: [],
        },
      },
      accountId: 'default',
      chatId: 'entries-chat',
      isGroup: false,
      routeAgentId: 'finance-tax-strategist',
      rawText: 'list',
    })

    assert.match(listed, /Tax Strategist — finance-tax-strategist/)
    assert.match(listed, /Architect — hn-architect/)
    assert.doesNotMatch(listed, /No configured agents were found/)
  } finally {
    delete routeState.__openclawTelegramAgentRoutes
  }
})

test('Telegram identity replies are verified against the selected agent profile before delivery', () => {
  const guard = new Function(`
    function normalizeAccountId(value) { return String(value || 'default') }
    function normalizeLowercaseStringOrEmpty(value) { return String(value || '').trim().toLowerCase() }
    function resolveAgentConfig(config, agentId) {
      return (config.agents?.list || []).find((agent) => agent.id === agentId) || {}
    }
    ${TELEGRAM_AGENT_ROUTING_HELPER}
    return applyTelegramVerifiedIdentityDeliveryGuard
  `)() as (params: Record<string, unknown>) => { text?: string }

  const guarded = guard({
    payload: { text: 'I am Codex, your coding assistant.' },
    info: { kind: 'final' },
    prompt: 'who are you?',
    agentId: 'hn-crypto-lead',
    config: {
      agents: {
        list: [{
          id: 'hn-crypto-lead',
          identity: { name: 'Marcus Chen', role: 'Lead Alpha Hunter' },
          model: { primary: 'openai/gpt-5.5' },
        }],
      },
    },
  })

  assert.equal(guarded.text, 'I am Marcus Chen, Lead Alpha Hunter (agent id: hn-crypto-lead). I am the Automnia agent selected for this Telegram message.')
})

test('Telegram model callbacks allow only Swift and Balanced for Starter runtime config', () => {
  const selectionAllowed = new Function(`
    ${TELEGRAM_AGENT_ROUTING_HELPER}
    return telegramCreditsOnlyModelSelectionAllowed
  `)() as (config: unknown, callback: unknown) => boolean

  const starterConfig = { env: { vars: { AUTOMNIA_CREDITS_ONLY: '1' } } }
  assert.equal(selectionAllowed(starterConfig, { type: 'select', provider: 'automnia-cloud', model: 'gemini-3.8-flash' }), true)
  assert.equal(selectionAllowed(starterConfig, { type: 'select', provider: 'automnia-cloud', model: 'gemini-4-hydrogen' }), true)
  assert.equal(selectionAllowed(starterConfig, { type: 'select', provider: 'automnia-cloud', model: 'gemini-3.7-flash' }), false)
  assert.equal(selectionAllowed(starterConfig, { type: 'select', provider: 'automnia-cloud', model: 'gemini-4-argon' }), false)
  assert.equal(selectionAllowed(starterConfig, { type: 'select', provider: 'automnia-cloud', model: 'gemini-4-carbon' }), false)
  assert.equal(selectionAllowed(starterConfig, { type: 'select', provider: 'google', model: 'gemini-2.5-pro' }), false)
  assert.equal(selectionAllowed(starterConfig, { type: 'select', provider: 'openai', model: 'gpt-5.5' }), false)
  assert.equal(selectionAllowed({}, { type: 'select', provider: 'google', model: 'gemini-2.5-pro' }), true)
})

test('Telegram model menus expose Pro and Frontier for eligible hosted routes and never for Starter', () => {
  const billingModelData = new Function(`
    ${TELEGRAM_AGENT_ROUTING_HELPER}
    return telegramBillingModelData
  `)() as (config: unknown, data: { byProvider: Map<string, Set<string>>; providers: string[] }) => {
    byProvider: Map<string, Set<string>>
    providers: string[]
  }

  const eligible = billingModelData(
    { env: { vars: { AUTOMNIA_FRONTIER_ALLOWED: '1' } } },
    { byProvider: new Map([['automnia-cloud', new Set(['gemini-3.8-flash'])]]), providers: ['automnia-cloud'] },
  )
  assert.equal(eligible.byProvider.get('automnia-cloud')?.has('gemini-4-argon'), false)
  assert.equal(eligible.byProvider.get('automnia-cloud')?.has('gemini-4-neon'), true)
  assert.equal(eligible.byProvider.get('automnia-cloud')?.has('gemini-4-carbon'), true)
  assert.equal(eligible.byProvider.get('automnia-cloud')?.has('gemini-4-hydrogen'), true)
  assert.equal(eligible.byProvider.get('automnia-cloud')?.has('gemini-3.8-flash'), true)

  const starter = billingModelData(
    { env: { vars: { AUTOMNIA_CREDITS_ONLY: '1', AUTOMNIA_FRONTIER_ALLOWED: '1' } } },
    { byProvider: new Map([['google', new Set(['gemini-2.5-pro'])]]), providers: ['google'] },
  )
  assert.equal(starter.byProvider.get('automnia-cloud')?.has('gemini-4-argon'), false)
  assert.equal(starter.byProvider.get('automnia-cloud')?.has('gemini-4-neon'), false)
  assert.equal(starter.byProvider.get('automnia-cloud')?.has('gemini-4-carbon'), false)
})

test('Telegram model menus include the active agent primary and configured fallbacks', () => {
  const billingModelData = new Function(`
    ${TELEGRAM_AGENT_ROUTING_HELPER}
    return telegramBillingModelData
  `)() as (config: unknown, data: { byProvider: Map<string, Set<string>>; providers: string[]; modelNames: Map<string, string>; modelCatalog: unknown[] }, agentId: string) => {
    byProvider: Map<string, Set<string>>
    providers: string[]
    modelNames?: Map<string, string>
  }
  const stacks: Record<string, string[]> = {
    'hn-architect': ['openai/gpt-6-luna', 'openai/gpt-6-sol'],
    'hn-coordinator': ['automnia-cloud/gemini-4-hydrogen', 'automnia-cloud/gemini-3.8-flash'],
    'hn-crypto-lead': ['openai/gpt-5.6-luna', 'openai/gpt-5.6-terra'],
    'ryan-sands': ['openai/gpt-6-luna', 'automnia-cloud/gemini-3.8-flash'],
    openclaw: ['openai/gpt-6-luna', 'openai/gpt-6.2-astra'],
    'finance-tax-strategist': ['openai/gpt-6-luna', 'automnia-cloud/gemini-3.8-flash'],
  }
  const configuredAgents = Object.fromEntries(Object.entries(stacks).map(([id, refs]) => [id, {
    model: { primary: refs[0], fallbacks: refs.slice(1) },
  }]))
  const providerModels: Record<string, Array<{ id: string; name: string }>> = {}
  for (const ref of Object.values(stacks).flat()) {
    const [provider, id] = ref.split('/')
    const models = providerModels[provider] || []
    if (!models.some((entry) => entry.id === id)) models.push({ id, name: id === 'gpt-6-sol' ? 'GPT 6 Sol' : id })
    providerModels[provider] = models
  }
  const config = {
    env: { vars: {} },
    agents: {
      entries: configuredAgents,
      defaults: { models: {} },
    },
    models: {
      providers: Object.fromEntries(Object.entries(providerModels).map(([provider, models]) => [provider, { models }])),
    },
  }
  for (const [agentId, refs] of Object.entries(stacks)) {
    const result = billingModelData(config, {
      byProvider: new Map(),
      providers: [],
      modelNames: new Map(),
      modelCatalog: [],
    }, agentId)
    for (const ref of refs) {
      const [provider, model] = ref.split('/')
      assert.equal(result.byProvider.get(provider)?.has(model), true, `${agentId} should expose ${ref}`)
    }
  }
  const result = billingModelData(config, {
    byProvider: new Map(),
    providers: [],
    modelNames: new Map(),
    modelCatalog: [],
  }, 'hn-architect')
  assert.equal(result.modelNames?.get('openai/gpt-6-sol'), 'GPT 6 Sol')

  const starter = billingModelData({
    ...config,
    env: { vars: { AUTOMNIA_CREDITS_ONLY: '1' } },
  }, {
    byProvider: new Map([['openai', new Set(['gpt-6-luna'])]]),
    providers: ['openai'],
    modelNames: new Map(),
    modelCatalog: [{ provider: 'openai', id: 'gpt-6-luna' }],
  }, 'hn-architect')
  assert.deepEqual(starter.providers, ['automnia-cloud'])
  assert.equal(starter.byProvider.has('openai'), false)
})

test('Telegram Automnia model detection does not leak a regex flag as a variable', () => {
  const isAutomniaCreditsModel = new Function(`
    ${TELEGRAM_AGENT_ROUTING_HELPER}
    return isTelegramAutomniaCreditsModel
  `)() as (value: unknown) => boolean

  assert.equal(isAutomniaCreditsModel('automnia-cloud/gemini-4-hydrogen'), true)
  assert.equal(isAutomniaCreditsModel('openai/gpt-5.5'), false)
})

test('Telegram model menus expose only Swift and Balanced for Starter runtime config', () => {
  const restrictModelData = new Function(`
    ${TELEGRAM_AGENT_ROUTING_HELPER}
    return telegramCreditsOnlyModelData
  `)() as (config: unknown, data: { byProvider: Map<string, Set<string>>; providers: string[] }) => {
    byProvider: Map<string, Set<string>>
    providers: string[]
  }

  const restricted = restrictModelData(
    { env: { vars: { AUTOMNIA_CREDITS_ONLY: '1' } } },
    { byProvider: new Map([['google', new Set(['gemini-2.5-pro'])]]), providers: ['google'] },
  )
  assert.deepEqual(restricted.providers, ['automnia-cloud'])
  assert.deepEqual(Array.from(restricted.byProvider.get('automnia-cloud') || []), [
    'gemini-3.8-flash',
    'gemini-4-hydrogen',
  ])
})

test('Telegram saved Automnia routes use the new tier labels', () => {
  const labelForModel = new Function(`
    ${TELEGRAM_AGENT_ROUTING_HELPER}
    return telegramAutomniaModelLabel
  `)() as (modelId: string) => string

  assert.equal(labelForModel('automnia-cloud/gemini-3.8-flash'), 'Automnia Swift')
  assert.equal(labelForModel('automnia-cloud/gemini-4-hydrogen'), 'Automnia Balanced')
  assert.equal(labelForModel('automnia-cloud/gemini-4-neon'), 'Automnia Pro')
  assert.equal(labelForModel('automnia-cloud/gemini-4-argon'), 'Automnia Balanced')
  assert.equal(labelForModel('automnia-cloud/gemini-4-carbon'), 'Automnia Frontier')
})

test('Telegram route construction is self-contained in the injected runtime bundle', () => {
  const routeBuilder = new Function(`
    function normalizeAccountId(value) { return String(value || 'default') }
    function resolveAgentConfig() { return {} }
    function normalizeLowercaseStringOrEmpty(value) { return String(value || '').trim().toLowerCase() }
    ${TELEGRAM_AGENT_ROUTING_HELPER}
    return buildTelegramRouteForAgent
  `)() as (params: Record<string, unknown>, agentId: string, options?: Record<string, unknown>) => Record<string, unknown>

  const route = routeBuilder({
    isGroup: false,
    chatId: '12345',
    senderId: '12345',
    accountId: 'default',
    cfg: { session: {} },
    route: { agentId: 'hn-coordinator' },
  }, 'hn-architect')

  assert.equal(route.agentId, 'hn-architect')
  assert.equal(route.sessionKey, 'agent:hn-architect:main')
})

test('Telegram route construction retains direct-message peer scope without external bundle helpers', () => {
  const routeBuilder = new Function(`
    function normalizeAccountId(value) { return String(value || 'default') }
    function resolveAgentConfig() { return {} }
    function normalizeLowercaseStringOrEmpty(value) { return String(value || '').trim().toLowerCase() }
    ${TELEGRAM_AGENT_ROUTING_HELPER}
    return buildTelegramRouteForAgent
  `)() as (params: Record<string, unknown>, agentId: string, options?: Record<string, unknown>) => Record<string, unknown>

  const route = routeBuilder({
    isGroup: false,
    chatId: '12345',
    senderId: '67890',
    accountId: 'default',
    cfg: { session: { dmScope: 'per-channel-peer' } },
    route: { agentId: 'hn-coordinator' },
  }, 'hn-architect')

  assert.equal(route.sessionKey, 'agent:hn-architect:telegram:direct:67890')
})

test('ClawTalk routes slash and at commands with the same compact aliases', () => {
  const harness = routingHarness(
    CLAWTALK_CORE_BRIDGE_ROUTING_HELPER,
    'buildClawTalkAgentAliases',
    'parseClawTalkRoutePrefix',
  )
  const aliases = harness.build(config, 'hn-coordinator').aliases

  assert.deepEqual(harness.parse('/ElenaVasquez: review this', aliases), {
    mode: '/',
    alias: 'ElenaVasquez',
    agentId: 'hn-architect',
    prompt: 'review this',
  })
  assert.deepEqual(harness.parse('@architect answer this once', aliases), {
    mode: '@',
    alias: 'architect',
    agentId: 'hn-architect',
    prompt: 'answer this once',
  })
})

test('Telegram injects current Automnia identity once for standard and credits models', () => {
  const route = new Function(TELEGRAM_AGENT_ROUTING_HELPER + '\nreturn withTelegramAgentRouteContext')()
  for (const primary of ['google/gemini-test', 'automnia-cloud/gemini-4-neon']) {
    const agent = { id: 'hn-test', identity: { name: 'Dana', role: 'Developer' }, model: { primary } }
    const params = { config: { agents: { list: [agent] } }, agentId: agent.id, prompt: 'Find the fault.' }
    const prompt = route(params)
    assert.match(prompt, /Dana \(agent id: hn-test\)/)
    assert.match(prompt, /Assigned role: Developer/)
    assert.match(prompt, /modified OpenClaw backend/)
    assert.match(prompt, /retest the original case/)
    assert.ok(prompt.endsWith('\n\nFind the fault.'))
    assert.equal(route({ ...params, prompt }), prompt)
    if (primary.includes('automnia-cloud')) assert.match(prompt, /compact identity .*:\nYou are/)
  }
})
