import { telegramStreamCommandTextConfigPath, telegramToolProgressConfigPath } from '../../../src/components/settings/telegramSettingsContract'

type TelegramSettingPatchField = {
  path: string
  pathForSettings?: (settings: Record<string, unknown>) => string
  encode: (value: unknown) => unknown
}

const TELEGRAM_SETTING_PATCH_FIELDS: Record<string, TelegramSettingPatchField> = {
  nativeCommands: { path: 'channels.telegram.commands.native', encode: (value) => telegramNativeCommandValue(value, 'nativeCommands') },
  nativeSkills: { path: 'channels.telegram.commands.nativeSkills', encode: (value) => telegramNativeCommandValue(value, 'nativeSkills') },
  streamingMode: { path: 'channels.telegram.streaming.mode', encode: (value) => telegramEnumValue(value, 'streamingMode', ['off', 'partial', 'block', 'progress']) },
  streamChunkMode: { path: 'channels.telegram.streaming.chunkMode', encode: (value) => telegramEnumValue(value, 'streamChunkMode', ['length', 'newline']) },
  streamCommandText: { path: 'channels.telegram.streaming.progress.commandText', pathForSettings: (settings) => telegramStreamCommandTextConfigPath(settings.streamingMode), encode: (value) => telegramEnumValue(value, 'streamCommandText', ['status', 'raw']) },
  progressCommentary: { path: 'channels.telegram.streaming.progress.commentary', encode: (value) => telegramBooleanValue(value, 'progressCommentary') },
  toolProgress: {
    path: 'channels.telegram.streaming.progress.toolProgress',
    pathForSettings: (settings) => telegramToolProgressConfigPath(settings.streamingMode),
    encode: (value) => telegramBooleanValue(value, 'toolProgress'),
  },
  linkPreview: { path: 'channels.telegram.linkPreview', encode: (value) => telegramBooleanValue(value, 'linkPreview') },
  replyToMode: { path: 'channels.telegram.replyToMode', encode: (value) => telegramEnumValue(value, 'replyToMode', ['off', 'first', 'all']) },
  inlineButtons: { path: 'channels.telegram.capabilities.inlineButtons', encode: (value) => telegramEnumValue(value, 'inlineButtons', ['off', 'dm', 'group', 'all', 'allowlist']) },
  richMessages: { path: 'channels.telegram.richMessages', encode: (value) => telegramBooleanValue(value, 'richMessages') },
  widgets: { path: 'channels.telegram.widgets', encode: (value) => telegramBooleanValue(value, 'widgets') },
  markdownTableMode: { path: 'channels.telegram.markdown.tables', encode: (value) => telegramEnumValue(value, 'markdownTableMode', ['off', 'bullets', 'code', 'block']) },
  responsePrefix: { path: 'channels.telegram.responsePrefix', encode: (value) => telegramTextValue(value, 'responsePrefix', 200) },
  dmPolicy: { path: 'channels.telegram.dmPolicy', encode: (value) => telegramEnumValue(value, 'dmPolicy', ['pairing', 'allowlist', 'open', 'disabled']) },
  allowFrom: { path: 'channels.telegram.allowFrom', encode: (value) => telegramAllowFromValue(value, 'allowFrom') },
  groupPolicy: { path: 'channels.telegram.groupPolicy', encode: (value) => telegramEnumValue(value, 'groupPolicy', ['open', 'allowlist', 'disabled']) },
  groupAllowFrom: { path: 'channels.telegram.groupAllowFrom', encode: telegramGroupAllowFromValue },
  customCommands: { path: 'channels.telegram.customCommands', encode: (value) => telegramCustomCommandsValue(value, 'customCommands') },
  historyLimit: { path: 'channels.telegram.historyLimit', encode: (value) => telegramIntegerValue(value, 'historyLimit', 0, 200) },
  dmHistoryLimit: { path: 'channels.telegram.dmHistoryLimit', encode: (value) => telegramIntegerValue(value, 'dmHistoryLimit', 0, 200) },
  textChunkLimit: { path: 'channels.telegram.textChunkLimit', encode: (value) => telegramIntegerValue(value, 'textChunkLimit', 100, 4096) },
  mediaMaxMb: { path: 'channels.telegram.mediaMaxMb', encode: (value) => telegramIntegerValue(value, 'mediaMaxMb', 1, 2000) },
  errorPolicy: { path: 'channels.telegram.errorPolicy', encode: (value) => telegramEnumValue(value, 'errorPolicy', ['always', 'once', 'silent']) },
  silentErrorReplies: { path: 'channels.telegram.silentErrorReplies', encode: (value) => telegramBooleanValue(value, 'silentErrorReplies') },
  configWrites: { path: 'channels.telegram.configWrites', encode: (value) => telegramBooleanValue(value, 'configWrites') },
  sendMessage: { path: 'channels.telegram.actions.sendMessage', encode: (value) => telegramBooleanValue(value, 'sendMessage') },
  editMessage: { path: 'channels.telegram.actions.editMessage', encode: (value) => telegramBooleanValue(value, 'editMessage') },
  deleteMessage: { path: 'channels.telegram.actions.deleteMessage', encode: (value) => telegramBooleanValue(value, 'deleteMessage') },
  reactions: { path: 'channels.telegram.actions.reactions', encode: (value) => telegramBooleanValue(value, 'reactions') },
  sticker: { path: 'channels.telegram.actions.sticker', encode: (value) => telegramBooleanValue(value, 'sticker') },
  poll: { path: 'channels.telegram.actions.poll', encode: (value) => telegramBooleanValue(value, 'poll') },
  createForumTopic: { path: 'channels.telegram.actions.createForumTopic', encode: (value) => telegramBooleanValue(value, 'createForumTopic') },
  editForumTopic: { path: 'channels.telegram.actions.editForumTopic', encode: (value) => telegramBooleanValue(value, 'editForumTopic') },
  joinIntro: { path: 'channels.telegram.joinIntro', encode: (value) => telegramBooleanValue(value, 'joinIntro') },
  autoTopicLabel: { path: 'channels.telegram.autoTopicLabel.enabled', encode: (value) => telegramBooleanValue(value, 'autoTopicLabel') },
  networkAutoSelectFamily: { path: 'channels.telegram.network.autoSelectFamily', encode: (value) => value === 'on' || value === 'off' ? value === 'on' : telegramInvalidSettingValue('networkAutoSelectFamily') },
  networkDnsResultOrder: { path: 'channels.telegram.network.dnsResultOrder', encode: (value) => telegramEnumValue(value, 'networkDnsResultOrder', ['ipv4first', 'verbatim']) },
  networkDangerouslyAllowPrivateNetwork: { path: 'channels.telegram.network.dangerouslyAllowPrivateNetwork', encode: (value) => telegramBooleanValue(value, 'networkDangerouslyAllowPrivateNetwork') },
  execApprovalsEnabled: { path: 'channels.telegram.execApprovals.enabled', encode: (value) => telegramNativeCommandValue(value, 'execApprovalsEnabled') },
  execApprovalTarget: { path: 'channels.telegram.execApprovals.target', encode: (value) => telegramEnumValue(value, 'execApprovalTarget', ['dm', 'channel', 'both']) },
  execApprovalApprovers: { path: 'channels.telegram.execApprovals.approvers', encode: (value) => telegramNumericIdArrayValue(value, 'execApprovalApprovers') },
  execApprovalAgentFilter: { path: 'channels.telegram.execApprovals.agentFilter', encode: (value) => telegramFilterArrayValue(value, 'execApprovalAgentFilter') },
  execApprovalSessionFilter: { path: 'channels.telegram.execApprovals.sessionFilter', encode: (value) => telegramFilterArrayValue(value, 'execApprovalSessionFilter') },
  reactionNotifications: { path: 'channels.telegram.reactionNotifications', encode: (value) => telegramEnumValue(value, 'reactionNotifications', ['off', 'own', 'all']) },
  reactionLevel: { path: 'channels.telegram.reactionLevel', encode: (value) => telegramEnumValue(value, 'reactionLevel', ['off', 'ack', 'minimal', 'extensive']) },
  ackReactionScope: { path: 'messages.ackReactionScope', encode: (value) => telegramEnumValue(value, 'ackReactionScope', ['off', 'direct', 'all', 'group-all', 'group-mentions']) },
}

