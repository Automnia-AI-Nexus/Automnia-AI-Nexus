import assert from 'node:assert/strict'
import test from 'node:test'
import { buildTelegramSettingsConfigPayload, retryTelegramConfigPatchAfterRevisionConflict } from '../server/services/plugins/telegramSettingsPatchService'

test('server applies Telegram work-update setting to the active OpenClaw stream subtree', () => {
  const progress = buildTelegramSettingsConfigPayload({ streamingMode: 'progress', toolProgress: true }, ['toolProgress'])
  const preview = buildTelegramSettingsConfigPayload({ streamingMode: 'partial', toolProgress: false }, ['toolProgress'])

  assert.deepEqual(progress.batch, [{ path: 'channels.telegram.streaming.progress.toolProgress', value: true }])
  assert.deepEqual(progress.patch, { channels: { telegram: { streaming: { progress: { toolProgress: true } } } } })
  assert.deepEqual(preview.batch, [{ path: 'channels.telegram.streaming.preview.toolProgress', value: false }])
  assert.deepEqual(preview.patch, { channels: { telegram: { streaming: { preview: { toolProgress: false } } } } })
})

test('server applies all Telegram feature controls to their supported OpenClaw paths', () => {
  const payload = buildTelegramSettingsConfigPayload({
    streamingMode: 'partial',
    streamCommandText: 'raw',
    progressCommentary: true,
    groupAllowFrom: 'tg:123456789, telegram:987654321',
    customCommands: 'backup Create a backup\ngenerate Create an image',
    networkDangerouslyAllowPrivateNetwork: false,
    execApprovalsEnabled: 'auto',
    execApprovalTarget: 'both',
    execApprovalApprovers: '123456789',
    execApprovalAgentFilter: 'main',
    execApprovalSessionFilter: 'agent:main:telegram:*',
  }, [
    'streamCommandText', 'progressCommentary', 'groupAllowFrom', 'customCommands',
    'networkDangerouslyAllowPrivateNetwork', 'execApprovalsEnabled', 'execApprovalTarget',
    'execApprovalApprovers', 'execApprovalAgentFilter', 'execApprovalSessionFilter',
  ])

  assert.deepEqual(payload.batch, [
    { path: 'channels.telegram.streaming.preview.commandText', value: 'raw' },
    { path: 'channels.telegram.streaming.progress.commentary', value: true },
    { path: 'channels.telegram.groupAllowFrom', value: ['123456789', '987654321'] },
    { path: 'channels.telegram.customCommands', value: [
      { command: 'backup', description: 'Create a backup' },
      { command: 'generate', description: 'Create an image' },
    ] },
    { path: 'channels.telegram.network.dangerouslyAllowPrivateNetwork', value: false },
    { path: 'channels.telegram.execApprovals.enabled', value: 'auto' },
    { path: 'channels.telegram.execApprovals.target', value: 'both' },
    { path: 'channels.telegram.execApprovals.approvers', value: ['123456789'] },
    { path: 'channels.telegram.execApprovals.agentFilter', value: ['main'] },
    { path: 'channels.telegram.execApprovals.sessionFilter', value: ['agent:main:telegram:*'] },
  ])
  assert.ok(payload.replacePaths.includes('channels.telegram.customCommands'))
  assert.ok(payload.replacePaths.includes('channels.telegram.groupAllowFrom'))
})

test('Telegram group sender settings normalize supported prefixes and the wildcard', () => {
  const payload = buildTelegramSettingsConfigPayload({ groupAllowFrom: 'tg:123456789, *, telegram:987654321' }, ['groupAllowFrom'])
  assert.deepEqual(payload.batch, [{ path: 'channels.telegram.groupAllowFrom', value: ['123456789', '*', '987654321'] }])
})

test('server updates the Telegram group allowlist and preserves settings for retained chats', () => {
  const payload = buildTelegramSettingsConfigPayload({
    groupChatIds: '-1001234567890, -1009876543210',
    groupRequireMention: false,
  }, ['groupChatIds'], {
    '-1001234567890': { systemPrompt: 'Keep this room prompt.', requireMention: true },
    '-1000000000000': { systemPrompt: 'This room is being removed.' },
  })

  assert.deepEqual(payload.batch, [{
    path: 'channels.telegram.groups',
    value: {
      '-1001234567890': { systemPrompt: 'Keep this room prompt.', requireMention: false },
      '-1009876543210': { requireMention: false },
    },
  }])
  assert.deepEqual(payload.replacePaths, ['channels.telegram.groups'])
})

