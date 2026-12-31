import assert from 'node:assert/strict'
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import vm from 'node:vm'
import { spawn } from 'node:child_process'
import { EventEmitter, once } from 'node:events'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

const main = readFileSync('electron/main.cjs', 'utf8')
const server = readFileSync('server/controlPlane.ts', 'utf8')
function section(source: string, start: string, end: string) {
  return source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)))
}

test('packaged OpenClaw staging materializes plugin roots, links immutable nested trees, and copies repair targets', async () => {
  const stagingSource = section(main, 'const collectWritableDistFiles = async', 'const copyBundledDist = async')
  assert.ok(stagingSource, 'desktop startup must retain its writable runtime staging functions')
  const createStager = vm.runInContext(
    `(async () => { ${stagingSource}; return stageWritableDistOverlay })()`,
    vm.createContext({ fs: await import('node:fs'), path, process, console: { log() {} } }),
  ) as Promise<(source: string, target: string) => Promise<void>>
  const stageWritableDistOverlay = await createStager
  const root = mkdtempSync(path.join(tmpdir(), 'automnia-openclaw-overlay-'))
  const source = path.join(root, 'bundled-dist')
  const target = path.join(root, 'writable-dist')
  const writeFixture = (relativePath: string, contents = 'bundled') => {
    const filePath = path.join(source, relativePath)
    mkdirSync(path.dirname(filePath), { recursive: true })
    writeFileSync(filePath, contents)
    return filePath
  }

  try {
    const bundledCodexCli = writeFixture(path.join('extensions', 'codex', 'node_modules', '@openai', 'codex', 'bin', 'codex.js'))
    const bundledCodexClient = writeFixture(path.join('extensions', 'codex', 'dist', 'client-win.js'))
    const bundledClawTalk = writeFixture(path.join('extensions', 'clawtalk', 'build', 'services', 'CoreBridge.js'))
    const bundledTelegram = writeFixture('telegram-client.js')
    writeFixture(path.join('extensions', 'unmodified-plugin', 'dist', 'index.js'))
    for (let index = 0; index < 150; index += 1) {
      writeFixture(path.join('extensions', 'unmodified-plugin', 'assets', `catalog-${index}.js`))
    }

    await stageWritableDistOverlay(source, target)

    const immutablePlugin = path.join(target, 'extensions', 'unmodified-plugin')
    assert.equal(lstatSync(immutablePlugin).isSymbolicLink(), false, 'bundled plugin package roots must remain inside the writable runtime boundary')
    assert.ok(lstatSync(path.join(immutablePlugin, 'assets')).isSymbolicLink(), 'unchanged nested plugin assets should remain directory links')
    assert.equal(
      readFileSync(path.join(immutablePlugin, 'assets', 'catalog-149.js'), 'utf8'),
      'bundled',
      'linked plugin contents must remain available to runtime discovery',
    )
    assert.equal(
      lstatSync(path.join(target, 'extensions', 'codex')).isSymbolicLink(),
      false,
      'the Codex extension must be materialized so post-install repairs can write into it',
    )
    assert.equal(
      lstatSync(path.join(target, 'extensions', 'clawtalk')).isSymbolicLink(),
      false,
      'the ClawTalk extension must be materialized so its runtime repairs remain writable',
    )
    assert.equal(readFileSync(path.join(target, 'extensions', 'codex', 'node_modules', '@openai', 'codex', 'bin', 'codex.js'), 'utf8'), 'bundled')
    assert.equal(readFileSync(path.join(target, 'extensions', 'codex', 'dist', 'client-win.js'), 'utf8'), 'bundled')
    assert.equal(readFileSync(path.join(target, 'extensions', 'clawtalk', 'build', 'services', 'CoreBridge.js'), 'utf8'), 'bundled')
    assert.equal(readFileSync(path.join(target, 'telegram-client.js'), 'utf8'), 'bundled')

    writeFileSync(path.join(target, 'extensions', 'codex', 'node_modules', '@openai', 'codex', 'bin', 'codex.js'), 'repaired')
    writeFileSync(path.join(target, 'extensions', 'clawtalk', 'build', 'services', 'CoreBridge.js'), 'repaired')
    writeFileSync(path.join(target, 'telegram-client.js'), 'repaired')
    assert.equal(readFileSync(bundledCodexCli, 'utf8'), 'bundled', 'Codex repairs must not alter packaged resources')
    assert.equal(readFileSync(bundledCodexClient, 'utf8'), 'bundled', 'Codex bundle repairs must not alter packaged resources')
    assert.equal(readFileSync(bundledClawTalk, 'utf8'), 'bundled', 'ClawTalk repairs must not alter packaged resources')
    assert.equal(readFileSync(bundledTelegram, 'utf8'), 'bundled', 'Telegram repairs must not alter packaged resources')
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

test('desktop API restart retries use capped exponential backoff', () => {
  const delays: number[] = []
  const menuRefreshes: number[] = []
  for (let attempt = 1; attempt <= 7; attempt += 1) {
    let refreshCount = 0
    const context = vm.createContext({
      isQuitting: false,
      startupFailed: false,
      startingUp: false,
      serverRestartTimer: null,
      serverRestartInFlight: false,
      serverRestartAttempts: attempt - 1,
      controlServerEntry: 'server',
      SERVER_RESTART_BASE_DELAY_MS: 1000,
      SERVER_RESTART_MAX_DELAY_MS: 10_000,
      setTimeout: (_callback: () => void, delay: number) => {
        delays.push(delay)
        return { unref() {} }
      },
      console: { warn() {} },
      updateTrayMenu: () => { refreshCount += 1 },
    })
    vm.runInContext(section(main, 'function scheduleControlServerRestart(', 'function startControlServerProcess('), context)
    vm.runInContext("scheduleControlServerRestart('simulated crash')", context)
    menuRefreshes.push(refreshCount)
  }

  assert.deepEqual(delays, [1000, 2000, 4000, 8000, 10_000, 10_000, 10_000])
  assert.deepEqual(menuRefreshes, [1, 1, 1, 1, 1, 1, 1], 'each scheduled recovery should refresh the tray receipt')
})

test('desktop API restart backoff survives short-lived ready children and resets after stability', async () => {
  type FakeTimer = { callback: () => unknown; delay: number; cleared: boolean; unref(): void }
  type SimulatedChild = EventEmitter & {
    pid: number
    exitCode: number | null
    signalCode: string | null
    killed: boolean
  }
  const timers: FakeTimer[] = []
  const children: SimulatedChild[] = []
  const context = vm.createContext({
    isQuitting: false,
    startupFailed: false,
    startingUp: false,
    serverRestartTimer: null,
    serverRestartAttempts: 0,
    serverRestartScheduledDelayMs: 0,
    serverRestartInFlight: false,
    serverRestartCleanupChild: null,
    serverRestartStabilityTimer: null,
    controlServerEntry: 'server',
    SERVER_RESTART_BASE_DELAY_MS: 1000,
    SERVER_RESTART_MAX_DELAY_MS: 10_000,
    SERVER_RESTART_STABILITY_WINDOW_MS: 30_000,
    APP_PORT: 18790,
    setTimeout: (callback: () => unknown, delay: number) => {
      const timer = { callback, delay, cleared: false, unref() {} }
      timers.push(timer)
      return timer
    },
    clearTimeout: (timer: FakeTimer) => { timer.cleared = true },
    startControlServerProcess: () => {
      const child = Object.assign(new EventEmitter(), {
        pid: children.length + 1,
        exitCode: null as number | null,
        signalCode: null as string | null,
        killed: false,
      })
      children.push(child)
      context.serverProcess = child
      child.once('exit', () => {
        if (context.serverProcess !== child) return
        context.serverProcess = null
        if (context.serverRestartStabilityTimer) {
          context.clearTimeout(context.serverRestartStabilityTimer)
          context.serverRestartStabilityTimer = null
        }
        context.scheduleControlServerRestart('short-lived ready child exited')
      })
      return child
    },
    waitForSpawnedControlServer: async () => {},
    serverProcess: null,
    mainWindow: null,
    console: { warn() {}, log() {}, error() {} },
    updateTrayMenu() {},
  })
  vm.runInContext(section(main, 'function scheduleControlServerRestart(', 'function startControlServerProcess('), context)

  context.scheduleControlServerRestart('first simulated crash')
  assert.equal(timers[0].delay, 1000)
  await timers[0].callback()
  assert.equal(context.serverRestartAttempts, 1, 'readiness alone must not clear the restart history')
  const firstStabilityTimer = timers.find(timer => timer.delay === 30_000 && !timer.cleared)
  assert.ok(firstStabilityTimer, 'a recovered child should earn a backoff reset only after a stability window')

  children[0].exitCode = 1
  children[0].emit('exit', 1, null)
  assert.equal(firstStabilityTimer.cleared, true, 'a short-lived child must cancel its stability window')
  assert.equal(timers.filter(timer => timer.delay !== 30_000).at(-1)?.delay, 2000)

  await timers.filter(timer => timer.delay !== 30_000).at(-1)?.callback()
  const secondStabilityTimer = timers.filter(timer => timer.delay === 30_000).at(-1)
  assert.ok(secondStabilityTimer)
  await secondStabilityTimer.callback()
  assert.equal(context.serverRestartAttempts, 0, 'a continuously healthy child should clear the accumulated backoff')

  children[1].exitCode = 1
  children[1].emit('exit', 1, null)
  assert.equal(timers.filter(timer => timer.delay !== 30_000).at(-1)?.delay, 1000)
})

test('tray menu shows and clears Control Center API recovery state', () => {
  let menu: Array<{ label?: string; enabled?: boolean }> = []
  const context = vm.createContext({
    tray: { setContextMenu: (value: Array<{ label?: string; enabled?: boolean }>) => { menu = value } },
    gatewayShutdownInFlight: null, gatewayResetInFlight: null,
    mainWindow: null, isQuitting: false,
    serverRestartTimer: {}, serverRestartAttempts: 2, serverRestartScheduledDelayMs: 4000,
    serverRestartInFlight: false, lastTrayMenuSnapshot: [],
    Menu: { buildFromTemplate: (template: Array<{ label?: string; enabled?: boolean }>) => template },
    ELECTRON_E2E: false, process: { env: {} },
    openFrontend() {}, hideFrontend() {},
  })
  vm.runInContext(section(main, 'function updateTrayMenu(', 'function createTray('), context)

  vm.runInContext('updateTrayMenu()', context)
  assert.ok(menu.some(item => item.label === 'Control Center API retry scheduled in 4000ms' && item.enabled === false))

  context.serverRestartTimer = null
  context.serverRestartInFlight = true
  vm.runInContext('updateTrayMenu()', context)
  assert.ok(menu.some(item => item.label === 'Restarting Control Center API...' && item.enabled === false))

  context.serverRestartInFlight = false
  vm.runInContext('updateTrayMenu()', context)
  assert.equal(menu.some(item => item.label?.includes('Control Center API')), false)
})

test('desktop supervision retains live children and catches exits during startup', () => {
  const restarts: string[] = []
  const children: Array<EventEmitter & { pid?: number; exitCode: number | null; signalCode: string | null; killed: boolean }> = []
  const context = vm.createContext({
    isQuitting: false, startupFailed: false, startingUp: false, serverProcess: null,
    controlServerEntry: '', serverStartupOutputTail: '', serverStartupGeneration: 0, serverRestartStabilityTimer: null,
    process: { execPath: 'node', env: {}, resourcesPath: '', platform: 'win32', pid: 1 },
    path: { dirname: () => '.' }, console: { log() {}, error() {} },
    scheduleControlServerRestart: (reason: string) => restarts.push(reason), pipeServerOutput() {},
    spawn: () => {
      const child = Object.assign(new EventEmitter(), { pid: 42 as number | undefined, exitCode: null, signalCode: null, killed: false })
      children.push(child)
      return child
    },
  })
  vm.runInContext(section(main, 'function startControlServerProcess(', 'function waitForSpawnedControlServer('), context)
  vm.runInContext("startControlServerProcess('server')", context)
  children[0].emit('error', new Error('nonfatal child error'))
  assert.equal(context.serverProcess, children[0])
  context.serverProcess = null
  vm.runInContext("startControlServerProcess('server')", context)
  children[0].emit('exit', 1, null)
  assert.equal(restarts.length, 0, 'an old child must not restart over its replacement')
  children[1].pid = undefined
  children[1].emit('error', new Error('spawn failed'))
  assert.match(restarts[0], /failed to spawn/)
  context.startingUp = true
  vm.runInContext('finishDesktopStartup()', context)
  assert.match(restarts[1], /exited during desktop startup/)
})

test('desktop API startup output ignores late data from replaced children', () => {
  const output: string[] = []
  const children: Array<EventEmitter & { stdout: EventEmitter; stderr: EventEmitter; pid?: number; exitCode: number | null; signalCode: string | null; killed: boolean }> = []
  const context = vm.createContext({
    isQuitting: false, startupFailed: false, startingUp: true, serverProcess: null,
    controlServerEntry: '', serverStartupOutputTail: '', serverStartupGeneration: 0, serverRestartStabilityTimer: null,
    process: { execPath: 'node', env: {}, resourcesPath: '', platform: 'win32', pid: 1 },
    path: { dirname: () => '.' }, console: { log() {}, error() {} },
    scheduleControlServerRestart() {},
    pipeServerOutput: (stream: string, chunk: string) => output.push(`${stream}:${chunk}`),
    spawn: () => {
      const child = Object.assign(new EventEmitter(), {
        stdout: new EventEmitter(), stderr: new EventEmitter(),
        pid: 42 as number | undefined, exitCode: null, signalCode: null, killed: false,
      })
      children.push(child)
      return child
    },
  })
  vm.runInContext(section(main, 'function startControlServerProcess(', 'function waitForSpawnedControlServer('), context)

  vm.runInContext("startControlServerProcess('server')", context)
  children[0].exitCode = 1
  children[0].emit('exit', 1, null)
  vm.runInContext("startControlServerProcess('server')", context)
  children[1].stdout.emit('data', 'replacement output')
  children[0].stderr.emit('data', 'late retired output')

  assert.deepEqual(output, ['stdout:replacement output'], 'only the current child may write startup diagnostics')
})

test('desktop escalates the owned process group even after its leader exits', async () => {
  const signals: Array<[number, string]> = []
  const context = vm.createContext({
    serverRestartTimer: null, serverRestartStabilityTimer: null,
    serverProcess: { pid: 12345 },
    console: { log() {} },
    process: { platform: 'linux', kill: (pid: number, signal: string) => signals.push([pid, signal]) },
    waitForProcessExit: async () => true,
  })
  vm.runInContext(section(main, 'async function stopControlServerProcess(', 'function forceKillSpawnedGateway('), context)
  await vm.runInContext('stopControlServerProcess()', context)
  assert.deepEqual(signals, [[-12345, 'SIGTERM'], [-12345, 'SIGKILL']])
})

test('SIGTERM after runtime API shutdown still closes and exits the server', async () => {
  const calls: string[] = []
  const context = vm.createContext({
    desktopParentWatchdogTimer: null,
    shuttingDown: true,
    signalShutdownInFlight: false,
    console: { log() {}, warn() {} },
    setTimeout, clearTimeout,
    runtimeStateBackupService: { stopScheduler: () => { calls.push('stop-backups') } },
    closeControlServerForShutdown: async () => { calls.push('close') },
    runtimeRecoveryService: { shutdownControlCenterRuntime: async () => { calls.push('cleanup') } },
    process: { exitCode: undefined, exit: () => calls.push('exit') },
  })
  const handler = section(server, 'function handleControlCenterShutdown(', "process.on('SIGTERM'")
    .replace("signalName: 'SIGTERM' | 'SIGINT' | 'SIGHUP' | 'process exit'", 'signalName')
  vm.runInContext(handler, context)
  vm.runInContext("handleControlCenterShutdown('SIGTERM')", context)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls, ['stop-backups', 'close', 'cleanup', 'exit'])
})

test('startup failures receive full quit cleanup; second instances do not touch the running app', () => {
  for (const hasLock of [true, false]) {
    let prevented = false
    let cleanups = 0
    let clipboardMonitorStops = 0
    let pendingResult: { ok: boolean; message: string } | undefined
    const context = vm.createContext({
      appendDesktopDiagnostic() {}, gpuRecoveryRelaunchRequested: false,
      startupFailed: true, isQuitting: false, quitCleanupComplete: false,
      hasSingleInstanceLock: hasLock, ELECTRON_E2E: false,
      stopQuickAgentHook() {}, stopQuickAgentClipboardImageMonitor: () => { clipboardMonitorStops++ }, hideQuickAgentWindow() {},
      quickAgentPendingRequests: new Map([['pending', { timer: 1, resolve: (result: { ok: boolean; message: string }) => { pendingResult = result } }]]), clearTimeout() {},
      performQuitCleanup: () => { cleanups++; return Promise.resolve() },
      app: { on: (_event: string, handler: (event: unknown) => void) => handler({ preventDefault: () => { prevented = true } }), exit() {} },
    })
    vm.runInContext(section(main, 'function failPendingQuickAgentRequests(', 'let rendererWindowRecreationAttempted'), context)
    vm.runInContext(section(main, "app.on('before-quit', (event) => {", "app.on('window-all-closed'"), context)
    assert.equal(prevented, hasLock)
    assert.equal(cleanups, hasLock ? 1 : 0)
    assert.equal(clipboardMonitorStops, 1)
    assert.equal(pendingResult?.ok, false)
    assert.match(pendingResult?.message || '', /check the conversation/i)
  }
})

test('captured process identity rejects PID reuse before forced cleanup', () => {
  const details = new Map<number, { pid: number; commandLine: string; startedAt: string }>([
    [41, { pid: 41, commandLine: 'node.exe owned-worker.js', startedAt: '2026-09-16T12:00:00.000Z' }],
    [42, { pid: 42, commandLine: 'node.exe replacement-worker.js', startedAt: '2026-09-16T12:01:00.000Z' }],
  ])
  const context = vm.createContext({
    process: { pid: 10 },
    normalizeForMatch: (value: unknown) => String(value || '').replace(/\\/g, '/').toLowerCase(),
    listProcessDetails: (pids: number[]) => pids.map((pid) => details.get(pid)).filter(Boolean),
    isProcessAlive: () => false,
  })
  vm.runInContext(section(main, 'function sameProcessInstance(', 'function captureAppOwnedDescendants('), context)
  const captured = [
    { pid: 41, commandLine: 'node.exe owned-worker.js', startedAt: '2026-09-16T12:00:00.000Z' },
    { pid: 42, commandLine: 'node.exe old-worker.js', startedAt: '2026-09-16T11:59:00.000Z' },
  ]
  context.captured = captured
  const matches = vm.runInContext('matchingCapturedProcesses(captured)', context) as Array<{ pid: number }>
  assert.deepEqual(matches.map((entry) => entry.pid), [41])
})

test('quit cleanup does not capture Electron-managed Chromium children', () => {
  const context = vm.createContext({
    process: { pid: 10 },
    normalizeForMatch: (value: unknown) => String(value || '').replace(/\\/g, '/').toLowerCase(),
    listDescendantProcesses: () => [
      { pid: 20, commandLine: '/opt/automnia/electron --type=gpu-process --user-data-dir=/tmp/automnia' },
      { pid: 21, commandLine: 'node /tmp/automnia/dist-server/index.cjs' },
      { pid: 22, commandLine: 'node /tmp/automnia/worker.js' },
    ],
  })
  vm.runInContext(section(main, 'function isElectronManagedChildProcess(', 'function isProcessAlive('), context)
  const captured = vm.runInContext('captureAppOwnedDescendants()', context) as Array<{ pid: number }>
  assert.deepEqual([...captured].map((entry) => entry.pid), [21, 22])
})

test('quit cleanup captures known live children when process-tree inspection misses them', () => {
  const context = vm.createContext({
    process: { pid: 10 },
    serverProcess: {
      pid: 21,
      exitCode: null,
      signalCode: null,
      spawnfile: 'electron.exe',
      spawnargs: ['dist-server/index.cjs'],
    },
    gatewayProcess: null,
    listDescendantProcesses: () => [],
    listProcessDetails: () => [],
    normalizeForMatch: (value: unknown) => String(value || '').replace(/\\/g, '/').toLowerCase(),
  })
  vm.runInContext(section(main, 'function isElectronManagedChildProcess(', 'function isProcessAlive('), context)
  const captured = vm.runInContext('captureAppOwnedDescendants()', context) as Array<{ pid: number; commandLine: string }>
  assert.deepEqual(
    [...captured].map((entry) => ({ pid: entry.pid, commandLine: entry.commandLine, startedAt: (entry as { startedAt?: string }).startedAt })),
    [{ pid: 21, commandLine: 'electron.exe dist-server/index.cjs', startedAt: '' }],
  )
})

test('quit cleanup stops captured generic Node descendants without targeting unrelated Node processes', async () => {
  const stopped: number[] = []
  let capturedStillRunning = true
  const captured = [{ pid: 71, commandLine: 'node.exe arbitrary-background-task.js', startedAt: 'owned-start' }]
  const context = vm.createContext({
    process: { pid: 10 },
    MANAGED_PORTS: [],
    listManagedHelperProcesses: () => [
      { pid: 72, commandLine: 'node.exe unrelated-project.js' },
    ],
    listListeningProcesses: () => [],
    listProcessDetails: () => [],
    listDescendantProcesses: () => [],
    isAppOwnedCommand: () => false,
    isManagedHelperCommand: () => false,
    matchingCapturedProcesses: () => capturedStillRunning ? captured : [],
    remainingCapturedProcesses: () => capturedStillRunning ? captured : [],
    killProcessTree: (pid: number) => {
      stopped.push(pid)
      capturedStillRunning = false
      return true
    },
    sleep: async () => undefined,
    Map,
  })
  vm.runInContext(section(main, 'async function cleanupAppOwnedHelpers(', 'async function ensurePortAvailable('), context)
  context.captured = captured
  const result = await vm.runInContext("cleanupAppOwnedHelpers('quit cleanup', captured)", context)
  assert.deepEqual(stopped, [71])
  assert.equal(result.attempted, 1)
  assert.equal(result.stopped, 1)
  assert.deepEqual(result.remainingCaptured, [])
})


test('full cleanup kills a real worker that ignores SIGTERM after its parent exits', { skip: process.platform === 'win32', timeout: 10000 }, async () => {
  const workerSource = "process.on('SIGTERM', () => {}); console.log('ready'); setInterval(() => {}, 1000)"
  const parentSource = `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(workerSource)}], { stdio: ['ignore', 'inherit', 'inherit'] }); setInterval(() => {}, 1000)`
  const child = spawn(process.execPath, ['-e', parentSource], { detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
  try {
    await once(child.stdout!, 'data')
    const closed = once(child, 'close')
    const context = vm.createContext({
      serverRestartTimer: null, serverRestartStabilityTimer: null, serverProcess: child, process,
      console: { log() {} }, setTimeout, clearTimeout,
    })
    vm.runInContext(section(main, 'function waitForProcessExit(', 'function forceKillSpawnedGateway('), context)
    await vm.runInContext('stopControlServerProcess()', context)
    await closed
    assert.notEqual(child.signalCode, null)
  } finally {
    if (child.pid) {
      try { process.kill(-child.pid, 'SIGKILL') } catch { /* Group already exited. */ }
    }
  }
})

test('packaged runtime handles clean install, warm reuse, damaged cache and app-only upgrades', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'automnia-runtime-repair-'))
  const bundled = path.join(root, 'bundle')
  const entry = path.join(bundled, 'openclaw.mjs')
  let version = '1.0'
  const context = vm.createContext({
    fs: await import('node:fs'), path, process: { pid: process.pid, env:{}, arch:process.arch, platform:process.platform },
    console: { log() {}, warn() {} }, isDev:false, app: {getVersion:()=>version},
    AUTOMNIA_USER_DATA_DIR:path.join(root,'profile'), ...await import('../electron/runtime-layout.cjs'),
  })
  const stage = vm.runInContext(section(main,'function openClawRuntimeCandidatesForDir', 'function releaseOpenClawRuntimeCandidates')+';ensureWritablePackagedOpenClawRuntime', context)
  try {
    mkdirSync(path.join(bundled,'dist'),{recursive:true})
    writeFileSync(path.join(bundled,'package.json'),'{"name":"openclaw","version":"1"}')
    writeFileSync(entry,'launcher')
    const bundleFile = path.join(bundled,'dist','entry.mjs')
    writeFileSync(bundleFile,'first')
    const installed = await stage(entry)
    assert.notEqual(installed,entry)
    const cached = path.join(path.dirname(installed),'dist','entry.mjs')
    assert.equal(readFileSync(cached,'utf8'),'first')
    writeFileSync(cached,'local repair')
    await stage(entry)
    assert.equal(readFileSync(cached,'utf8'),'local repair')
    const marker = path.join(path.dirname(installed), '.automnia-runtime-ready')
    const oldMetadata = JSON.parse(readFileSync(marker, 'utf8'))
    writeFileSync(marker, JSON.stringify({ ...oldMetadata, schema: 1 }))
    await stage(entry)
    assert.equal(readFileSync(cached,'utf8'),'first', 'replace stale startup recovery code even on a same-version install')
    writeFileSync(cached,'')
    await stage(entry)
    assert.equal(readFileSync(cached,'utf8'),'first')
    rmSync(cached)
    await stage(entry)
    assert.equal(readFileSync(cached,'utf8'),'first')
    // Same app and upstream package versions, but newly prepared OAuth helpers.
    for (const relative of ['oauth-automnia-registry.js', 'extensions/openai/openai-chatgpt-oauth-authorization.runtime.js']) {
      const helper = path.join(bundled, 'dist', relative)
      mkdirSync(path.dirname(helper), { recursive: true })
      writeFileSync(helper, 'oauth helper')
      await stage(entry)
      assert.equal(readFileSync(path.join(path.dirname(installed), 'dist', relative), 'utf8'), 'oauth helper')
    }
    writeFileSync(bundleFile,'upgraded')
    version='1.1'
    const refreshed = await stage(entry)
    assert.equal(readFileSync(path.join(path.dirname(refreshed),'dist','entry.mjs'),'utf8'),'upgraded')
  } finally { rmSync(root,{recursive:true,force:true}) }
})

test('desktop log rotation retains only whole recent records on a large existing install', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'automnia-log-'))
  const file = path.join(dir,'lifecycle.jsonl')
  try {
    const append = vm.runInNewContext(section(main,'function appendDesktopDiagnostic','const WINDOWS_EXPLICIT_DISABLE_GPU')+';appendDesktopDiagnostic',{
      fs:await import('node:fs'), process, Buffer, DESKTOP_DIAGNOSTICS_DIR:dir, DESKTOP_DIAGNOSTICS_LOG_PATH:file,
    })
    writeFileSync(file, JSON.stringify({note:'é'.repeat(300000)})+'\n{"event":"prior"}\n')
    append('restarted')
    assert.deepEqual(readFileSync(file,'utf8').trim().split('\n').map(line=>JSON.parse(line).event),['prior','restarted'])
  } finally { rmSync(dir,{recursive:true,force:true}) }
})

