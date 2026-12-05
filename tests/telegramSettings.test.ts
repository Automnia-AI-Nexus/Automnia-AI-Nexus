import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEFAULT_TELEGRAM_SETTINGS,
  TELEGRAM_STREAMING_MODE_OPTIONS,
  changedTelegramSettingKeys,
  telegramExplicitAllowFromText,
  normalizeTelegramSettings,
  parseTelegramConfigOutput,
  telegramSettingBatchCommand,
  telegramSettingCommandEntries,
  telegramSettingCommands,
  telegramSettingsFromGatewayConfig,
} from '../src/components/settings/telegramSettings'

test('Telegram streaming mode labels match the pinned OpenClaw preview semantics', () => {
  assert.deepEqual(TELEGRAM_STREAMING_MODE_OPTIONS, [
    { value: 'progress', label: 'Show progress updates' },
    { value: 'partial', label: 'Live answer preview' },
    { value: 'block', label: 'Chunked live preview' },
    { value: 'off', label: 'Final answer only' },
  ])
})

test('Telegram settings normalize unsafe or out-of-range drafts to supported values', () => {
  const settings = normalizeTelegramSettings({
    dmPolicy: 'open',
    groupPolicy: 'invalid' as never,
    historyLimit: 999,
    textChunkLimit: 12,
    mediaMaxMb: -1,
    richMessages: true,
    streamChunkMode: 'invalid' as never,
    markdownTableMode: 'code',
    responsePrefix: '  Automnia\u0000  ',
    allowFrom: '123456789,  987654321',
    networkAutoSelectFamily: 'auto' as never,
  })

  assert.equal(settings.dmPolicy, 'open')
  assert.equal(settings.groupPolicy, DEFAULT_TELEGRAM_SETTINGS.groupPolicy)
  assert.equal(settings.historyLimit, 200)
  assert.equal(settings.textChunkLimit, 100)
  assert.equal(settings.mediaMaxMb, 1)
  assert.equal(settings.richMessages, true)
  assert.equal(settings.streamChunkMode, DEFAULT_TELEGRAM_SETTINGS.streamChunkMode)
  assert.equal(settings.markdownTableMode, 'code')
  assert.equal(settings.responsePrefix, 'Automnia')
  assert.equal(settings.allowFrom, '123456789, 987654321')
  assert.equal(settings.networkAutoSelectFamily, DEFAULT_TELEGRAM_SETTINGS.networkAutoSelectFamily)
})

test('Telegram multiline drafts strip controls while preserving one command per line', () => {
  const settings = normalizeTelegramSettings({ customCommands: 'backup Create\u0000a backup\r\ngenerate Make a report' })

  assert.equal(settings.customCommands, 'backup Create a backup\ngenerate Make a report')
})

test('Telegram beta surfaces and supported actions are enabled in the recommended defaults', () => {
  const defaults = normalizeTelegramSettings(null)

  assert.equal(defaults.nativeCommands, 'on')
  assert.equal(defaults.nativeSkills, 'on')
  assert.equal(defaults.richMessages, true)
  assert.equal(defaults.widgets, true)
  assert.equal(defaults.toolProgress, true)
  assert.equal(defaults.sendMessage, true)
  assert.equal(defaults.editMessage, true)
  assert.equal(defaults.deleteMessage, true)
  assert.equal(defaults.reactions, true)
  assert.equal(defaults.sticker, true)
  assert.equal(defaults.poll, true)
  assert.equal(defaults.createForumTopic, true)
  assert.equal(defaults.editForumTopic, true)
  assert.equal(defaults.networkDangerouslyAllowPrivateNetwork, false)
  assert.equal(defaults.execApprovalsEnabled, 'auto')
})