test('server rejects invalid Telegram group IDs, custom commands, and approval user IDs', () => {
  assert.throws(
    () => buildTelegramSettingsConfigPayload({ groupChatIds: 'not-a-chat' }, ['groupChatIds']),
    /Group chat IDs must be negative numeric Telegram chat IDs/,
  )
  assert.throws(
    () => buildTelegramSettingsConfigPayload({ customCommands: 'backup' }, ['customCommands']),
    /one line each: command description/,
  )
  assert.throws(
    () => buildTelegramSettingsConfigPayload({ customCommands: 'backup Create\u0000a backup' }, ['customCommands']),
    /printable characters/,
  )
  assert.throws(
    () => buildTelegramSettingsConfigPayload({ execApprovalAgentFilter: 'main\u0000' }, ['execApprovalAgentFilter']),
    /Invalid or overlong Telegram execApprovalAgentFilter filter/,
  )
  assert.throws(
    () => buildTelegramSettingsConfigPayload({ execApprovalApprovers: '@owner' }, ['execApprovalApprovers']),
    /positive numeric Telegram user IDs/,
  )
})

test('server validates Telegram patch values and keeps open DM allowlists atomic', () => {
  assert.throws(
    () => buildTelegramSettingsConfigPayload({ toolProgress: 'yes' }, ['toolProgress']),
    /Invalid Telegram setting value for toolProgress/,
  )
  assert.throws(
    () => buildTelegramSettingsConfigPayload({ toolProgress: true }, ['unknownSetting']),
    /Unsupported Telegram setting/,
  )

  const opened = buildTelegramSettingsConfigPayload({ dmPolicy: 'open' }, ['dmPolicy'])
  assert.deepEqual(opened.batch, [
    { path: 'channels.telegram.dmPolicy', value: 'open' },
    { path: 'channels.telegram.allowFrom', value: ['*'] },
  ])
  assert.deepEqual(opened.replacePaths, ['channels.telegram.allowFrom'])
})

test('server replaces Telegram allowFrom when access policy changes and removes stale public wildcards', () => {
  const opened = buildTelegramSettingsConfigPayload({ dmPolicy: 'open', allowFrom: '123456789, 987654321' }, ['dmPolicy'])
  assert.deepEqual(opened.batch, [
    { path: 'channels.telegram.dmPolicy', value: 'open' },
    { path: 'channels.telegram.allowFrom', value: ['*', '123456789', '987654321'] },
  ])

  const paired = buildTelegramSettingsConfigPayload({ dmPolicy: 'pairing', allowFrom: '*, 123456789' }, ['dmPolicy', 'allowFrom'])
  assert.deepEqual(paired.batch, [
    { path: 'channels.telegram.dmPolicy', value: 'pairing' },
    { path: 'channels.telegram.allowFrom', value: ['123456789'] },
  ])
  assert.deepEqual(paired.patch, { channels: { telegram: { dmPolicy: 'pairing', allowFrom: ['123456789'] } } })
  assert.deepEqual(paired.replacePaths, ['channels.telegram.allowFrom'])

  const repaired = buildTelegramSettingsConfigPayload({ dmPolicy: 'pairing', allowFrom: '*' }, ['allowFrom'])
  assert.deepEqual(repaired.batch, [{ path: 'channels.telegram.allowFrom', value: [] }])
})

