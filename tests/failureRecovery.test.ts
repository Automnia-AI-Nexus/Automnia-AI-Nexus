import assert from 'node:assert/strict'
import test from 'node:test'
import { failureRecoveryForKind } from '../src/utils/failureRecovery'

test('failure kinds receive readable recovery guidance', () => {
  const kinds = [
    'timeout',
    'rate_limit',
    'gateway_disconnect',
    'gateway_unavailable',
    'runtime_unavailable',
    'auth_expired',
    'auth_missing',
    'plugin_loader_error',
    'stale_lock',
    'disk_low',
    'provider_unsupported',
    'provider_forbidden',
    'insufficient_credits',
    'credits_exhausted',
    'sandbox_unavailable',
    'network_error',
    'process_error',
    'browser_preflight_failed',
    'context_overflow',
    'validation',
    'provider_error',
    'aborted',
    'cancelled',
    'interrupted',
  ]

  for (const kind of kinds) {
    const recovery = failureRecoveryForKind(kind)
    assert.ok(recovery, `${kind} should have recovery guidance`)
    assert.ok(recovery.label.trim(), `${kind} should have a concise label`)
    assert.ok(recovery.detail.trim(), `${kind} should have actionable detail`)
  }
})

test('only existing safe recovery buttons are exposed', () => {
  assert.deepEqual(failureRecoveryForKind('insufficient_credits'), {
    label: 'Manage credits or routing',
    detail: 'Open Account to add Automnia credits or choose your connected provider.',
    action: 'open-settings',
  })
  assert.equal(failureRecoveryForKind('gateway_disconnect')?.action, 'restart-gateway')
  assert.equal(failureRecoveryForKind('auth_missing')?.action, undefined)
  assert.equal(failureRecoveryForKind('context_overflow')?.action, undefined)
  assert.equal(failureRecoveryForKind('timeout')?.action, undefined)
})

test('a missing Codex harness directs the user to Plugins without restarting or installing on its own', () => {
  const message = 'Agent harness runtime "codex" is unavailable. (reason=owner-plugin-not-activatable, ownerPluginId=codex). Owner plugin "codex" is absent from this prepared plugin generation.'
  const recovery = failureRecoveryForKind('plugin_loader_error', message)
  assert.equal(recovery?.action, 'open-codex-plugin')
  assert.match(recovery?.detail || '', /Install or enable Codex/)
  assert.equal(failureRecoveryForKind('plugin_loader_error', message.replaceAll('codex', 'other'))?.action, 'restart-gateway')
  assert.equal(failureRecoveryForKind('plugin_loader_error', 'Codex failed to load')?.action, 'restart-gateway')
  assert.equal(failureRecoveryForKind('gateway_disconnect', message)?.action, 'restart-gateway')
})

test('unknown future failure kinds do not show generic recovery guidance', () => {
  assert.equal(failureRecoveryForKind('future_failure_kind'), null)
  assert.equal(failureRecoveryForKind('  '), null)
})

test('the generic provider break message offers account recovery even for existing runs', () => {
  const result = failureRecoveryForKind(undefined, '⚠️ The AI service needs a short break. Please try again in a few minutes.')
  assert.equal(result?.action, 'open-settings')
  assert.match(result?.label || '', /account/i)
})
