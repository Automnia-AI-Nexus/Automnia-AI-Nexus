import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { buildOpenClawPreferencesPatch, readOpenClawPreferences } from '../server/services/agents/openClawPreferences'

const dist = resolve('vendor/openclaw/dist')
const bundle = (prefix: string, symbol = '') => readdirSync(dist).find(name => name.startsWith(prefix) && name.endsWith('.mjs') && (!symbol || readFileSync(join(dist, name), 'utf8').includes(symbol)))!
test('the packaged command registry and directive parser both support /elevate', () => {
  const sources = ['commands-registry.shared-', 'progress-draft-preview-', 'directive-handling.parse-']
    .map(prefix => readFileSync(join(dist, bundle(prefix, prefix === 'directive-handling.parse-' ? 'function createLevelDirectiveExtractor' : '')), 'utf8')).join('\n')
  assert.equal(sources.split('textAliases:[`/elevated`,`/elev`,`/elevate`]').length, 2)
  const native = sources.match(/function resolveTelegramNativeCommandBody[\s\S]*?\}(?=function |const |\/\/!|\n)/)?.[0]
  assert.ok(native)
  const telegramBody = new Function(native + '\nreturn resolveTelegramNativeCommandBody;')()
  const msg = { chat: { type: 'private' }, text: '/elevate@AutomniaBot ask', entities: [{ type: 'bot_command', offset: 0, length: '/elevate@AutomniaBot'.length }] }
  const nativeCommandNames = new Map([['elevated', 'elevated']])
  assert.equal(telegramBody({ msg, botUsername: 'AutomniaBot', nativeCommandNames }), '/elevated ask')
  assert.equal(telegramBody({ msg, botUsername: 'OtherBot', nativeCommandNames }), undefined)
  assert.equal(telegramBody({ msg, botUsername: 'AutomniaBot' }), undefined)
  const parser = sources.match(/function createLevelDirectiveExtractor[\s\S]*?\}(?=const extractThinkDirective)/)?.[0]
  const assignment = sources.match(/const extractElevatedDirective=[^;]+;/)?.[0]
  assert.ok(parser && assignment)
  const extract = new Function('escapeRegExp', 'normalizeElevatedLevel', 'skipDirectiveArgPrefix', 'removeDirectiveSpan',
    parser + '\n' + assignment + '\nreturn extractElevatedDirective;')(
    (s: string) => s, (s: string) => s, () => 0, () => '')
  for (const command of ['/elevate', '/elev', '/elevated']) assert.equal(extract(command + ' ask').elevatedLevel, 'ask')
  assert.equal(extract('/elevateOther').hasDirective, false)
})

test('new channel controls round-trip through the bundled OpenClaw schema and sender checks', async () => {
  const changes = {
    'agents.defaults.modelSelectionScope': 'session', 'agents.defaults.subagents.thinking': 'medium',
    'agents.defaults.blockStreamingDefault': 'on', 'agents.defaults.blockStreamingBreak': 'message_end',
    'agents.defaults.compaction.idle': true, 'agents.defaults.compaction.memoryFlush.forceFlushTranscriptBytes': 1500000,
    'cron.labelResults': true, 'cron.failureAlert.after': 3, 'cron.failureAlert.cooldownMs': 60000,
    'cron.failureAlert.includeSkipped': false,
    'messages.queue.debounceMsByChannel.telegram': 250, 'agents.defaults.blockStreamingCoalesce.idleMs': 450,
    'memory.search.experimental.sessionMemory': true, 'agents.defaults.blockStreamingCoalesce.minChars': 180,
    'messages.queue.mode': 'collect', 'messages.queue.cap': 14, 'messages.queue.drop': 'summarize',
    'messages.inbound.debounceMs': 0, 'messages.statusReactions.enabled': true, 'messages.groupChat.historyLimit': 30,
    'messages.responseUsage': 'tokens', 'messages.groupChat.unmentionedInbound': 'room_event',
    'agents.defaults.typingMode': 'instant', 'agents.defaults.humanDelay.mode': 'off',
    'session.dmScope': 'per-account-channel-peer', 'session.reset.mode': 'idle', 'session.reset.idleMinutes': 45,
    'session.reset.atHour': 5, 'session.notifyOnCreate': false, 'commands.native': true, 'commands.nativeSkills': true,
    'commands.text': true, 'commands.bash': false, 'commands.config': false, 'commands.mcp': false,
    'commands.plugins': false, 'commands.debug': false, 'commands.restart': true, 'tools.elevated.enabled': true,
    'tools.elevated.allowFrom.telegram': '123',
  }
  const patch = buildOpenClawPreferencesPatch(changes)
  const { t: schema } = await import(pathToFileURL(join(dist, bundle('zod-schema-'))).href)
  const config = schema.parse({ ...patch, agents: { ...patch?.agents as object, entries: { main: {} } } })
  assert.equal(config.agents.defaults.elevatedDefault, 'off')
  const fields = readOpenClawPreferences(config)
  for (const [path, value] of Object.entries(changes)) assert.equal(fields.find(item => item.path === path)?.value, value, path)
  const { S: resolvePermissions } = await import(pathToFileURL(join(dist, bundle('session-event-target-', 'function resolveElevatedPermissions'))).href)
  const check = (provider: string, sender: string) => resolvePermissions({
    cfg: config, agentId: 'main', provider, ctx: { SenderId: sender, From: '123', ChatType: 'group' },
  }).allowed
  assert.equal(check('telegram', '123'), true)
  assert.equal(check('telegram', '321'), false)
  assert.equal(check('discord', '123'), false)
  config.agents.entries.main.tools = { elevated: { enabled: false } }
  assert.equal(check('telegram', '123'), false)
  assert.deepEqual(buildOpenClawPreferencesPatch({ 'tools.elevated.allowFrom.telegram': '123' },
    { agents: { defaults: { elevatedDefault: 'ask' } } }), { tools: { elevated: { allowFrom: { telegram: ['id:123'] } } } })
  assert.equal(buildOpenClawPreferencesPatch({ 'messages.queue.cap': -1 }), null)
  assert.equal(buildOpenClawPreferencesPatch({ 'messages.queue.mode': 'invalid' }), null)
})