function telegramInvalidSettingValue(key: string): never {
  throw new Error(`Invalid Telegram setting value for ${key}. Refresh the settings and try again.`)
}

function hasTelegramControlCharacters(value: string): boolean {
  for (const character of value) {
    const code = character.codePointAt(0)
    if (code !== undefined && (code <= 0x1f || (code >= 0x7f && code <= 0x9f))) return true
  }
  return false
}

function telegramEnumValue(value: unknown, key: string, choices: readonly string[]): string {
  if (typeof value === 'string' && choices.includes(value)) return value
  return telegramInvalidSettingValue(key)
}

function telegramBooleanValue(value: unknown, key: string): boolean {
  if (typeof value === 'boolean') return value
  return telegramInvalidSettingValue(key)
}

function telegramIntegerValue(value: unknown, key: string, minimum: number, maximum: number): number {
  if (typeof value === 'number' && Number.isInteger(value) && value >= minimum && value <= maximum) return value
  return telegramInvalidSettingValue(key)
}

function telegramTextValue(value: unknown, key: string, maximum: number): string {
  if (typeof value === 'string' && value.length <= maximum && !hasTelegramControlCharacters(value)) return value
  return telegramInvalidSettingValue(key)
}

function telegramNativeCommandValue(value: unknown, key: string): boolean | 'auto' {
  if (value === 'auto') return 'auto'
  if (value === 'on') return true
  if (value === 'off') return false
  return telegramInvalidSettingValue(key)
}

