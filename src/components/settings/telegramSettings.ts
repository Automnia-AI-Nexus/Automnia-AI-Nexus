import { readPreferenceValue, savePreferenceEntries } from './preferenceStorage'
import { isTelegramPreviewStreamingMode, telegramToolProgressConfigPath, telegramToolProgressDefault } from './telegramSettingsContract'
export const TELEGRAM_SETTINGS_STORAGE_KEY = 'automnia-telegram-settings-v1'

export type TelegramNativeCommands = 'auto' | 'on' | 'off'
export type TelegramStreamingMode = 'off' | 'partial' | 'block' | 'progress'
export type TelegramStreamCommandText = 'status' | 'raw'
export const TELEGRAM_STREAMING_MODE_OPTIONS = [
  { value: 'progress', label: 'Show progress updates' },
  { value: 'partial', label: 'Live answer preview' },
  { value: 'block', label: 'Chunked live preview' },
  { value: 'off', label: 'Final answer only' },
] as const satisfies readonly { value: TelegramStreamingMode; label: string }[]
export type TelegramStreamChunkMode = 'length' | 'newline'
export type TelegramMarkdownTableMode = 'off' | 'bullets' | 'code' | 'block'
export type TelegramNetworkFamily = 'on' | 'off'
export type TelegramDnsResultOrder = 'ipv4first' | 'verbatim'
export type TelegramInlineButtons = 'off' | 'dm' | 'group' | 'all' | 'allowlist'
export type TelegramReplyToMode = 'off' | 'first' | 'all'
export type TelegramDmPolicy = 'pairing' | 'allowlist' | 'open' | 'disabled'
export type TelegramGroupPolicy = 'open' | 'allowlist' | 'disabled'
export type TelegramReactionNotifications = 'off' | 'own' | 'all'
export type TelegramReactionLevel = 'off' | 'ack' | 'minimal' | 'extensive'
export type TelegramAckReactionScope = 'off' | 'direct' | 'all' | 'group-all' | 'group-mentions'
export type TelegramErrorPolicy = 'always' | 'once' | 'silent'

export type TelegramSettings = {
  nativeCommands: TelegramNativeCommands
  nativeSkills: TelegramNativeCommands
  streamingMode: TelegramStreamingMode
  streamChunkMode: TelegramStreamChunkMode
  streamCommandText: TelegramStreamCommandText
  progressCommentary: boolean
  toolProgress: boolean
  linkPreview: boolean
  replyToMode: TelegramReplyToMode
  inlineButtons: TelegramInlineButtons
  richMessages: boolean
  widgets: boolean
  markdownTableMode: TelegramMarkdownTableMode
  responsePrefix: string
  dmPolicy: TelegramDmPolicy
  allowFrom: string
  groupPolicy: TelegramGroupPolicy
  groupAllowFrom: string
  groupChatIds: string
  groupRequireMention: boolean
  customCommands: string
  historyLimit: number
  dmHistoryLimit: number
  textChunkLimit: number
  mediaMaxMb: number
  errorPolicy: TelegramErrorPolicy
  silentErrorReplies: boolean
  configWrites: boolean
  sendMessage: boolean
  editMessage: boolean
  deleteMessage: boolean
  reactions: boolean
  sticker: boolean
  poll: boolean
  createForumTopic: boolean
  editForumTopic: boolean
  joinIntro: boolean
  autoTopicLabel: boolean
  networkAutoSelectFamily: TelegramNetworkFamily
  networkDnsResultOrder: TelegramDnsResultOrder
  networkDangerouslyAllowPrivateNetwork: boolean
  execApprovalsEnabled: TelegramNativeCommands
  execApprovalTarget: 'dm' | 'channel' | 'both'
  execApprovalApprovers: string
  execApprovalAgentFilter: string
  execApprovalSessionFilter: string
  reactionNotifications: TelegramReactionNotifications
  reactionLevel: TelegramReactionLevel
  ackReactionScope: TelegramAckReactionScope
}

export const DEFAULT_TELEGRAM_SETTINGS: TelegramSettings = {
  nativeCommands: 'on',
  nativeSkills: 'on',
  streamingMode: 'progress',
  streamChunkMode: 'length',
  streamCommandText: 'status',
  progressCommentary: false,
  toolProgress: true,
  linkPreview: true,
  replyToMode: 'off',
  inlineButtons: 'allowlist',
  richMessages: true,
  widgets: true,
  markdownTableMode: 'off',
  responsePrefix: '',
  dmPolicy: 'pairing',
  allowFrom: '',
  groupPolicy: 'allowlist',
  groupAllowFrom: '',
  groupChatIds: '',
  groupRequireMention: true,
  customCommands: '',
  historyLimit: 50,
  dmHistoryLimit: 20,
  textChunkLimit: 4_000,
  mediaMaxMb: 100,
  errorPolicy: 'always',
  silentErrorReplies: false,
  configWrites: true,
  sendMessage: true,
  editMessage: true,
  deleteMessage: true,
  reactions: true,
  sticker: true,
  poll: true,
  createForumTopic: true,
  editForumTopic: true,
  joinIntro: true,
  autoTopicLabel: true,
  networkAutoSelectFamily: 'on',
  networkDnsResultOrder: 'ipv4first',
  networkDangerouslyAllowPrivateNetwork: false,
  execApprovalsEnabled: 'auto',
  execApprovalTarget: 'dm',
  execApprovalApprovers: '',
  execApprovalAgentFilter: '',
  execApprovalSessionFilter: '',
  reactionNotifications: 'own',
  reactionLevel: 'minimal',
  ackReactionScope: 'group-mentions',
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function recordAt(value: unknown, key: string): Record<string, unknown> {
  const record = isRecord(value) && isRecord(value[key]) ? value[key] : {}
  return record
}

function enumValue<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && allowed.includes(value as T) ? value as T : fallback
}