test('Telegram beta defaults survive Gateway loading and are compared with OpenClaw defaults', () => {
  const unset = telegramSettingsFromGatewayConfig(
    {
      nativeCommands: 'off',
      nativeSkills: 'off',
      richMessages: false,
      widgets: false,
      toolProgress: false,
      sendMessage: false,
      editMessage: false,
      deleteMessage: false,
      reactions: false,
      sticker: false,
      poll: false,
      createForumTopic: false,
      editForumTopic: false,
    },
    JSON.stringify({ streaming: { mode: 'progress' } }),
    JSON.stringify({}),
  )
  assert.ok(unset)
  assert.equal(unset.settings.nativeCommands, 'on')
  assert.equal(unset.settings.nativeSkills, 'on')
  assert.equal(unset.settings.richMessages, true)
  assert.equal(unset.settings.widgets, true)
  assert.equal(unset.settings.sticker, true)
  assert.equal(unset.settings.toolProgress, true)
  assert.equal(unset.settings.sendMessage, true)
  assert.equal(unset.settings.editMessage, true)
  assert.equal(unset.settings.deleteMessage, true)
  assert.equal(unset.settings.reactions, true)
  assert.equal(unset.settings.poll, true)
  assert.equal(unset.settings.createForumTopic, true)
  assert.equal(unset.settings.editForumTopic, true)
  assert.equal(unset.gatewaySettings.nativeCommands, 'auto')
  assert.equal(unset.gatewaySettings.nativeSkills, 'auto')
  assert.equal(unset.gatewaySettings.richMessages, false)
  assert.equal(unset.gatewaySettings.widgets, false)
  assert.equal(unset.gatewaySettings.sticker, false)
  assert.equal(unset.gatewaySettings.toolProgress, false)
  assert.equal(unset.gatewaySettings.sendMessage, false)
  assert.equal(unset.gatewaySettings.editMessage, false)
  assert.equal(unset.gatewaySettings.deleteMessage, false)
  assert.equal(unset.gatewaySettings.reactions, false)
  assert.equal(unset.gatewaySettings.poll, false)
  assert.equal(unset.gatewaySettings.createForumTopic, false)
  assert.equal(unset.gatewaySettings.editForumTopic, false)
  const defaultsToEnable = changedTelegramSettingKeys(unset.settings, unset.gatewaySettings)
  assert.ok(defaultsToEnable.includes('nativeCommands'))
  assert.ok(defaultsToEnable.includes('nativeSkills'))
  assert.ok(defaultsToEnable.includes('richMessages'))
  assert.ok(defaultsToEnable.includes('widgets'))
  assert.ok(defaultsToEnable.includes('sticker'))
  assert.ok(defaultsToEnable.includes('toolProgress'))
  assert.ok(defaultsToEnable.includes('sendMessage'))
  assert.ok(defaultsToEnable.includes('editMessage'))
  assert.ok(defaultsToEnable.includes('deleteMessage'))
  assert.ok(defaultsToEnable.includes('reactions'))
  assert.ok(defaultsToEnable.includes('poll'))
  assert.ok(defaultsToEnable.includes('createForumTopic'))
  assert.ok(defaultsToEnable.includes('editForumTopic'))

  const explicitOff = telegramSettingsFromGatewayConfig(
    {},
    JSON.stringify({ richMessages: false, widgets: false, actions: { sticker: false }, streaming: { mode: 'progress', progress: { toolProgress: false } } }),
    JSON.stringify({}),
  )
  assert.ok(explicitOff)
  assert.equal(explicitOff.settings.richMessages, false)
  assert.equal(explicitOff.settings.widgets, false)
  assert.equal(explicitOff.settings.sticker, false)
  assert.equal(explicitOff.settings.toolProgress, false)
  const explicitActionOptOuts = telegramSettingsFromGatewayConfig(
    { nativeCommands: 'on', nativeSkills: 'on' },
    JSON.stringify({
      commands: { native: false, nativeSkills: false },
      actions: {
        sendMessage: false,
        editMessage: false,
        deleteMessage: false,
        reactions: false,
        sticker: false,
        poll: false,
        createForumTopic: false,
        editForumTopic: false,
      },
    }),
    JSON.stringify({}),
  )
  assert.ok(explicitActionOptOuts)
  assert.equal(explicitActionOptOuts.settings.nativeCommands, 'off')
  assert.equal(explicitActionOptOuts.settings.nativeSkills, 'off')
  assert.equal(explicitActionOptOuts.settings.sendMessage, false)
  assert.equal(explicitActionOptOuts.settings.editMessage, false)
  assert.equal(explicitActionOptOuts.settings.deleteMessage, false)
  assert.equal(explicitActionOptOuts.settings.reactions, false)
  assert.equal(explicitActionOptOuts.settings.sticker, false)
  assert.equal(explicitActionOptOuts.settings.poll, false)
  assert.equal(explicitActionOptOuts.settings.createForumTopic, false)
  assert.equal(explicitActionOptOuts.settings.editForumTopic, false)
})