test('switching away from public Telegram DMs closes access in the pinned OpenClaw authorization helper', async () => {
  const open = buildTelegramSettingsConfigPayload({ dmPolicy: 'open', allowFrom: '123456789' }, ['dmPolicy'])
  const pairing = buildTelegramSettingsConfigPayload({ dmPolicy: 'pairing', allowFrom: '*, 123456789' }, ['dmPolicy', 'allowFrom'])
  const openClawAllowFrom = await import('../vendor/openclaw/dist/allow-from-CXvR6qeQ.mjs') as {
    i: (input: { dmPolicy: string; allowFrom: string[]; storeAllowFrom: string[] }) => string[]
    r: (state: { entries: string[]; hasWildcard: boolean; hasEntries: boolean }, senderId: string | null, fallback: boolean) => boolean
  }
  const runtimeAuth = (allowFrom: string[]) => {
    const entries = allowFrom.filter((entry) => entry !== '*').map((entry) => entry.replace(/^(?:telegram|tg):/iu, ''))
    return { entries, hasWildcard: allowFrom.includes('*'), hasEntries: allowFrom.length > 0 }
  }
  const openedAllowFrom = openClawAllowFrom.i({
    dmPolicy: 'open',
    allowFrom: open.patch.channels && (open.patch.channels as { telegram?: { allowFrom?: string[] } }).telegram?.allowFrom || [],
    storeAllowFrom: [],
  })
  const pairedAllowFrom = openClawAllowFrom.i({
    dmPolicy: 'pairing',
    allowFrom: (pairing.patch.channels as { telegram?: { allowFrom?: string[] } }).telegram?.allowFrom || [],
    storeAllowFrom: [],
  })

  assert.equal(openClawAllowFrom.r(runtimeAuth(openedAllowFrom), '987654321', false), true)
  assert.equal(openClawAllowFrom.r(runtimeAuth(pairedAllowFrom), '987654321', false), false)
  assert.equal(openClawAllowFrom.r(runtimeAuth(pairedAllowFrom), '123456789', false), true)
})

test('server refuses to apply Telegram allowlist policy without an explicit trusted user', () => {
  assert.throws(
    () => buildTelegramSettingsConfigPayload({ dmPolicy: 'allowlist', allowFrom: '' }, ['dmPolicy']),
    /allowlist needs at least one trusted user ID/,
  )
  assert.throws(
    () => buildTelegramSettingsConfigPayload({ dmPolicy: 'pairing', allowFrom: 'everybody' }, ['allowFrom']),
    /positive numeric IDs/,
  )
  assert.throws(
    () => buildTelegramSettingsConfigPayload({ dmPolicy: 'pairing', allowFrom: '0' }, ['allowFrom']),
    /positive numeric IDs/,
  )
  assert.throws(
    () => buildTelegramSettingsConfigPayload({ dmPolicy: 'allowlist', allowFrom: '@automnia_bot' }, ['dmPolicy', 'allowFrom']),
    /Replace legacy @username entries with numeric IDs/,
  )
})

test('server toggles Telegram automatic topic labels without replacing a custom prompt', () => {
  const payload = buildTelegramSettingsConfigPayload({ autoTopicLabel: false }, ['autoTopicLabel'])

  assert.deepEqual(payload.batch, [
    { path: 'channels.telegram.autoTopicLabel.enabled', value: false },
  ])
  assert.deepEqual(payload.patch, {
    channels: { telegram: { autoTopicLabel: { enabled: false } } },
  })
})

test('Telegram config patch retries once after a stale OpenClaw revision by rerunning the attempt', async () => {
  let attempts = 0
  const result = await retryTelegramConfigPatchAfterRevisionConflict(async () => {
    attempts += 1
    if (attempts === 1) throw new Error('INVALID_REQUEST: config changed since last load; re-run config.get and retry')
    return 'applied'
  })

  assert.equal(result, 'applied')
  assert.equal(attempts, 2)
})

test('Telegram config patch does not retry failures other than a stale config revision', async () => {
  let attempts = 0
  await assert.rejects(retryTelegramConfigPatchAfterRevisionConflict(async () => {
    attempts += 1
    throw new Error('permission denied')
  }), /permission denied/)
  assert.equal(attempts, 1)
})

test('Telegram config patch stops after one retry when config keeps changing', async () => {
  let attempts = 0
  await assert.rejects(retryTelegramConfigPatchAfterRevisionConflict(async () => {
    attempts += 1
    throw new Error('config changed since last load')
  }), /config changed since last load/)
  assert.equal(attempts, 2)
})
