import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  createPluginInstallService,
  parsePluginInstallInput,
  pluginCommandResult,
  splitPluginCommandLine,
  type PluginOpenClawResult,
} from '../server/services/plugins/pluginInstallService'
import type {
  PluginControlEntry,
  PluginControlsPayload,
  PluginRuntimeState,
} from '../server/services/plugins/pluginInventoryService'

type HarnessOptions = {
  controls?: PluginControlsPayload[]
  openClawConfigNeedsCodexPlugin?: (config: Record<string, unknown>) => boolean
  readOpenclawConfig?: () => Promise<Record<string, unknown>>
  refreshOpenClawPluginRegistry?: (reason: string) => Promise<PluginOpenClawResult>
  repairClawTalkPluginManifestContracts?: () => Promise<string[]>
  repairCodexPluginPostInstallState?: (options: {
    runCliEnable: boolean
    verifyRoutes: boolean
    bundledSource?: string
  }) => Promise<{
    applied: boolean
    reason: string
    actions: string[]
    warnings?: string[]
    bundledSource?: string
    commands?: ReturnType<typeof pluginCommandResult>[]
  }>
  runtimeState?: PluginRuntimeState
  runResults?: PluginOpenClawResult[]
  resolveBundledCodexPluginRoot?: () => string
  tempRoot?: string
  recoveryScheduled?: boolean
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function redact(value: string) {
  return value.replace(/sk-[A-Za-z0-9_-]+/g, '[REDACTED]')
}

function pluginEntry(id: string, enabled = true): PluginControlEntry {
  return {
    id,
    name: id,
    description: `${id} plugin`,
    origin: 'openclaw',
    status: enabled ? 'enabled' : 'disabled',
    enabled,
    configuredEnabled: enabled,
    category: 'runtime',
    capabilities: {
      install: false,
      toggle: true,
      update: true,
      uninstall: true,
      inspect: true,
      configure: false,
      restart: true,
    },
    commands: [],
    providers: [],
    channels: [],
    missingDependencies: [],
    configFields: [],
    guidance: [],
    needsSetup: false,
    restartRequired: false,
  }
}

function controlsPayload(plugins: PluginControlEntry[]): PluginControlsPayload {
  return {
    plugins,
    configPath: '/tmp/openclaw.json',
    cache: {
      source: 'openclaw',
      refreshedAt: Date.now(),
      refreshing: false,
    },
  }
}

function createHarness(options: HarnessOptions = {}) {
  const root = options.tempRoot || os.tmpdir()
  const controlsQueue = (options.controls || [controlsPayload([])]).map(clone)
  const runQueue = [...(options.runResults || [])]
  const state = {
    runtimeState: clone(options.runtimeState || {}),
    runs: [] as Array<{ args: string[]; timeoutMs: number }>,
    refreshCount: 0,
    restartCount: 0,
    enabledCalls: [] as Array<{ pluginId: string; enabled: boolean }>,
    persistedAllowlist: [] as unknown[][],
    offlineMutations: [] as string[],
    registryReasons: [] as string[],
    codexRepairCalls: [] as Array<{ runCliEnable: boolean; verifyRoutes: boolean; bundledSource?: string }>,
    clawTalkRepairCount: 0,
    warnings: [] as string[],
  }
  const nextControls = () => {
    if (controlsQueue.length > 1) return clone(controlsQueue.shift()!)
    return clone(controlsQueue[0] || controlsPayload([]))
  }
  const service = createPluginInstallService({
    clawTalkPluginId: 'clawtalk',
    configPath: path.join(root, 'openclaw.json'),
    installRepairDir: path.join(root, 'tmp', 'plugin-install-repair'),
    openclawBin: path.join(root, 'openclaw'),
    pluginExtensionsDir: path.join(root, 'extensions'),
    stateRoot: root,
    delayMs: async () => undefined,
    listPluginControls: async () => nextControls(),
    openClawConfigNeedsCodexPlugin: options.openClawConfigNeedsCodexPlugin || (() => false),
    persistTrustedPluginAllowlist: async (...extraIds) => {
      state.persistedAllowlist.push(extraIds)
    },
    readOpenclawConfig: options.readOpenclawConfig || (async () => ({})),
    readPluginRuntimeState: async () => state.runtimeState,
    redactSensitiveText: redact,
    refreshOpenClawPluginRegistry: async (reason) => {
      state.registryReasons.push(reason)
      return options.refreshOpenClawPluginRegistry
        ? options.refreshOpenClawPluginRegistry(reason)
        : { code: 0, stdout: '', stderr: '' }
    },
    refreshPluginListCache: async () => {
      state.refreshCount += 1
    },
    repairClawTalkPluginManifestContracts: async () => {
      state.clawTalkRepairCount += 1
      return options.repairClawTalkPluginManifestContracts
        ? options.repairClawTalkPluginManifestContracts()
        : []
    },
    repairCodexPluginPostInstallState: async (repairOptions) => {
      state.codexRepairCalls.push({ ...repairOptions })
      return options.repairCodexPluginPostInstallState
        ? options.repairCodexPluginPostInstallState(repairOptions)
        : { applied: false, reason: '', actions: [] }
    },
    resolveBundledCodexPluginRoot: options.resolveBundledCodexPluginRoot || (() => ''),
    runOpenClaw: async (args, timeoutMs) => {
      state.runs.push({ args: [...args], timeoutMs })
      return runQueue.shift() || { code: 0, stdout: '', stderr: '' }
    },
    schedulePluginGatewayRestart: () => {
      state.restartCount += 1
      return { restarted: false, scheduled: true, detail: 'gateway restart queued in 750ms' }
    },
    setOpenClawPluginEnabled: async (pluginId, enabled) => {
      state.enabledCalls.push({ pluginId, enabled })
    },
    warn: (message) => state.warnings.push(message),
    withGatewayStoppedForPluginMutation: async (reason, operation) => {
      state.offlineMutations.push(reason)
      return {
        value: await operation(),
        restarted: false,
        detail: options.recoveryScheduled ? 'Gateway recovery is queued for automatic retry.' : 'Gateway was already offline',
        ...(options.recoveryScheduled ? { recoveryScheduled: true } : {}),
      }
    },
    writePluginRuntimeState: async (runtimeState) => {
      state.runtimeState = clone(runtimeState)
    },
  })

  return { service, state }
}

test('plugin install service installs, enables, refreshes controls, schedules restart, and records runtime state', async () => {
  const { service, state } = createHarness({
    controls: [
      controlsPayload([]),
      controlsPayload([pluginEntry('weather')]),
      controlsPayload([pluginEntry('weather')]),
      controlsPayload([pluginEntry('weather')]),
    ],
    runResults: [
      { code: 0, stdout: 'installed with sk-install-secret', stderr: '' },
      { code: 0, stdout: 'enabled', stderr: '' },
    ],
  })

  const result = await service.installOpenClawPlugin({
    spec: 'clawhub:@openclaw/weather-plugin@1.2.3',
    pin: true,
    enable: true,
    force: false,
    restart: true,
  })

  assert.deepEqual(state.runs.map((run) => run.args), [
    ['plugins', 'install', 'clawhub:@openclaw/weather-plugin@1.2.3', '--no-enable'],
    ['plugins', 'enable', 'weather'],
  ])
  assert.equal(result.install.stdout.includes('sk-install-secret'), false)
  assert.match(result.install.stdout, /\[REDACTED\]/)
  assert.equal(result.plugin?.id, 'weather')
  assert.equal(result.restart.scheduled, true)
  assert.equal(state.refreshCount, 1)
  assert.deepEqual(state.enabledCalls, [{ pluginId: 'weather', enabled: true }])
  assert.deepEqual(state.persistedAllowlist, [['weather']])
  assert.equal(state.runtimeState.managed?.weather?.enabled, true)
  assert.equal(state.runtimeState.installs?.weather?.spec, 'clawhub:@openclaw/weather-plugin@1.2.3')
  assert.equal(state.runtimeState.installs?.weather?.packageName, '@openclaw/weather-plugin')
  assert.equal(state.runtimeState.installs?.weather?.version, '1.2.3')
  assert.equal(state.runtimeState.installs?.weather?.installedBy, 'control-center')
})

test('Codex plugin update waits for offline SQLite maintenance to finish and retries the exact command', async () => {
  const { service, state } = createHarness({
    controls: [controlsPayload([pluginEntry('codex')])],
    runResults: [
      {
        code: 1,
        stdout: '',
        stderr: 'OpenClaw state at /tmp/openclaw.sqlite is undergoing offline maintenance by sqlite-maintenance process 63767 (ownerKind=process); retry when it finishes. For update progress, run `openclaw update status --json`.',
      },
      { code: 0, stdout: 'updated codex', stderr: '' },
    ],
  })

  const result = await service.updateOpenClawPlugin('codex', false)

  assert.deepEqual(state.runs.map((run) => run.args), [
    ['plugins', 'update', 'codex'],
    ['plugins', 'update', 'codex'],
  ])
  assert.deepEqual(state.offlineMutations, ['update plugin codex'])
  assert.equal(result.command.code, 0)
  assert.equal(result.command.output, 'updated codex')
  assert.equal(state.warnings.length, 1)
})

test('Codex bundle install retries after the Gateway is stopped while SQLite maintenance owns state', async () => {
  const codexPlugin = pluginEntry('codex')
  const { service, state } = createHarness({
    controls: [
      controlsPayload([]),
      controlsPayload([codexPlugin]),
      controlsPayload([codexPlugin]),
    ],
    resolveBundledCodexPluginRoot: () => '/tmp/codex',
    runResults: [
      {
        code: 1,
        stdout: '',
        stderr: 'Cannot admit plugins.install hook fallback: This operation requires exclusive offline state ownership. No local mutation was attempted.',
      },
      {
        code: 1,
        stdout: '',
        stderr: 'OpenClaw state at /tmp/openclaw.sqlite is undergoing offline maintenance by sqlite-maintenance process 63767 (ownerKind=process); retry when it finishes.',
      },
      { code: 0, stdout: 'installed codex 2026.12.25', stderr: '' },
    ],
  })

  const result = await service.installOpenClawPlugin({
    spec: 'npm:@openclaw/codex@2026.12.25',
    pluginId: 'codex',
    pin: true,
    enable: false,
    force: false,
    restart: false,
  })

  assert.deepEqual(state.runs.map((run) => run.args), [
    ['plugins', 'install', '/tmp/codex', '--no-enable', '--force'],
    ['plugins', 'install', '/tmp/codex', '--no-enable', '--force'],
    ['plugins', 'install', '/tmp/codex', '--no-enable', '--force'],
  ])
  assert.deepEqual(state.offlineMutations, ['install plugin codex'])
  assert.equal(result.install.code, 0)
  assert.equal(result.plugin?.id, 'codex')
  assert.equal(state.warnings.length, 1)
})

test('freshly loaded Codex needs no second enable or duplicate Gateway restart', async () => {
  const loaded = controlsPayload([{ ...pluginEntry('codex'), installed: true, status: 'loaded', version: '2026.12.25' }])
  loaded.cache.refreshedAt = Date.now() + 1000
  const restart = { scheduled: true, restarted: false, detail: 'waiting for active turns' }
  const { service, state } = createHarness({
    controls: [controlsPayload([]), loaded],
    repairCodexPluginPostInstallState: async () => ({ applied: true, reason: 'verified', actions: [], restart }),
  })
  const result = await service.installOpenClawPlugin({
    spec: 'npm:@openclaw/codex@2026.12.25', pluginId: 'codex', pin: true, enable: true, force: false, restart: true,
  })
  assert.deepEqual(state.runs.map(run => run.args), [['plugins', 'install', 'npm:@openclaw/codex@2026.12.25', '--pin']])
  assert.equal(state.codexRepairCalls.length, 1)
  assert.equal(state.restartCount, 0)
  assert.deepEqual(result.restart, restart)
  assert.equal(state.runtimeState.installs?.codex?.enabled, true)
  assert.deepEqual(state.persistedAllowlist, [['codex']])
})

test('a stale Codex inventory cannot suppress activation', async () => {
  const stale = controlsPayload([{ ...pluginEntry('codex'), installed: true, status: 'loaded', version: '2026.12.25' }])
  stale.cache.refreshedAt = 0
  const { service, state } = createHarness({ controls: [controlsPayload([]), stale] })
  await service.installOpenClawPlugin({
    spec: 'npm:@openclaw/codex@2026.12.25', pluginId: 'codex', pin: true, enable: true, force: false, restart: true,
  })
  assert.deepEqual(state.runs[1].args, ['plugins', 'enable', 'codex'])
  assert.equal(state.restartCount, 1)
})

test('plugin install retries activation offline after an ownership refusal and reports queued Gateway recovery', async () => {
  const codexPlugin = pluginEntry('codex')
  const { service, state } = createHarness({
    controls: [
      controlsPayload([]),
      controlsPayload([codexPlugin]),
      controlsPayload([codexPlugin]),
      controlsPayload([codexPlugin]),
      controlsPayload([codexPlugin]),
    ],
    recoveryScheduled: true,
    runResults: [
      { code: 0, stdout: 'installed codex', stderr: '' },
      {
        code: 1,
        stdout: '',
        stderr: 'Cannot admit plugins.enable hook fallback: This operation requires exclusive offline state ownership. No local mutation was attempted.',
      },
      { code: 0, stdout: 'enabled codex', stderr: '' },
    ],
  })

  const result = await service.installOpenClawPlugin({
    spec: 'npm:@openclaw/codex@2026.12.25',
    pluginId: 'codex',
    pin: true,
    enable: true,
    force: false,
    restart: false,
  })

  assert.deepEqual(state.runs.map((run) => run.args), [
    ['plugins', 'install', 'npm:@openclaw/codex@2026.12.25', '--pin'],
    ['plugins', 'enable', 'codex'],
    ['plugins', 'enable', 'codex'],
  ])
  assert.deepEqual(state.offlineMutations, ['activate plugin codex'])
  assert.equal(result.activation?.code, 0)
  assert.equal(result.restart.scheduled, true)
  assert.match(result.restart.detail, /automatic retry/)
})

test('plugin install leaves a plugin disabled when required secret configuration is missing', async () => {
  const missingConfigPlugin = {
    ...pluginEntry('weather', false),
    configFields: [{
      key: 'apiKey',
      label: 'Weather API key',
      secret: true,
      required: true,
      present: false,
      acceptsDirectSave: true,
    }],
  }
  const { service, state } = createHarness({
    controls: [
      controlsPayload([]),
      controlsPayload([missingConfigPlugin]),
      controlsPayload([missingConfigPlugin]),
    ],
    runResults: [{ code: 0, stdout: 'installed weather', stderr: '' }],
  })

  const result = await service.installOpenClawPlugin({
    spec: 'weather',
    pluginId: 'weather',
    pin: false,
    enable: true,
    force: false,
    restart: true,
  })

  assert.deepEqual(state.runs.map((run) => run.args), [['plugins', 'install', 'weather', '--no-enable']])
  assert.equal(result.activation, undefined)
  assert.equal(result.activationBlocked?.code, 'plugin_configuration_required')
  assert.deepEqual(result.activationBlocked?.fields, [{ key: 'apiKey', label: 'Weather API key' }])
  assert.equal(result.restart.scheduled, false)
  assert.equal(state.runtimeState.managed?.weather?.enabled, false)
  assert.deepEqual(state.persistedAllowlist, [])
})

test('plugin install service repairs Windows stage rename failure and retries with force', async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'automnia-plugin-install-'))
  try {
    const extensionsDir = path.join(tempRoot, 'extensions')
    const sourcePath = path.join(extensionsDir, '.openclaw-install-stage-weather')
    const targetPath = path.join(extensionsDir, 'weather')
    const stalePath = path.join(extensionsDir, '.openclaw-install-stage-old')
    await mkdir(sourcePath, { recursive: true })
    await mkdir(targetPath, { recursive: true })
    await mkdir(stalePath, { recursive: true })

    const { service, state } = createHarness({
      tempRoot,
      controls: [
        controlsPayload([]),
        controlsPayload([pluginEntry('weather')]),
        controlsPayload([pluginEntry('weather')]),
        controlsPayload([pluginEntry('weather')]),
      ],
      runResults: [
        {
          code: 1,
          stdout: '',
          stderr: `failed to copy plugin: rename '${sourcePath}' -> '${targetPath}' EPERM sk-install-secret`,
        },
        { code: 0, stdout: 'installed after repair', stderr: '' },
        { code: 0, stdout: 'enabled', stderr: '' },
      ],
    })

    const result = await service.installOpenClawPlugin({
      spec: 'weather',
      pluginId: 'weather',
      pin: true,
      enable: true,
      force: false,
      restart: false,
    })

    assert.deepEqual(state.runs[0]?.args, ['plugins', 'install', 'weather', '--no-enable'])
    assert.deepEqual(state.runs[1]?.args, ['plugins', 'install', 'weather', '--no-enable', '--force'])
    assert.equal(result.repair?.applied, true)
    assert.equal(result.repair?.retryArgs?.includes('--force'), true)
    assert.deepEqual(state.offlineMutations, ['repair install for weather'])
    assert.equal(result.restart.scheduled, false)
    const quarantined = await readdir(path.join(tempRoot, 'tmp', 'plugin-install-repair'))
    assert.equal(quarantined.some((entry) => entry.startsWith('previous-weather-weather-')), true)
    assert.equal(quarantined.some((entry) => entry.startsWith('failed-stage-weather-.openclaw-install-stage-weather-')), true)
    assert.equal(quarantined.some((entry) => entry.startsWith('stale-stage-.openclaw-install-stage-old-')), true)
  } finally {
    await rm(tempRoot, { recursive: true, force: true })
  }
})