test('Telegram settings loading keeps configured trusted users instead of clearing the IDs', () => {
  const loaded = telegramSettingsFromGatewayConfig(
    {},
    JSON.stringify({ allowFrom: ['123456789'], groupAllowFrom: ['*', 'tg:987654321'] }),
    JSON.stringify({}),
  )
  assert.ok(loaded)
  assert.equal(loaded.settings.allowFrom, '123456789')
  assert.equal(loaded.settings.groupAllowFrom, '*, tg:987654321')
})

test('Telegram DNS mode matches the pinned OpenClaw schema', () => {
  const settings = normalizeTelegramSettings({ networkDnsResultOrder: 'auto' as never })
  const parsed = parseTelegramConfigOutput(JSON.stringify({ network: { dnsResultOrder: 'auto' } }))

  assert.equal(settings.networkDnsResultOrder, DEFAULT_TELEGRAM_SETTINGS.networkDnsResultOrder)
  assert.equal(parsed?.networkDnsResultOrder, undefined)
  assert.ok(telegramSettingCommands(DEFAULT_TELEGRAM_SETTINGS).includes('config set channels.telegram.network.dnsResultOrder "ipv4first"'))
})

test('Telegram settings parse live non-secret channel config and message settings', () => {
  const channel = parseTelegramConfigOutput(JSON.stringify({
    commands: { native: true, nativeSkills: false },
    streaming: { mode: 'partial', chunkMode: 'newline', preview: { toolProgress: false } },
    linkPreview: false,
    replyToMode: 'first',
    capabilities: { inlineButtons: 'dm' },
    richMessages: true,
    widgets: true,
    markdown: { tables: 'block' },
    responsePrefix: 'Automnia:',
    dmPolicy: 'allowlist',
    allowFrom: ['*', 123456789],
    groupPolicy: 'open',
    groupAllowFrom: ['123456789', 987654321],
    groups: {
      '-1001234567890': { requireMention: false },
      '-1009876543210': { requireMention: false },
    },
    customCommands: [{ command: 'backup', description: 'Create a backup' }],
    historyLimit: 12,
    dmHistoryLimit: 8,
    textChunkLimit: 3900,
    mediaMaxMb: 25,
    errorPolicy: 'once',
    silentErrorReplies: true,
    configWrites: false,
    actions: { sendMessage: true, editMessage: true, poll: true, createForumTopic: true, editForumTopic: true },
    joinIntro: false,
    autoTopicLabel: { enabled: false },
    network: { autoSelectFamily: false, dnsResultOrder: 'verbatim' },
    execApprovals: { enabled: true, target: 'both', approvers: [123456789], agentFilter: ['main'], sessionFilter: ['agent:main:telegram:*'] },
    reactionNotifications: 'all',
    reactionLevel: 'extensive',
  }))
  const messages = parseTelegramConfigOutput(JSON.stringify({ ackReactionScope: 'direct' }))

  assert.equal(channel?.nativeCommands, 'on')
  assert.equal(channel?.nativeSkills, 'off')
  assert.equal(channel?.streamingMode, 'partial')
  assert.equal(channel?.streamChunkMode, 'newline')
  assert.equal(channel?.toolProgress, false)
  assert.equal(channel?.inlineButtons, 'dm')
  assert.equal(channel?.widgets, true)
  assert.equal(channel?.markdownTableMode, 'block')
  assert.equal(channel?.responsePrefix, 'Automnia:')
  assert.equal(channel?.dmPolicy, 'allowlist')
  assert.equal(channel?.allowFrom, '*, 123456789')
  assert.equal(channel?.groupAllowFrom, '123456789, 987654321')
  assert.equal(channel?.groupChatIds, '-1001234567890, -1009876543210')
  assert.equal(channel?.groupRequireMention, false)
  assert.equal(channel?.customCommands, 'backup Create a backup')
  assert.equal(channel?.sendMessage, true)
  assert.equal(channel?.editMessage, true)
  assert.equal(channel?.poll, true)
  assert.equal(channel?.createForumTopic, true)
  assert.equal(channel?.editForumTopic, true)
  assert.equal(channel?.joinIntro, false)
  assert.equal(channel?.autoTopicLabel, false)
  assert.equal(channel?.networkAutoSelectFamily, 'off')
  assert.equal(channel?.networkDnsResultOrder, 'verbatim')
  assert.equal(channel?.networkDangerouslyAllowPrivateNetwork, false)
  assert.equal(channel?.execApprovalsEnabled, 'on')
  assert.equal(channel?.execApprovalTarget, 'both')
  assert.equal(channel?.execApprovalApprovers, '123456789')
  assert.equal(channel?.execApprovalAgentFilter, 'main')
  assert.equal(channel?.execApprovalSessionFilter, 'agent:main:telegram:*')
  assert.equal(channel?.silentErrorReplies, true)
  assert.equal(channel?.reactionLevel, 'extensive')
  assert.equal(messages?.ackReactionScope, 'direct')
})

