import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const {
  ensureRestartRecoveryClaimStartupRepair,
  patchRestartRecoveryStaleClaimSource,
} = require('../scripts/lib/restart-recovery-stale-claim-patch.cjs')

const source = `function normalizeFiniteTimestamp(value) { return value; }
async function markStartupOrphanedMainSessionsForRecovery(params) {
  const updatedAt = normalizeFiniteTimestamp(entry.updatedAt);
  if (updatedBeforeMs !== void 0 && updatedAt !== void 0 && updatedAt > updatedBeforeMs) return;
  return isMainRestartRecoveryAggregateTerminalOnly(entry) ? { action: "retire_terminal" } : { action: "mark" };
}`

function makeVendorRoot(context, version = '2026.11.7', files = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'automnia-restart-claim-'))
  const dist = path.join(root, 'dist')
  fs.mkdirSync(dist)
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ version }))
  for (const [name, contents] of Object.entries(files)) fs.writeFileSync(path.join(dist, name), contents)
  context.after(() => fs.rmSync(root, { recursive: true, force: true }))
  return { root, dist }
}

test('startup recovery patch repairs only an old, orphaned recovery claim', () => {
  const patched = patchRestartRecoveryStaleClaimSource(source)

  assert.match(patched, /Automnia: recover a pre-start restart claim refreshed by ingress retries/)
  assert.match(patched, /activeWriterRunId === claimRunId && lifecycleRunId === claimRunId/)
  assert.match(patched, /!isAutomniaPreStartupRestartRecoveryClaim\(entry, updatedBeforeMs\)/)
  assert.match(patched, /forceRestartSafeTools: true/)
  assert.equal(patchRestartRecoveryStaleClaimSource(patched), patched)
})

test('startup recovery patch fails closed when OpenClaw changes its marker loop', () => {
  assert.throws(
    () => patchRestartRecoveryStaleClaimSource('async function markStartupOrphanedMainSessionsForRecovery(params) {}'),
    /freshness guard changed/,
  )
})

test('startup recovery patch preserves the current recovery-plan variant', () => {
  const currentPlanSource = source.replace(
    'return isMainRestartRecoveryAggregateTerminalOnly(entry) ? { action: "retire_terminal" } : { action: "mark" };',
    'return completed || isMainRestartRecoveryTerminalOnly(entry) ? { action: "retire_terminal" } : { action: "mark" };',
  )

  const patched = patchRestartRecoveryStaleClaimSource(currentPlanSource)

  assert.match(patched, /!isAutomniaPreStartupRestartRecoveryClaim\(entry, updatedBeforeMs\)/)
  assert.match(patched, /completed \|\| isMainRestartRecoveryTerminalOnly\(entry\)/)
  assert.doesNotMatch(patched, /forceRestartSafeTools: true/)
})

test('startup recovery patch fails closed when the recovery plan anchor changes', () => {
  const changedPlan = source.replace(
    'return isMainRestartRecoveryAggregateTerminalOnly(entry) ? { action: "retire_terminal" } : { action: "mark" };',
    'return { action: "mark" };',
  )

  assert.throws(() => patchRestartRecoveryStaleClaimSource(changedPlan), /recovery plan changed/)
})

test('vendor startup repair recognizes the supported native resume path without adding a patch', (context) => {
  const nativeResume = [
    'async function persistRunningSessionsForRestart(',
    'async function resumeMarkedSessions(',
    'resumeAfterRestart: {',
    'mainRestartRecovery',
    'const LEGACY_RESTART_RESUME_WINDOW_MS = 216e5;',
  ].join('\n')
  const { root, dist } = makeVendorRoot(context, '2026.11.6', { 'session-restart-resume-main.mjs': nativeResume })

  assert.doesNotThrow(() => ensureRestartRecoveryClaimStartupRepair(root))
  assert.deepEqual(fs.readdirSync(dist), ['session-restart-resume-main.mjs'])
})

test('vendor startup repair patches matching bundles once and ignores unrelated bundles', (context) => {
  const { root, dist } = makeVendorRoot(context, '2026.11.7', {
    'main-session-restart-recovery-marking-test.mjs': source,
    'main-session-restart-recovery-marking-unrelated.mjs': 'export const unrelated = true;',
    'not-a-restart-recovery-bundle.mjs': source,
  })

  ensureRestartRecoveryClaimStartupRepair(root)
  const target = path.join(dist, 'main-session-restart-recovery-marking-test.mjs')
  const patched = fs.readFileSync(target, 'utf8')
  assert.match(patched, /Automnia: recover a pre-start restart claim refreshed by ingress retries/)

  ensureRestartRecoveryClaimStartupRepair(root)
  assert.equal(fs.readFileSync(target, 'utf8'), patched)
  assert.equal(fs.readFileSync(path.join(dist, 'main-session-restart-recovery-marking-unrelated.mjs'), 'utf8'), 'export const unrelated = true;')
})

test('vendor startup repair fails closed when no supported recovery runtime is present', (context) => {
  const empty = makeVendorRoot(context)
  assert.throws(
    () => ensureRestartRecoveryClaimStartupRepair(empty.root),
    /Missing OpenClaw startup restart-recovery marker runtime/,
  )

  const unrelated = makeVendorRoot(context, '2026.11.7', {
    'main-session-restart-recovery-marking-test.mjs': 'export const unrelated = true;',
  })
  assert.throws(
    () => ensureRestartRecoveryClaimStartupRepair(unrelated.root),
    /Missing OpenClaw startup restart-recovery implementation/,
  )
})