function telegramNumericIdArrayValue(value: unknown, key: string): string[] {
  if (typeof value !== 'string') return telegramInvalidSettingValue(key)
  const entries = value.split(/[\s,;]+/u).map((entry) => entry.trim()).filter(Boolean).map((entry) => entry.replace(/^tg:/iu, ''))
  if (entries.some((entry) => !/^[1-9]\d{0,19}$/u.test(entry))) {
    throw new Error(`${key} must contain positive numeric Telegram user IDs.`)
  }
  return Array.from(new Set(entries))
}

function telegramGroupAllowFromValue(value: unknown): string[] {
  if (typeof value !== 'string') return telegramInvalidSettingValue('groupAllowFrom')
  const entries = value.split(/[\s,;]+/u).map((entry) => entry.trim()).filter(Boolean)
  const normalized = entries.map((entry) => entry.replace(/^(?:telegram|tg):/iu, ''))
  if (normalized.some((entry) => entry !== '*' && !/^[1-9]\d{0,19}$/u.test(entry))) {
    throw new Error('groupAllowFrom must contain positive numeric Telegram user IDs or * for any sender.')
  }
  return Array.from(new Set(normalized))
}

function telegramFilterArrayValue(value: unknown, key: string): string[] {
  if (typeof value !== 'string') return telegramInvalidSettingValue(key)
  const entries = value.split(/[\n,;]+/u).map((entry) => entry.trim()).filter(Boolean)
  if (entries.some((entry) => entry.length > 160 || hasTelegramControlCharacters(entry))) {
    throw new Error(`Invalid or overlong Telegram ${key} filter.`)
  }
  return Array.from(new Set(entries))
}

function telegramCustomCommandsValue(value: unknown, key: string): Array<{ command: string; description: string }> {
  if (typeof value !== 'string') return telegramInvalidSettingValue(key)
  const lines = value.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean)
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

function telegramAllowFromValue(value: unknown, key: string): string[] {
  if (typeof value !== 'string') return telegramInvalidSettingValue(key)
  const entries = value.split(/[\s,;]+/u).map((entry) => entry.trim()).filter(Boolean)
  const validEntry = /^(?:\*|[1-9]\d*|(?:telegram|tg):[1-9]\d*)$/iu
  if (entries.some((entry) => !validEntry.test(entry))) {
    throw new Error('Telegram trusted users must be positive numeric IDs (optionally prefixed with tg:). Replace legacy @username entries with numeric IDs before saving this access policy.')
  }
  return Array.from(new Set(entries))
}