test('plugin install service updates, update-all touches, and uninstall forgets managed runtime state', async () => {
  const { service, state } = createHarness({
    runtimeState: {
      managed: {
        alpha: { enabled: true, updatedAt: '2026-06-30T00:00:00.000Z' },
      },
      installs: {
        alpha: {
          pluginId: 'alpha',
          spec: 'alpha',
          source: 'auto',
          enabled: true,
          installedAt: '2026-06-30T00:00:00.000Z',
          updatedAt: '2026-06-30T00:00:00.000Z',
          stateRoot: '/tmp',
          configPath: '/tmp/openclaw.json',
          openclawBin: '/tmp/openclaw',
          installedBy: 'control-center',
        },
      },
      secrets: {
        alpha: { apiKey: 'secret' },
      },
    },
    controls: [
      controlsPayload([pluginEntry('alpha', false)]),
      controlsPayload([pluginEntry('alpha', false)]),
      controlsPayload([pluginEntry('alpha', true), pluginEntry('beta', false)]),
      controlsPayload([pluginEntry('beta', false)]),
    ],
    runResults: [
      { code: 0, stdout: 'updated alpha', stderr: '' },
      { code: 0, stdout: 'updated all', stderr: '' },
      { code: 0, stdout: 'uninstalled alpha', stderr: '' },
    ],
  })

  const update = await service.updateOpenClawPlugin('alpha', false)
  assert.deepEqual(state.runs[0]?.args, ['plugins', 'update', 'alpha'])
  assert.equal(update.restart.scheduled, false)
  assert.equal(state.runtimeState.managed?.alpha?.enabled, false)
  assert.equal(state.runtimeState.installs?.alpha?.enabled, false)

  const updateAll = await service.updateAllOpenClawPlugins(true)
  assert.deepEqual(state.runs[1]?.args, ['plugins', 'update', '--all'])
  assert.equal(updateAll.restart.scheduled, true)
  assert.equal(state.runtimeState.managed?.alpha?.enabled, true)
  assert.equal(state.runtimeState.managed?.beta?.enabled, false)

  const uninstall = await service.uninstallOpenClawPlugin('alpha', { keepFiles: true, force: true, restart: true })
  assert.deepEqual(state.runs[2]?.args, ['plugins', 'uninstall', 'alpha', '--keep-files', '--force'])
  assert.equal(uninstall.restart.scheduled, true)
  assert.equal(state.runtimeState.managed?.alpha, undefined)
  assert.equal(state.runtimeState.installs?.alpha, undefined)
  assert.equal(state.runtimeState.secrets?.alpha, undefined)
})

