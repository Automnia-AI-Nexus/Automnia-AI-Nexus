import { telegramToolProgressConfigPath } from '../../../src/components/settings/telegramSettingsContract'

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
  reactionNotifications: { path: 'channels.telegram.reactionNotifications', encode: (value) => telegramEnumValue(value, 'reactionNotifications', ['off', 'own', 'all']) },
  reactionLevel: { path: 'channels.telegram.reactionLevel', encode: (value) => telegramEnumValue(value, 'reactionLevel', ['off', 'ack', 'minimal', 'extensive']) },
  ackReactionScope: { path: 'messages.ackReactionScope', encode: (value) => telegramEnumValue(value, 'ackReactionScope', ['off', 'direct', 'all', 'group-all', 'group-mentions']) },
}

function telegramInvalidSettingValue(key: string): never {
  throw new Error(`Invalid Telegram setting value for ${key}. Refresh the settings and try again.`)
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
  // eslint-disable-next-line no-control-regex -- Reject ASCII and C1 control characters in settings text.
  if (typeof value === 'string' && value.length <= maximum && !/[\u0000-\u001f\u007f-\u009f]/u.test(value)) return value
  return telegramInvalidSettingValue(key)
}

function telegramNativeCommandValue(value: unknown, key: string): boolean | 'auto' {
  if (value === 'auto') return 'auto'
  if (value === 'on') return true
  if (value === 'off') return false
  return telegramInvalidSettingValue(key)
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

export function buildTelegramSettingsConfigPayload(settings: Record<string, unknown>, changedKeys: string[]) {
  const keys = Array.from(new Set(changedKeys))
  if (!keys.length || keys.length > Object.keys(TELEGRAM_SETTING_PATCH_FIELDS).length) {
    throw new Error('Choose at least one valid Telegram setting to save.')
  }
  const patch: Record<string, unknown> = {}
  const batch: Array<{ path: string; value: unknown }> = []
  for (const key of keys) {
    const field = TELEGRAM_SETTING_PATCH_FIELDS[key]
    if (!field) throw new Error(`Unsupported Telegram setting: ${key}`)
    if (key === 'allowFrom') continue
    const path = field.pathForSettings?.(settings) || field.path
    const value = field.encode(settings[key])
    setTelegramConfigPatchPath(patch, path, value)
    batch.push({ path, value })
  }
  const replacePaths: string[] = []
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
  return { patch, batch, replacePaths }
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