test('desktop throttling follows thermal and speed pressure and cleans up on window close', () => {
  const bind = vm.runInNewContext(section(main, 'function bindThermalRendering(', 'function createMainWindow(') + ';bindThermalRendering')
  const monitor = Object.assign(new EventEmitter(), { getCurrentThermalState: () => 'nominal' })
  const messages: boolean[] = []
  const webContents = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    send: (channel: string, reduced: boolean) => {
      assert.equal(channel, 'automnia:thermal-rendering')
      messages.push(reduced)
    },
  })
  const win = Object.assign(new EventEmitter(), { webContents, isDestroyed: () => false })
  bind(win, monitor)
  webContents.emit('did-finish-load')
  monitor.emit('thermal-state-change', { state: 'serious' })
  monitor.emit('speed-limit-change', { limit: 20 })
  monitor.emit('thermal-state-change', { state: 'nominal' })
  assert.deepEqual(messages, [false, true])
  webContents.emit('did-finish-load')
  monitor.emit('speed-limit-change', { limit: 100 })
  assert.deepEqual(messages, [false, true, true, false])
  Object.defineProperty(win, 'webContents', { get() { throw new Error('Object has been destroyed') } })
  win.emit('closed')
  assert.equal(monitor.listenerCount('thermal-state-change'), 0)
  assert.equal(monitor.listenerCount('speed-limit-change'), 0)
  assert.equal(webContents.listenerCount('did-finish-load'), 0)
})