function booleanValue(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

function boundedNumber(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, Math.round(value)))
}

function stripTelegramControlCharacters(value: string, preserveNewlines = false): string {
  let result = ''
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (preserveNewlines && code === 13) {
      if (value.charCodeAt(index + 1) === 10) index += 1
      result += '\n'
    } else if (preserveNewlines && code === 10) {
      result += '\n'
    } else if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) {
      result += ' '
    } else {
      result += value[index]
    }
  }
  return result
}

function hasTelegramControlCharacters(value: string): boolean {
  for (const character of value) {
    const code = character.codePointAt(0)
    if (code !== undefined && (code <= 0x1f || (code >= 0x7f && code <= 0x9f))) return true
  }
  return false
}

function boundedText(value: unknown, fallback: string, max: number): string {
  if (typeof value !== 'string') return fallback
  return stripTelegramControlCharacters(value).replace(/\s+/gu, ' ').trim().slice(0, max)
}

function boundedMultilineText(value: unknown, fallback: string, max: number): string {
  if (typeof value !== 'string') return fallback
  return stripTelegramControlCharacters(value, true).split('\n').map((line) => line.trim()).join('\n').slice(0, max)
}

function telegramAllowFromEntries(value: string): string[] {
  return Array.from(new Set(value.split(/[\s,;]+/u).map((entry) => entry.trim()).filter(Boolean)))
}

function telegramStringArrayText(value: unknown): string {
  return Array.isArray(value) ? value.map((entry) => String(entry).trim()).filter(Boolean).join(', ') : ''
}

