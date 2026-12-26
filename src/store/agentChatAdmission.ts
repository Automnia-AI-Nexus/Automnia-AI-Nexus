export function selectAgentForPrompt<T extends { id: string }>(options: {
  agentId: string
  agents: T[]
  message: string
  retired: boolean
  requireAdmission: boolean
  signal?: AbortSignal
}): T | null {
  options.signal?.throwIfAborted()
  if (!options.message || options.retired) {
    if (options.requireAdmission) throw new Error('The selected agent or message is no longer available.')
    return null
  }
  const agent = options.agents.find((entry) => entry.id === options.agentId)
  if (!agent && options.requireAdmission) throw new Error('The selected agent is no longer available. Choose another agent in Settings.')
  return agent || null
}

export function createTurnRegistry(cancelRemote: (responseId: string) => unknown) {
  const controllers = new Map<AbortController, { agentId: string; responseId: string; recoverable: boolean }>()
  const cancelled = new Set<string>()
  function track(agentId: string, controller: AbortController, responseId: string, recoverable = false) {
    controllers.set(controller, { agentId, responseId, recoverable })
    return () => controllers.delete(controller)
  }
  function abort(agentIds?: string[], responseIds?: Set<string>) {
    let stopped = 0
    for (const [controller, turn] of controllers) {
      if (controller.signal.aborted || (agentIds && !agentIds.includes(turn.agentId))
        || (responseIds && !responseIds.has(turn.responseId))) continue
      if (turn.recoverable) void cancelRemote(turn.responseId)
      cancelled.add(turn.responseId)
      controller.abort()
      stopped++
    }
    return stopped
  }
  return { track, abort, cancelled, clear() { controllers.clear(); cancelled.clear() } }
}