test('Telegram work-update setting follows the selected OpenClaw streaming mode', () => {
  const progressMode = parseTelegramConfigOutput(JSON.stringify({
    streaming: { mode: 'progress', progress: { toolProgress: true }, preview: { toolProgress: false } },
  }))
  const quietProgressDefault = parseTelegramConfigOutput(JSON.stringify({ streaming: { mode: 'progress' } }))
  const previewDefault = parseTelegramConfigOutput(JSON.stringify({ streaming: { mode: 'partial' } }))

  assert.equal(progressMode?.toolProgress, true)
  assert.equal(quietProgressDefault?.toolProgress, false)
  assert.equal(previewDefault?.toolProgress, true)
  assert.ok(telegramSettingCommands({ ...DEFAULT_TELEGRAM_SETTINGS, toolProgress: true })
    .includes('config set channels.telegram.streaming.progress.toolProgress true'))
  assert.ok(telegramSettingCommands({ ...DEFAULT_TELEGRAM_SETTINGS, streamingMode: 'block', toolProgress: false })
    .includes('config set channels.telegram.streaming.preview.toolProgress false'))
  assert.ok(telegramSettingCommands({ ...DEFAULT_TELEGRAM_SETTINGS, streamingMode: 'partial', streamCommandText: 'raw' })
    .includes('config set channels.telegram.streaming.preview.commandText "raw"'))
  assert.match(telegramSettingBatchCommand(
    { ...DEFAULT_TELEGRAM_SETTINGS, streamingMode: 'partial', toolProgress: false },
    ['toolProgress'],
  ), /channels\.telegram\.streaming\.preview\.toolProgress/)
  assert.ok(changedTelegramSettingKeys(
    { ...DEFAULT_TELEGRAM_SETTINGS, streamingMode: 'partial' },
    DEFAULT_TELEGRAM_SETTINGS,
  ).includes('toolProgress'))
})

