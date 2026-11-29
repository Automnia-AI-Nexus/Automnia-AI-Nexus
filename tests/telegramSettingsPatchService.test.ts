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
  const openClawAllowFrom = await import('../vendor/openclaw/dist/allow-from-BGE4RL6B.mjs') as {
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