test('startup probes stop on child exit, an already dead child or a stalled response', async () => {
  let requests = 0, destroyed = 0
  const context = vm.createContext({
    setTimeout, clearTimeout, AbortController, APP_PORT: 4567,
    startupErrorWithServerDiagnostics: (error: Error) => error,
    http: { request() {
      requests++
      return Object.assign(new EventEmitter(), { end() {}, destroy() { destroyed++ } })
    } },
  })
  vm.runInContext(section(main, 'function waitForControlServer(', 'function redactServerStartupDiagnostic(') +
    section(main, 'function waitForSpawnedControlServer(', 'function waitForProcessExit('), context)
  const child = Object.assign(new EventEmitter(), { exitCode: 1 as number | null })
  await assert.rejects(context.waitForSpawnedControlServer(child, 100), /exited/)
  assert.equal(requests, 0)
  child.exitCode = null
  const waiting = context.waitForSpawnedControlServer(child, 100)
  child.emit('exit', 1)
  await assert.rejects(waiting, /exited/)
  await assert.rejects(context.waitForSpawnedControlServer(child, 15), /timed out/)
  assert.equal(requests, 2)
  assert.equal(destroyed, 2)
  assert.equal(child.listenerCount('exit'), 0)
})

test('free API ports bypass synchronous process inventory while occupied ports retain ownership checks', async () => {
  const net = await import('node:net')
  let scans = 0
  const context = vm.createContext({ net, process, listListeningProcesses() { scans++; return [] } })
  vm.runInContext(section(main, 'async function ensurePortAvailable(', 'async function prepareManagedPortsForStartup('), context)
  const listener = net.createServer().listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const port = (listener.address() as import('node:net').AddressInfo).port
  try { await context.ensurePortAvailable(port, 'test') }
  finally { listener.close() }
  assert.equal(scans, 1)
  await context.ensurePortAvailable(port, 'test')
  assert.equal(scans, 1)
})