function telegramCustomCommandsText(value: unknown): string {
  if (!Array.isArray(value)) return ''
  return value
    .filter(isRecord)
    .map((entry) => {
      const command = boundedText(entry.command, '', 32).replace(/^\//u, '')
      const description = boundedText(entry.description, '', 256)
      return command && description ? `${command} ${description}` : ''
    })
    .filter(Boolean)
    .join('\n')
}

export function telegramExplicitAllowFromText(value: string): string {
  return telegramAllowFromEntries(value).filter((entry) => entry !== '*').join(', ')
}

export function normalizeTelegramAllowFromText(value: string, policy: TelegramDmPolicy): string {
  const configured = telegramAllowFromEntries(value).filter((entry) => entry !== '*')
  return (policy === 'open' ? ['*', ...configured] : configured).join(', ')
}

export function normalizeTelegramSettings(value: Partial<TelegramSettings> | null | undefined): TelegramSettings {
  const input = value || {}
  return {
    nativeCommands: enumValue(input.nativeCommands, ['auto', 'on', 'off'], DEFAULT_TELEGRAM_SETTINGS.nativeCommands),
    nativeSkills: enumValue(input.nativeSkills, ['auto', 'on', 'off'], DEFAULT_TELEGRAM_SETTINGS.nativeSkills),
    streamingMode: enumValue(input.streamingMode, ['off', 'partial', 'block', 'progress'], DEFAULT_TELEGRAM_SETTINGS.streamingMode),
    streamChunkMode: enumValue(input.streamChunkMode, ['length', 'newline'], DEFAULT_TELEGRAM_SETTINGS.streamChunkMode),
    streamCommandText: enumValue(input.streamCommandText, ['status', 'raw'], DEFAULT_TELEGRAM_SETTINGS.streamCommandText),
    progressCommentary: booleanValue(input.progressCommentary, DEFAULT_TELEGRAM_SETTINGS.progressCommentary),
    toolProgress: booleanValue(input.toolProgress, DEFAULT_TELEGRAM_SETTINGS.toolProgress),
    linkPreview: booleanValue(input.linkPreview, DEFAULT_TELEGRAM_SETTINGS.linkPreview),
    replyToMode: enumValue(input.replyToMode, ['off', 'first', 'all'], DEFAULT_TELEGRAM_SETTINGS.replyToMode),
    inlineButtons: enumValue(input.inlineButtons, ['off', 'dm', 'group', 'all', 'allowlist'], DEFAULT_TELEGRAM_SETTINGS.inlineButtons),
    richMessages: booleanValue(input.richMessages, DEFAULT_TELEGRAM_SETTINGS.richMessages),
    widgets: booleanValue(input.widgets, DEFAULT_TELEGRAM_SETTINGS.widgets),
    markdownTableMode: enumValue(input.markdownTableMode, ['off', 'bullets', 'code', 'block'], DEFAULT_TELEGRAM_SETTINGS.markdownTableMode),
    responsePrefix: boundedText(input.responsePrefix, DEFAULT_TELEGRAM_SETTINGS.responsePrefix, 200),
    dmPolicy: enumValue(input.dmPolicy, ['pairing', 'allowlist', 'open', 'disabled'], DEFAULT_TELEGRAM_SETTINGS.dmPolicy),
    allowFrom: boundedText(input.allowFrom, DEFAULT_TELEGRAM_SETTINGS.allowFrom, 2_000),
    groupPolicy: enumValue(input.groupPolicy, ['open', 'allowlist', 'disabled'], DEFAULT_TELEGRAM_SETTINGS.groupPolicy),
    groupAllowFrom: boundedText(input.groupAllowFrom, DEFAULT_TELEGRAM_SETTINGS.groupAllowFrom, 2_000),
    groupChatIds: boundedText(input.groupChatIds, DEFAULT_TELEGRAM_SETTINGS.groupChatIds, 2_000),
    groupRequireMention: booleanValue(input.groupRequireMention, DEFAULT_TELEGRAM_SETTINGS.groupRequireMention),
    customCommands: boundedMultilineText(input.customCommands, DEFAULT_TELEGRAM_SETTINGS.customCommands, 8_000),
    historyLimit: boundedNumber(input.historyLimit, DEFAULT_TELEGRAM_SETTINGS.historyLimit, 0, 200),
    dmHistoryLimit: boundedNumber(input.dmHistoryLimit, DEFAULT_TELEGRAM_SETTINGS.dmHistoryLimit, 0, 200),
    textChunkLimit: boundedNumber(input.textChunkLimit, DEFAULT_TELEGRAM_SETTINGS.textChunkLimit, 100, 4_096),
    mediaMaxMb: boundedNumber(input.mediaMaxMb, DEFAULT_TELEGRAM_SETTINGS.mediaMaxMb, 1, 2_000),
    errorPolicy: enumValue(input.errorPolicy, ['always', 'once', 'silent'], DEFAULT_TELEGRAM_SETTINGS.errorPolicy),
    silentErrorReplies: booleanValue(input.silentErrorReplies, DEFAULT_TELEGRAM_SETTINGS.silentErrorReplies),
    configWrites: booleanValue(input.configWrites, DEFAULT_TELEGRAM_SETTINGS.configWrites),
    sendMessage: booleanValue(input.sendMessage, DEFAULT_TELEGRAM_SETTINGS.sendMessage),
    editMessage: booleanValue(input.editMessage, DEFAULT_TELEGRAM_SETTINGS.editMessage),
    deleteMessage: booleanValue(input.deleteMessage, DEFAULT_TELEGRAM_SETTINGS.deleteMessage),
    reactions: booleanValue(input.reactions, DEFAULT_TELEGRAM_SETTINGS.reactions),
    sticker: booleanValue(input.sticker, DEFAULT_TELEGRAM_SETTINGS.sticker),
    poll: booleanValue(input.poll, DEFAULT_TELEGRAM_SETTINGS.poll),
    createForumTopic: booleanValue(input.createForumTopic, DEFAULT_TELEGRAM_SETTINGS.createForumTopic),
    editForumTopic: booleanValue(input.editForumTopic, DEFAULT_TELEGRAM_SETTINGS.editForumTopic),
    joinIntro: booleanValue(input.joinIntro, DEFAULT_TELEGRAM_SETTINGS.joinIntro),
    autoTopicLabel: booleanValue(input.autoTopicLabel, DEFAULT_TELEGRAM_SETTINGS.autoTopicLabel),
    networkAutoSelectFamily: enumValue(input.networkAutoSelectFamily, ['on', 'off'], DEFAULT_TELEGRAM_SETTINGS.networkAutoSelectFamily),
    networkDnsResultOrder: enumValue(input.networkDnsResultOrder, ['ipv4first', 'verbatim'], DEFAULT_TELEGRAM_SETTINGS.networkDnsResultOrder),
    networkDangerouslyAllowPrivateNetwork: booleanValue(input.networkDangerouslyAllowPrivateNetwork, DEFAULT_TELEGRAM_SETTINGS.networkDangerouslyAllowPrivateNetwork),
    execApprovalsEnabled: enumValue(input.execApprovalsEnabled, ['auto', 'on', 'off'], DEFAULT_TELEGRAM_SETTINGS.execApprovalsEnabled),
    execApprovalTarget: enumValue(input.execApprovalTarget, ['dm', 'channel', 'both'], DEFAULT_TELEGRAM_SETTINGS.execApprovalTarget),
    execApprovalApprovers: boundedText(input.execApprovalApprovers, DEFAULT_TELEGRAM_SETTINGS.execApprovalApprovers, 2_000),
    execApprovalAgentFilter: boundedText(input.execApprovalAgentFilter, DEFAULT_TELEGRAM_SETTINGS.execApprovalAgentFilter, 2_000),
    execApprovalSessionFilter: boundedText(input.execApprovalSessionFilter, DEFAULT_TELEGRAM_SETTINGS.execApprovalSessionFilter, 2_000),
    reactionNotifications: enumValue(input.reactionNotifications, ['off', 'own', 'all'], DEFAULT_TELEGRAM_SETTINGS.reactionNotifications),
    reactionLevel: enumValue(input.reactionLevel, ['off', 'ack', 'minimal', 'extensive'], DEFAULT_TELEGRAM_SETTINGS.reactionLevel),
    ackReactionScope: enumValue(input.ackReactionScope, ['off', 'direct', 'all', 'group-all', 'group-mentions'], DEFAULT_TELEGRAM_SETTINGS.ackReactionScope),
  }
}

function parseJsonObject(output: string): Record<string, unknown> | null {
  // eslint-disable-next-line no-control-regex
  const cleaned = String(output || '').replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  if (!cleaned) return null
  try {
    const parsed = JSON.parse(cleaned) as unknown
    return isRecord(parsed) ? parsed : null
  } catch {
    const start = cleaned.indexOf('{')
    const end = cleaned.lastIndexOf('}')
    if (start < 0 || end <= start) return null
    try {
      const parsed = JSON.parse(cleaned.slice(start, end + 1)) as unknown
      return isRecord(parsed) ? parsed : null
    } catch {
      return null
    }
  }
}

function telegramConfigFromRoot(root: Record<string, unknown>): Record<string, unknown> {
  if (isRecord(root.telegram)) return root.telegram
  const channels = recordAt(root, 'channels')
  return isRecord(channels.telegram) ? channels.telegram : root
}

export function parseTelegramConfigOutput(output: string): Partial<TelegramSettings> | null {
  const root = parseJsonObject(output)
  if (!root) return null
  const telegram = telegramConfigFromRoot(root)
  const commands = recordAt(telegram, 'commands')
  const streaming = recordAt(telegram, 'streaming')
  const preview = recordAt(streaming, 'preview')
  const progress = recordAt(streaming, 'progress')
  const capabilities = recordAt(telegram, 'capabilities')
  const actions = recordAt(telegram, 'actions')
  const groups = recordAt(telegram, 'groups')
  const markdown = recordAt(telegram, 'markdown')
  const network = recordAt(telegram, 'network')
  const messages = isRecord(root.messages) ? root.messages : root.ackReactionScope !== undefined ? root : {}
  const result: Partial<TelegramSettings> = {}
  const setBoolean = <Key extends keyof TelegramSettings>(key: Key, value: unknown) => {
    if (typeof value === 'boolean') result[key] = value as TelegramSettings[Key]
  }
  const setNumber = <Key extends keyof TelegramSettings>(key: Key, value: unknown, min: number, max: number) => {
    if (typeof value === 'number' && Number.isFinite(value)) result[key] = boundedNumber(value, 0, min, max) as TelegramSettings[Key]
  }
  const setEnum = <Key extends keyof TelegramSettings, Value extends string>(key: Key, value: unknown, allowed: readonly Value[]) => {
    if (typeof value === 'string' && allowed.includes(value as Value)) result[key] = value as TelegramSettings[Key]
  }

  if (commands.native === true) result.nativeCommands = 'on'
  else if (commands.native === false) result.nativeCommands = 'off'
  else setEnum('nativeCommands', commands.native, ['auto', 'on', 'off'] as const)
  if (commands.nativeSkills === true) result.nativeSkills = 'on'
  else if (commands.nativeSkills === false) result.nativeSkills = 'off'
  else setEnum('nativeSkills', commands.nativeSkills, ['auto', 'on', 'off'] as const)
  setEnum('streamingMode', streaming.mode, ['off', 'partial', 'block', 'progress'] as const)
  setEnum('streamChunkMode', streaming.chunkMode, ['length', 'newline'] as const)
  const previewMode = isTelegramPreviewStreamingMode(streaming.mode)
  setEnum('streamCommandText', previewMode ? preview.commandText : progress.commandText, ['status', 'raw'] as const)
  setBoolean('progressCommentary', progress.commentary)
  result.toolProgress = booleanValue(previewMode ? preview.toolProgress : progress.toolProgress, telegramToolProgressDefault(streaming.mode))
  setBoolean('linkPreview', telegram.linkPreview)
  setEnum('replyToMode', telegram.replyToMode, ['off', 'first', 'all'] as const)
  setEnum('inlineButtons', capabilities.inlineButtons, ['off', 'dm', 'group', 'all', 'allowlist'] as const)
  setBoolean('richMessages', telegram.richMessages)
  setBoolean('widgets', telegram.widgets)
  setEnum('markdownTableMode', markdown.tables, ['off', 'bullets', 'code', 'block'] as const)
  if (typeof telegram.responsePrefix === 'string') result.responsePrefix = boundedText(telegram.responsePrefix, '', 200)
  setEnum('dmPolicy', telegram.dmPolicy, ['pairing', 'allowlist', 'open', 'disabled'] as const)
  if (Array.isArray(telegram.allowFrom)) {
    result.allowFrom = telegram.allowFrom.map((entry) => String(entry).trim()).filter(Boolean).join(', ')
  }
  setEnum('groupPolicy', telegram.groupPolicy, ['open', 'allowlist', 'disabled'] as const)
  if (Array.isArray(telegram.groupAllowFrom)) result.groupAllowFrom = telegramStringArrayText(telegram.groupAllowFrom)
  const configuredGroupIds = Object.keys(groups)
  result.groupChatIds = configuredGroupIds.join(', ')
  const groupMentionValues = configuredGroupIds
    .map((id) => groups[id])
    .filter(isRecord)
    .map((group) => group.requireMention)
    .filter((value): value is boolean => typeof value === 'boolean')
  if (typeof groups['*'] === 'object' && groups['*'] !== null && typeof (groups['*'] as Record<string, unknown>).requireMention === 'boolean') {
    result.groupRequireMention = (groups['*'] as Record<string, unknown>).requireMention as boolean
  } else if (groupMentionValues.length && groupMentionValues.every((value) => value === groupMentionValues[0])) {
    result.groupRequireMention = groupMentionValues[0]
  }
  result.customCommands = telegramCustomCommandsText(telegram.customCommands)
  setNumber('historyLimit', telegram.historyLimit, 0, 200)
  setNumber('dmHistoryLimit', telegram.dmHistoryLimit, 0, 200)
  setNumber('textChunkLimit', telegram.textChunkLimit, 100, 4_096)
  setNumber('mediaMaxMb', telegram.mediaMaxMb, 1, 2_000)
  setEnum('errorPolicy', telegram.errorPolicy, ['always', 'once', 'silent'] as const)
  setBoolean('silentErrorReplies', telegram.silentErrorReplies)
  setBoolean('configWrites', telegram.configWrites)
  setBoolean('sendMessage', actions.sendMessage)
  setBoolean('editMessage', actions.editMessage)
  setBoolean('deleteMessage', actions.deleteMessage)
  setBoolean('reactions', actions.reactions)
  setBoolean('sticker', actions.sticker)
  setBoolean('poll', actions.poll)
  setBoolean('createForumTopic', actions.createForumTopic)
  setBoolean('editForumTopic', actions.editForumTopic)
  setBoolean('joinIntro', telegram.joinIntro)
  if (typeof telegram.autoTopicLabel === 'boolean') result.autoTopicLabel = telegram.autoTopicLabel
  else if (isRecord(telegram.autoTopicLabel)) setBoolean('autoTopicLabel', telegram.autoTopicLabel.enabled)
  if (network.autoSelectFamily === true) result.networkAutoSelectFamily = 'on'
  else if (network.autoSelectFamily === false) result.networkAutoSelectFamily = 'off'
  setEnum('networkDnsResultOrder', network.dnsResultOrder, ['ipv4first', 'verbatim'] as const)
  result.networkDangerouslyAllowPrivateNetwork = booleanValue(
    network.dangerouslyAllowPrivateNetwork,
    DEFAULT_TELEGRAM_SETTINGS.networkDangerouslyAllowPrivateNetwork,
  )
  const execApprovals = recordAt(telegram, 'execApprovals')
  if (execApprovals.enabled === true) result.execApprovalsEnabled = 'on'
  else if (execApprovals.enabled === false) result.execApprovalsEnabled = 'off'
  else setEnum('execApprovalsEnabled', execApprovals.enabled, ['auto', 'on', 'off'] as const)
  setEnum('execApprovalTarget', execApprovals.target, ['dm', 'channel', 'both'] as const)
  if (Array.isArray(execApprovals.approvers)) result.execApprovalApprovers = telegramStringArrayText(execApprovals.approvers)
  if (Array.isArray(execApprovals.agentFilter)) result.execApprovalAgentFilter = telegramStringArrayText(execApprovals.agentFilter)
  if (Array.isArray(execApprovals.sessionFilter)) result.execApprovalSessionFilter = telegramStringArrayText(execApprovals.sessionFilter)
  setEnum('reactionNotifications', telegram.reactionNotifications, ['off', 'own', 'all'] as const)
  setEnum('reactionLevel', telegram.reactionLevel, ['off', 'ack', 'minimal', 'extensive'] as const)
  setEnum('ackReactionScope', messages.ackReactionScope, ['off', 'direct', 'all', 'group-all', 'group-mentions'] as const)
  return result
}

/**
 * Resolve the visible draft separately from the effective Gateway baseline.
 * Automnia enables its supported beta/action defaults, while OpenClaw keeps a
 * few of those opt-in by default. Retain explicit Gateway opt-outs and report
 * the true live baseline so Save writes the requested defaults when needed.
 */
export function telegramSettingsFromGatewayConfig(
  savedSettings: Partial<TelegramSettings> | null | undefined,
  telegramOutput: string,
  messagesOutput: string,
): { settings: TelegramSettings; gatewaySettings: TelegramSettings } | null {
  const telegramRoot = parseJsonObject(telegramOutput)
  const messagesRoot = parseJsonObject(messagesOutput)
  if (!telegramRoot) return null
  const telegramConfig = telegramConfigFromRoot(telegramRoot)
  const parsedTelegram = parseTelegramConfigOutput(telegramOutput)
  if (!parsedTelegram) return null
  const parsedMessages = messagesRoot ? parseTelegramConfigOutput(messagesOutput) || {} : {}
  const parsedReactionSetting = parsedMessages.ackReactionScope === undefined
    ? {}
    : { ackReactionScope: parsedMessages.ackReactionScope }
  const streaming = recordAt(telegramConfig, 'streaming')
  const activeStreamConfig = isTelegramPreviewStreamingMode(streaming.mode)
    ? recordAt(streaming, 'preview')
    : recordAt(streaming, 'progress')
  const commands = recordAt(telegramConfig, 'commands')
  const actions = recordAt(telegramConfig, 'actions')
  const settings = normalizeTelegramSettings({
    ...savedSettings,
    ...parsedTelegram,
    ...(!Array.isArray(telegramConfig.allowFrom) ? { allowFrom: '' } : {}),
    ...(!Array.isArray(telegramConfig.groupAllowFrom) ? { groupAllowFrom: '' } : {}),
    ...(parsedTelegram.nativeCommands === undefined ? { nativeCommands: DEFAULT_TELEGRAM_SETTINGS.nativeCommands } : {}),
    ...(parsedTelegram.nativeSkills === undefined ? { nativeSkills: DEFAULT_TELEGRAM_SETTINGS.nativeSkills } : {}),
    ...(typeof telegramConfig.richMessages !== 'boolean' ? { richMessages: DEFAULT_TELEGRAM_SETTINGS.richMessages } : {}),
    ...(typeof telegramConfig.widgets !== 'boolean' ? { widgets: DEFAULT_TELEGRAM_SETTINGS.widgets } : {}),
    ...(typeof actions.sendMessage !== 'boolean' ? { sendMessage: DEFAULT_TELEGRAM_SETTINGS.sendMessage } : {}),
    ...(typeof actions.editMessage !== 'boolean' ? { editMessage: DEFAULT_TELEGRAM_SETTINGS.editMessage } : {}),
    ...(typeof actions.deleteMessage !== 'boolean' ? { deleteMessage: DEFAULT_TELEGRAM_SETTINGS.deleteMessage } : {}),
    ...(typeof actions.reactions !== 'boolean' ? { reactions: DEFAULT_TELEGRAM_SETTINGS.reactions } : {}),
    ...(typeof actions.sticker !== 'boolean' ? { sticker: DEFAULT_TELEGRAM_SETTINGS.sticker } : {}),
    ...(typeof actions.poll !== 'boolean' ? { poll: DEFAULT_TELEGRAM_SETTINGS.poll } : {}),
    ...(typeof actions.createForumTopic !== 'boolean' ? { createForumTopic: DEFAULT_TELEGRAM_SETTINGS.createForumTopic } : {}),
    ...(typeof actions.editForumTopic !== 'boolean' ? { editForumTopic: DEFAULT_TELEGRAM_SETTINGS.editForumTopic } : {}),
    ...(typeof activeStreamConfig.toolProgress !== 'boolean' ? { toolProgress: DEFAULT_TELEGRAM_SETTINGS.toolProgress } : {}),
    ...parsedReactionSetting,
  })
  const gatewaySettings = normalizeTelegramSettings({
    ...parsedTelegram,
    ...parsedReactionSetting,
    ...(commands.native === undefined ? { nativeCommands: 'auto' } : {}),
    ...(commands.nativeSkills === undefined ? { nativeSkills: 'auto' } : {}),
    ...(typeof telegramConfig.richMessages !== 'boolean' ? { richMessages: false } : {}),
    ...(typeof telegramConfig.widgets !== 'boolean' ? { widgets: false } : {}),
    ...(typeof actions.sendMessage !== 'boolean' ? { sendMessage: false } : {}),
    ...(typeof actions.editMessage !== 'boolean' ? { editMessage: false } : {}),
    ...(typeof actions.deleteMessage !== 'boolean' ? { deleteMessage: false } : {}),
    ...(typeof actions.reactions !== 'boolean' ? { reactions: false } : {}),
    ...(typeof actions.sticker !== 'boolean' ? { sticker: false } : {}),
    ...(typeof actions.poll !== 'boolean' ? { poll: false } : {}),
    ...(typeof actions.createForumTopic !== 'boolean' ? { createForumTopic: false } : {}),
    ...(typeof actions.editForumTopic !== 'boolean' ? { editForumTopic: false } : {}),
  })
  return { settings, gatewaySettings }
}

export function readTelegramSettings(): TelegramSettings {
  if (typeof window === 'undefined') return DEFAULT_TELEGRAM_SETTINGS
  try {
    const raw = readPreferenceValue(TELEGRAM_SETTINGS_STORAGE_KEY)
    return normalizeTelegramSettings(raw ? JSON.parse(raw) as Partial<TelegramSettings> : null)
  } catch {
    return DEFAULT_TELEGRAM_SETTINGS
  }
}

export function saveTelegramSettings(settings: TelegramSettings): void {
  if (typeof window === 'undefined') return
  savePreferenceEntries([[TELEGRAM_SETTINGS_STORAGE_KEY, JSON.stringify(normalizeTelegramSettings(settings))]])
}

type TelegramSettingKey = keyof TelegramSettings
type TelegramCustomCommand = { command: string; description: string }
type TelegramSettingValue = string | number | boolean | string[] | TelegramCustomCommand[] | Record<string, unknown>
type TelegramSettingPath = string | ((settings: TelegramSettings) => string)
type TelegramSettingDefinition = {
  key: TelegramSettingKey
  path: TelegramSettingPath
  read: (settings: TelegramSettings) => TelegramSettingValue
}

const TELEGRAM_SETTING_DEFINITIONS: TelegramSettingDefinition[] = [
  { key: 'nativeCommands', path: 'channels.telegram.commands.native', read: (settings) => settings.nativeCommands === 'on' ? true : settings.nativeCommands === 'off' ? false : 'auto' },
  { key: 'nativeSkills', path: 'channels.telegram.commands.nativeSkills', read: (settings) => settings.nativeSkills === 'on' ? true : settings.nativeSkills === 'off' ? false : 'auto' },
  { key: 'streamingMode', path: 'channels.telegram.streaming.mode', read: (settings) => settings.streamingMode },
  { key: 'streamChunkMode', path: 'channels.telegram.streaming.chunkMode', read: (settings) => settings.streamChunkMode },
  { key: 'streamCommandText', path: (settings) => isTelegramPreviewStreamingMode(settings.streamingMode) ? 'channels.telegram.streaming.preview.commandText' : 'channels.telegram.streaming.progress.commandText', read: (settings) => settings.streamCommandText },
  { key: 'progressCommentary', path: 'channels.telegram.streaming.progress.commentary', read: (settings) => settings.progressCommentary },
  { key: 'toolProgress', path: (settings) => telegramToolProgressConfigPath(settings.streamingMode), read: (settings) => settings.toolProgress },
  { key: 'linkPreview', path: 'channels.telegram.linkPreview', read: (settings) => settings.linkPreview },
  { key: 'replyToMode', path: 'channels.telegram.replyToMode', read: (settings) => settings.replyToMode },
  { key: 'inlineButtons', path: 'channels.telegram.capabilities.inlineButtons', read: (settings) => settings.inlineButtons },
  { key: 'richMessages', path: 'channels.telegram.richMessages', read: (settings) => settings.richMessages },
  { key: 'widgets', path: 'channels.telegram.widgets', read: (settings) => settings.widgets },
  { key: 'markdownTableMode', path: 'channels.telegram.markdown.tables', read: (settings) => settings.markdownTableMode },
  { key: 'responsePrefix', path: 'channels.telegram.responsePrefix', read: (settings) => settings.responsePrefix },
  { key: 'dmPolicy', path: 'channels.telegram.dmPolicy', read: (settings) => settings.dmPolicy },
  { key: 'allowFrom', path: 'channels.telegram.allowFrom', read: (settings) => telegramAllowFromEntries(normalizeTelegramAllowFromText(settings.allowFrom, settings.dmPolicy)) },
  { key: 'groupPolicy', path: 'channels.telegram.groupPolicy', read: (settings) => settings.groupPolicy },
  { key: 'groupAllowFrom', path: 'channels.telegram.groupAllowFrom', read: (settings) => telegramGroupAllowFromEntries(settings.groupAllowFrom) },
  { key: 'groupChatIds', path: 'channels.telegram.groups', read: (settings) => telegramGroupRegistryValue(settings.groupChatIds, settings.groupRequireMention) },
  { key: 'customCommands', path: 'channels.telegram.customCommands', read: (settings) => telegramCustomCommandEntries(settings.customCommands) },
  { key: 'historyLimit', path: 'channels.telegram.historyLimit', read: (settings) => settings.historyLimit },
  { key: 'dmHistoryLimit', path: 'channels.telegram.dmHistoryLimit', read: (settings) => settings.dmHistoryLimit },
  { key: 'textChunkLimit', path: 'channels.telegram.textChunkLimit', read: (settings) => settings.textChunkLimit },
  { key: 'mediaMaxMb', path: 'channels.telegram.mediaMaxMb', read: (settings) => settings.mediaMaxMb },
  { key: 'errorPolicy', path: 'channels.telegram.errorPolicy', read: (settings) => settings.errorPolicy },
  { key: 'silentErrorReplies', path: 'channels.telegram.silentErrorReplies', read: (settings) => settings.silentErrorReplies },
  { key: 'configWrites', path: 'channels.telegram.configWrites', read: (settings) => settings.configWrites },
  { key: 'sendMessage', path: 'channels.telegram.actions.sendMessage', read: (settings) => settings.sendMessage },
  { key: 'editMessage', path: 'channels.telegram.actions.editMessage', read: (settings) => settings.editMessage },
  { key: 'deleteMessage', path: 'channels.telegram.actions.deleteMessage', read: (settings) => settings.deleteMessage },
  { key: 'reactions', path: 'channels.telegram.actions.reactions', read: (settings) => settings.reactions },
  { key: 'sticker', path: 'channels.telegram.actions.sticker', read: (settings) => settings.sticker },
  { key: 'poll', path: 'channels.telegram.actions.poll', read: (settings) => settings.poll },
  { key: 'createForumTopic', path: 'channels.telegram.actions.createForumTopic', read: (settings) => settings.createForumTopic },
  { key: 'editForumTopic', path: 'channels.telegram.actions.editForumTopic', read: (settings) => settings.editForumTopic },
  { key: 'joinIntro', path: 'channels.telegram.joinIntro', read: (settings) => settings.joinIntro },
  // OpenClaw also allows a custom prompt under this object. Patch only its
  // enabled flag so a UI toggle does not replace the user's prompt.
  { key: 'autoTopicLabel', path: 'channels.telegram.autoTopicLabel.enabled', read: (settings) => settings.autoTopicLabel },
  { key: 'networkAutoSelectFamily', path: 'channels.telegram.network.autoSelectFamily', read: (settings) => settings.networkAutoSelectFamily === 'on' },
  { key: 'networkDnsResultOrder', path: 'channels.telegram.network.dnsResultOrder', read: (settings) => settings.networkDnsResultOrder },
  { key: 'networkDangerouslyAllowPrivateNetwork', path: 'channels.telegram.network.dangerouslyAllowPrivateNetwork', read: (settings) => settings.networkDangerouslyAllowPrivateNetwork },
  { key: 'execApprovalsEnabled', path: 'channels.telegram.execApprovals.enabled', read: (settings) => settings.execApprovalsEnabled === 'on' ? true : settings.execApprovalsEnabled === 'off' ? false : 'auto' },
  { key: 'execApprovalTarget', path: 'channels.telegram.execApprovals.target', read: (settings) => settings.execApprovalTarget },
  { key: 'execApprovalApprovers', path: 'channels.telegram.execApprovals.approvers', read: (settings) => telegramNumericIdEntries(settings.execApprovalApprovers, 'execApprovalApprovers') },
  { key: 'execApprovalAgentFilter', path: 'channels.telegram.execApprovals.agentFilter', read: (settings) => telegramFilterEntries(settings.execApprovalAgentFilter, 'execApprovalAgentFilter') },
  { key: 'execApprovalSessionFilter', path: 'channels.telegram.execApprovals.sessionFilter', read: (settings) => telegramFilterEntries(settings.execApprovalSessionFilter, 'execApprovalSessionFilter') },
  { key: 'reactionNotifications', path: 'channels.telegram.reactionNotifications', read: (settings) => settings.reactionNotifications },
  { key: 'reactionLevel', path: 'channels.telegram.reactionLevel', read: (settings) => settings.reactionLevel },
  { key: 'ackReactionScope', path: 'messages.ackReactionScope', read: (settings) => settings.ackReactionScope },
]

function telegramNumericIdEntries(value: string, key: string): string[] {
  const entries = value.split(/[\s,;]+/u).map((entry) => entry.trim()).filter(Boolean).map((entry) => entry.replace(/^tg:/iu, ''))
  if (entries.some((entry) => !/^[1-9]\d{0,19}$/u.test(entry))) {
    throw new Error(`${key} must contain positive numeric Telegram user IDs.`)
  }
  return Array.from(new Set(entries))
}

function telegramGroupAllowFromEntries(value: string): string[] {
  const entries = value.split(/[\s,;]+/u).map((entry) => entry.trim()).filter(Boolean)
  const normalized = entries.map((entry) => entry.replace(/^(?:telegram|tg):/iu, ''))
  if (normalized.some((entry) => entry !== '*' && !/^[1-9]\d{0,19}$/u.test(entry))) {
    throw new Error('groupAllowFrom must contain positive numeric Telegram user IDs or * for any sender.')
  }
  return Array.from(new Set(normalized))
}

function telegramGroupRegistryValue(value: string, requireMention: boolean): Record<string, unknown> {
  const entries = value.split(/[\s,;]+/u).map((entry) => entry.trim()).filter(Boolean)
  if (entries.some((entry) => entry !== '*' && !/^-?[1-9]\d{0,19}$/u.test(entry))) {
    throw new Error('Group chat IDs must be negative numeric Telegram chat IDs, or * for every group.')
  }
  return Object.fromEntries(Array.from(new Set(entries)).map((id) => [id, { requireMention }]))
}

function telegramFilterEntries(value: string, key: string): string[] {
  const entries = value.split(/[\n,;]+/u).map((entry) => entry.trim()).filter(Boolean)
  if (entries.some((entry) => entry.length > 160 || hasTelegramControlCharacters(entry))) {
    throw new Error(`${key} contains an invalid or overlong filter.`)
  }
  return Array.from(new Set(entries))
}

function telegramCustomCommandEntries(value: string): TelegramCustomCommand[] {
  const lines = value.split('\n').map((line) => line.trim()).filter(Boolean)
  const seen = new Set<string>()
  return lines.map((line) => {
    const match = /^\/?([a-z0-9_]{1,32})\s+(.+)$/iu.exec(line)
    if (!match) throw new Error('Custom Telegram commands must use one line each: command description.')
    const command = match[1].toLowerCase()
    const description = match[2].trim()
    if (!description || description.length > 256 || hasTelegramControlCharacters(description)) {
      throw new Error('Custom Telegram command descriptions must be 1 to 256 printable characters.')
    }
    if (seen.has(command)) throw new Error(`Custom Telegram command /${command} appears more than once.`)
    seen.add(command)
    return { command, description }
  })
}

export function telegramSettingCommandEntries(settings: TelegramSettings): Array<{ key: TelegramSettingKey; command: string }> {
  const normalized = normalizeTelegramSettings(settings)
  const value = (input: TelegramSettingValue) => JSON.stringify(input)
  return TELEGRAM_SETTING_DEFINITIONS.map(({ key, path, read }) => {
    const resolvedPath = typeof path === 'string' ? path : path(normalized)
    return { key, command: `config set ${resolvedPath} ${value(read(normalized))}` }
  })
}

export function changedTelegramSettingKeys(nextSettings: TelegramSettings, gatewaySettings: TelegramSettings): TelegramSettingKey[] {
  const next = normalizeTelegramSettings(nextSettings)
  const current = normalizeTelegramSettings(gatewaySettings)
  const currentEntries = new Map(telegramSettingCommandEntries(current).map(({ key, command }) => [key, command]))
  const changed = telegramSettingCommandEntries(next)
    .filter(({ key, command }) => command !== currentEntries.get(key))
    .map(({ key }) => key)
  // The one UI preference is persisted under a different OpenClaw subtree for
  // answer previews and quiet progress drafts. Reapply it when the mode flips.
  if (next.streamingMode !== current.streamingMode && !changed.includes('toolProgress')) changed.push('toolProgress')
  // Clear an old wildcard even if the selected policy was already changed in
  // another client. OpenClaw treats allowFrom:["*"] as public access.
  if (next.dmPolicy !== 'open' && telegramAllowFromEntries(next.allowFrom).includes('*') && !changed.includes('allowFrom')) {
    changed.push('allowFrom')
  }
  return changed
}

export function telegramSettingBatchCommand(settings: TelegramSettings, keys?: readonly TelegramSettingKey[]): string {
  const normalized = normalizeTelegramSettings(settings)
  const allowedKeys = keys ? new Set(keys) : null
  const batch: Array<{ path: string; value: TelegramSettingValue | string[] }> = TELEGRAM_SETTING_DEFINITIONS
    .filter(({ key }) => !allowedKeys || allowedKeys.has(key))
    .map(({ path, read }) => ({
      path: typeof path === 'string' ? path : path(normalized),
      value: read(normalized),
    }))
  if (normalized.dmPolicy === 'open' && !batch.some((entry) => entry.path === 'channels.telegram.allowFrom')) {
    const entries = telegramAllowFromEntries(normalized.allowFrom)
    if (!entries.includes('*')) entries.unshift('*')
    batch.push({ path: 'channels.telegram.allowFrom', value: entries })
  }
  const payload = JSON.stringify(batch).replace(/'/g, "'\\''")
  return `config set --batch-json '${payload}'`
}

export function telegramSettingCommands(settings: TelegramSettings): string[] {
  const normalized = normalizeTelegramSettings(settings)
  const commands = telegramSettingCommandEntries(normalized).map(({ command }) => command)
  return commands
}
