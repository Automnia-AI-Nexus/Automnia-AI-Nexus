import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { ScriptTarget, transpileModule } from 'typescript'
import { hasTelegramRuntimeRepairShape, telegramRuntimeRepairFiles } from '../server/services/plugins/telegramRuntimeRepairFiles'
import {
  TELEGRAM_AGENT_ROUTING_HELPER,
  TELEGRAM_PROGRESS_STATUS_HELPER,
  dedupeTelegramProgressHooks,
} from '../server/integrations/agentRoutingHelpers'

const workspace = process.cwd()
const controlPlane = fs.readFileSync(path.join(workspace, 'server', 'controlPlane.ts'), 'utf8')
const distRoot = path.join(workspace, 'vendor', 'openclaw', 'dist')
const rawBotMessageBundle = fs.readdirSync(distRoot)
  .filter((entry) => /^bot-message-[^.]+\.mjs$/.test(entry))
  .map((entry) => fs.readFileSync(path.join(distRoot, entry), 'utf8'))
  .find((source) => source.includes('const buildTelegramMessageContext = async') && source.includes('function resolveTelegramInboundBody')) || ''
const telegramCommandBundle = fs.readdirSync(distRoot)
  .filter((entry) => entry.startsWith('transport-status-') && entry.endsWith('.mjs'))
  .map((entry) => fs.readFileSync(path.join(distRoot, entry), 'utf8'))
  .find((source) => source.includes('const registerTelegramNativeCommands =') && source.includes('buildPluginTelegramMenuCommands')) || ''
const telegramModelPickerBundle = fs.readdirSync(distRoot)
  .filter((entry) => /^transport-status-[^.]+\.mjs$/.test(entry))
  .map((entry) => fs.readFileSync(path.join(distRoot, entry), 'utf8'))
  .find((source) => source.includes('buildPreparedModelsProviderData(') && source.includes('parseModelCallbackData(')) || ''
const telegramTransformStart = controlPlane.indexOf('function patchedTelegramBotRuntimeSource(source: string) {')
const telegramTransformEnd = controlPlane.indexOf('\nfunction openClawPackageRootCandidates()', telegramTransformStart)
assert.ok(telegramTransformStart >= 0 && telegramTransformEnd > telegramTransformStart, 'Control Center should expose a bounded Telegram runtime patch transformer')
const telegramTransformSource = transpileModule(
  controlPlane.slice(telegramTransformStart, telegramTransformEnd),
  { compilerOptions: { target: ScriptTarget.ES2022 } },
).outputText
const patchTelegramBundle = new Function(
  'TELEGRAM_AGENT_ROUTING_HELPER',
  'TELEGRAM_PROGRESS_STATUS_HELPER',
  'dedupeTelegramProgressHooks',
  `${telegramTransformSource}\nreturn patchedTelegramBotRuntimeSource;`,
)(TELEGRAM_AGENT_ROUTING_HELPER, TELEGRAM_PROGRESS_STATUS_HELPER, dedupeTelegramProgressHooks) as (source: string) => string
function patchBundleWithWarnings(source: string) {
  const warnings: string[] = []
  const originalWarn = console.warn
  console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(' '))
  try {
    return { source: patchTelegramBundle(source), warnings }
  } finally {
    console.warn = originalWarn
  }
}
const botMessagePatch = patchBundleWithWarnings(rawBotMessageBundle.replace(
  /\n\t\tconst telegramModelSelected = typeof onModelSelected === "function" \? \(\.\.\.args\) => \{[\s\S]*?\n\t\t\} : onModelSelected;/,
  '',
))
const botMessageBundle = botMessagePatch.source
const telegramCommandPatch = patchBundleWithWarnings(telegramCommandBundle)
const patchedTelegramCommandBundle = telegramCommandPatch.source