test('Telegram setting commands update supported advanced paths and never include secrets', () => {
  const commands = telegramSettingCommands({ ...DEFAULT_TELEGRAM_SETTINGS, nativeCommands: 'on', groupChatIds: '-1001234567890', poll: true })

  assert.equal(commands.length, 48)
  assert.ok(commands.includes('config set channels.telegram.commands.native true'))
  assert.ok(commands.includes('config set channels.telegram.actions.poll true'))
  assert.ok(commands.includes('config set channels.telegram.actions.deleteMessage true'))
  assert.ok(commands.includes('config set channels.telegram.commands.nativeSkills true'))
  assert.ok(commands.includes('config set channels.telegram.streaming.chunkMode "length"'))
  assert.ok(commands.includes('config set channels.telegram.autoTopicLabel.enabled true'))
  assert.ok(commands.includes('config set channels.telegram.network.autoSelectFamily true'))
  assert.ok(commands.includes('config set channels.telegram.network.dangerouslyAllowPrivateNetwork false'))
  assert.ok(commands.includes('config set channels.telegram.execApprovals.enabled "auto"'))
  assert.ok(commands.includes('config set channels.telegram.groups {"-1001234567890":{"requireMention":true}}'))
  assert.ok(commands.includes('config set channels.telegram.customCommands []'))
  assert.ok(commands.includes('config set messages.ackReactionScope "group-mentions"'))
  assert.ok(commands.every((command) => !/token|secret|password|api[-_]?key/i.test(command)))
})

test('Telegram settings batch command emits one atomic config update for selected fields', () => {
  const entries = telegramSettingCommandEntries({ ...DEFAULT_TELEGRAM_SETTINGS, poll: true })
  const batch = telegramSettingBatchCommand({ ...DEFAULT_TELEGRAM_SETTINGS, poll: true }, ['poll', 'ackReactionScope'])

  assert.equal(entries.length, 48)
  assert.match(batch, /^config set --batch-json '/)
  assert.match(batch, /channels\.telegram\.actions\.poll/)
  assert.match(batch, /messages\.ackReactionScope/)
  assert.doesNotMatch(batch, /channels\.telegram\.dmPolicy/)
})

test('Telegram open DM policy always includes its required wildcard allowlist', () => {
  const settings = { ...DEFAULT_TELEGRAM_SETTINGS, dmPolicy: 'open' as const }
  const commands = telegramSettingCommands(settings)
  const batch = telegramSettingBatchCommand(settings, ['dmPolicy'])

  assert.ok(commands.includes('config set channels.telegram.allowFrom ["*"]'))
  assert.match(batch, /channels\.telegram\.allowFrom/)
  assert.match(batch, /\["\*"\]/)
})

test('switching away from open Telegram DMs removes the wildcard and keeps explicit IDs', () => {
  const open = normalizeTelegramSettings({ ...DEFAULT_TELEGRAM_SETTINGS, dmPolicy: 'open', allowFrom: '*, 123456789' })
  const pairing = { ...open, dmPolicy: 'pairing' as const }
  const changed = changedTelegramSettingKeys(pairing, open)

  assert.ok(changed.includes('dmPolicy'))
  assert.ok(changed.includes('allowFrom'))
  assert.ok(telegramSettingCommands(pairing).includes('config set channels.telegram.allowFrom ["123456789"]'))
  assert.ok(changedTelegramSettingKeys(
    { ...pairing, allowFrom: '*' },
    { ...pairing, allowFrom: '*' },
  ).includes('allowFrom'))
  assert.equal(telegramExplicitAllowFromText(open.allowFrom), '123456789')
})

test('legacy Telegram usernames stay visible so the settings UI can explain migration', () => {
  const parsed = parseTelegramConfigOutput(JSON.stringify({ allowFrom: ['@legacy_bot'] }))

  assert.equal(parsed?.allowFrom, '@legacy_bot')
  assert.equal(telegramExplicitAllowFromText(parsed?.allowFrom || ''), '@legacy_bot')
})