test('plugin install service redacts plugin command failures', async () => {
  const { service } = createHarness({
    runResults: [
      { code: 23, stdout: 'partial sk-command-secret', stderr: 'failed sk-command-secret' },
    ],
  })

  await assert.rejects(
    () => service.updateOpenClawPlugin('weather', true),
    (error: unknown) => {
      assert.equal((error as Error & { code?: number }).code, 23)
      assert.doesNotMatch(String(error), /sk-command-secret/)
      assert.match(String(error), /\[REDACTED\]/)
      return true
    },
  )
})

test('plugin install input parser accepts pasted OpenClaw install commands only with safe flags', () => {
  assert.deepEqual(
    parsePluginInstallInput('openclaw plugins install clawhub:weather --marketplace public --force'),
    {
      spec: 'clawhub:weather',
      fromCommand: true,
      installArgs: ['--marketplace', 'public', '--force'],
    },
  )
  assert.throws(
    () => parsePluginInstallInput('openclaw plugins install weather --postinstall-script curl'),
    /Unsupported plugin install flag/,
  )
})

test('plugin install parser covers quoted commands, direct specs, values, and rejected shapes', () => {
  assert.deepEqual(splitPluginCommandLine('openclaw plugins install "clawhub:@openclaw/weather" --marketplace public'), [
    'openclaw',
    'plugins',
    'install',
    'clawhub:@openclaw/weather',
    '--marketplace',
    'public',
  ])
  assert.deepEqual(splitPluginCommandLine('openclaw plugins install "quoted\\\\path"'), [
    'openclaw',
    'plugins',
    'install',
    'quoted\\path',
  ])
  assert.deepEqual(parsePluginInstallInput('weather'), {
    spec: 'weather',
    fromCommand: false,
    installArgs: [],
  })
  assert.deepEqual(
    parsePluginInstallInput('openclaw.cmd plugins install weather --marketplace=public --pin -l'),
    {
      spec: 'weather',
      fromCommand: true,
      installArgs: ['--marketplace=public', '--pin', '-l'],
    },
  )
  assert.throws(() => splitPluginCommandLine('openclaw plugins install "weather'), /unterminated quote/)
  assert.throws(() => parsePluginInstallInput('openclaw plugins install weather --marketplace'), /needs a value/)
  assert.throws(() => parsePluginInstallInput('openclaw plugins install weather extra'), /Unexpected extra/)
  assert.throws(() => parsePluginInstallInput('node plugins install weather'), /Paste an OpenClaw/)
  assert.throws(() => parsePluginInstallInput(''), /Install spec is required/)
  assert.throws(() => parsePluginInstallInput('a'.repeat(321)), /too long/)
  assert.throws(() => parsePluginInstallInput('weather\nnext'), /control characters/)
})

