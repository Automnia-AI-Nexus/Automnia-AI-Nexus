// node --import tsx scripts/smoke-noca-agents.mjs [path to openclaw.json]
// Run the real OpenClaw tool resolver with isolated, permission-only copies.
// No live agent changes, messages, screen capture, desktop input or model calls.
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { ensureAutomationRuntime, setAgentAutomation } from '../server/services/agents/agentAutomation.ts'

const tool = 'noca_computer'
const plugin = 'automnia-noca'
const sample = {
  full: { tools: { profile: 'full', alsoAllow: ['computer'] } },
  restricted: { tools: { allow: ['read'], deny: ['computer'] } },
  coding: { tools: { profile: 'coding' } },
  minimal: { tools: { profile: 'minimal' } },
}
const source = process.argv[2] ? JSON.parse(await readFile(process.argv[2], 'utf8')).agents : { entries: sample }
const roster = Object.entries(source.entries || Object.fromEntries(source.list.map(a => [a.id, a])))
assert.ok(roster.length)
// The vendor holds a SQLite owner lock until process exit. Clean up from
// the parent after its controller, plugin registry and watchers have closed.
if (!process.env.AUTOMNIA_NOCA_TEST_DIR) {
  const dir = await mkdtemp(path.join(tmpdir(), 'automnia-noca-agents-'))
  try {
    const child = spawnSync(process.execPath, [...process.execArgv, ...process.argv.slice(1)], {
      stdio: 'inherit', env: { ...process.env, AUTOMNIA_NOCA_TEST_DIR: dir },
    })
    if (child.error) throw child.error
    process.exitCode = child.status ?? 1
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5 })
  }
  process.exit(process.exitCode)
}
const dir = process.env.AUTOMNIA_NOCA_TEST_DIR
const dist = path.resolve('vendor/openclaw/dist')
const file = path.join(dir, 'openclaw.json')
Object.assign(process.env, {
  OPENCLAW_HOME: dir, OPENCLAW_STATE_DIR: dir, OPENCLAW_CONFIG_PATH: file,
  OPENCLAW_BUNDLED_PLUGINS_DIR: path.join(dist, 'extensions'),
})
try {
  const list = roster.map(([id, { tools = {} }]) => {
    const { profile, allow, alsoAllow, deny } = tools
    return { id, tools: setAgentAutomation({ profile, allow, alsoAllow, deny }, { browser: false, computer: false, noca_computer: true }) }
  })
  list.push({ id: 'noca-negative-control', tools: { profile: 'full', allow: ['*'], deny: ['browser'] } })
  const config = { browser: { enabled: false }, tools: { profile: 'coding' }, agents: { list }, plugins: { allow: [plugin] } }
  ensureAutomationRuntime(config)
  config.agents = { entries: Object.fromEntries(list.map(({id, tools}) => [id, { tools }])) }
  await writeFile(file, JSON.stringify(config))
  const modules = (await readdir(dist)).filter(name => /^agent-tools\.async-.*\.mjs$/.test(name))
  let createTools
  for (const name of modules) {
    const source = await readFile(path.join(dist, name), 'utf8')
    const key = source.match(/createOpenClawCodingToolsAsync as (\w+)/)?.[1]
    if (key) {
      createTools = (await import(pathToFileURL(path.join(dist, name)).href))[key]
      break
    }
  }
  assert.equal(typeof createTools, 'function', 'Run prepare:openclaw-vendor before the smoke test.')
  for (const {id} of list) {
    const tools = await createTools({ config, agentId: id, sessionKey: 'agent:' + id + ':main', sessionId: id,
      workspaceDir: dir, agentDir: dir, senderIsOwner: true, modelProvider: 'openai', modelId: 'gpt-6-luna' })
    const desktop = tools.find(t => t.name === tool)
    if (id === 'noca-negative-control') {
      assert.equal(desktop, undefined, 'Wildcard access exposed the controller')
      console.log('Wildcard agent denied.')
      continue
    }
    assert.ok(desktop, 'Tool unavailable for ' + id)
    try {
      const reply = await desktop.execute(randomUUID(), { action: 'status' })
      assert.equal(JSON.parse(reply.content[0].text).data.ready, true)
      console.log(id, 'ready')
    } finally {
      await desktop.execute(randomUUID(), { action: 'stop' })
    }
  }
} catch (error) {
  console.error(error)
  process.exitCode = 1
}
// The vendor directory watcher remains attached outside a managed Gateway.
process.exit(process.exitCode || 0)
