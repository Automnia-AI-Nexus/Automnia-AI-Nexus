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