test('plugin command result quotes spaced args, strips ANSI, redacts output, and preserves elapsed time', () => {
  const result = pluginCommandResult(
    ['plugins', 'install', 'C:\\Plugin Dir\\weather'],
    {
      code: 0,
      stdout: '\u001b[31minstalled sk-output-secret\u001b[0m',
      stderr: 'warning sk-output-secret',
      elapsedMs: 42,
    },
    redact,
  )

  assert.match(result.command, /^openclaw plugins install "/)
  assert.equal(result.code, 0)
  assert.equal(result.elapsedMs, 42)
  assert.doesNotMatch(result.stdout, /sk-output-secret/)
  assert.doesNotMatch(result.output, new RegExp(String.fromCharCode(27)))
  assert.match(result.output, /\[REDACTED\]/)
})

test('plugin install service uses bundled Codex source and records post-install repair evidence', async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'automnia-plugin-codex-'))
  try {
    const bundledRoot = path.join(tempRoot, 'bundled-codex')
    await mkdir(bundledRoot, { recursive: true })
    await import('node:fs/promises').then(({ writeFile }) => writeFile(
      path.join(bundledRoot, 'package.json'),
      `${JSON.stringify({ version: '2.4.6' })}\n`,
      'utf-8',
    ))
    const { service, state } = createHarness({
      controls: [
        controlsPayload([]),
        controlsPayload([pluginEntry('codex')]),
        controlsPayload([pluginEntry('codex')]),
        controlsPayload([pluginEntry('codex')]),
      ],
      runResults: [
        { code: 0, stdout: 'installed codex', stderr: '' },
        { code: 0, stdout: 'enabled codex', stderr: '' },
      ],
      resolveBundledCodexPluginRoot: () => bundledRoot,
      openClawConfigNeedsCodexPlugin: () => true,
      repairCodexPluginPostInstallState: async (repairOptions) => ({
        applied: true,
        reason: repairOptions.verifyRoutes ? 'routes repaired' : 'routes ok',
        actions: ['codex manifest repaired'],
        bundledSource: repairOptions.bundledSource,
      }),
      tempRoot,
    })

    const result = await service.installOpenClawPlugin({
      spec: 'openclaw plugins install clawhub:@openclaw/codex@9.9.9 --pin',
      pluginId: 'codex',
      pin: true,
      enable: true,
      force: false,
      restart: false,
    })

    assert.deepEqual(state.runs.map((run) => run.args), [
      ['plugins', 'install', bundledRoot, '--force'],
      ['plugins', 'enable', 'codex'],
    ])
    assert.deepEqual(state.codexRepairCalls, [{
      runCliEnable: false,
      verifyRoutes: true,
      bundledSource: bundledRoot,
    }])
    assert.equal(result.postInstallRepair?.applied, true)
    assert.equal(result.restart.scheduled, false)
    assert.equal(state.runtimeState.installs?.codex?.spec, 'clawhub:@openclaw/codex@9.9.9')
    assert.equal(state.runtimeState.installs?.codex?.packageName, '@openclaw/codex')
    assert.equal(state.runtimeState.installs?.codex?.version, '2.4.6')
    assert.deepEqual(state.persistedAllowlist, [['codex']])
  } finally {
    await rm(tempRoot, { recursive: true, force: true })
  }
})