function setTelegramConfigPatchPath(patch: Record<string, unknown>, dottedPath: string, value: unknown) {
  const segments = dottedPath.split('.')
  let current = patch
  for (const [index, segment] of segments.entries()) {
    if (index === segments.length - 1) {
      current[segment] = value
      return
    }
    if (!current[segment] || typeof current[segment] !== 'object' || Array.isArray(current[segment])) current[segment] = {}
    current = current[segment] as Record<string, unknown>
  }
}

export function buildTelegramSettingsConfigPayload(
  settings: Record<string, unknown>,
  changedKeys: string[],
  currentGroups: Record<string, unknown> = {},
) {
  const keys = Array.from(new Set(changedKeys))
  if (!keys.length || keys.length > Object.keys(TELEGRAM_SETTING_PATCH_FIELDS).length + 1) {
    throw new Error('Choose at least one valid Telegram setting to save.')
  }
  const patch: Record<string, unknown> = {}
  const batch: Array<{ path: string; value: unknown }> = []
  const replacePaths: string[] = []
  for (const key of keys) {
    if (key === 'groupChatIds') continue
    const field = TELEGRAM_SETTING_PATCH_FIELDS[key]
    if (!field) throw new Error(`Unsupported Telegram setting: ${key}`)
    if (key === 'allowFrom') continue
    const path = field.pathForSettings?.(settings) || field.path
    const value = field.encode(settings[key])
    setTelegramConfigPatchPath(patch, path, value)
    batch.push({ path, value })
    if (Array.isArray(value)) replacePaths.push(path)
  }
  if (keys.includes('dmPolicy') || keys.includes('allowFrom')) {
    const policy = typeof settings.dmPolicy === 'string'
      ? telegramEnumValue(settings.dmPolicy, 'dmPolicy', ['pairing', 'allowlist', 'open', 'disabled'])
      : 'pairing'
    const configured = telegramAllowFromValue(settings.allowFrom ?? '', 'allowFrom').filter((entry) => entry !== '*')
    const allowFrom = policy === 'open' ? ['*', ...configured] : configured
    if (policy === 'allowlist' && !allowFrom.length) {
      throw new Error('Telegram allowlist needs at least one trusted user ID. Add an ID or choose Pairing.')
    }
    setTelegramConfigPatchPath(patch, 'channels.telegram.allowFrom', allowFrom)
    batch.push({ path: 'channels.telegram.allowFrom', value: allowFrom })
    replacePaths.push('channels.telegram.allowFrom')
  }
  if (keys.includes('groupChatIds')) {
    const groups = telegramGroupRegistryValue(settings.groupChatIds, settings.groupRequireMention, currentGroups)
    setTelegramConfigPatchPath(patch, 'channels.telegram.groups', groups)
    batch.push({ path: 'channels.telegram.groups', value: groups })
    replacePaths.push('channels.telegram.groups')
  }
  return { patch, batch, replacePaths }
}

function telegramGroupRegistryValue(value: unknown, requireMention: unknown, currentGroups: Record<string, unknown>) {
  if (typeof value !== 'string') return telegramInvalidSettingValue('groupChatIds')
  const groupRequireMention = typeof requireMention === 'boolean' ? requireMention : true
  const entries = value.split(/[\s,;]+/u).map((entry) => entry.trim()).filter(Boolean)
  if (entries.some((entry) => entry !== '*' && !/^-?[1-9]\d{0,19}$/u.test(entry))) {
    throw new Error('Group chat IDs must be negative numeric Telegram chat IDs, or * for every group.')
  }
  const result: Record<string, unknown> = {}
  for (const id of new Set(entries)) {
    const existing = currentGroups[id]
    const group = existing && typeof existing === 'object' && !Array.isArray(existing)
      ? { ...(existing as Record<string, unknown>) }
      : {}
    group.requireMention = groupRequireMention
    result[id] = group
  }
  return result
}

/** Retry only OpenClaw's pre-write stale-revision rejection; the caller rereads config on each attempt. */
export async function retryTelegramConfigPatchAfterRevisionConflict<T>(attempt: () => Promise<T>): Promise<T> {
  try {
    return await attempt()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (!/config changed since last load/i.test(message)) throw error
    return await attempt()
  }
}