test('Telegram hosted model menus retire Argon and offer Neon only to eligible accounts', () => {
  const project = new Function(`${TELEGRAM_AGENT_ROUTING_HELPER}\nreturn telegramBillingModelData;`)() as (config: unknown, data: unknown) => { byProvider: Map<string, Set<string>> }
  const input = () => ({ byProvider: new Map([
    ['automnia-cloud', new Set(['gemini-4-argon', 'gemini-4-hydrogen'])],
    ['google', new Set(['gemini-4-argon'])],
  ]), providers: ['automnia-cloud', 'google'] })
  const eligible = project({ env: { vars: { AUTOMNIA_FRONTIER_ALLOWED: '1' } } }, input())
  assert.equal(eligible.byProvider.get('automnia-cloud')?.has('gemini-4-argon'), false)
  assert.equal(eligible.byProvider.get('automnia-cloud')?.has('gemini-4-neon'), true)
  assert.equal(eligible.byProvider.get('google')?.has('gemini-4-argon'), true)
  const ordinary = project({ env: { vars: {} } }, input())
  assert.equal(ordinary.byProvider.get('automnia-cloud')?.has('gemini-4-argon'), false)
  assert.equal(ordinary.byProvider.get('automnia-cloud')?.has('gemini-4-neon'), false)
  const starter = project({ env: { vars: { AUTOMNIA_CREDITS_ONLY: '1' } } }, input())
  assert.deepEqual([...starter.byProvider.get('automnia-cloud') || []], ['gemini-3.8-flash'])
})

test('Telegram model picker patch applies the routed agent model stack', () => {
  assert.ok(telegramModelPickerBundle, 'Telegram model picker bundle exists')
  const patched = patchBundleWithWarnings(telegramModelPickerBundle).source
  assert.match(patched, /modelData: telegramBillingModelData\(([\w$]+), await buildPreparedModelsProviderData\(\1, e\.agentId, \{ sessionEntry: e\.sessionEntry \}\), e\.agentId\)/)
  assert.equal(patchTelegramBundle(patched), patched)
})

test('Telegram runtime repair targets OpenClaw split message and ingress bundles', () => {
  assert.match(controlPlane, /telegramRuntimeRepairFiles\(root \|\| ''\)/)
  const rootSelector = controlPlane.slice(controlPlane.indexOf('function openClawPackageRootCandidates()'), controlPlane.indexOf('\nasync function telegramBotRuntimeFileCandidates()'))
  assert.match(rootSelector, /openClawPackageRootForBin\(openclawBin\)/)
  assert.doesNotMatch(rootSelector, /electronResourcesPath|process\.cwd\(\)|WORKSPACE_ROOT/)
  assert.match(controlPlane, /hasMessageRoutingShape/)
  assert.match(controlPlane, /hasTelegramRuntimeRepairShape\(source\)/)
  assert.match(controlPlane, /TELEGRAM_AGENT_ROUTING_PATCH_VERSION = 28/)
  assert.match(controlPlane, /TELEGRAM_PROGRESS_STATUS_HELPER/)
  assert.match(controlPlane, /bot-message-dispatch-turn\.ts/)
  assert.match(controlPlane, /resolveTelegramInboundBody/)
  assert.match(controlPlane, /selectedPluginCommandLoopMatch/)
  assert.match(controlPlane, /turn\.dispatchAdmission = turnResult\.admission/)
  assert.match(controlPlane, /const duplicate = \/duplicate\|already\[-_ \]\?handled\/i/)
  assert.match(controlPlane, /if \(!next\.includes\('turn\.telegramProgressStatus\?\.toolStart\(toolName\);'\)\)/)
  assert.match(controlPlane, /dedupeTelegramProgressHooks\(next\)/)
  assert.match(controlPlane, /\$\{dispatchTurnAlias\}\.telegramProgressStatus\?\.start\(\);/)
})

test('Telegram runtime repair discovery includes the native command bundle', async () => {
  const activeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'automnia-telegram-runtime-'))
  const distRoot = path.join(activeRoot, 'dist')
  fs.mkdirSync(distRoot)
  for (const name of [
    'bot-message-sample.mjs',
    'transport-status-sample.mjs',
    'telegram-ingress-worker.mjs',
    'unrelated-runtime.mjs',
  ]) {
    fs.writeFileSync(path.join(distRoot, name), '')
  }
  try {
    const files = (await telegramRuntimeRepairFiles(activeRoot)).map((file) => path.basename(file)).sort()
    assert.deepEqual(files, [
      'bot-message-sample.mjs',
      'telegram-ingress-worker.mjs',
      'transport-status-sample.mjs',
    ])
  } finally {
    fs.rmSync(activeRoot, { recursive: true, force: true })
  }
})

test('Telegram runtime repair recognizes the current minified native-command bundle', () => {
  assert.ok(hasTelegramRuntimeRepairShape(rawBotMessageBundle), 'message-routing bundles should remain repairable')
  assert.ok(hasTelegramRuntimeRepairShape(telegramCommandBundle), 'native-command bundles should remain repairable')
  assert.equal(hasTelegramRuntimeRepairShape('const registerTelegramNativeCommands = async () => {};'), false)
})

