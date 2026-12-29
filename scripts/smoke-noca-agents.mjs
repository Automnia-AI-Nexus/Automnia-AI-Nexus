// node scripts/smoke-noca-agents.mjs [path to openclaw.json] [--as-configured] [--services-only]
// Run the real OpenClaw tool resolver with isolated, permission-only copies.
// No live agent changes, messages, screen capture, desktop input or model calls.
import { createServer } from 'node:http'
import { host, platformInfo } from '../plugins/automnia-noca/platform.mjs'
import { terminalAllowed } from '../plugins/automnia-noca/policy.mjs'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { tsImport } from 'tsx/esm/api'

// Keep TypeScript transforms scoped to Automnia. A global loader can change
// how OpenClaw resolves ESM-only dependencies of the built-in browser.
const { agentAutomation, ensureAutomationRuntime, setAgentAutomation } =
  await tsImport('../server/services/agents/agentAutomation.ts', import.meta.url)

const tool = 'noca_computer'
const plugin = 'automnia-noca'
const sample = {
  full: { tools: { exec: { host: 'gateway', security: 'full', ask: 'off' }, profile: 'full', alsoAllow: ['computer'] } },
  restricted: { tools: { allow: ['read'], deny: ['computer'] } },
  coding: { tools: { profile: 'coding' } },
  minimal: { tools: { profile: 'minimal' } },
}
const source = process.argv[2] && !process.argv[2].startsWith('--') ? JSON.parse(await readFile(process.argv[2], 'utf8')).agents : { entries: sample }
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
  LOCALAPPDATA: dir, XDG_DATA_HOME: dir, HOME: dir,
  OPENCLAW_HOME: dir, OPENCLAW_STATE_DIR: dir, OPENCLAW_CONFIG_PATH: file,
  OPENCLAW_BUNDLED_PLUGINS_DIR: path.join(dist, 'extensions'),
})
try {
  const isolated = platformInfo(process.platform, process.arch, process.env, dir)
  await mkdir(isolated.installDir, { recursive: true })
  for (const key of Object.keys(host.hashes)) {
    const binary = host.executable.replace('computer', key)
    await copyFile(path.join(host.installDir, binary), path.join(isolated.installDir, binary))
  }
  const configured = process.argv.includes('--as-configured')
  const list = roster.map(([id, { tools = {} }]) => {
    const { profile, allow, alsoAllow, deny, exec } = tools
    if (configured) return { id, tools: { profile, allow, alsoAllow, deny, exec } }
    return { id, tools: setAgentAutomation({ profile, allow, alsoAllow, deny, exec }, { browser: false, computer: false, noca_computer: true, noca_browser: true, noca_terminal: terminalAllowed(tools) }) }
  })
  list.push({ id: 'noca-negative-control', tools: { profile: 'full', allow: ['*'], deny: ['browser'] } })
  const config = { browser: { enabled: true }, tools: { profile: 'coding' }, agents: { list }, plugins: { allow: [plugin] } }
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
  const page = createServer((req, res) => {
    res.setHeader('content-type', 'text/html')
    res.end('<title>Fixture</title><input id=q><button onclick="document.title=q.value">Set</button>')
  })
  await new Promise(resolve => page.listen(0, '127.0.0.1', resolve))
  let browserChecked = false
  let terminalChecked = false
  for (const {id, tools: policy} of list) {
    const tools = await createTools({ config, agentId: id, sessionKey: 'agent:' + id + ':main', sessionId: id,
      workspaceDir: dir, agentDir: dir, senderIsOwner: true, modelProvider: 'openai', modelId: 'gpt-6-luna' })
    const desktop = tools.find(t => t.name === tool)
    const browser = tools.find(t => t.name === 'noca_browser')
    const terminal = tools.find(t => t.name === 'noca_terminal')
    const expected = agentAutomation(policy)
    assert.equal(Boolean(terminal), Boolean(expected.noca_terminal && terminalAllowed(policy, config.tools)), 'Terminal policy for ' + id)
    if (id === 'noca-negative-control') {
      assert.equal(browser, undefined)
      assert.equal(desktop, undefined, 'Wildcard access exposed the controller')
      console.log('Wildcard agent denied.')
      continue
    }
    assert.equal(Boolean(desktop), Boolean(expected.noca_computer), 'Desktop policy for ' + id)
    assert.equal(Boolean(browser), Boolean(expected.noca_browser), 'Browser policy for ' + id)
    if (browser) assert.ok(!tools.some(t => t.name === 'browser'), 'Two browser controllers exposed')
    const invoke = async (tool, params) => JSON.parse((await tool.execute(randomUUID(), params)).content[0].text)
    if (browser && (!browserChecked || configured)) {
      try {
        let state = await invoke(browser, { action: 'open', url: 'http://127.0.0.1:' + page.address().port })
        assert.equal(state.title, 'Fixture')
        const index = tag => Number(state.elements.match(new RegExp('\\[(\\d+)\\]<' + tag))[1])
        state = await invoke(browser, { action: 'type', state_id: state.state_id, index: index('input'), text: 'Verified' })
        state = await invoke(browser, { action: 'click', state_id: state.state_id, index: index('button') })
        assert.equal(state.title, 'Verified')
        console.log(id, 'browser form verified')
        browserChecked = true
      } finally { await browser.execute(randomUUID(), { action: 'stop' }) }
    }
    if (terminal && !terminalChecked) {
      try {
        const shell = await invoke(terminal, { action: 'run', command: 'echo Verified' })
        assert.equal(shell.return_code, 0)
        assert.equal(shell.output.trim(), 'Verified')
        assert.equal(path.resolve(shell.working_directory), path.resolve(dir))
        console.log(id, 'terminal verified')
        terminalChecked = true
      } finally { await terminal.execute(randomUUID(), { action: 'stop' }) }
    }
    if (!desktop || process.argv.includes('--services-only')) {
      console.log(id, 'tools resolved')
      continue
    }
    try {
      const reply = await desktop.execute(randomUUID(), { action: 'status' })
      assert.equal(JSON.parse(reply.content[0].text).data.ready, true)
      console.log(id, 'ready')
    } finally {
      await desktop.execute(randomUUID(), { action: 'stop' })
    }
  }
  assert.equal(browserChecked, list.some(agent => agentAutomation(agent.tools).noca_browser))
  page.close()
} catch (error) {
  console.error(error)
  process.exitCode = 1
}
// The vendor directory watcher remains attached outside a managed Gateway.
process.exit(process.exitCode || 0)
