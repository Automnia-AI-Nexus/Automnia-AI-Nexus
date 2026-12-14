// Explicit, one-time import for desktops that previously ran a shared profile.
// Never call this at startup. An independent OpenClaw may own the bots.
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { spawnSync } = require('node:child_process')
const { DatabaseSync } = require('node:sqlite')
const { configureManagedState } = require('../electron/managed-state.cjs')

function check(ok, message) {
  if (!ok) throw new Error(message)
}

function readPairings(source) {
  const file = path.join(source, 'state', 'openclaw.sqlite')
  if (!fs.existsSync(file)) return []
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    return db.prepare('SELECT account_id, entry FROM channel_pairing_allow_entries WHERE channel_key = ?').all('telegram')
  } finally {
    db.close()
  }
}

function readToken(source, settings) {
  if (!settings.tokenFile) return settings.botToken
  const file = fs.realpathSync(path.resolve(source, settings.tokenFile))
  const relative = path.relative(source, file)
  check(!path.isAbsolute(relative) && !relative.startsWith('..'), 'Token file is outside the source profile')
  return fs.readFileSync(file, 'utf8').trim()
}

const isTelegram = binding => binding.match?.channel === 'telegram'
const safeId = id => typeof id === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(id) && !Object.hasOwn(Object.prototype, id)

function restore(sourceDir, env, validate) {
  const runtime = configureManagedState(env)
  const source = fs.realpathSync(sourceDir)
  const original = fs.readFileSync(runtime.config, 'utf8')
  const config = JSON.parse(original)
  check(!config.channels?.telegram && !config.bindings?.some(isTelegram), 'Managed Telegram already configured. No changes made.')
  const old = JSON.parse(fs.readFileSync(path.join(source, 'openclaw.json'), 'utf8'))
  const telegram = old.channels?.telegram
  check(telegram?.enabled && old.plugins?.entries?.telegram?.enabled !== false, 'No enabled Telegram channel in source')
  check(!config.plugins?.deny?.includes('telegram') && config.plugins?.entries?.telegram?.enabled !== false, 'Managed Telegram plugin explicitly disabled')
  const bindings = (old.bindings || []).filter(isTelegram)
  check(bindings.length, 'No Telegram agent bindings in source')
  const agents = config.agents.entries
  for (const { agentId } of bindings) {
    check(safeId(agentId), 'Invalid Telegram agent ID')
    if (Object.hasOwn(agents, agentId)) continue
    const agent = old.agents.entries?.[agentId]
    check(agent?.name, 'Missing source agent for Telegram binding')
    // Recreate identity only. Never import external paths, grants or provider credentials.
    agents[agentId] = {
      name: agent.name,
      identity: { name: agent.identity?.name || agent.name, emoji: agent.identity?.emoji, theme: agent.identity?.theme },
      workspace: runtime.workspace,
      model: config.agents.defaults.model,
    }
  }

  const pairs = readPairings(source)
  const credentials = path.join(runtime.state, 'credentials')
  const files = new Map()
  telegram.accounts ??= {}
  if (telegram.botToken || telegram.tokenFile) telegram.accounts.default ??= {}
  for (const [id, account] of Object.entries(telegram.accounts)) {
    check(safeId(id), 'Invalid Telegram account ID')
    const token = readToken(source, id === 'default' && !account.botToken && !account.tokenFile ? telegram : account)
    check(typeof token === 'string' && /^\d+:[\w-]+$/.test(token), 'Missing or unsupported Telegram credential')
    const file = path.join(credentials, `telegram-${id}.token`)
    files.set(file, token)
    delete account.botToken
    account.tokenFile = file
    const approved = pairs.filter(row => row.account_id === id).map(row => row.entry)
    if (approved.length && (account.dmPolicy ?? telegram.dmPolicy ?? 'pairing') === 'pairing') {
      check(approved.every(value => /^\d+$/.test(value)), 'Unsupported Telegram pairing')
      account.allowFrom = [...new Set([...(account.allowFrom ?? telegram.allowFrom ?? []), ...approved])]
    }
  }
  check(files.size, 'No Telegram accounts in source')
  delete telegram.botToken
  delete telegram.tokenFile
  config.channels ??= {}
  config.channels.telegram = telegram
  config.bindings = [...(config.bindings || []), ...bindings]
  config.plugins ??= {}
  config.plugins.entries ??= {}
  config.plugins.entries.telegram = { ...config.plugins.entries.telegram, enabled: true }
  const allow = config.plugins.allow
  if (allow?.length && !allow.includes('telegram')) allow.push('telegram')
  const owners = old.commands?.ownerAllowFrom?.filter(value => /^telegram:\d+$/.test(value))
  if (owners?.length && !config.commands?.ownerAllowFrom) {
    config.commands ??= {}
    config.commands.ownerAllowFrom = owners
  }

  const tmp = runtime.config + '.telegram-' + randomUUID() + '.json'
  const created = []
  const write = (file, value) => fs.writeFileSync(file, value, { flag: 'wx', mode: 0o600 })
  fs.mkdirSync(credentials, { recursive: true, mode: 0o700 })
  try {
    for (const [file, token] of files) {
      write(file, token + '\n')
      created.push(file)
    }
    write(tmp, JSON.stringify(config, null, 2) + '\n')
    validate({ ...env, OPENCLAW_CONFIG_PATH: tmp })
    check(fs.readFileSync(runtime.config, 'utf8') === original, 'Managed configuration changed during restore')
    write(runtime.config + '.before-telegram-' + Date.now(), original)
    fs.renameSync(tmp, runtime.config)
  } catch (error) {
    for (const file of created) fs.rmSync(file, { force: true })
    throw error
  } finally {
    fs.rmSync(tmp, { force: true })
  }
  return files.size
}

if (require.main === module) {
  try {
    check(process.argv.length === 4 && process.argv[2] === '--from', 'Usage: npm run telegram:restore -- --from <previous-state-directory>')
    const count = restore(process.argv[3], { ...process.env }, env => {
      const cli = path.resolve(__dirname, '../vendor/openclaw/openclaw.mjs')
      const result = spawnSync(process.execPath, [cli, 'config', 'validate', '--json'], { env, windowsHide: true, timeout: 90000 })
      check(result.status === 0, 'OpenClaw validation failed. Managed configuration unchanged.')
    })
    console.log(`Restored ${count} Telegram accounts. Verify polling in the managed Gateway.`)
  } catch (error) {
    console.error(error instanceof SyntaxError ? 'Invalid profile JSON' : error.message)
    process.exitCode = 1
  }
}
module.exports = { restore }
