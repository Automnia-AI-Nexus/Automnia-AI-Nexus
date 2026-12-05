import assert from 'node:assert/strict'
import test from 'node:test'
import {
  pluginToggleRequiresGatewayRestart,
  resolvePluginToggleRestartDisposition,
} from '../server/services/plugins/pluginRestartPolicy'

test('Codex plugin toggles always require a gateway restart', () => {
  assert.equal(pluginToggleRequiresGatewayRestart('codex'), true)
  assert.equal(pluginToggleRequiresGatewayRestart(' CODEX '), true)
})

test('ordinary plugin toggles keep their existing hot-reload behavior', () => {
  assert.equal(pluginToggleRequiresGatewayRestart('telegram'), false)
  assert.equal(pluginToggleRequiresGatewayRestart('clawtalk'), false)
})

test('an OpenClaw-scheduled restart is reported without scheduling a second restart', () => {
  assert.equal(resolvePluginToggleRestartDisposition('codex', {
    restartRequested: false,
    immediateRestart: false,
    gatewayRestartPending: true,
  }), 'openclaw-pending')
  assert.equal(resolvePluginToggleRestartDisposition('telegram', {
    restartRequested: true,
    immediateRestart: false,
    gatewayRestartPending: true,
  }), 'openclaw-pending')
})

test('plugin toggles still request a managed restart when OpenClaw did not schedule one', () => {
  assert.equal(resolvePluginToggleRestartDisposition('codex', {
    restartRequested: false,
    immediateRestart: false,
    gatewayRestartPending: false,
  }), 'immediate')
  assert.equal(resolvePluginToggleRestartDisposition('telegram', {
    restartRequested: true,
    immediateRestart: false,
    gatewayRestartPending: false,
  }), 'scheduled')
  assert.equal(resolvePluginToggleRestartDisposition('telegram', {
    restartRequested: false,
    immediateRestart: false,
    gatewayRestartPending: false,
  }), 'none')
})