test('plugin install service refreshes OpenClaw registry after ClawTalk manifest repair', async () => {
  const { service, state } = createHarness({
    controls: [
      controlsPayload([]),
      controlsPayload([pluginEntry('clawtalk')]),
      controlsPayload([pluginEntry('clawtalk')]),
      controlsPayload([pluginEntry('clawtalk')]),
    ],
    runResults: [
      { code: 0, stdout: 'installed clawtalk', stderr: '' },
      { code: 0, stdout: 'enabled clawtalk', stderr: '' },
    ],
    repairClawTalkPluginManifestContracts: async () => ['openclaw.plugin.json'],
  })

  const result = await service.installOpenClawPlugin({
    spec: 'clawtalk',
    pluginId: 'clawtalk',
    pin: true,
    enable: true,
    force: false,
    restart: true,
  })

  assert.equal(state.clawTalkRepairCount, 1)
  assert.deepEqual(state.registryReasons, ['clawtalk-post-install-repair'])
  assert.equal(result.restart.scheduled, true)
  assert.equal(result.plugin?.id, 'clawtalk')
  assert.deepEqual(state.persistedAllowlist, [['clawtalk']])
})

test('plugin install service returns disabled managed state when install is not activated', async () => {
  const { service, state } = createHarness({
    controls: [
      controlsPayload([]),
      controlsPayload([pluginEntry('local-plugin', false)]),
      controlsPayload([pluginEntry('local-plugin', false)]),
    ],
    runResults: [
      { code: 0, stdout: 'installed local path', stderr: '' },
    ],
  })

  const result = await service.installOpenClawPlugin({
    spec: '.\\plugins\\local-plugin',
    pluginId: 'local-plugin',
    pin: true,
    enable: false,
    force: true,
    restart: true,
  })

  assert.deepEqual(state.runs.map((run) => run.args), [
    ['plugins', 'install', '.\\plugins\\local-plugin', '--no-enable', '--force'],
  ])
  assert.equal(result.restart.scheduled, false)
  assert.equal(state.runtimeState.managed?.['local-plugin']?.enabled, false)
  assert.equal(state.runtimeState.installs?.['local-plugin']?.source, 'path')
  assert.deepEqual(state.persistedAllowlist, [])
})

