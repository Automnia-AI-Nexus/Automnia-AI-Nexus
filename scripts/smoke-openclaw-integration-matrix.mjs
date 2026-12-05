import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// This is deliberately an offline, deterministic matrix. It protects the
// Automnia adapter boundaries described in the sprint record without sending a
// billed model request, restarting the supervised Gateway, or claiming a live
// channel-delivery result from synthetic fixtures.
const matrix = [
  ['reduced startup resource pressure', 'tests/gatewayLifecycleService.test.ts'],
  ['constrained-host resident-memory guardrails', 'tests/gatewayLifecycleService.test.ts'],
  ['deferred unused credential runtime work', 'tests/providerAuthService.test.ts'],
  ['non-blocking plugin/runtime discovery', 'tests/gatewayLifecycleService.test.ts'],
  ['background turns tolerate safe config preparation', 'tests/agentTurnServices.test.ts'],
  ['subagent/config isolation at the turn boundary', 'tests/agentTurnServices.test.ts'],
  ['final-answer recovery after Gateway interruption', 'tests/gatewayChatService.test.ts'],
  ['subagent-result recovery boundary', 'tests/gatewayChatService.test.ts'],
  ['requester settlement does not replay effects', 'tests/gatewayTurnRetryAbort.test.ts'],
  ['delivery failure remains distinct from success', 'tests/gatewayChatService.test.ts'],
  ['bounded append-only provider history', 'tests/agentTurnServices.test.ts'],
  ['Responses streamed tool/result integrity', 'tests/responsesSseService.test.ts'],
  ['Claude tool/final completion handling', 'tests/anthropicSseService.test.ts'],
  ['conversation-conflict recovery stays bounded', 'tests/contextOverflowRecovery.test.ts'],
  ['history remains usable through compaction', 'tests/contextOverflowRecovery.test.ts'],
  ['large file reads respect their requested page', 'tests/boundedFileRead.test.cjs'],
  ['slow transcript reads are abortable', 'tests/gatewayChatService.test.ts'],
  ['inline configuration material is redacted', 'tests/providerAuthService.test.ts'],
  ['SecretRef plugin keys stay non-materialized', 'tests/pluginRuntimeService.test.ts'],
  ['malformed config paths retain atomic recovery', 'tests/atomicControlFile.test.ts'],
]

const tests = [...new Set(matrix.map(([, testFile]) => testFile))]
const testEnv = {
  ...process.env,
  NO_PROXY: '127.0.0.1,localhost,::1',
  no_proxy: '127.0.0.1,localhost,::1',
}
for (const key of [
  'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY',
  'http_proxy', 'https_proxy', 'all_proxy',
  'NODE_USE_ENV_PROXY', 'NODE_EXTRA_CA_CERTS',
]) delete testEnv[key]

const result = spawnSync(process.execPath, ['--import', 'tsx', '--test', ...tests], {
  cwd: root,
  env: testEnv,
  stdio: 'inherit',
  windowsHide: true,
})
if (result.error) throw result.error
if (result.status !== 0) process.exit(result.status ?? 1)

console.log('\nOpenClaw integration matrix (offline source/synthetic evidence):')
for (const [index, [capability]] of matrix.entries()) console.log(`  ${index + 1}. ${capability}`)
console.log('20 adapter-contract checks passed. Live Gateway restarts, provider billing, and channel delivery remain separate acceptance work.')
