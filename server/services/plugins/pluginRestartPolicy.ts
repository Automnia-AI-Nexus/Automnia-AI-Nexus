/**
 * Some plugin changes alter process-lifetime registries rather than settings
 * the gateway can safely hot-reload.  Those plugins must restart before a
 * subsequent turn is allowed to select their runtime.
 */
export function pluginToggleRequiresGatewayRestart(pluginId: string): boolean {
  return pluginId.trim().toLowerCase() === 'codex'
}

export type PluginToggleRestartDisposition = 'none' | 'openclaw-pending' | 'immediate' | 'scheduled'

export function resolvePluginToggleRestartDisposition(
  pluginId: string,
  options: {
    restartRequested: boolean
    immediateRestart: boolean
    gatewayRestartPending: boolean
  },
): PluginToggleRestartDisposition {
  if (options.gatewayRestartPending && !options.immediateRestart) return 'openclaw-pending'

  const restartRequired = options.restartRequested || pluginToggleRequiresGatewayRestart(pluginId)
  if (!restartRequired) return 'none'

  return options.immediateRestart || pluginToggleRequiresGatewayRestart(pluginId)
    ? 'immediate'
    : 'scheduled'
}