test('plugin install service redacts install and activation failures', async () => {
  const failedInstall = createHarness({
    runResults: [
      { code: 9, stdout: 'partial sk-install-fail', stderr: 'failed sk-install-fail' },
    ],
  })

  await assert.rejects(
    () => failedInstall.service.installOpenClawPlugin({
      spec: 'weather',
      pin: false,
      enable: false,
      force: false,
      restart: false,
    }),
    (error: unknown) => {
      assert.equal((error as Error & { code?: number }).code, 9)
      assert.doesNotMatch(String(error), /sk-install-fail/)
      assert.match(String(error), /\[REDACTED\]/)
      return true
    },
  )

  const failedActivation = createHarness({
    controls: [
      controlsPayload([]),
      controlsPayload([pluginEntry('weather')]),
    ],
    runResults: [
      { code: 0, stdout: 'installed weather', stderr: '' },
      { code: 7, stdout: 'activation sk-activation-fail', stderr: '' },
    ],
  })

  await assert.rejects(
    () => failedActivation.service.installOpenClawPlugin({
      spec: 'weather',
      pluginId: 'weather',
      pin: false,
      enable: true,
      force: false,
      restart: false,
    }),
    (error: unknown) => {
      assert.equal((error as Error & { code?: number }).code, 7)
      assert.doesNotMatch(String(error), /sk-activation-fail/)
      assert.match(String(error), /Plugin installed, but activation failed/)
      assert.match(String(error), /\[REDACTED\]/)
      return true
    },
  )
})