test('the bundled OpenClaw shape exposes the routing and native-command insertion contracts', () => {
  assert.ok(rawBotMessageBundle.length > 0, 'OpenClaw 2026.12.x should expose a Telegram message-context bundle')
  assert.ok(telegramCommandBundle.length > 0, 'OpenClaw 2026.12.x should expose a Telegram native-command bundle')
  assert.match(botMessageBundle, /const buildTelegramMessageContext = async/)
  assert.match(botMessageBundle, /function resolveTelegramInboundBody/)
  assert.match(botMessageBundle, /previewLifecycle\.finalDelivered/)
  assert.doesNotMatch(botMessageBundle, /No response was generated for this Telegram message\./)
  assert.match(botMessageBundle, /const telegramModelSelected = typeof [\w$]+ === "function"/)
  assert.ok(botMessageBundle.indexOf('const telegramModelSelected =') < botMessageBundle.indexOf('telegramModelSelected\n'))
  assert.match(botMessageBundle, /beforeDeliver: async \(payload, info\) => applyTelegramVerifiedIdentityDeliveryGuard/)
  assert.match(botMessageBundle, /config: [\w$]+\.cfg,[\s\S]*?agentId: [\w$]+\.route\.agentId,[\s\S]*?prompt: [\w$]+\.ctxPayload\.RawBody/)
  assert.match(botMessageBundle, /createAutomniaTelegramProgressStatus/)
  assert.match(botMessageBundle, /telegramProgressStatus\?\.start\(\)/)
  assert.match(botMessageBundle, /telegramProgressStatus\?\.toolStart\(/)
  assert.match(botMessageBundle, /telegramProgressStatus\?\.finalize\(telegramStatusOutcome/)
  assert.match(botMessageBundle, /resolveTelegramAgentRouteForMessage\(\{/)
  assert.match(botMessageBundle, /const automniaAgentRouteIntent = e\.automniaRouteIntent \?\? resolveTelegramAgentRouteIntent\(E\.text, t, p\);/)
  assert.match(botMessageBundle, /const A = isTelegramExplicitAgentRoute\(automniaAgentRouteIntent\) \|\| !O && hasControlCommand\(projectChannelCommandText\(D\), t, \{ botUsername: w \}\);/)
  assert.match(botMessageBundle, /const N = automniaAgentRouteCommand \? void 0 : O \? void 0 : resolveTelegramNativeCommandBody\(\{/)
  assert.match(botMessageBundle, /const P = automniaAgentRouteCommand \? void 0 : b\?\.commandSource \?\?/)
  assert.match(botMessageBundle, /const pe = automniaAgentRouteCommand \|\| b\?\.forceWasMentioned === true \|\|/)
  const inboundResolverStart = botMessageBundle.indexOf('function resolveTelegramInboundBody')
  const inboundResolverEnd = botMessageBundle.indexOf('//#endregion', inboundResolverStart)
  assert.ok(inboundResolverStart >= 0 && inboundResolverEnd > inboundResolverStart)
  const inboundResolverSourceStart = botMessageBundle.lastIndexOf('async function resolveTelegramInboundBody', inboundResolverStart)
  assert.ok(inboundResolverSourceStart >= 0)
  assert.doesNotThrow(() => new Function(botMessageBundle.slice(inboundResolverSourceStart, inboundResolverEnd)))
  assert.match(botMessageBundle, /withTelegramAgentRouteContext\(\{/)
  const earlyRouteIndex = botMessageBundle.indexOf('const automniaTelegramAgentRoute = resolveTelegramAgentRouteForMessage({')
  const targetSessionIndex = botMessageBundle.indexOf('applyTelegramTargetSession({', earlyRouteIndex)
  assert.ok(earlyRouteIndex >= 0 && targetSessionIndex > earlyRouteIndex, 'agent route selection should precede target session resolution')
  assert.match(botMessageBundle, /\.rawBody = applyTelegramAgentRoutedText\([\w$]+\.rawBody/)
  assert.match(botMessageBundle, /\.bodyText = withTelegramAgentRouteContext\(\{ config:/)
  assert.match(patchedTelegramCommandBundle, /\.command\("agents", runAutomniaTelegramAgentsCommand\)/)
  assert.match(patchedTelegramCommandBundle, /\.command\("agent", runAutomniaTelegramAgentsCommand\)/)
  assert.match(patchedTelegramCommandBundle, /AUTOMNIA_TELEGRAM_AGENT_ALIAS_MENU_PATCH/)
  assert.match(patchedTelegramCommandBundle, /command: "agent", description: "List or switch Automnia agents"/)
  assert.doesNotMatch([...botMessagePatch.warnings, ...telegramCommandPatch.warnings].join('\n'), /\[plugins\/telegram\].*patch skipped/)
  assert.match(telegramCommandBundle, /const registerTelegramNativeCommands =/)
  assert.match(telegramCommandBundle, /buildPluginTelegramMenuCommands/)
  assert.match(telegramCommandBundle, /for \(const \w+ of \w+\.selectedCommands\) \w+\.command\(/)
  assert.match(patchedTelegramCommandBundle, /AUTOMNIA_TELEGRAM_AGENTS_COMMAND_PATCH/)
  assert.match(patchedTelegramCommandBundle, /resolveTelegramAgentsCommandResponse\(\{/)
})

test('Telegram status helper serializes safe phase updates and leaves a final status message', async () => {
  const updates: string[] = []
  let stopped = false
  const fakeStream = {
    updatePreview(preview: { text: string }) {
      updates.push(preview.text)
    },
    async flush() {},
    async stop() {
      stopped = true
    },
  }
  const createTelegramDraftStream = () => fakeStream
  const createStatus = new Function(
    'createTelegramDraftStream',
    `${TELEGRAM_PROGRESS_STATUS_HELPER}\nreturn createAutomniaTelegramProgressStatus;`,
  )(createTelegramDraftStream) as (params: Record<string, unknown>) => {
    start(): Promise<unknown>
    toolStart(name: string): Promise<unknown>
    finalize(outcome: string, message: string): Promise<unknown>
  }
  const status = createStatus({
    bot: { api: {} },
    context: {
      chatId: 'chat',
      threadSpec: {},
      ctxPayload: { MessageSid: 17 },
      route: { agentId: 'agent' },
    },
    agentName: 'Research agent',
    runtime: {},
  })
  assert.ok(status)
  await status.start()
  assert.match(updates[0] || '', /Automnia status: Thinking/)
  assert.match(updates[0] || '', /Current action: The agent is preparing a response and checking the next step\./)
  await status.toolStart('exec')
  await status.finalize('done', 'Final answer delivered below.')
  assert.equal(stopped, true)
  assert.match(updates.at(-1) || '', /Automnia status: Completed/)
  const finalStatus = updates.at(-1) || ''
  assert.match(finalStatus, /Current action: Final answer delivered below\./)
  assert.ok(finalStatus.includes('\nAgent: Research agent'))
  assert.ok(finalStatus.includes('\nElapsed: '))
  assert.equal(finalStatus.includes('\\nAgent:'), false)
  assert.equal(updates.some((value) => /secret|token|password|authorization/i.test(value)), false)
})

test('Telegram backslash, mention, and bot-suffixed agent switches resolve to the configured agent', () => {
  const resolveIntent = new Function(
    `${TELEGRAM_AGENT_ROUTING_HELPER}\nreturn resolveTelegramAgentRouteIntent;`,
  )() as (prompt: string, config: Record<string, unknown>, fallbackAgentId: string) => {
    kind: string
    parsed?: { mode: string; agentId: string; prompt: string }
  }
  const config = {
    agents: {
      list: [
        { id: 'hn-architect', name: 'HN Architect' },
        { id: 'hn-crypto-lead', name: 'HN Crypto Lead' },
      ],
    },
  }
  for (const prompt of ['\\architect inspect the route', '@architect inspect the route', '/architect@AutomniaBot inspect the route', '/agent@AutomniaBot architect inspect the route']) {
    const intent = resolveIntent(prompt, config, 'main')
    assert.equal(intent.kind, 'route', prompt)
    assert.equal(intent.parsed?.agentId, 'hn-architect', prompt)
    assert.equal(intent.parsed?.prompt, 'inspect the route', prompt)
  }
})

test('Telegram agent roster reads every configured entry when the legacy list is absent', () => {
  const listAgents = new Function(
    `${TELEGRAM_AGENT_ROUTING_HELPER}\nreturn buildTelegramAgentsCommandList;`,
  )() as (params: Record<string, unknown>, routeState: Record<string, unknown>) => string
  const config = {
    agents: {
      entries: {
        'hn-architect': { name: 'Elena Vasquez', model: { primary: 'openai/gpt-6-luna', fallbacks: ['openai/gpt-6-sol'] } },
        'hn-coordinator': { name: 'Coordinator', model: { primary: 'automnia-cloud/gemini-4-hydrogen' } },
        'hn-crypto-lead': { name: 'Marcus Chen', model: { primary: 'openai/gpt-5.6-luna' } },
        'ryan-sands': { name: 'Ryan Sands', model: { primary: 'openai/gpt-6-luna' } },
        openclaw: { name: 'OpenClaw', model: { primary: 'openai/gpt-6-luna' } },
        'finance-tax-strategist': { name: 'Tax Strategist', model: { primary: 'openai/gpt-6-luna' } },
      },
    },
  }
  const response = listAgents({ cfg: config, routeAgentId: 'hn-architect' }, { sticky: null })
  assert.match(response, /Elena Vasquez — hn-architect/)
  assert.match(response, /model: openai\/gpt-6-luna \| fallback: openai\/gpt-6-sol/)
  assert.match(response, /Marcus Chen — hn-crypto-lead/)
  assert.match(response, /Tax Strategist — finance-tax-strategist/)
  assert.doesNotMatch(response, /No configured agents were found/)
})

test('Telegram traffic-gate recovery copy does not promise an automatic retry it does not schedule', () => {
  assert.match(controlPlane, /billed message route is still starting\. Please try again shortly\./)
  assert.doesNotMatch(controlPlane, /message route will retry automatically/)
})

test('a stalled Telegram status API cannot hold the agent dispatch or finalization open', async () => {
  const createTelegramDraftStream = () => ({
    updatePreview() {},
    flush: () => new Promise<void>(() => {}),
    async stop() {},
  })
  const createStatus = new Function(
    'createTelegramDraftStream',
    `${TELEGRAM_PROGRESS_STATUS_HELPER}\nreturn createAutomniaTelegramProgressStatus;`,
  )(createTelegramDraftStream) as (params: Record<string, unknown>) => {
    start(): Promise<boolean>
    finalize(outcome: string, message: string): Promise<boolean>
  }
  const status = createStatus({
    bot: { api: {} },
    context: { chatId: 'chat', threadSpec: {}, ctxPayload: {}, route: { agentId: 'architect' } },
    runtime: {},
    statusOperationTimeoutMs: 10,
  })
  assert.ok(status)
  const startTime = Date.now()
  assert.equal(await status.start(), false)
  assert.equal(await status.finalize('done', 'Finished.'), false)
  // Keep a hard bound on stalled operations while allowing slower CI runners
  // to schedule the timeout and promise callbacks without a false failure.
  assert.ok(Date.now() - startTime < 1_000)
})

test('Telegram dispatch sends its first status before model work, including previously patched bundles', () => {
  const start = botMessageBundle.indexOf('async function runTelegramDispatchTurn(')
  const end = botMessageBundle.indexOf('//#endregion', start)
  assert.ok(start >= 0 && end > start)
  const dispatch = botMessageBundle.slice(start, end)
  const awaitedStart = /await ([\w$]+\.telegramProgressStatus\?\.start\(\));/
  assert.match(dispatch, awaitedStart)

  const previouslyPatchedBundle = botMessageBundle.replace(awaitedStart, '$1;')
  const repaired = patchTelegramBundle(previouslyPatchedBundle)
  const repairedStart = repaired.indexOf('async function runTelegramDispatchTurn(')
  const repairedEnd = repaired.indexOf('//#endregion', repairedStart)
  const repairedDispatch = repaired.slice(repairedStart, repairedEnd)
  assert.match(repairedDispatch, awaitedStart)
  assert.doesNotMatch(repairedDispatch, /^[\t ]*(?!await[\t ])[\w$]+\.telegramProgressStatus\?\.start\(\);$/mu)
  assert.equal(patchTelegramBundle(repaired), repaired)
})

test('repeated runtime repair does not duplicate the inbound agent routing hooks', () => {
  const reapplication = patchBundleWithWarnings(botMessageBundle)
  const twice = reapplication.source
  const countRouteContexts = (source: string) => (source.match(/\.bodyText = withTelegramAgentRouteContext\(\{ config:/g) || []).length
  const countRouteCommandGuards = (source: string) => (source.match(/const automniaAgentRouteIntent = /g) || []).length
  assert.equal(countRouteContexts(botMessageBundle), 1)
  assert.equal(countRouteContexts(twice), 1)
  assert.equal(countRouteCommandGuards(botMessageBundle), 1)
  assert.equal(countRouteCommandGuards(twice), 1)
  assert.doesNotMatch(reapplication.warnings.join('\n'), /agent route command patch skipped/)
  assert.equal(patchTelegramBundle(patchedTelegramCommandBundle), patchedTelegramCommandBundle)
})

test('repaired status messages do not imply that replaying completed tool work is safe', () => {
  const oldBundle = `${botMessageBundle}\n"The Telegram turn ended without a final answer; retrying is safe."`
  const patched = patchTelegramBundle(oldBundle)
  assert.doesNotMatch(patched, /retrying is safe/)
  assert.match(patched, /Check completed work before retrying/)
})

test('Telegram runtime repair collapses duplicate hooks left by earlier restarts', () => {
  const toolHook = 'turn.telegramProgressStatus?.toolStart(toolName);'
  const deferredHook = [
    'turn.deferredToActiveRun = turnResult.dispatchResult.deferredToActiveRun;',
    'if (turn.deferredToActiveRun) turn.telegramProgressStatus?.queued("Waiting behind an active Telegram turn. The active run owns the final reply.");',
  ].join('\n\t\t')
  const source = [
    `\t${toolHook}\n\t${toolHook}`,
    `\t\t${deferredHook}\n\t\t${deferredHook}`,
  ].join('\n')
  const repaired = dedupeTelegramProgressHooks(source)
  assert.equal(repaired.split(toolHook).length - 1, 1)
  assert.equal(repaired.split('turn.deferredToActiveRun = turnResult.dispatchResult.deferredToActiveRun;').length - 1, 1)
  assert.equal(dedupeTelegramProgressHooks(repaired), repaired)
})

test('patched Telegram tool transitions publish bounded command names without arguments', async () => {
  const twice = patchBundleWithWarnings(botMessageBundle).source
  assert.equal(twice.split('telegramProgressStatus?.toolEnd();').length, 2)
  assert.match(twice, /telegramProgressStatus\?\.toolStart\(\w+\.name\?\.trim\(\), \w+\.args\)/)
  const lines: string[] = []
  const make = new Function('console', TELEGRAM_PROGRESS_STATUS_HELPER + '\nreturn createAutomniaTelegramProgressStatus;')({ log: (line: string) => lines.push(line) })
  const status = make({ bot: { api: {} }, context: { route: { agentId: 'ava' } } })
  await status.start()
  await status.toolStart('exec', { command: 'git status -- private-file' })
  await status.toolEnd()
  await status.toolStart('exec', { command: 'unlisted --token=secret' })
  await status.finalize('done')
  assert.doesNotMatch(lines.join(' '), /private-file|unlisted|secret/)
  assert.deepEqual(lines.map(line => JSON.parse(line.slice('[automnia-telegram] '.length)).label),
    ['Thinking', 'Running git status', 'Reviewing results', 'Using exec', ''])
})

test('Telegram command names take precedence over identically named agents', () => {
  const resolve = new Function(TELEGRAM_AGENT_ROUTING_HELPER + '\nreturn resolveTelegramAgentRouteIntent;')()
  const config = { agents: { list: [{ id: 'elevate' }, { id: 'stop' }] } }
  for (const input of ['/elevate ask', '/elevate@AutomniaBot on', '/stop']) assert.equal(resolve(input, config, 'main').kind, 'none')
  assert.equal(resolve('@elevate prepare', config, 'main').kind, 'route')
})

test('all bundled Telegram commands normalize before native dispatch and preserve argument entities', async () => {
  const registry = fs.readdirSync(distRoot).find(file => /^commands-registry\.shared-.*\.mjs$/.test(file))!
  const { pathToFileURL } = await import('node:url')
  const { t: builtins } = await import(pathToFileURL(path.join(distRoot, registry)).href)
  const commands = builtins()
  const aliases = commands.flatMap((c: { textAliases: string[] }) => c.textAliases.map(a => a.slice(1)))
  assert.ok(aliases.length >= 50)
  const registration = patchedTelegramCommandBundle.match(/(\w+)\.use\(automniaTelegramCommandMiddleware\(new Set\(\[[\s\S]*?\]\)\)\);/)?.[0]
  assert.ok(registration)
  assert.equal(patchTelegramBundle(patchedTelegramCommandBundle), patchedTelegramCommandBundle)
  assert.ok(patchedTelegramCommandBundle.indexOf(registration) < patchedTelegramCommandBundle.indexOf('const runAutomniaTelegramAgentsCommand'))
  assert.match(patchedTelegramCommandBundle, /prepareTelegramCommandDispatch\(\{ \.\.\.\w+, botUser: \w+\.me, msg, requireAuth: true \}\)/)
  const middleware = new Function('s', 'm', 'v', 'n', 'listChatCommands', 'normalizeTelegramCommandName',
    TELEGRAM_AGENT_ROUTING_HELPER + '\nlet handler; s.use = fn => { handler = fn };\n' + registration + '\nreturn handler;')(
    {}, [{ name: 'daily_brief' }], { selectedCommands: [{ command: 'plugin_action' }] }, true, () => commands, (value: string) => value)
  for (const alias of [...aliases, 'agent', 'daily_brief', 'plugin_action']) {
    const name = alias.toUpperCase() + '@MyBot'
    const entity = { type: 'bold', offset: name.length + 2, length: 2 }
    const message = { text: '\\' + name + ' 🧭 notes', entities: [entity] }
    let count = 0
    middleware({ message, me: { username: 'mybot' } }, () => count++)
    assert.equal(count, 1)
    assert.equal(message.text, '/' + alias + '@MyBot 🧭 notes')
    assert.deepEqual(message.entities, [{ type: 'bot_command', offset: 0, length: name.length + 1 }, entity])
  }
  for (const message of [{ text: '\\stop', forward_origin: {} }, { text: '\\stop', entities: [{ type: 'code', offset: 0, length: 5 }] },
    { text: '\\\\server\\share' }, { text: '\\unknown' }, { text: 'say \\stop' }, { text: '/help' }, { caption: '\\help' }]) {
    const before = structuredClone(message)
    middleware({ message }, () => {})
    assert.deepEqual(message, before)
  }
  middleware({ message: { text: '\\stop@OtherBot' }, me: { username: 'MyBot' } }, () => assert.fail('wrong bot'))
})

test('the standalone native command bundle can list, select and reset agents within a single topic', () => {
  const run = new Function('process', 'globalThis', TELEGRAM_AGENT_ROUTING_HELPER + '\nreturn resolveTelegramAgentsCommandResponse;')(undefined, {})
  const cfg = { agents: { list: [{ id: 'main', name: 'Main' }, { id: 'robin', name: 'Robin' }] } }
  const query = (rawText: string, topic = 10) => run({
    cfg, accountId: 'Sales', chatId: -125, isGroup: true, resolvedThreadId: topic, routeAgentId: 'main', rawText,
  })
  assert.match(query(''), /Robin/)
  assert.match(query('robin'), /agent selected: Robin/)
  assert.notEqual(query('list'), query('list', 11))
  assert.match(query('reset'), /agent reset/)
  assert.equal(query('list'), query('list', 11))
})

test('grammY dispatches backslash commands exactly once with the same argument as slash commands', async () => {
  const { createRequire } = await import('node:module')
  const { Bot } = createRequire(path.join(distRoot, 'index.mjs'))('grammy')
  const bot = new Bot('123:offline', { botInfo: { id: 123, first_name: 'Test', username: 'TestBot', is_bot: true } })
  const names = ['agents', 'agent', 'status', 'help', 'export_session', 'daily_brief']
  const adapt = new Function(TELEGRAM_AGENT_ROUTING_HELPER + '\nreturn automniaTelegramCommandMiddleware;')()
  bot.use(adapt(new Set(names)))
  const seen: string[] = []
  for (const name of names) bot.command(name, (ctx: { match: string }) => { seen.push(name + ':' + ctx.match) })
  let id = 0
  for (const name of names) {
    for (const prefix of ['/', '\\']) {
      const token = prefix + name + '@TestBot'
      await bot.handleUpdate({ update_id: ++id, message: {
        message_id: id, date: 1, from: { id: 7, is_bot: false }, chat: { id: 7, type: 'private' },
        text: token + ' hello 🧭', entities: prefix === '/' ? [{ type: 'bot_command', offset: 0, length: token.length }] : [],
      } })
    }
  }
  assert.deepEqual(seen, names.flatMap(name => Array(2).fill(name + ':hello 🧭')))
})
