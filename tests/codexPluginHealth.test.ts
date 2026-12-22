import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import {
  codexPluginAvailableForRuntime,
  codexPluginCanReuseInstalledPackage,
  codexPluginNeedsRepair,
  codexPluginVersionNeedsUpdate,
  codexProjectsNeedUpdate,
  evaluateCodexDoctorRouteCheck,
  newerInstalledCodexVersion,
  primaryModelNeedsCodexRuntime,
  requireGatewayForCodexPreflight,
  selectedModelsNeedCodexRuntime,
  OFFICIAL_CODEX_PLUGIN_INSTALL_SPEC,
} from '../server/services/plugins/codexPluginHealth'
import type { PluginControlEntry } from '../server/services/plugins/pluginInventoryService'

function plugin(overrides: Partial<PluginControlEntry> = {}): PluginControlEntry {
  return {
    id: 'codex',
    name: 'Codex',
    description: 'Codex',
    origin: 'openclaw',
    status: 'loaded',
    enabled: true,
    configuredEnabled: true,
    runtimeLoaded: true,
    category: 'providers',
    commands: [],
    providers: [],
    channels: [],
    missingDependencies: [],
    configFields: [],
    guidance: [],
    needsSetup: false,
    restartRequired: false,
    ...overrides,
  }
}

test('marks degraded Codex entries for automatic repair', () => {
  assert.equal(codexPluginNeedsRepair(plugin({ status: 'degraded', runtimeLoaded: false })), true)
  assert.equal(codexPluginNeedsRepair(plugin({ missingDependencies: ['ws'] })), true)
  assert.equal(codexPluginNeedsRepair(plugin()), false)
})

test('repairs a loaded Codex plugin when the installed release is older than the pin', () => {
  assert.equal(codexPluginNeedsRepair(plugin({ version: '2026.11.4' })), true)
  assert.equal(codexPluginNeedsRepair(plugin({ version: '2026.12.17' })), false)
  assert.equal(codexPluginNeedsRepair(plugin({ version: '2026.12.18' })), false)
  assert.equal(codexPluginVersionNeedsUpdate('unrecognized', '2026.12.17'), false)
  assert.equal(codexProjectsNeedUpdate(['2026.11.4'], '2026.12.17'), true)
  assert.equal(codexProjectsNeedUpdate(['2026.11.4', '2026.12.17'], '2026.12.17'), false)
  assert.equal(codexProjectsNeedUpdate(['unrecognized'], '2026.12.17'), false)
})

test('waits for Gateway startup before inspecting or repairing Codex', async () => {
  let waits = 0
  await requireGatewayForCodexPreflight({
    isHealthy: async () => false,
    waitForStartup: async () => { waits += 1; return { waited: true, healthy: true } },
  })
  assert.equal(waits, 1)
})

test('defers Codex repair when Gateway startup has not succeeded', async () => {
  await assert.rejects(requireGatewayForCodexPreflight({
    isHealthy: async () => false,
    waitForStartup: async () => ({ waited: true, healthy: false }),
  }), /repair was deferred/)
})

test('does not wait when the Gateway is already healthy', async () => {
  await requireGatewayForCodexPreflight({
    isHealthy: async () => true,
    waitForStartup: async () => { throw new Error('must not wait') },
  })
})

test('protects a newer or unrecognized installed version from automatic downgrade', () => {
  assert.equal(newerInstalledCodexVersion(['2026.12.18'], '2026.12.17'), '2026.12.18')
  assert.equal(newerInstalledCodexVersion(['2026.12.17', '2026.9.2'], '2026.12.17'), undefined)
  assert.equal(newerInstalledCodexVersion(['2026.12.18-rc.1'], '2026.12.17'), '2026.12.18-rc.1')
  assert.equal(newerInstalledCodexVersion(['2026.12.17'], ''), '2026.12.17')
})

test('does not treat a degraded installed entry as runtime-ready', () => {
  assert.equal(codexPluginAvailableForRuntime(plugin({ status: 'error', runtimeLoaded: false }), 'C:\\bundled\\codex'), false)
  assert.equal(codexPluginAvailableForRuntime(plugin({ status: 'loaded' }), ''), true)
  assert.equal(codexPluginAvailableForRuntime(undefined, 'C:\\bundled\\codex'), true)
})

test('reuses an installed Codex package only when its files and dependencies are complete', () => {
  const target = '2026.12.17'
  const unloaded = plugin({ version: target, status: 'error', runtimeLoaded: false })
  assert.equal(codexPluginCanReuseInstalledPackage(unloaded, [target], target), true)
  assert.equal(codexPluginCanReuseInstalledPackage(plugin({ ...unloaded, missingDependencies: ['ws'] }), [target], target), false)
  assert.equal(codexPluginCanReuseInstalledPackage(unloaded, [], target), false)
  assert.equal(codexPluginCanReuseInstalledPackage(plugin({ ...unloaded, version: '2026.11.4' }), [target], target), false)
})

test('requires enabled state before declaring Codex available', () => {
  assert.equal(codexPluginAvailableForRuntime(plugin({ enabled: false }), 'C:\\bundled\\codex'), false)
  assert.equal(codexPluginAvailableForRuntime(plugin({ configuredEnabled: false }), 'C:\\bundled\\codex'), false)
})

test('accepts a clean Codex doctor report when non-route recovery inventory is partial', () => {
  const result = evaluateCodexDoctorRouteCheck({
    code: 0,
    stdout: JSON.stringify({
      schemaVersion: 1,
      ok: true,
      checksRun: 1,
      checksSkipped: 73,
      findings: [],
      recoveryCopies: { measurement: 'partial', incomplete: true },
    }),
    stderr: '',
  })

  assert.equal(result.ok, true)
  assert.equal(result.verified, true)
  assert.equal(result.findingCount, 0)
})