test('explicit npm resolves by package name, including .js names, without hijacking another scope', async () => {
  const source = { ...pluginEntry('actual', false), packageName: '@example/codex', version: '1.2.3' }
  const { service, state } = createHarness({
    controls: [controlsPayload([]), controlsPayload([pluginEntry('unrelated'), source])],
    resolveBundledCodexPluginRoot: () => '/tmp/codex',
    runResults: [{ code: 0, stdout: 'installed', stderr: '' }],
  })
  await service.installOpenClawPlugin({ spec: 'openclaw plugins install npm:@example/codex --pin --no-enable', pin: true, enable: true, force: false, restart: false })
  assert.deepEqual(state.runs.map(run => run.args), [['plugins', 'install', 'npm:@example/codex', '--no-enable', '--pin']])
  assert.equal(state.runtimeState.installs?.actual?.version, '1.2.3')
  assert.equal(state.runtimeState.installs?.actual?.enabled, false)
  assert.deepEqual(state.persistedAllowlist, [])
})

test('only reviewed custom npm packages request version pinning and source confirmation', async () => {
  for (const source of ['npm', 'clawhub']) {
    const { service, state } = createHarness({
      controls: [controlsPayload([]), controlsPayload([pluginEntry('weather', false)])],
      runResults: [{ code: 0, stdout: 'installed', stderr: '' }],
    })
    const spec = source + ':weather.js'
    await service.installOpenClawPlugin({ custom: true, trusted: true, spec, pin: true, enable: false, force: false, restart: false })
    assert.deepEqual(state.runs[0].args, ['plugins', 'install', spec, '--no-enable', ...(source === 'npm' ? ['--pin', '--force'] : [])])
  }
})

test('ambiguous plugin discovery never enables an unrelated plugin', async () => {
  const { service, state } = createHarness({
    controls: [controlsPayload([]), controlsPayload([pluginEntry('a'), pluginEntry('b')])],
    runResults: [{ code: 0, stdout: 'installed', stderr: '' }],
  })
  await assert.rejects(service.installOpenClawPlugin({ spec: 'weather', pin: true, enable: true, force: false, restart: true }), /could not be identified/)
  assert.equal(state.runs.length, 1)
  assert.deepEqual(state.persistedAllowlist, [])
  assert.throws(() => parsePluginInstallInput('--force'), /package name or path/)
})

test('capability consent is explicit and scoped to one unchanged ClawHub install', async () => {
  const { service, state } = createHarness({
    runResults: [
      { code: 1, stdout: '', stderr: 'Plugin "agntdata-youtube" requires capability consent.' },
      { code: 0, stdout: 'installed', stderr: '' },
    ],
  })
  const params = { spec: 'clawhub:@agntdata/openclaw-youtube', pin: true, enable: false, force: false, restart: false }
  await assert.rejects(service.installOpenClawPlugin(params), /requires capability consent/)
  assert.equal(state.runs.length, 1)
  assert.deepEqual(state.runs[0].args, ['plugins', 'install', params.spec, '--no-enable'])
  for (const spec of ['npm:untrusted', 'openclaw plugins install clawhub:foo', 'clawhub:foo --force', './local']) {
    await assert.rejects(service.installOpenClawPlugin({ ...params, spec, acceptCapabilities: true }))
  }
  await service.installOpenClawPlugin({ ...params, acceptCapabilities: true })
  assert.deepEqual(state.runs[1].args, [...state.runs[0].args, '--accept-capabilities'])
  assert.equal(state.runs.length, 2)
})