test('uses the healthy targeted report if the CLI wrapper reports an unrelated nonzero exit', () => {
  const result = evaluateCodexDoctorRouteCheck({
    code: 2,
    stdout: JSON.stringify({ schemaVersion: 1, ok: true, checksRun: 1, checksSkipped: 73, findings: [] }),
    stderr: JSON.stringify({ ok: false, error: { type: 'cli_error', message: 'exit 0' } }),
  })

  assert.equal(result.ok, true)
  assert.equal(result.verified, true)
  assert.match(result.warning || '', /healthy Codex route report but exited 2/)
})

test('keeps real Codex route findings and skipped checks blocking', () => {
  const finding = evaluateCodexDoctorRouteCheck({
    code: 1,
    stdout: JSON.stringify({ schemaVersion: 1, ok: false, checksRun: 1, checksSkipped: 73, findings: [{ checkId: 'core/doctor/codex-session-routes' }] }),
    stderr: '',
  })
  const skipped = evaluateCodexDoctorRouteCheck({
    code: 0,
    stdout: JSON.stringify({ schemaVersion: 1, ok: true, checksRun: 0, checksSkipped: 74, findings: [] }),
    stderr: '',
  })

  assert.equal(finding.ok, false)
  assert.equal(finding.findingCount, 1)
  assert.equal(skipped.ok, false)
  assert.equal(skipped.findingCount, 1)
})

test('does not require the Codex plugin for an agent routed only to hosted Gemini', () => {
  assert.equal(selectedModelsNeedCodexRuntime(
    ['automnia-cloud/gemini-4-hydrogen'],
    { openAiProviderRuntime: 'codex' },
  ), false)
})

test('does not block a Vertex primary because Codex is only an optional fallback', () => {
  const options = { openAiProviderRuntime: 'codex' }
  assert.equal(primaryModelNeedsCodexRuntime('google-vertex/gemini-4-hydrogen', options), false)
  assert.equal(selectedModelsNeedCodexRuntime(
    ['google-vertex/gemini-4-hydrogen', 'openai/gpt-6.2-astra'],
    options,
  ), true, 'the full route still records its Codex fallback for fallback health')
})

test('requires the Codex plugin for selected OpenAI Codex routes and fallbacks', () => {
  assert.equal(selectedModelsNeedCodexRuntime(
    ['openai/gpt-5.1-codex'],
    { openAiProviderRuntime: 'codex' },
  ), true)
  assert.equal(selectedModelsNeedCodexRuntime(
    ['automnia-cloud/gemini-4-hydrogen', 'openai/gpt-5.1-codex'],
    { openAiModels: [{ id: 'gpt-5.1-codex', agentRuntime: { id: 'codex' } }] },
  ), true)
})

test('keeps Codex package maintenance out of agent turn preparation', () => {
  const controlPlaneSource = readFileSync(new URL('../server/controlPlane.ts', import.meta.url), 'utf8')
  const agentTurnRoutesSource = readFileSync(new URL('../server/routes/agentTurnRoutes.ts', import.meta.url), 'utf8')
  const pluginInstallSource = readFileSync(new URL('../server/services/plugins/pluginInstallService.ts', import.meta.url), 'utf8')

  assert.match(controlPlaneSource, /const codexRuntimeRequired = agentPrimaryModelUsesCodexRuntime\(config, agentId\)/)
  assert.match(controlPlaneSource, /if \(codexRuntimeRequired && !codexPluginEnabled\) \{[\s\S]*?severity: 'warning'/)
  assert.match(controlPlaneSource, /const routeCheck = evaluateCodexDoctorRouteCheck\(doctor\)/)
  assert.doesNotMatch(controlPlaneSource, /\b(?:ensureCodexPluginInstalledForOpenAiRuntime|pluginRuntimeCheck)\(/)
  assert.match(pluginInstallSource, /if \(enable\) \{\s*postInstallRepair = await options\.repairCodexPluginPostInstallState\(/)
  // Browser setup is explicit. Sending a turn must never launch a probe or restart the gateway.
  assert.doesNotMatch(agentTurnRoutesSource, /(?:await\s+|\.)checkBrowserPreflight\(/)
  assert.match(agentTurnRoutesSource, /withManagedBrowserGuidance\(parsed\.data\.message\)/)
  assert.match(agentTurnRoutesSource, /if \(browserIntent\) effectiveMessage = withManagedBrowserGuidance\(effectiveMessage\)/)
})

test('manual Codex setup guidance uses the exact official package supported by this OpenClaw runtime', () => {
  const readinessSource = readFileSync(new URL('../scripts/post-upgrade-openclaw-readiness.mjs', import.meta.url), 'utf8')
  const releaseVersion = /export const CODEX_PLUGIN_VERSION = '([^']+)'/.exec(readinessSource)?.[1]
  const controlPlaneSource = readFileSync(new URL('../server/controlPlane.ts', import.meta.url), 'utf8')

  assert.ok(releaseVersion, 'post-upgrade readiness must pin the Codex plugin release')
  assert.equal(OFFICIAL_CODEX_PLUGIN_INSTALL_SPEC, `npm:@openclaw/codex@${releaseVersion}`)
  assert.match(controlPlaneSource, /openclaw plugins install \$\{OFFICIAL_CODEX_PLUGIN_INSTALL_SPEC\} --pin/)
})
